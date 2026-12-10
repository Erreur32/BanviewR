CREATE TABLE `firewall_alignment` (
	`host_id` integer PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`kinds` text DEFAULT '[]' NOT NULL,
	`checked_at` integer NOT NULL,
	FOREIGN KEY (`host_id`) REFERENCES `hosts`(`id`) ON UPDATE no action ON DELETE cascade
);
