CREATE TABLE `body_measurements` (
	`date` text PRIMARY KEY NOT NULL,
	`weight_kg` real,
	`waist_cm` real,
	`hips_cm` real,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
