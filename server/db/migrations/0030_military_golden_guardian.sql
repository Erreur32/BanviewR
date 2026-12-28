CREATE TABLE `host_problems` (
	`host_id` integer PRIMARY KEY NOT NULL,
	`problems` text DEFAULT '[]' NOT NULL,
	`seen` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`host_id`) REFERENCES `hosts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `webhooks` ADD `on_problems` integer DEFAULT false NOT NULL;