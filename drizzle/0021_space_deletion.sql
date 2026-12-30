CREATE TABLE "space_deletion_links" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"space_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"made_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "deletion_canceled_by" text;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "deletion_canceled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "space_deletion_links" ADD CONSTRAINT "space_deletion_links_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_deletion_links" ADD CONSTRAINT "space_deletion_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;