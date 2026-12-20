// 일기 미니앱 actions.
//
// The user drops a short note and/or several photos and videos; `addEntry`
// turns it into that day's diary entry with ctx.inference and stores it by
// date. The user's own words are kept verbatim in raw_text next to the
// AI-written diary text, and every entry stays editable and deletable. If
// inference fails, the entry is still saved with the raw note as its body so
// nothing the user wrote is lost. Photos are shown to the model; videos are
// stored and played back but not described by the model.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { privileged } from "@space/privileged";
import { asc, desc, eq, inArray } from "drizzle-orm";
import * as schema from "./schema";

const kindSchema = z.enum(["diary", "music", "sleep", "exercise"]);
type Kind = z.infer<typeof kindSchema>;

const KIND_LABEL: Record<Kind, string> = {
  diary: "일기",
  music: "음악 기록",
  sleep: "수면 기록",
  exercise: "운동 기록",
};

const MAX_ATTACHMENTS = 10;
// How many attached photos the model looks at when writing the entry.
const MAX_MODEL_IMAGES = 4;

const attachmentInputSchema = z.object({
  dataBase64: z.string().min(1),
  mimeType: z.string(),
  mediaType: z.enum(["image", "video"]),
});
type AttachmentInput = z.infer<typeof attachmentInputSchema>;

const IMAGE_MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
};
const VIDEO_MIME_EXT: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

const mediaSchema = z.object({
  id: z.number(),
  mediaType: z.enum(["image", "video"]),
  url: z.string(),
});

const entrySchema = z.object({
  id: z.number(),
  entryDate: z.string(),
  kind: kindSchema,
  rawText: z.string(),
  title: z.string(),
  diaryText: z.string(),
  mood: z.string().nullable(),
  media: z.array(mediaSchema),
  instagramStatus: z.enum(["none", "posting", "posted", "failed"]),
  instagramUrl: z.string().nullable(),
  instagramError: z.string().nullable(),
  createdAt: z.string(),
});

const aiDiarySchema = z.object({
  title: z.string().describe("그날을 한 줄로 요약한 짧은 제목"),
  diary: z.string().describe("일기 본문. 2~5문장, 따뜻하고 담백한 1인칭 문체"),
  mood: z.string().describe("그날의 기분을 나타내는 짧은 표현"),
});

type EntryRow = typeof schema.diaryEntries.$inferSelect;
type AttachmentRow = typeof schema.diaryAttachments.$inferSelect;

async function toEntry(ctx: Ctx, row: EntryRow, attachments: AttachmentRow[]) {
  const media: z.infer<typeof mediaSchema>[] = [];
  // Entries written before multi-attachment support keep their single photo.
  if (row.photoBlobKey) {
    media.push({ id: 0, mediaType: "image", url: await ctx.blobs.getUrl(row.photoBlobKey) });
  }
  for (const attachment of attachments) {
    media.push({
      id: attachment.id,
      mediaType: attachment.mediaType,
      url: await ctx.blobs.getUrl(attachment.blobKey),
    });
  }
  return {
    id: row.id,
    entryDate: row.entryDate,
    kind: row.kind,
    rawText: row.rawText,
    title: row.title,
    diaryText: row.diaryText,
    mood: row.mood,
    media,
    instagramStatus: row.instagramStatus,
    instagramUrl: row.instagramUrl,
    instagramError: row.instagramError,
    createdAt: row.createdAt.toISOString(),
  };
}

async function attachmentsFor(ctx: Ctx, entryIds: number[]) {
  const byEntry = new Map<number, AttachmentRow[]>();
  if (entryIds.length === 0) return byEntry;
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.diaryAttachments)
    .where(inArray(schema.diaryAttachments.entryId, entryIds))
    .orderBy(asc(schema.diaryAttachments.sortOrder), asc(schema.diaryAttachments.id));
  for (const row of rows) {
    const list = byEntry.get(row.entryId) ?? [];
    list.push(row);
    byEntry.set(row.entryId, list);
  }
  return byEntry;
}

