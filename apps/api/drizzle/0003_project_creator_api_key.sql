ALTER TABLE "projects" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "created_by_api_key_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_created_by_api_key_fk" FOREIGN KEY ("tenant_id","created_by_api_key_id") REFERENCES "public"."api_keys"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_one_creator" CHECK (num_nonnulls(created_by, created_by_api_key_id) = 1);