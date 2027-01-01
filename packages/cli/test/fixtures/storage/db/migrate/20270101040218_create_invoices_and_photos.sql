CREATE TABLE `invoices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`number` text NOT NULL,
	`pdf` text NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `registered_objects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`object_class` text NOT NULL,
	`uuid` text NOT NULL,
	`lookup` text NOT NULL,
	`lookup_key` text NOT NULL,
	`state` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `registered_objects_uuid_unique` ON `registered_objects` (`uuid`);
--> statement-breakpoint
CREATE UNIQUE INDEX `registered_objects_lookup_key_unique` ON `registered_objects` (`lookup_key`);
