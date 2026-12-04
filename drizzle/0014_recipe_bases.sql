ALTER TABLE `recipes` ADD `kind` text DEFAULT 'plat' NOT NULL;--> statement-breakpoint
ALTER TABLE `recipes` ADD `base_type` text;--> statement-breakpoint
ALTER TABLE `recipes` ADD `base_yield_g` integer;