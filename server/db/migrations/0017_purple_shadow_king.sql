ALTER TABLE `agents` ADD `runtime` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `config_access` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `blocklists_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `agents` ADD `logs_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `agents` ADD `revoked_at` integer;