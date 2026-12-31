CREATE TABLE "agent_uses" (
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"day" text NOT NULL,
	"requested" boolean NOT NULL,
	CONSTRAINT "agent_uses_user_id_client_id_pk" PRIMARY KEY("user_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "authorized_clients" (
	"client_id" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_uses" ADD CONSTRAINT "agent_uses_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_uses" ADD CONSTRAINT "agent_uses_client_id_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "authorized_clients" ADD CONSTRAINT "authorized_clients_client_id_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Permissions given before this count their 90 days from now. Who authorized a registration that no permission names any
-- more is not known, so every registration that exists is kept.
INSERT INTO "agent_uses" ("user_id", "client_id", "day", "requested") SELECT DISTINCT "user_id", "client_id", CURRENT_DATE, false FROM "oauth_consents" WHERE "user_id" IS NOT NULL;--> statement-breakpoint
INSERT INTO "authorized_clients" ("client_id") SELECT "client_id" FROM "oauth_clients";
