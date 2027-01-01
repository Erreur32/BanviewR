CREATE TABLE `ip_note_tags` (
	`entry` text NOT NULL,
	`tag_id` integer NOT NULL,
	FOREIGN KEY (`entry`) REFERENCES `ip_notes`(`entry`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `ip_tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ip_note_tags_pair` ON `ip_note_tags` (`entry`,`tag_id`);--> statement-breakpoint
CREATE TABLE `ip_notes` (
	`entry` text PRIMARY KEY NOT NULL,
	`comment` text DEFAULT '' NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ip_tags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ip_tags_name_nocase` ON `ip_tags` (lower("name"));