CREATE TABLE `approval_withdrawals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version_id` integer NOT NULL,
	`withdrawn_by` text NOT NULL,
	`withdrawn_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`reason` text NOT NULL,
	`outcome` text,
	`outcome_at` integer,
	`outcome_by` text,
	`outcome_via` text,
	`outcome_reason` text,
	FOREIGN KEY (`version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "approval_withdrawals_outcome_known" CHECK("approval_withdrawals"."outcome" in ('approved', 'withdrawn', 'replaced', 'newer_waiting')),
	CONSTRAINT "approval_withdrawals_outcome_dated" CHECK(("approval_withdrawals"."outcome" is null) = ("approval_withdrawals"."outcome_at" is null))
);
--> statement-breakpoint
CREATE INDEX `approval_withdrawals_version` ON `approval_withdrawals` (`version_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `approval_withdrawals_one_waiting` ON `approval_withdrawals` (`version_id`) WHERE outcome is null;--> statement-breakpoint
CREATE TABLE `delta_takes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`rule_id` integer NOT NULL,
	`from_version` integer,
	`to_version` integer NOT NULL,
	`taken_by` text NOT NULL,
	`taken_via` text,
	`taken_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`released_by` text,
	`released_via` text,
	`released_at` integer,
	`release_reason` text,
	`pull_request` text,
	`pull_request_by` text,
	`pull_request_via` text,
	FOREIGN KEY (`rule_id`) REFERENCES `rules`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "delta_takes_release_complete" CHECK(("delta_takes"."released_at" is not null) + ("delta_takes"."released_by" is not null) + ("delta_takes"."release_reason" is not null) in (0, 3))
);
--> statement-breakpoint
CREATE INDEX `delta_takes_rule` ON `delta_takes` (`rule_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `delta_takes_one_holder` ON `delta_takes` (`rule_id`,`to_version`) WHERE released_at is null;--> statement-breakpoint
CREATE TABLE `former_prefixes` (
	`prefix` text PRIMARY KEY NOT NULL,
	`product_id` integer NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `product_repositories` (
	`product_id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`github_id` integer,
	`connected_by` text NOT NULL,
	`connected_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`prefix` text NOT NULL,
	`restricted` integer DEFAULT false NOT NULL,
	`withdraw_until` text DEFAULT 'merged' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	CONSTRAINT "products_name_not_blank" CHECK(trim("products"."name") <> ''),
	CONSTRAINT "products_prefix_letters" CHECK(length("products"."prefix") between 2 and 10 and "products"."prefix" not glob '*[^A-Z]*'),
	CONSTRAINT "products_withdraw_until_known" CHECK("products"."withdraw_until" in ('taken', 'merged', 'always'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_prefix_unique` ON `products` (`prefix`);--> statement-breakpoint
CREATE TABLE `rule_moves` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`rule_id` integer NOT NULL,
	`to` text NOT NULL,
	`reason` text NOT NULL,
	`moved_by` text NOT NULL,
	`moved_via` text,
	`moved_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`rule_id`) REFERENCES `rules`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `rule_moves_rule` ON `rule_moves` (`rule_id`);--> statement-breakpoint
CREATE TABLE `rule_versions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`rule_id` integer NOT NULL,
	`number` integer NOT NULL,
	`sentence` text NOT NULL,
	`examples` text DEFAULT '[]' NOT NULL,
	`reason` text,
	`created_by` text,
	`created_via` text,
	`approved_at` integer,
	`approved_by` text,
	`change_reason` text,
	`withdrawn_at` integer,
	`withdrawn_by` text,
	`withdrawn_reason` text,
	`withdrawn_via` text,
	`replaced_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`rule_id`) REFERENCES `rules`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "rule_versions_sentence_not_blank" CHECK(trim("rule_versions"."sentence") <> ''),
	CONSTRAINT "rule_versions_approval_complete" CHECK(("rule_versions"."approved_at" is null) = ("rule_versions"."approved_by" is null)),
	CONSTRAINT "rule_versions_one_outcome" CHECK(("rule_versions"."approved_at" is not null) + ("rule_versions"."withdrawn_at" is not null) + ("rule_versions"."replaced_at" is not null) <= 1),
	CONSTRAINT "rule_versions_withdrawal_complete" CHECK(("rule_versions"."withdrawn_at" is not null) + ("rule_versions"."withdrawn_by" is not null) + ("rule_versions"."withdrawn_reason" is not null) in (0, 3))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rule_versions_rule_number` ON `rule_versions` (`rule_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `rule_versions_one_pending` ON `rule_versions` (`rule_id`) WHERE approved_at is null and withdrawn_at is null and replaced_at is null;--> statement-breakpoint
CREATE TABLE `rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`number` integer NOT NULL,
	`area` text NOT NULL,
	`priority` text DEFAULT 'normal' NOT NULL,
	`idempotency_key` text,
	`priority_by` text,
	`priority_via` text,
	`refinement_by` text,
	`refinement_via` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "rules_priority_known" CHECK("rules"."priority" in ('high', 'normal', 'low'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rules_idempotency_key_unique` ON `rules` (`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `rules_product_number` ON `rules` (`product_id`,`number`);--> statement-breakpoint
CREATE TABLE `status_evidence` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer,
	`repository_id` integer NOT NULL,
	`repository` text NOT NULL,
	`run_id` integer NOT NULL,
	`kind` text NOT NULL,
	`sequence` integer NOT NULL,
	`content` text NOT NULL,
	`received_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `status_evidence_latest` ON `status_evidence` (`repository_id`,`kind`,`sequence`,`id`);--> statement-breakpoint
CREATE TABLE `version_questions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`version_id` integer NOT NULL,
	`reason` text NOT NULL,
	`asked_by` text NOT NULL,
	`asked_via` text,
	`asked_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`answer` text,
	`answered_by` text,
	`answered_via` text,
	`answered_at` integer,
	FOREIGN KEY (`version_id`) REFERENCES `rule_versions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "version_questions_answer_complete" CHECK(("version_questions"."answer" is not null) + ("version_questions"."answered_by" is not null) + ("version_questions"."answered_at" is not null) in (0, 3))
);
--> statement-breakpoint
CREATE INDEX `version_questions_version` ON `version_questions` (`version_id`);