CREATE TABLE "space_repositories" (
	"space_id" integer NOT NULL,
	"product_id" integer NOT NULL,
	"name" text NOT NULL,
	"github_id" bigint,
	CONSTRAINT "space_repositories_space_id_product_id_pk" PRIMARY KEY("space_id","product_id")
);
--> statement-breakpoint
ALTER TABLE "space_repositories" ADD CONSTRAINT "space_repositories_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "space_repositories_name" ON "space_repositories" USING btree ("name");--> statement-breakpoint
CREATE INDEX "space_repositories_github_id" ON "space_repositories" USING btree ("github_id");--> statement-breakpoint
-- A repository is connected in one space alone (RULARK-053), where several products can have it. Each space reports its
-- connections here through a trigger, which runs as its owner because a space does not reach the shared tables.
CREATE FUNCTION "public"."rulark_claim_repository"() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	own integer := substring(TG_TABLE_SCHEMA FROM '^space_(\d+)$')::integer;
BEGIN
	IF TG_OP = 'DELETE' THEN
		DELETE FROM public.space_repositories r WHERE r.space_id = own AND r.product_id = OLD.product_id;
		RETURN NULL;
	END IF;
	-- Every run of a CI saves its connection again, mostly with nothing new, and then there is nothing to wait for.
	IF EXISTS (SELECT FROM public.space_repositories r WHERE r.space_id = own AND r.product_id = NEW.product_id AND r.name = lower(NEW.name) AND r.github_id IS NOT DISTINCT FROM NEW.github_id) THEN
		RETURN NULL;
	END IF;
	-- Two spaces that connect the same repository at once take turns, so the second one sees the first.
	PERFORM pg_advisory_xact_lock(hashtext('rulark repositories'));
	-- A run of the CI proves GitHub's id, which then says which repository it is: a space that only typed the name does not stand
	-- in its way, also for the other products of the space that proved it. A name alone stays taken until its space disconnects it
	-- or sends from the repository again, even when GitHub has renamed that repository meanwhile (RULARK-142).
	IF EXISTS (SELECT FROM public.space_repositories r WHERE r.space_id <> own AND CASE WHEN NEW.github_id IS NULL THEN r.name = lower(NEW.name) AND NOT EXISTS (SELECT FROM public.space_repositories o WHERE o.space_id = own AND o.name = r.name AND o.github_id IS NOT NULL) ELSE r.github_id = NEW.github_id END) THEN
		RAISE EXCEPTION 'the repository % is connected in another space', NEW.name USING ERRCODE = 'unique_violation', CONSTRAINT = 'space_repositories_one_space';
	END IF;
	INSERT INTO public.space_repositories (space_id, product_id, name, github_id) VALUES (own, NEW.product_id, lower(NEW.name), NEW.github_id)
		ON CONFLICT (space_id, product_id) DO UPDATE SET name = excluded.name, github_id = excluded.github_id;
	RETURN NULL;
END $$;
