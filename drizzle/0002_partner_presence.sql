CREATE TABLE `partner_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uid` text NOT NULL,
	`summary` text NOT NULL,
	`start_date` text NOT NULL,
	`start_time` text,
	`end_date` text NOT NULL,
	`end_time` text
);
--> statement-breakpoint
CREATE INDEX `partner_events_dates_idx` ON `partner_events` (`start_date`,`end_date`);--> statement-breakpoint
ALTER TABLE `day_overrides` ADD `partner_lunch` integer;--> statement-breakpoint
ALTER TABLE `day_overrides` ADD `partner_dinner` integer;