CREATE TABLE "cloud_agreements" (
	"github_id" text NOT NULL,
	"version" integer NOT NULL,
	"agreed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cloud_agreements_github_id_version_pk" PRIMARY KEY("github_id","version")
);
--> statement-breakpoint
CREATE TABLE "cloud_terms_notices" (
	"github_id" text NOT NULL,
	"version" integer NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cloud_terms_notices_github_id_version_pk" PRIMARY KEY("github_id","version")
);
