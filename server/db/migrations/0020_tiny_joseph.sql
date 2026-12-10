CREATE TABLE `config_template_groups` (
	`template_id` integer NOT NULL,
	`group_id` integer NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `config_templates`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `host_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `config_template_groups_pair` ON `config_template_groups` (`template_id`,`group_id`);--> statement-breakpoint
CREATE TABLE `host_group_members` (
	`group_id` integer NOT NULL,
	`host_id` integer NOT NULL,
	FOREIGN KEY (`group_id`) REFERENCES `host_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`host_id`) REFERENCES `hosts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `host_group_members_pair` ON `host_group_members` (`group_id`,`host_id`);--> statement-breakpoint
CREATE TABLE `host_groups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `host_groups_name` ON `host_groups` (`name`);