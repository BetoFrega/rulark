CREATE TABLE "space_deletion_links" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"space_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"made_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "deletes_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "deletion_canceled_by" text;--> statement-breakpoint
ALTER TABLE "spaces" ADD COLUMN "deletion_canceled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "space_deletion_links" ADD CONSTRAINT "space_deletion_links_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "space_deletion_links" ADD CONSTRAINT "space_deletion_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Erases a space: its schema, and its rows in the shared tables except the prefixes of its products, which stay reserved
-- (RULARK-058). Only one whose deletion is due, so no mistake in a caller erases another.
CREATE FUNCTION "public"."rulark_erase_space"("space" integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
	PERFORM FROM public.spaces s WHERE s.id = space AND s.deletes_at <= now() FOR UPDATE;
	IF NOT FOUND THEN
		RAISE EXCEPTION 'the deletion of space % is not due', space;
	END IF;
	EXECUTE format('DROP SCHEMA %I CASCADE', 'space_' || space);
	DELETE FROM public.spaces s WHERE s.id = space;
END $$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION "public"."rulark_erase_space"(integer) FROM PUBLIC;
