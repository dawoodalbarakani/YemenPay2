CREATE UNIQUE INDEX IF NOT EXISTS "merchant_provider_accounts_id_merchant_uq" ON "merchant_provider_accounts" USING btree ("id","merchant_id");
--> statement-breakpoint
ALTER TABLE "merchant_routing_policies" DROP CONSTRAINT IF EXISTS "merchant_routing_policies_preferred_provider_account_id_merchant_provider_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "routing_decisions" DROP CONSTRAINT IF EXISTS "routing_decisions_requested_provider_account_id_merchant_provider_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "routing_decisions" DROP CONSTRAINT IF EXISTS "routing_decisions_selected_provider_account_id_merchant_provider_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "merchant_routing_policies" ADD CONSTRAINT "merchant_routing_policies_preferred_account_owner_fk" FOREIGN KEY ("preferred_provider_account_id","merchant_id") REFERENCES "public"."merchant_provider_accounts"("id","merchant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_decisions" ADD CONSTRAINT "routing_decisions_requested_account_owner_fk" FOREIGN KEY ("requested_provider_account_id","merchant_id") REFERENCES "public"."merchant_provider_accounts"("id","merchant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_decisions" ADD CONSTRAINT "routing_decisions_selected_account_owner_fk" FOREIGN KEY ("selected_provider_account_id","merchant_id") REFERENCES "public"."merchant_provider_accounts"("id","merchant_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "merchant_provider_accounts_id_merchant_uq" ON "merchant_provider_accounts" USING btree ("id","merchant_id");