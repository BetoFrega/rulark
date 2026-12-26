ALTER TABLE "product_repositories" DROP CONSTRAINT "product_repositories_github_id_unique";--> statement-breakpoint
-- Rows that a Worker from before product_id stored. A repository still has one product when this runs, so it says whose they are.
UPDATE "status_evidence" SET "product_id" = "product_repositories"."product_id" FROM "product_repositories" WHERE "status_evidence"."product_id" IS NULL AND "product_repositories"."github_id" = "status_evidence"."repository_id";
