CREATE TABLE `blocklist_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`blocklist_id` integer NOT NULL,
	`entry` text NOT NULL,
	`comment` text,
	`added_by` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`expires_at` integer,
	FOREIGN KEY (`blocklist_id`) REFERENCES `blocklists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `blocklist_entries_entry` ON `blocklist_entries` (`blocklist_id`,`entry`);--> statement-breakpoint
CREATE INDEX `blocklist_entries_expires` ON `blocklist_entries` (`expires_at`);--> statement-breakpoint
ALTER TABLE `blocklists` ADD `kind` text DEFAULT 'url' NOT NULL;