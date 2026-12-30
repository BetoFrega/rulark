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
-- Once a run of its CI has reached a space, a repository connects in that space alone, where several products can have it
-- (RULARK-053). A typed name proves nothing, so it keeps nobody out, and the run removes it from the other spaces
-- (RULARK-143). Each space reports its connections here through a trigger, which runs as its owner because a space reaches
-- neither the shared tables nor another space. A github_id here says the space has proven the repository.
CREATE FUNCTION "public"."rulark_claim_repository"() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	own integer := substring(TG_TABLE_SCHEMA FROM '^space_(\d+)$')::integer;
	typed record;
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
	-- Only a proven repository stands in the way: by its name for a space that types it, by GitHub's id for a run of the CI.
	IF EXISTS (SELECT FROM public.space_repositories r WHERE r.space_id <> own AND r.github_id IS NOT NULL AND CASE WHEN NEW.github_id IS NULL THEN r.name = lower(NEW.name) ELSE r.github_id = NEW.github_id END) THEN
		RAISE EXCEPTION 'the repository % is connected in another space', NEW.name USING ERRCODE = 'unique_violation', CONSTRAINT = 'space_repositories_one_space';
	END IF;
	-- Another product of a space that proved the name keeps the proof, so it holds when the first product disconnects.
	INSERT INTO public.space_repositories (space_id, product_id, name, github_id) VALUES (own, NEW.product_id, lower(NEW.name), coalesce(NEW.github_id, (SELECT o.github_id FROM public.space_repositories o WHERE o.space_id = own AND o.name = lower(NEW.name) AND o.github_id IS NOT NULL LIMIT 1)))
		ON CONFLICT (space_id, product_id) DO UPDATE SET name = excluded.name, github_id = excluded.github_id;
	IF NEW.github_id IS NOT NULL THEN
		UPDATE public.space_repositories r SET github_id = NEW.github_id WHERE r.space_id = own AND r.name = lower(NEW.name) AND r.github_id IS NULL;
		-- Deleting fires this trigger in that space, which removes its row here.
		-- A write of that space that waits for the lock above already holds its row, so the two deadlock; Postgres then fails that
		-- write, and a retry succeeds.
		FOR typed IN SELECT r.space_id, r.product_id FROM public.space_repositories r WHERE r.space_id <> own AND r.github_id IS NULL AND r.name = lower(NEW.name) LOOP
			RAISE LOG 'repository connection removed from product % of space %, proven by space %', typed.product_id, typed.space_id, own;
			EXECUTE format('DELETE FROM %I.product_repositories WHERE product_id = $1', 'space_' || typed.space_id) USING typed.product_id;
		END LOOP;
	END IF;
	RETURN NULL;
END $$;
