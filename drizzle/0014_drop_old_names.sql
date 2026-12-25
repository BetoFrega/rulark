-- The names by which the server from before spaces found the tables of the first space. Through them, a query that forgets the space
-- would reach the first one, and could store readable text there.
DROP VIEW "public"."products", "public"."former_prefixes", "public"."product_repositories", "public"."rules", "public"."rule_versions", "public"."version_questions", "public"."rule_moves", "public"."delta_takes", "public"."status_evidence";
