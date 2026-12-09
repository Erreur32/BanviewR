CREATE TABLE `config_template_hosts` (
	`template_id` integer NOT NULL,
	`host_id` integer NOT NULL,
	FOREIGN KEY (`template_id`) REFERENCES `config_templates`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`host_id`) REFERENCES `hosts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `config_template_hosts_pair` ON `config_template_hosts` (`template_id`,`host_id`);--> statement-breakpoint
CREATE TABLE `config_templates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`dir` text NOT NULL,
	`name` text NOT NULL,
	`content` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `config_templates_file` ON `config_templates` (`dir`,`name`);