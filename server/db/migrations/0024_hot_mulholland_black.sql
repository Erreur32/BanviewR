CREATE TABLE `jail_health` (
	`host_id` integer PRIMARY KEY NOT NULL,
	`issues` text DEFAULT '[]' NOT NULL,
	`checked_at` integer NOT NULL,
	FOREIGN KEY (`host_id`) REFERENCES `hosts`(`id`) ON UPDATE no action ON DELETE cascade
);
