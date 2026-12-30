CREATE TABLE "product_members" (
	"space_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"product_id" integer NOT NULL,
	CONSTRAINT "product_members_space_id_user_id_product_id_pk" PRIMARY KEY("space_id","user_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "product_roles" (
	"space_id" integer NOT NULL,
	"user_id" text NOT NULL,
	"product_id" integer NOT NULL,
	"role" text NOT NULL,
	"given_by" text NOT NULL,
	"given_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_roles_space_id_user_id_product_id_role_pk" PRIMARY KEY("space_id","user_id","product_id","role"),
	CONSTRAINT "product_roles_role" CHECK ("product_roles"."role" in ('writes', 'approves', 'builds', 'administers'))
);
--> statement-breakpoint
ALTER TABLE "space_invites" ADD COLUMN "product_ids" integer[];--> statement-breakpoint
ALTER TABLE "space_members" ADD COLUMN "whole" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "product_members" ADD CONSTRAINT "product_members_member_fk" FOREIGN KEY ("space_id","user_id") REFERENCES "public"."space_members"("space_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_roles" ADD CONSTRAINT "product_roles_member_fk" FOREIGN KEY ("space_id","user_id","product_id") REFERENCES "public"."product_members"("space_id","user_id","product_id") ON DELETE cascade ON UPDATE no action;