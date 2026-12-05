ALTER TABLE `webhooks` ADD `jails` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `webhooks` ADD `active_from` integer;--> statement-breakpoint
ALTER TABLE `webhooks` ADD `active_to` integer;--> statement-breakpoint
ALTER TABLE `webhooks` ADD `timezone` text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE `webhooks` ADD `secret` text;