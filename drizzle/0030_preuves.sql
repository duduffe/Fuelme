CREATE TABLE `care_proofs` (
	`date` text PRIMARY KEY NOT NULL,
	`session` text,
	`session_title` text,
	`food` text DEFAULT '[]' NOT NULL,
	`note` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
