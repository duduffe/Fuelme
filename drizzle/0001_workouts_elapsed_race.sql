ALTER TABLE `workouts` ADD `elapsed_min` integer;--> statement-breakpoint
ALTER TABLE `workouts` ADD `is_race` integer DEFAULT false NOT NULL;