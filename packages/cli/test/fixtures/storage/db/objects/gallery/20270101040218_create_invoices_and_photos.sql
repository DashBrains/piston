CREATE TABLE `photos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`image` text NOT NULL,
	`preview_image` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
