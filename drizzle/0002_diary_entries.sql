DROP TABLE entry_details;
--> statement-breakpoint
DROP TABLE entries;
--> statement-breakpoint
CREATE TABLE diary_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'diary',
  raw_text TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  diary_text TEXT NOT NULL,
  mood TEXT,
  photo_blob_key TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
