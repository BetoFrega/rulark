CREATE TABLE `cloud_agreements` (
	`github_id` text NOT NULL,
	`version` integer NOT NULL,
	`agreed_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`github_id`, `version`)
);
--> statement-breakpoint
CREATE TABLE `cloud_terms_notices` (
	`github_id` text NOT NULL,
	`version` integer NOT NULL,
	`sent_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`github_id`, `version`)
);
