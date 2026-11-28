CREATE TABLE `athlete_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uid` text NOT NULL,
	`summary` text NOT NULL,
	`start_date` text NOT NULL,
	`start_time` text,
	`end_date` text NOT NULL,
	`end_time` text
);
--> statement-breakpoint
CREATE INDEX `athlete_events_dates_idx` ON `athlete_events` (`start_date`,`end_date`);