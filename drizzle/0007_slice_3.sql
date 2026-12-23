CREATE TABLE "status_evidence" (
	"id" serial PRIMARY KEY NOT NULL,
	"repository_id" bigint NOT NULL,
	"repository" text NOT NULL,
	"run_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"sequence" bigint NOT NULL,
	"content" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "delta_takes" ADD COLUMN "pull_request" text;--> statement-breakpoint
CREATE INDEX "status_evidence_latest" ON "status_evidence" USING btree ("repository_id","kind","sequence","id");