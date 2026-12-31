ALTER TABLE `products` ADD `check_passes_older_versions` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `products` ADD `check_fails_without_rule` integer DEFAULT false NOT NULL;