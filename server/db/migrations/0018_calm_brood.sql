ALTER TABLE `agents` ADD `auto_update` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `agents` ADD `auto_update_allowed` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `agents` ADD `update_checked_at` integer;--> statement-breakpoint
ALTER TABLE `agents` ADD `updated_at` integer;--> statement-breakpoint
ALTER TABLE `agents` ADD `updated_to` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `update_error` text;