async function writeDiary(
  ctx: Ctx,
  input: {
    kind: Kind;
    entryDate: string;
    rawText: string;
    attachments: AttachmentInput[];
  },
): Promise<{ title: string; diary: string; mood: string | null; aiFailed: boolean }> {
  const kindGuide: Record<Kind, string> = {
    diary: "하루의 일을 적은 일기로 정리해줘.",
    music: "오늘 들은 음악에 대한 기록으로 정리해줘. 곡이나 가수 이름이 있으면 그대로 살려줘.",
    sleep: "어젯밤 잠에 대한 기록으로 정리해줘. 잔 시간이나 꿈 이야기가 있으면 그대로 살려줘.",
    exercise: "오늘 한 운동에 대한 기록으로 정리해줘. 거리나 시간 같은 숫자가 있으면 그대로 살려줘.",
  };
  const images = input.attachments.filter((a) => a.mediaType === "image");
  const videoCount = input.attachments.filter((a) => a.mediaType === "video").length;
  const parts = [
    `너는 사용자의 ${KIND_LABEL[input.kind]}를 대신 정리해주는 조용한 비서야.`,
    `${input.entryDate} 날짜의 기록이야. ${kindGuide[input.kind]}`,
    "사용자가 던진 메모에 없는 사실을 지어내지 마. 메모에 담긴 감정과 디테일을 살리되, 과장하지 말고 담백하게 써줘.",
    "제목은 그날을 떠올리게 하는 짧은 한 줄로 지어줘.",
  ];
  if (input.rawText.trim()) {
    parts.push(`사용자의 메모: ${input.rawText.trim()}`);
  }
  if (images.length > 0) {
    parts.push(
      input.rawText.trim()
        ? `첨부된 사진 ${images.length}장도 그날의 장면이니, 사진에서 보이는 것을 자연스럽게 한 문장 정도 녹여줘.`
        : `사용자는 메모 없이 사진 ${images.length}장만 남겼어. 사진에서 보이는 장면을 그날의 기록으로 정리해줘. 사진에 없는 이야기는 지어내지 마.`,
    );
  }
  if (videoCount > 0) {
    parts.push(
      `영상 ${videoCount}개도 함께 남겼지만 내용은 볼 수 없어. 영상 속 장면을 지어내지 말고, 필요하면 영상을 남겼다는 사실만 가볍게 언급해줘.`,
    );
  }
  const modelImages = images.slice(0, MAX_MODEL_IMAGES);
  try {
    const result = await ctx.inference.complete(parts.join("\n"), {
      schema: aiDiarySchema,
      ...(modelImages.length > 0
        ? {
            images: modelImages.map((image) => ({
              dataBase64: image.dataBase64,
              mimeType: image.mimeType as "image/jpeg" | "image/png",
            })),
          }
        : {}),
    });
    return { title: result.title, diary: result.diary, mood: result.mood, aiFailed: false };
  } catch {
    // Keep the user's words even when the model is unreachable.
    const fallback =
      input.rawText.trim() ||
      (videoCount > 0 && images.length === 0
        ? "영상으로 남긴 하루."
        : "사진으로 남긴 하루.");
    return {
      title: `${KIND_LABEL[input.kind]} · ${input.entryDate}`,
      diary: fallback,
      mood: null,
      aiFailed: true,
    };
  }
}

