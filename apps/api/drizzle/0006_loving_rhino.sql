ALTER TABLE "webhook_endpoints" ALTER COLUMN "secret_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "secret_ciphertext" text;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "secret_iv" varchar(32);--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "secret_tag" varchar(32);