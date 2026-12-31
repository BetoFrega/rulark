CREATE TABLE `space_deletion_links` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`space_id` integer NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`made_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`space_id`) REFERENCES `spaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `spaces` ADD `deletion_canceled_by` text;--> statement-breakpoint
ALTER TABLE `spaces` ADD `deletion_canceled_at` integer;