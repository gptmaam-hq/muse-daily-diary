import { useMemo, useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
  BookOpen,
  Footprints,
  ImagePlus,
  Instagram,
  Moon,
  Music,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();

type Entry = ApiResponse<typeof api, "listEntries">["entries"][number];
type Kind = Entry["kind"];

const MAX_ATTACHMENTS = 10;
const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

type PendingAttachment = {
  key: string;
  mediaType: "image" | "video";
  dataBase64: string;
  mimeType: string;
  previewUrl: string;
};

const KINDS: { value: Kind; label: string; hint: string; Icon: typeof BookOpen }[] = [
  { value: "diary", label: "일기", hint: "오늘 있었던 일, 한마디만 던져줘", Icon: BookOpen },
  { value: "music", label: "음악", hint: "오늘 들은 노래, 한마디만 던져줘", Icon: Music },
  { value: "sleep", label: "수면", hint: "어젯밤 잠은 어땠어? 한마디만 던져줘", Icon: Moon },
  { value: "exercise", label: "운동", hint: "오늘 움직인 기록, 한마디만 던져줘", Icon: Footprints },
];

const kindLabel = (kind: Kind) => KINDS.find((k) => k.value === kind)?.label ?? "일기";

function todaySeoul(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
}

function formatDay(entryDate: string): { day: string; weekday: string } {
  const date = new Date(`${entryDate}T00:00:00`);
  return {
    day: `${date.getDate()}일`,
    weekday: new Intl.DateTimeFormat("ko-KR", { weekday: "short" }).format(date),
  };
}

function monthLabel(monthKey: string): string {
  const [year = "", month = ""] = monthKey.split("-");
  return `${year}년 ${Number(month)}월`;
}

// Resize the picked photo to a JPEG the server can store and the model can see.
async function photoToJpeg(file: File): Promise<{ dataBase64: string; mimeType: string }> {
  const bitmap = await createImageBitmap(file);
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("사진을 읽지 못했어요.");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  const dataBase64 = dataUrl.split(",")[1];
  if (!dataBase64) throw new Error("사진을 읽지 못했어요.");
  return { dataBase64, mimeType: "image/jpeg" };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const dataBase64 = result.split(",")[1];
      if (dataBase64) resolve(dataBase64);
      else reject(new Error("파일을 읽지 못했어요."));
    };
    reader.onerror = () => reject(new Error("파일을 읽지 못했어요."));
    reader.readAsDataURL(blob);
  });
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const dataBase64 = result.split(",")[1];
      if (dataBase64) resolve(dataBase64);
      else reject(new Error("파일을 읽지 못했어요."));
    };
    reader.onerror = () => reject(new Error("파일을 읽지 못했어요."));
    reader.readAsDataURL(file);
  });
}

function wrapLines(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const char of paragraph) {
      if (context.measureText(line + char).width > maxWidth && line) {
        lines.push(line);
        line = char.trimStart();
      } else {
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

// Draw the entry as a 1080x1350 (4:5) image sized for an Instagram post.
async function makeDiaryCard(entry: Entry): Promise<Blob> {
  await document.fonts.ready.catch(() => undefined);
  const width = 1080;
  const height = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("이미지를 만들지 못했어요.");

  context.fillStyle = "#fbfaf7";
  context.fillRect(0, 0, width, height);

  const firstPhoto = entry.media.find((item) => item.mediaType === "image");
  let textTop = 170;
  if (firstPhoto) {
    try {
      const response = await fetch(firstPhoto.url);
      const bitmap = await createImageBitmap(await response.blob());
      const photoHeight = 620;
      const scale = Math.max(width / bitmap.width, photoHeight / bitmap.height);
      const drawWidth = bitmap.width * scale;
      const drawHeight = bitmap.height * scale;
      context.save();
      context.beginPath();
      context.rect(0, 0, width, photoHeight);
      context.clip();
      context.drawImage(
        bitmap,
        (width - drawWidth) / 2,
        (photoHeight - drawHeight) / 2,
        drawWidth,
        drawHeight,
      );
      context.restore();
      textTop = photoHeight + 84;
    } catch {
      // No photo on the card; the text layout below still works.
    }
  } else {
    context.fillStyle = "#b45309";
    context.fillRect(0, 0, width, 18);
  }

  const margin = 84;
  const maxWidth = width - margin * 2;
  const date = new Date(`${entry.entryDate}T00:00:00`);
  const dateLabel = new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(date);

  let y = textTop;
  context.fillStyle = "#b45309";
  context.font = "600 34px 'IBM Plex Sans KR', sans-serif";
  context.fillText(dateLabel, margin, y);
  y += 78;

  context.fillStyle = "#1c2b3a";
  context.font = "700 58px 'Noto Serif KR', serif";
  for (const line of wrapLines(context, entry.title, maxWidth).slice(0, 2)) {
    context.fillText(line, margin, y);
    y += 76;
  }
  y += 18;

  context.font = "400 41px 'Noto Serif KR', serif";
  const bodyLines = wrapLines(context, entry.diaryText, maxWidth);
  for (const line of bodyLines) {
    if (y > height - 150) break;
    context.fillText(line, margin, y);
    y += 64;
  }

  if (entry.mood) {
    context.fillStyle = "#6b7a8a";
    context.font = "500 32px 'IBM Plex Sans KR', sans-serif";
    context.fillText(entry.mood, margin, height - 72);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("이미지를 만들지 못했어요."))),
      "image/png",
    );
  });
}


