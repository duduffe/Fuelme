CREATE TABLE `fridge_uses` (
	`item_id` integer NOT NULL,
	`date` text NOT NULL,
	`slot` text NOT NULL,
	`quantity` real,
	PRIMARY KEY(`item_id`, `date`, `slot`),
	FOREIGN KEY (`item_id`) REFERENCES `fridge_items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `fridge_items` ADD `cart_week` text;--> statement-breakpoint
ALTER TABLE `fridge_items` ADD `cart_key` text;