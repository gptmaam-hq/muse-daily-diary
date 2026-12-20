// Host-side helper for Instagram posting: writes the entry's media to real
// files under ~/workspace/instagram-diary/ so the user's agent can hand them
// to instagram-cli (which only accepts file paths under ~/workspace).
//
// Every item is normalized to 1080x1350 (4:5) first: Instagram rejects
// aspect ratios outside 9:16..1.91:1, and a carousel needs every item at
// the same size. The original is fit inside the frame over a blurred copy
// of itself, so nothing is cropped away.

import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { definePrivilegedContracts, definePrivilegedHandlers, z } from "@hatch/space-sdk";

const execFileAsync = promisify(execFile);

export const privileged = definePrivilegedContracts({
  writeInstagramMedia: {
    request: z.object({
      entryId: z.number().int().positive(),
      stamp: z.number().int().positive(),
      media: z
        .array(
          z.object({
            dataBase64: z.string().min(1),
            mimeType: z.string(),
            mediaType: z.enum(["image", "video"]),
          }),
        )
        .min(1)
        .max(10),
    }),
    response: z.object({
      files: z.array(
        z.object({
          path: z.string(),
          mediaType: z.enum(["image", "video"]),
          coverPath: z.string().nullable(),
        }),
      ),
    }),
    timeoutMs: 300_000,
  },
});

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

const FIT_4_5 =
  "[0:v]scale=1080:1350:force_original_aspect_ratio=increase,crop=1080:1350,gblur=sigma=40[bg];" +
  "[0:v]scale=1080:1350:force_original_aspect_ratio=decrease[fg];" +
  "[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1";

async function normalize(
  inputPath: string,
  outputPath: string,
  mediaType: "image" | "video",
): Promise<boolean> {
  try {
    if (mediaType === "image") {
      await execFileAsync("ffmpeg", [
        "-y",
        "-i",
        inputPath,
        "-filter_complex",
        FIT_4_5,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        outputPath,
      ]);
    } else {
      await execFileAsync("ffmpeg", [
        "-y",
        "-i",
        inputPath,
        "-filter_complex",
        `${FIT_4_5},format=yuv420p`,
        "-c:v",
        "libx264",
        "-crf",
        "18",
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        outputPath,
      ]);
    }
    return true;
  } catch {
    return false;
  }
}

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  async writeInstagramMedia(args) {
    const dir = join(
      homedir(),
      "workspace",
      "instagram-diary",
      `entry-${args.entryId}-${args.stamp}`,
    );
    await mkdir(dir, { recursive: true });
    const files = [];
    for (const [index, item] of args.media.entries()) {
      const base = String(index + 1).padStart(2, "0");
      const ext = EXT[item.mimeType] ?? "bin";
      const rawPath = join(dir, `${base}-raw.${ext}`);
      await writeFile(rawPath, Buffer.from(item.dataBase64, "base64"));

      const outExt = item.mediaType === "video" ? "mp4" : "jpg";
      const normalizedPath = join(dir, `${base}.${outExt}`);
      const ok = await normalize(rawPath, normalizedPath, item.mediaType);
      const path = ok ? normalizedPath : rawPath;

      let coverPath: string | null = null;
      if (item.mediaType === "video") {
        // instagram-cli requires a cover image for every video.
        const candidate = join(dir, `${base}-cover.jpg`);
        try {
          await execFileAsync("ffmpeg", [
            "-y",
            "-ss",
            "0.5",
            "-i",
            path,
            "-frames:v",
            "1",
            candidate,
          ]);
          coverPath = candidate;
        } catch {
          coverPath = null;
        }
      }
      files.push({ path, mediaType: item.mediaType, coverPath });
    }
    return { files };
  },
});
