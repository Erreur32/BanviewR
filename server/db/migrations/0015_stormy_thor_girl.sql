ALTER TABLE `blocklists` ADD `direction` text DEFAULT 'in' NOT NULL;--> statement-breakpoint
ALTER TABLE `blocklists` ADD `entries6` integer DEFAULT 0 NOT NULL;