export const Actions = {
  listEntries: defineAction({
    description: "Lists diary entries newest first, optionally filtered by kind or a search word.",
    request: z.object({
      kind: kindSchema.optional(),
      query: z.string().trim().max(100).optional(),
      limit: z.number().int().positive().max(500).default(200),
    }),
    response: z.object({ entries: z.array(entrySchema) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.diaryEntries)
        .orderBy(desc(schema.diaryEntries.entryDate), desc(schema.diaryEntries.id))
        .limit(args.limit);
      const q = args.query?.toLowerCase();
      const filtered = rows.filter((row) => {
        if (args.kind && row.kind !== args.kind) return false;
        if (!q) return true;
        return [row.title, row.diaryText, row.rawText, row.mood ?? ""]
          .join(" ")
          .toLowerCase()
          .includes(q);
      });
      const byEntry = await attachmentsFor(
        ctx,
        filtered.map((row) => row.id),
      );
      return {
        entries: await Promise.all(
          filtered.map((row) => toEntry(ctx, row, byEntry.get(row.id) ?? [])),
        ),
      };
    },
  }),

  addEntry: defineAction({
    description:
      "Turns a short note and/or attached photos and videos into that day's diary entry and saves it by date.",
    request: z.object({
      entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "날짜 형식이 올바르지 않아요."),
      kind: kindSchema.default("diary"),
      text: z.string().trim().max(2000).default(""),
      attachments: z.array(attachmentInputSchema).max(MAX_ATTACHMENTS).default([]),
    }),
    response: z.object({ entry: entrySchema, aiFailed: z.boolean() }),
    async handler(ctx, args) {
      if (!args.text && args.attachments.length === 0) {
        throw new Error("한마디를 적거나 사진·영상을 붙여줘.");
      }
      for (const attachment of args.attachments) {
        const allowed =
          attachment.mediaType === "image" ? IMAGE_MIME_EXT : VIDEO_MIME_EXT;
        if (!allowed[attachment.mimeType]) {
          throw new Error(
            attachment.mediaType === "image"
              ? "사진은 JPG나 PNG만 붙일 수 있어요."
              : "영상은 MP4, WebM, MOV만 붙일 수 있어요.",
          );
        }
      }
      const written = await writeDiary(ctx, {
        kind: args.kind,
        entryDate: args.entryDate,
        rawText: args.text,
        attachments: args.attachments,
      });
      const db = ctx.db<typeof schema>();
      const [inserted] = await db
        .insert(schema.diaryEntries)
        .values({
          entryDate: args.entryDate,
          kind: args.kind,
          rawText: args.text,
          title: written.title,
          diaryText: written.diary,
          mood: written.mood,
        })
        .returning();
      if (!inserted) throw new Error("일기를 저장하지 못했어요. 다시 시도해줘.");

      const stamp = Date.now();
      const attachmentRows: AttachmentRow[] = [];
      for (const [index, attachment] of args.attachments.entries()) {
        const ext =
          attachment.mediaType === "image"
            ? IMAGE_MIME_EXT[attachment.mimeType]
            : VIDEO_MIME_EXT[attachment.mimeType];
        const blobKey = `diary/${args.entryDate}-${stamp}-${index}.${ext}`;
        await ctx.blobs.put(blobKey, Buffer.from(attachment.dataBase64, "base64"), {
          contentType: attachment.mimeType,
        });
        const [row] = await db
          .insert(schema.diaryAttachments)
          .values({
            entryId: inserted.id,
            blobKey,
            mediaType: attachment.mediaType,
            mimeType: attachment.mimeType,
            sortOrder: index,
          })
          .returning();
        if (row) attachmentRows.push(row);
      }
      ctx.invalidateQueries();
      return { entry: await toEntry(ctx, inserted, attachmentRows), aiFailed: written.aiFailed };
    },
  }),

  updateEntry: defineAction({
    description: "Edits a diary entry's title and body text.",
    request: z.object({
      id: z.number().int().positive(),
      title: z.string().trim().min(1, "제목을 적어줘.").max(200),
      diaryText: z.string().trim().min(1, "본문을 적어줘.").max(5000),
    }),
    response: z.object({ entry: entrySchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [updated] = await db
        .update(schema.diaryEntries)
        .set({ title: args.title, diaryText: args.diaryText, updatedAt: new Date() })
        .where(eq(schema.diaryEntries.id, args.id))
        .returning();
      if (!updated) throw new Error("그 일기를 찾지 못했어요.");
      const byEntry = await attachmentsFor(ctx, [updated.id]);
      ctx.invalidateQueries();
      return { entry: await toEntry(ctx, updated, byEntry.get(updated.id) ?? []) };
    },
  }),

  regenerateEntry: defineAction({
    description: "Rewrites a diary entry from the user's original note with a fresh AI pass.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ entry: entrySchema, aiFailed: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.diaryEntries)
        .where(eq(schema.diaryEntries.id, args.id))
        .limit(1);
      if (!row) throw new Error("그 일기를 찾지 못했어요.");
      if (!row.rawText.trim()) {
        throw new Error("사진·영상만으로 남긴 일기는 다시 정리할 메모가 없어요. 직접 고쳐 쓸 수 있어요.");
      }
      const byEntry = await attachmentsFor(ctx, [row.id]);
      const attachments = byEntry.get(row.id) ?? [];
      const written = await writeDiary(ctx, {
        kind: row.kind,
        entryDate: row.entryDate,
        rawText: row.rawText,
        attachments: [],
      });
      if (written.aiFailed) {
        return { entry: await toEntry(ctx, row, attachments), aiFailed: true };
      }
      const [updated] = await db
        .update(schema.diaryEntries)
        .set({
          title: written.title,
          diaryText: written.diary,
          mood: written.mood,
          updatedAt: new Date(),
        })
        .where(eq(schema.diaryEntries.id, args.id))
        .returning();
      if (!updated) throw new Error("그 일기를 찾지 못했어요.");
      ctx.invalidateQueries();
      return { entry: await toEntry(ctx, updated, attachments), aiFailed: false };
    },
  }),

  deleteEntry: defineAction({
    description: "Deletes a diary entry and its attached photos and videos.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.diaryEntries)
        .where(eq(schema.diaryEntries.id, args.id))
        .limit(1);
      if (!row) return { ok: true };
      const byEntry = await attachmentsFor(ctx, [row.id]);
      const attachments = byEntry.get(row.id) ?? [];
      await db
        .delete(schema.diaryAttachments)
        .where(eq(schema.diaryAttachments.entryId, args.id));
      await db.delete(schema.diaryEntries).where(eq(schema.diaryEntries.id, args.id));
      const blobKeys = attachments.map((a) => a.blobKey);
      if (row.photoBlobKey) blobKeys.push(row.photoBlobKey);
      await Promise.all(
        blobKeys.map((key) => ctx.blobs.delete(key).catch(() => undefined)),
      );
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  postToInstagram: defineAction({
    description:
      "Posts a diary entry straight to the user's Instagram with an auto-written caption and hashtags, using the media bytes the client sends.",
    request: z.object({
      id: z.number().int().positive(),
      force: z.boolean().default(false),
      media: z.array(attachmentInputSchema).min(1).max(MAX_ATTACHMENTS),
    }),
    response: z.object({
      status: z.enum(["posting", "posted"]),
      caption: z.string(),
      url: z.string().nullable(),
    }),
    privileged: [privileged.writeInstagramMedia],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db
        .select()
        .from(schema.diaryEntries)
        .where(eq(schema.diaryEntries.id, args.id))
        .limit(1);
      if (!row) throw new Error("그 일기를 찾지 못했어요.");
      if (row.instagramStatus === "posting" && !args.force) {
        return { status: "posting" as const, caption: "", url: row.instagramUrl };
      }
      if (row.instagramStatus === "posted" && !args.force) {
        return { status: "posted" as const, caption: "", url: row.instagramUrl };
      }

      const caption = await writeCaption(ctx, row);
      const stamp = Date.now();
      const { files } = await ctx.executePrivileged(privileged.writeInstagramMedia, {
        entryId: row.id,
        stamp,
        media: args.media,
      });

      await db
        .update(schema.diaryEntries)
        .set({ instagramStatus: "posting", instagramError: null, updatedAt: new Date() })
        .where(eq(schema.diaryEntries.id, row.id));
      ctx.invalidateQueries();

      const fileLines = files
        .map(
          (file, index) =>
            `${index + 1}. ${file.path} (${file.mediaType === "video" ? "영상" : "사진"}${
              file.coverPath ? `, 커버: ${file.coverPath}` : ""
            })`,
        )
        .join("\n");
      const message = [
        "사용자가 일기 미니앱에서 이 일기를 인스타그램에 바로 올리라고 버튼을 눌렀어. 아래 그대로 게시해줘.",
        "",
        "계정: 사용자가 게시용으로 정한 본인 Instagram 계정. 연결된 계정 목록에서 해당 username을 찾아 사용하고, 연결돼 있지 않으면 게시하지 말고 실패로 보고해.",
        "",
        "미디어 파일 (전부 1080x1350 4:5로 맞춰져 있어. 이 순서 그대로 --file로 넘겨):",
        fileLines,
        "영상이 있으면 커버 파일을 --cover로 영상 순서대로 넘겨. 커버가 없는 영상이 있으면 ffmpeg로 첫 장면을 뽑아 커버로 써.",
        "",
        "캡션은 아래 --- 사이 내용을 한 글자도 바꾸지 말고 그대로 --caption으로 넘겨:",
        "---",
        caption,
        "---",
        "",
        "게시: /opt/hatch/bin/instagram-cli post-feed --account-id <user_fbid> --file <파일들...> [--cover <커버들...>] --caption '<캡션>'",
        "캡션에 작은따옴표가 있으면 셸 이스케이프를 조심해. --retries는 쓰지 마.",
        "",
        `게시 결과를 completeInstagramPost 액션으로 보고해: 성공하면 { id: ${row.id}, status: "posted", url: <게시물 URL> }, 실패하면 { id: ${row.id}, status: "failed", error: <이유를 한국어로 짧게> }.`,
        "실패했거나 결과가 불확실하면 다시 게시하지 마. 중복 게시보다 실패 보고가 나아.",
      ].join("\n");

      const spawned = await ctx.agent.spawnTask(message, {
        expectsAction: "completeInstagramPost",
        dedupeKey: `instagram-diary-${row.id}-${stamp}`,
      });
      if (!spawned.ok) {
        await db
          .update(schema.diaryEntries)
          .set({
            instagramStatus: "failed",
            instagramError: "게시 작업을 시작하지 못했어. 다시 눌러줘.",
            updatedAt: new Date(),
          })
          .where(eq(schema.diaryEntries.id, row.id));
        ctx.invalidateQueries();
        throw new Error("게시 작업을 시작하지 못했어. 다시 눌러줘.");
      }
      return { status: "posting" as const, caption, url: null };
    },
  }),

  completeInstagramPost: defineAction({
    description:
      "Records the result of posting a diary entry to Instagram (called by the posting task).",
    request: z.object({
      id: z.number().int().positive(),
      status: z.enum(["posted", "failed"]),
      url: z.string().url().optional(),
      error: z.string().max(500).optional(),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.diaryEntries)
        .set({
          instagramStatus: args.status,
          instagramUrl: args.status === "posted" ? (args.url ?? null) : null,
          instagramError:
            args.status === "failed" ? (args.error ?? "게시에 실패했어.") : null,
          updatedAt: new Date(),
        })
        .where(eq(schema.diaryEntries.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;

const captionSchema = z.object({
  caption: z
    .string()
    .describe("인스타그램 캡션 본문. 제목 한 줄, 빈 줄, 일기 내용을 살린 따뜻한 문장들, 날짜 한 줄"),
  hashtags: z
    .array(z.string())
    .describe("해시태그 5~8개. # 없이 단어만, 일기 내용과 관련된 것으로"),
});

async function writeCaption(ctx: Ctx, row: EntryRow): Promise<string> {
  const date = new Date(`${row.entryDate}T00:00:00`);
  const dateLabel = new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(date);
  try {
    const result = await ctx.inference.complete(
      [
        "아래 일기를 인스타그램 게시물 캡션으로 만들어줘.",
        "제목을 첫 줄에 놓고, 일기 본문을 그대로 살리되 인스타에 어울리게 자연스럽게 다듬어줘. 없는 사실을 지어내지 마.",
        `마지막 줄에는 날짜를 넣어줘: ${dateLabel}`,
        "해시태그는 일기 내용과 관련된 것으로 5~8개 골라줘. #일기 같은 기본 태그도 섞어줘.",
        "",
        `제목: ${row.title}`,
        `본문: ${row.diaryText}`,
        row.mood ? `기분: ${row.mood}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
      { schema: captionSchema },
    );
    const tags = result.hashtags
      .map((tag) => `#${tag.replace(/^#/, "").replace(/\s+/g, "")}`)
      .filter((tag) => tag.length > 1)
      .join(" ");
    return `${result.caption.trim()}\n\n${tags}`.slice(0, 2200);
  } catch {
    return `${row.title}\n\n${row.diaryText}\n\n${dateLabel}의 일기\n\n#일기 #오늘의일기`.slice(
      0,
      2200,
    );
  }
}
