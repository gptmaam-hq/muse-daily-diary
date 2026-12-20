ALTER TABLE diary_entries ADD COLUMN instagram_status TEXT NOT NULL DEFAULT 'none';
--> statement-breakpoint
ALTER TABLE diary_entries ADD COLUMN instagram_url TEXT;
--> statement-breakpoint
ALTER TABLE diary_entries ADD COLUMN instagram_error TEXT;