export function App() {
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<Kind>("diary");
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [query, setQuery] = useState("");
  const [text, setText] = useState("");
  const [entryDate, setEntryDate] = useState(todaySeoul());
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const entries = useQuery({
    queryKey: ["entries", filter, query],
    queryFn: () =>
      api.listEntries({
        ...(filter !== "all" ? { kind: filter } : {}),
        ...(query.trim() ? { query: query.trim() } : {}),
        limit: 200,
      }),
    // While an Instagram post is in flight, poll until it lands or fails.
    refetchInterval: (queryState) =>
      queryState.state.data?.entries.some((e) => e.instagramStatus === "posting")
        ? 5000
        : false,
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["entries"] });

  const add = useMutation({
    mutationFn: () =>
      api.addEntry({
        entryDate,
        kind,
        text: text.trim(),
        attachments: attachments.map(({ dataBase64, mimeType, mediaType }) => ({
          dataBase64,
          mimeType,
          mediaType,
        })),
      }),
    onSuccess: ({ aiFailed }) => {
      setText("");
      setAttachments((prev) => {
        for (const item of prev) {
          if (item.previewUrl.startsWith("blob:")) URL.revokeObjectURL(item.previewUrl);
        }
        return [];
      });
      setFormError("");
      setNotice(
        aiFailed
          ? "정리는 못 했지만, 던진 한마디 그대로 일기에 남겨뒀어."
          : "오늘의 일기로 정리해서 남겨뒀어.",
      );
    },
    onError: (error) => setFormError(error instanceof Error ? error.message : "저장하지 못했어요."),
    onSettled: invalidate,
  });

  const onPickFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    if (files.length === 0) return;
    if (attachments.length + files.length > MAX_ATTACHMENTS) {
      setFormError(`사진·영상은 한 번에 ${MAX_ATTACHMENTS}개까지 붙일 수 있어.`);
      return;
    }
    const picked: PendingAttachment[] = [];
    for (const file of files) {
      try {
        if (file.type.startsWith("image/")) {
          const converted = await photoToJpeg(file);
          picked.push({
            key: `${Date.now()}-${picked.length}-${file.name}`,
            mediaType: "image",
            dataBase64: converted.dataBase64,
            mimeType: converted.mimeType,
            previewUrl: `data:image/jpeg;base64,${converted.dataBase64}`,
          });
        } else if (file.type.startsWith("video/")) {
          if (file.size > MAX_VIDEO_BYTES) {
            setFormError("영상은 25MB 이하만 붙일 수 있어. 짧은 영상으로 해볼래?");
            continue;
          }
          const mimeType =
            file.type === "video/quicktime" || file.type === "video/webm"
              ? file.type
              : "video/mp4";
          picked.push({
            key: `${Date.now()}-${picked.length}-${file.name}`,
            mediaType: "video",
            dataBase64: await fileToBase64(file),
            mimeType,
            previewUrl: URL.createObjectURL(file),
          });
        } else {
          setFormError("사진이나 영상 파일만 붙일 수 있어.");
        }
      } catch {
        setFormError("파일을 읽지 못했어요. 다른 파일로 해볼래?");
      }
    }
    if (picked.length > 0) {
      setAttachments((prev) => [...prev, ...picked]);
    }
  };

  const removeAttachment = (key: string) => {
    setAttachments((prev) => {
      const target = prev.find((item) => item.key === key);
      if (target?.previewUrl.startsWith("blob:")) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.key !== key);
    });
  };

  const submit = () => {
    if (!text.trim() && attachments.length === 0) {
      setFormError("한마디를 적거나 사진·영상을 붙여줘.");
      return;
    }
    setNotice("");
    add.mutate();
  };

  const today = new Date(`${todaySeoul()}T00:00:00`);
  const todayLabel = new Intl.DateTimeFormat("ko-KR", {
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(today);

  const groups = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const entry of entries.data?.entries ?? []) {
      const key = entry.entryDate.slice(0, 7);
      const list = map.get(key) ?? [];
      list.push(entry);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [entries.data]);

  const activeKind = KINDS.find((k) => k.value === kind) ?? KINDS[0]!;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto w-full max-w-2xl px-4 pb-16">
        <header className="pt-8 pb-5">
          <p className="text-sm text-[var(--dim)]">{today.getFullYear()}년</p>
          <h1 className="font-serif text-4xl font-bold tracking-tight">{todayLabel}</h1>
          <p className="mt-2 text-sm text-[var(--dim)]">
            길게 쓰지 않아도 돼. 한마디 던지면 그날의 일기가 돼.
          </p>
        </header>

        <section
          aria-label="새 기록 남기기"
          className="rounded-[var(--radius)] bg-[var(--surface)] p-4 shadow-sm"
        >
          <div className="flex flex-wrap gap-2" role="group" aria-label="기록 종류">
            {KINDS.map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={kind === value}
                onClick={() => setKind(value)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                  kind === value
                    ? "bg-[var(--accent)] text-[var(--on-accent)]"
                    : "bg-[var(--surface-alt)] text-[var(--dim)]"
                }`}
              >
                <Icon size={15} aria-hidden />
                {label}
              </button>
            ))}
          </div>

          <label htmlFor="diary-note" className="sr-only">
            오늘의 한마디
          </label>
          <textarea
            id="diary-note"
            {...FIELDS.addEntry.text}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={activeKind.hint}
            rows={3}
            className="mt-3 w-full resize-none rounded-lg bg-[var(--bg)] px-3.5 py-3 font-serif text-base leading-relaxed outline-none placeholder:text-[var(--dim)] focus:ring-2 focus:ring-[var(--accent)]"
          />

          {attachments.length > 0 && (
            <div
              className={`mt-3 grid gap-2 ${attachments.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}
            >
              {attachments.map((item, index) => (
                <div key={item.key} className="relative">
                  {item.mediaType === "image" ? (
                    <img
                      src={item.previewUrl}
                      alt={`붙인 사진 ${index + 1} 미리보기`}
                      className="h-44 w-full rounded-lg object-cover"
                    />
                  ) : (
                    <video
                      src={item.previewUrl}
                      aria-label={`붙인 영상 ${index + 1} 미리보기`}
                      className="h-44 w-full rounded-lg bg-black object-cover"
                      controls
                      playsInline
                      preload="metadata"
                    />
                  )}
                  <button
                    type="button"
                    aria-label={`${item.mediaType === "image" ? "사진" : "영상"} ${index + 1} 떼기`}
                    onClick={() => removeAttachment(item.key)}
                    className="absolute top-2 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white"
                  >
                    <X size={17} aria-hidden />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/*,video/*"
              multiple
              aria-label="사진·영상 고르기"
              className="hidden"
              onChange={onPickFiles}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[var(--surface-alt)] px-3.5 py-1.5 text-sm font-medium text-[var(--text)]"
            >
              <ImagePlus size={16} aria-hidden />
              사진·영상 붙이기
              {attachments.length > 0 && (
                <span className="text-[var(--dim)]">
                  {attachments.length}/{MAX_ATTACHMENTS}
                </span>
              )}
            </button>
            <label className="inline-flex items-center gap-2 text-sm text-[var(--dim)]">
              날짜
              <input
                type="date"
                aria-label="기록 날짜"
                value={entryDate}
                max={todaySeoul()}
                onChange={(event) => setEntryDate(event.target.value || todaySeoul())}
                className="rounded-lg bg-[var(--bg)] px-2.5 py-1.5 text-sm text-[var(--text)] outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />
            </label>
            <button
              type="button"
              onClick={submit}
              disabled={add.isPending}
              className="ml-auto rounded-full bg-[var(--accent)] px-5 py-2 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-60"
            >
              {add.isPending ? "일기로 정리하는 중…" : "일기로 남기기"}
            </button>
          </div>
          {formError && (
            <p role="alert" className="mt-2.5 text-sm text-red-600 dark:text-red-400">
              {formError}
            </p>
          )}
          {notice && (
            <p role="status" className="mt-2.5 text-sm text-[var(--accent)]">
              {notice}
            </p>
          )}
        </section>

        <section aria-label="지난 기록" className="mt-8">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="종류별 보기">
              <FilterChip
                label="전체"
                active={filter === "all"}
                onClick={() => setFilter("all")}
              />
              {KINDS.map(({ value, label }) => (
                <FilterChip
                  key={value}
                  label={label}
                  active={filter === value}
                  onClick={() => setFilter(value)}
                />
              ))}
            </div>
            <label className="relative ml-auto">
              <span className="sr-only">일기 검색</span>
              <Search
                size={15}
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--dim)]"
              />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="검색"
                className="w-32 rounded-full bg-[var(--surface)] py-1.5 pr-3 pl-8 text-sm outline-none placeholder:text-[var(--dim)] focus:ring-2 focus:ring-[var(--accent)]"
              />
            </label>
          </div>

          {entries.isPending && <p className="mt-8 text-sm text-[var(--dim)]">일기를 펼치는 중…</p>}
          {entries.error && (
            <p role="alert" className="mt-8 text-sm text-red-600 dark:text-red-400">
              일기를 불러오지 못했어요. 잠시 뒤에 다시 열어줘.
            </p>
          )}
          {entries.data && entries.data.entries.length === 0 && (
            <div className="mt-10 text-center">
              <Moon size={28} aria-hidden className="mx-auto text-[var(--dim)]" />
              <p className="mt-3 font-serif text-lg">아직 비어 있는 일기장이야</p>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {filter === "all" && !query
                  ? "위에 한마디만 던지면 첫 페이지가 채워져."
                  : "이 조건에 맞는 기록이 없어."}
              </p>
            </div>
          )}

          {groups.map(([monthKey, monthEntries]) => (
            <div key={monthKey} className="mt-8">
              <h2 className="font-serif text-xl font-semibold">{monthLabel(monthKey)}</h2>
              <div className="mt-3 space-y-3">
                {monthEntries.map((entry) => (
                  <EntryCard key={entry.id} entry={entry} />
                ))}
              </div>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}

function FilterChip({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
        active
          ? "bg-[var(--text)] text-[var(--bg)]"
          : "bg-[var(--surface)] text-[var(--dim)]"
      }`}
    >
      {label}
    </button>
  );
}

function EntryCard({ entry }: { entry: Entry }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [draftTitle, setDraftTitle] = useState(entry.title);
  const [draftBody, setDraftBody] = useState(entry.diaryText);
  const [cardError, setCardError] = useState("");
  const [sharing, setSharing] = useState(false);
  const [shareNotice, setShareNotice] = useState("");
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["entries"] });
  const onError = (error: unknown) =>
    setCardError(error instanceof Error ? error.message : "처리하지 못했어요.");

  const update = useMutation({
    mutationFn: () =>
      api.updateEntry({ id: entry.id, title: draftTitle.trim(), diaryText: draftBody.trim() }),
    onSuccess: () => {
      setEditing(false);
      setCardError("");
    },
    onError,
    onSettled: invalidate,
  });
  const regenerate = useMutation({
    mutationFn: () => api.regenerateEntry({ id: entry.id }),
    onSuccess: ({ aiFailed }) =>
      setCardError(aiFailed ? "지금은 다시 정리하지 못했어. 원래 일기는 그대로 뒀어." : ""),
    onError,
    onSettled: invalidate,
  });
  const remove = useMutation({
    mutationFn: () => api.deleteEntry({ id: entry.id }),
    onError,
    onSettled: invalidate,
  });

  const postToInstagram = async (force: boolean) => {
    setSharing(true);
    setShareNotice("");
    setCardError("");
    try {
      // Send the entry's own photos/videos; with none attached, send the
      // diary card image so there is something to post.
      const media: { dataBase64: string; mimeType: string; mediaType: "image" | "video" }[] =
        [];
      if (entry.media.length > 0) {
        for (const item of entry.media) {
          const response = await fetch(item.url);
          const blob = await response.blob();
          media.push({
            dataBase64: await blobToBase64(blob),
            mimeType: blob.type || (item.mediaType === "video" ? "video/mp4" : "image/jpeg"),
            mediaType: item.mediaType,
          });
        }
      } else {
        const card = await makeDiaryCard(entry);
        media.push({
          dataBase64: await blobToBase64(card),
          mimeType: "image/png",
          mediaType: "image",
        });
      }
      const result = await api.postToInstagram({ id: entry.id, force, media });
      if (result.status === "posting") {
        setShareNotice("캡션 달아서 인스타에 올리는 중이야. 승인 카드가 뜨면 확인해줘.");
      }
      invalidate();
    } catch (error) {
      setCardError(
        error instanceof Error ? error.message : "인스타에 올리지 못했어. 다시 해볼래?",
      );
    } finally {
      setSharing(false);
    }
  };

  const { day, weekday } = formatDay(entry.entryDate);
  const KindIcon = KINDS.find((k) => k.value === entry.kind)?.Icon ?? BookOpen;

  return (
    <article className="rounded-[var(--radius)] bg-[var(--surface)] p-4 shadow-sm">
      <div className="flex items-start gap-3.5">
        <div className="w-12 shrink-0 text-center">
          <p className="font-serif text-lg leading-tight font-bold">{day}</p>
          <p className="text-xs text-[var(--dim)]">{weekday}요일</p>
        </div>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--dim)]">
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-medium text-[var(--accent)]">
              <KindIcon size={12} aria-hidden />
              {kindLabel(entry.kind)}
            </span>
            {entry.mood && <span>{entry.mood}</span>}
          </p>

          {editing ? (
            <div className="mt-2.5 space-y-2">
              <label className="sr-only" htmlFor={`title-${entry.id}`}>
                일기 제목
              </label>
              <input
                id={`title-${entry.id}`}
                {...FIELDS.updateEntry.title}
                value={draftTitle}
                onChange={(event) => setDraftTitle(event.target.value)}
                className="w-full rounded-lg bg-[var(--bg)] px-3 py-2 font-serif text-base font-semibold outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />
              <label className="sr-only" htmlFor={`body-${entry.id}`}>
                일기 본문
              </label>
              <textarea
                id={`body-${entry.id}`}
                {...FIELDS.updateEntry.diaryText}
                value={draftBody}
                onChange={(event) => setDraftBody(event.target.value)}
                rows={4}
                className="w-full resize-none rounded-lg bg-[var(--bg)] px-3 py-2 font-serif text-base leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={update.isPending || !draftTitle.trim() || !draftBody.trim()}
                  onClick={() => update.mutate()}
                  className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-semibold text-[var(--on-accent)] disabled:opacity-60"
                >
                  {update.isPending ? "저장하는 중…" : "저장"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setDraftTitle(entry.title);
                    setDraftBody(entry.diaryText);
                  }}
                  className="rounded-full bg-[var(--surface-alt)] px-4 py-1.5 text-sm font-medium"
                >
                  취소
                </button>
              </div>
            </div>
          ) : (
            <>
              <h3 className="mt-1.5 font-serif text-lg leading-snug font-semibold">{entry.title}</h3>
              <p className="mt-1.5 font-serif text-base leading-relaxed whitespace-pre-wrap">
                {entry.diaryText}
              </p>
            </>
          )}

          {entry.media.length > 0 && (
            <div
              className={`mt-3 grid gap-2 ${entry.media.length === 1 ? "grid-cols-1" : "grid-cols-2"}`}
            >
              {entry.media.map((item, index) =>
                item.mediaType === "image" ? (
                  <img
                    key={item.id}
                    src={item.url}
                    alt={`${entry.entryDate} 일기 사진 ${index + 1}`}
                    className={
                      entry.media.length === 1
                        ? "max-h-80 w-full rounded-lg object-cover"
                        : "h-44 w-full rounded-lg object-cover"
                    }
                    loading="lazy"
                  />
                ) : (
                  <video
                    key={item.id}
                    src={item.url}
                    aria-label={`${entry.entryDate} 일기 영상 ${index + 1}`}
                    className={
                      entry.media.length === 1
                        ? "max-h-80 w-full rounded-lg bg-black object-contain"
                        : "h-44 w-full rounded-lg bg-black object-cover"
                    }
                    controls
                    playsInline
                    preload="metadata"
                  />
                ),
              )}
            </div>
          )}

          {entry.rawText && (
            <div className="mt-3">
              <button
                type="button"
                aria-expanded={showRaw}
                onClick={() => setShowRaw((value) => !value)}
                className="text-xs font-medium text-[var(--dim)] underline-offset-2 hover:underline"
              >
                {showRaw ? "내가 던진 한마디 접기" : "내가 던진 한마디 보기"}
              </button>
              {showRaw && (
                <p className="mt-1.5 rounded-lg bg-[var(--bg)] px-3 py-2 text-sm whitespace-pre-wrap text-[var(--dim)]">
                  {entry.rawText}
                </p>
              )}
            </div>
          )}

          {cardError && (
            <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
              {cardError}
            </p>
          )}

          {shareNotice && (
            <p role="status" className="mt-2 text-sm text-[var(--accent)]">
              {shareNotice}
            </p>
          )}
          {entry.instagramStatus === "posting" && !shareNotice && (
            <p role="status" className="mt-2 text-sm text-[var(--accent)]">
              인스타에 올리는 중이야. 승인 카드가 뜨면 확인해줘.
            </p>
          )}
          {entry.instagramStatus === "posted" && (
            <p role="status" className="mt-2 text-sm text-[var(--accent)]">
              인스타에 올라갔어.
              {entry.instagramUrl && (
                <>
                  {" "}
                  <a
                    href={entry.instagramUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold underline underline-offset-2"
                  >
                    게시물 보기
                  </a>
                </>
              )}
            </p>
          )}
          {entry.instagramStatus === "failed" && entry.instagramError && (
            <p role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
              인스타에 올리지 못했어: {entry.instagramError}
            </p>
          )}

          {!editing && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={sharing || entry.instagramStatus === "posting"}
                onClick={() => postToInstagram(entry.instagramStatus === "posted")}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)] disabled:opacity-60"
              >
                <Instagram size={13} aria-hidden />
                {sharing
                  ? "캡션 다는 중…"
                  : entry.instagramStatus === "posting"
                    ? "올리는 중…"
                    : entry.instagramStatus === "posted"
                      ? "인스타에 다시 올리기"
                      : entry.instagramStatus === "failed"
                        ? "인스타에 다시 올리기"
                        : "인스타에 바로 올리기"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraftTitle(entry.title);
                  setDraftBody(entry.diaryText);
                  setEditing(true);
                }}
                className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[var(--dim)] hover:bg-[var(--surface-alt)]"
              >
                <Pencil size={13} aria-hidden />
                고쳐 쓰기
              </button>
              {entry.rawText && (
                <button
                  type="button"
                  disabled={regenerate.isPending}
                  onClick={() => regenerate.mutate()}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[var(--dim)] hover:bg-[var(--surface-alt)] disabled:opacity-60"
                >
                  <RefreshCw size={13} aria-hidden />
                  {regenerate.isPending ? "다시 정리하는 중…" : "다시 정리"}
                </button>
              )}
              {confirmingDelete ? (
                <>
                  <span className="text-xs text-[var(--dim)]">이 일기를 지울까?</span>
                  <button
                    type="button"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate()}
                    className="rounded-full bg-red-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-60"
                  >
                    지우기
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    className="rounded-full bg-[var(--surface-alt)] px-3 py-1 text-xs font-medium"
                  >
                    그만두기
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(true)}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-[var(--dim)] hover:bg-[var(--surface-alt)]"
                >
                  <Trash2 size={13} aria-hidden />
                  지우기
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  );
}
