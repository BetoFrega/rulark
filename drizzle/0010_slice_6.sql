CREATE TABLE "product_repositories" (
	"product_id" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"github_id" bigint,
	"connected_by" text NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_repositories_github_id_unique" UNIQUE("github_id")
);
--> statement-breakpoint
ALTER TABLE "product_repositories" ADD CONSTRAINT "product_repositories_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Until now the server's configuration connected the repositories. Each one that sent evidence stays connected, to the
-- product whose Rules its latest evidence names, so no Rule loses its marks.
INSERT INTO "product_repositories" ("product_id", "name", "github_id", "connected_by")
SELECT DISTINCT ON ("product_id") "product_id", "repository", "repository_id", 'server configuration'
FROM (
	SELECT DISTINCT ON (e."repository_id") e."repository_id", e."repository", e."id", r."product_id"
	FROM "status_evidence" e
	CROSS JOIN LATERAL (
		SELECT jsonb_path_query(e."content", '$.pullRequests[*].implements[*].rule')
		UNION ALL SELECT jsonb_path_query(e."content", '$.versions[*].rule')
	) AS named("rule")
	JOIN "rules" r ON r."id" = named."rule"::int
	ORDER BY e."repository_id", e."id" DESC
) latest
ORDER BY "product_id", "id" DESC;
