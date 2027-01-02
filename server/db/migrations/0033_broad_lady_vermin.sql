CREATE TABLE `alert_since` (
	`kind` text NOT NULL,
	`host_id` integer NOT NULL,
	`since` integer NOT NULL,
	`gone_at` integer,
	PRIMARY KEY(`kind`, `host_id`)
);
