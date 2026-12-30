CREATE TABLE "agent_spaces" (
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"space_id" integer NOT NULL,
	CONSTRAINT "agent_spaces_user_id_client_id_space_id_pk" PRIMARY KEY("user_id","client_id","space_id")
);
--> statement-breakpoint
ALTER TABLE "agent_spaces" ADD CONSTRAINT "agent_spaces_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_spaces" ADD CONSTRAINT "agent_spaces_client_id_oauth_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_spaces" ADD CONSTRAINT "agent_spaces_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;