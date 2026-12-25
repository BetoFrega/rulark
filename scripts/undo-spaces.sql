-- Undoes drizzle/0012_roles.sql and drizzle/0011_spaces.sql while the first space is the only one and no later migration ran.
-- Going back to an earlier server does not need it: publish that server and keep the database. The server from before roles
-- ignores them, and the one from before spaces works through the views in public. The roles are still there when the current
-- server returns. This script deletes them with the spaces, so it refuses once a migration would not give the same ones again.
-- To remove the spaces, first publish the server from before them, because the current one fails without spaces. Then run
-- psql --single-transaction --set ON_ERROR_STOP=1 --file scripts/undo-spaces.sql. The role rulark_space stays,
-- because another database on the server can use it. Delete this file with the views in public.
DO $$ BEGIN
	IF (SELECT array_agg(id) FROM public.spaces) IS DISTINCT FROM ARRAY[1] THEN RAISE EXCEPTION 'There is more than the first space.'; END IF;
	IF (SELECT migrations FROM public.spaces) <> 1 THEN RAISE EXCEPTION 'The first space has later migrations.'; END IF;
	IF (SELECT max(created_at) FROM drizzle.__drizzle_migrations) <> 1798142956231 THEN RAISE EXCEPTION 'The last migration is not 0012_roles.'; END IF;
	-- The migrations make every account a member with the four roles, given by nobody.
	IF EXISTS (SELECT FROM public.users u WHERE (SELECT count(*) FROM public.space_roles r WHERE r.user_id = u.id AND r.given_by IS NULL) <> 4) THEN
		RAISE EXCEPTION 'The members or their roles changed after the migration, and undoing it would lose that.';
	END IF;
END $$;
DROP TRIGGER products_reserve_prefix ON space_1.products;
DO $$
DECLARE
	tbl name;
BEGIN
	FOREACH tbl IN ARRAY ARRAY['products', 'former_prefixes', 'product_repositories', 'rules', 'rule_versions', 'version_questions', 'rule_moves', 'delta_takes', 'status_evidence'] LOOP
		EXECUTE format('DROP VIEW public.%I', tbl);
		EXECUTE format('DROP POLICY own_space ON space_1.%I', tbl);
		EXECUTE format('ALTER TABLE space_1.%I DISABLE ROW LEVEL SECURITY', tbl);
		EXECUTE format('ALTER TABLE space_1.%I SET SCHEMA public', tbl);
	END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM rulark_space;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM rulark_space;
ALTER FUNCTION space_1.rulark_forbid_changing_settled_version() SET SCHEMA public;
DROP SCHEMA space_1;
DROP FUNCTION public.rulark_create_space(text, text), public.rulark_migrate_space(integer), public.rulark_reserve_prefix();
DROP TABLE public.space_roles, public.space_members, public.space_prefixes, public.space_migrations, public.spaces;
DELETE FROM drizzle.__drizzle_migrations WHERE created_at >= 1798137964684;
