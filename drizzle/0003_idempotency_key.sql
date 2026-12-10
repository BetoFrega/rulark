ALTER TABLE "rules" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "rules" ADD CONSTRAINT "rules_idempotency_key_unique" UNIQUE("idempotency_key");