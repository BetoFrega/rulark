CREATE TABLE `product_members` (
	`user_id` text NOT NULL,
	`product_id` integer NOT NULL,
	PRIMARY KEY(`user_id`, `product_id`),
	FOREIGN KEY (`user_id`) REFERENCES `space_members`(`user_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `product_roles` (
	`user_id` text NOT NULL,
	`product_id` integer NOT NULL,
	`role` text NOT NULL,
	`given_by` text NOT NULL,
	`given_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`user_id`, `product_id`, `role`),
	FOREIGN KEY (`user_id`,`product_id`) REFERENCES `product_members`(`user_id`,`product_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "product_roles_role" CHECK("product_roles"."role" in ('writes', 'approves', 'builds', 'administers'))
);
--> statement-breakpoint
CREATE TABLE `space_invites` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`token_hash` text NOT NULL,
	`roles` text NOT NULL,
	`product_ids` text,
	`email` text,
	`invited_by` text NOT NULL,
	`made_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`closed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `space_invites_token_hash_unique` ON `space_invites` (`token_hash`);--> statement-breakpoint
CREATE TABLE `space_members` (
	`user_id` text PRIMARY KEY NOT NULL,
	`whole` integer DEFAULT true NOT NULL,
	`joined_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `space_roles` (
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`given_by` text,
	`given_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`user_id`, `role`),
	FOREIGN KEY (`user_id`) REFERENCES `space_members`(`user_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "space_roles_role" CHECK("space_roles"."role" in ('writes', 'approves', 'builds', 'administers'))
);
