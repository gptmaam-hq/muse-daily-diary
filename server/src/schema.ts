import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const diaryEntries = sqliteTable("diary_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // Calendar day the entry belongs to, YYYY-MM-DD in Asia/Seoul.
  entryDate: text("entry_date").notNull(),
  kind: text("kind", { enum: ["diary", "music", "sleep", "exercise"] })
    .notNull()
    .default("diary"),
  // The user's own words, kept verbatim beside the AI-written diary text.
  rawText: text("raw_text").notNull().default(""),
  title: text("title").notNull(),
  diaryText: text("diary_text").notNull(),
  mood: text("mood"),
  // Legacy single-photo column; new entries store media in diary_attachments.
  photoBlobKey: text("photo_blob_key"),
  instagramStatus: text("instagram_status", {
    enum: ["none", "posting", "posted", "failed"],
  })
    .notNull()
    .default("none"),
  instagramUrl: text("instagram_url"),
  instagramError: text("instagram_error"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Photos and videos attached to an entry, in the order the user picked them.
export const diaryAttachments = sqliteTable("diary_attachments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  entryId: integer("entry_id").notNull(),
  blobKey: text("blob_key").notNull(),
  mediaType: text("media_type", { enum: ["image", "video"] }).notNull(),
  mimeType: text("mime_type").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
