ALTER TABLE "spaces" ADD COLUMN "deletes_at" timestamp with time zone;--> statement-breakpoint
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

