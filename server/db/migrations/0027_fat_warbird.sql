CREATE TABLE `cloudflare_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`target_id` integer NOT NULL,
	`entry` text NOT NULL,
	`sources` text NOT NULL,
	`ends_at` integer,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`target_id`) REFERENCES `cloudflare_targets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cloudflare_entries_entry` ON `cloudflare_entries` (`target_id`,`entry`);--> statement-breakpoint
CREATE TABLE `cloudflare_targets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`method` text NOT NULL,
	`scope` text NOT NULL,
	`scope_id` text NOT NULL,
	`token` text NOT NULL,
	`list_name` text NOT NULL,
	`list_id` text,
	`tag` text NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`sources` text DEFAULT '[]' NOT NULL,
	`state` text DEFAULT 'never' NOT NULL,
	`skipped` integer DEFAULT 0 NOT NULL,
	`held` integer DEFAULT 0 NOT NULL,
	`silent_hosts` text DEFAULT '[]' NOT NULL,
	`last_sync_at` integer,
	`checked_at` integer,
	`last_error` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
