CREATE TABLE `day_overrides` (
	`date` text PRIMARY KEY NOT NULL,
	`is_office_day` integer,
	`movement_slot` text,
	`movement_status` text DEFAULT 'pending' NOT NULL,
	`tendon_stiffness` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `meal_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`slot` text NOT NULL,
	`status` text NOT NULL,
	`recipe_id` integer,
	`snapshot` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `meal_logs_date_slot_uq` ON `meal_logs` (`date`,`slot`);--> statement-breakpoint
CREATE TABLE `notifications_sent` (
	`date` text NOT NULL,
	`type` text NOT NULL,
	`payload_hash` text,
	`sent_at` text NOT NULL,
	PRIMARY KEY(`date`, `type`)
);
--> statement-breakpoint
CREATE TABLE `recipes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`slots_json` text NOT NULL,
	`allowed_colors_json` text NOT NULL,
	`office_friendly` integer NOT NULL,
	`eaten_cold` integer NOT NULL,
	`is_sos` integer NOT NULL,
	`sos_kind` text,
	`protein_main` text NOT NULL,
	`egg_status` text NOT NULL,
	`appliance` text NOT NULL,
	`oven_temp_c` integer,
	`prep_active_min` integer NOT NULL,
	`temps_cuisson_autonome_min` integer NOT NULL,
	`extra_tasks_json` text NOT NULL,
	`batch_cooking` integer NOT NULL,
	`kids_task` text,
	`servings_famille` integer NOT NULL,
	`yield_athlete_meals` integer NOT NULL,
	`ingredients_json` text NOT NULL,
	`lego_json` text NOT NULL,
	`crudites` integer NOT NULL,
	`cooked_veg_swap` text,
	`macros_athlete_json` text NOT NULL,
	`storage_json` text,
	`reheat_steps` text,
	`steps_md` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recipes_slug_unique` ON `recipes` (`slug`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `weekly_menus` (
	`week_start_date` text PRIMARY KEY NOT NULL,
	`meals_json` text NOT NULL,
	`batch_plan_json` text,
	`shopping_list_json` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `wellness` (
	`date` text PRIMARY KEY NOT NULL,
	`hrv` real,
	`resting_hr` real,
	`synced_at` text
);
--> statement-breakpoint
CREATE TABLE `workout_overrides` (
	`workout_id` integer PRIMARY KEY NOT NULL,
	`skipped_at` text,
	`timing` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`workout_id`) REFERENCES `workouts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `workouts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` text,
	`activity_id` text,
	`date` text NOT NULL,
	`start_time` text,
	`title` text NOT NULL,
	`description` text,
	`discipline` text NOT NULL,
	`duration_min` integer NOT NULL,
	`tss_planned` real,
	`tss_actual` real,
	`kcal_active` real,
	`commute_flag` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'planned' NOT NULL,
	`synced_at` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workouts_event_id_unique` ON `workouts` (`event_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `workouts_activity_id_unique` ON `workouts` (`activity_id`);--> statement-breakpoint
CREATE INDEX `workouts_date_idx` ON `workouts` (`date`);