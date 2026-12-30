CREATE TABLE "cloud_emails" (
	"github_id" text PRIMARY KEY NOT NULL,
	"confirmed" text,
	"pending" text,
	"token_hash" text,
	"sent_at" timestamp with time zone,
	"sent_since" timestamp with time zone,
	"sent_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cloud_waitlist" (
	"github_id" text PRIMARY KEY NOT NULL,
	"github_login" text NOT NULL,
	"github_email" text,
	"link_code" text NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"brought_by" text,
	"counted" boolean DEFAULT false NOT NULL,
	"let_in_at" timestamp with time zone,
	CONSTRAINT "cloud_waitlist_link_code_unique" UNIQUE("link_code")
);
--> statement-breakpoint
CREATE INDEX "cloud_waitlist_brought_by_idx" ON "cloud_waitlist" USING btree ("brought_by");