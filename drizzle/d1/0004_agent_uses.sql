CREATE TABLE `agent_uses` (
	`user_id` text NOT NULL,
	`client_id` text NOT NULL,
	`day` text NOT NULL,
	`requested` integer NOT NULL,
	PRIMARY KEY(`user_id`, `client_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`client_id`) REFERENCES `oauth_clients`(`client_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `authorized_clients` (
	`client_id` text PRIMARY KEY NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `oauth_clients`(`client_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- Permissions given before this count their 90 days from now. Who authorized a registration that no permission names any
-- more is not known, so every registration that exists is kept.
INSERT INTO "agent_uses" ("user_id", "client_id", "day", "requested") SELECT DISTINCT "user_id", "client_id", date('now'), false FROM "oauth_consents" WHERE "user_id" IS NOT NULL;--> statement-breakpoint
INSERT INTO "authorized_clients" ("client_id") SELECT "client_id" FROM "oauth_clients";
