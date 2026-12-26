CREATE TRIGGER "claim_repository" BEFORE INSERT OR UPDATE OR DELETE ON "product_repositories" FOR EACH ROW EXECUTE FUNCTION "public"."rulark_claim_repository"();--> statement-breakpoint
-- Reports the connections the space already had.
UPDATE "product_repositories" SET "name" = "name";
