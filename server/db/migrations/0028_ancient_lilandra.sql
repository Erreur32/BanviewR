CREATE TABLE `allow_names` (
	`entry` text PRIMARY KEY NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`mine` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `agents` ADD `last_ip` text;