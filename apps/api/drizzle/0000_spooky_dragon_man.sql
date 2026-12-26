CREATE TABLE "merchant_provider_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"external_account_ref" varchar(160),
	"status" varchar(24) DEFAULT 'pending' NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"supports_redirect" boolean DEFAULT false NOT NULL,
	"supports_direct_api" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merchant_routing_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"routing_mode" varchar(24) DEFAULT 'hybrid' NOT NULL,
	"priority" varchar(24) DEFAULT 'success' NOT NULL,
	"fallback_enabled" boolean DEFAULT false NOT NULL,
	"preferred_provider_account_id" uuid,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchant_routing_policies_merchant_id_unique" UNIQUE("merchant_id")
);
--> statement-breakpoint
CREATE TABLE "merchants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(160) NOT NULL,
	"status" varchar(24) DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment_providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(48) NOT NULL,
	"display_name" varchar(120) NOT NULL,
	"interaction_mode" varchar(24) NOT NULL,
	"status" varchar(24) DEFAULT 'inactive' NOT NULL,
	"capabilities" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_health_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_account_id" uuid NOT NULL,
	"window_started_at" timestamp with time zone NOT NULL,
	"window_seconds" integer NOT NULL,
	"total_attempts" integer DEFAULT 0 NOT NULL,
	"successful_attempts" integer DEFAULT 0 NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"timed_out_attempts" integer DEFAULT 0 NOT NULL,
	"average_latency_ms" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "routing_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"merchant_id" uuid NOT NULL,
	"payment_intent_id" uuid,
	"requested_provider_account_id" uuid,
	"selected_provider_account_id" uuid,
	"outcome" varchar(24) NOT NULL,
	"reason_code" varchar(64) NOT NULL,
	"policy_version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "merchant_provider_accounts" ADD CONSTRAINT "merchant_provider_accounts_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_provider_accounts" ADD CONSTRAINT "merchant_provider_accounts_provider_id_payment_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."payment_providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_routing_policies" ADD CONSTRAINT "merchant_routing_policies_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_routing_policies" ADD CONSTRAINT "merchant_routing_policies_preferred_provider_account_id_merchant_provider_accounts_id_fk" FOREIGN KEY ("preferred_provider_account_id") REFERENCES "public"."merchant_provider_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_health_metrics" ADD CONSTRAINT "provider_health_metrics_provider_account_id_merchant_provider_accounts_id_fk" FOREIGN KEY ("provider_account_id") REFERENCES "public"."merchant_provider_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_decisions" ADD CONSTRAINT "routing_decisions_merchant_id_merchants_id_fk" FOREIGN KEY ("merchant_id") REFERENCES "public"."merchants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_decisions" ADD CONSTRAINT "routing_decisions_requested_provider_account_id_merchant_provider_accounts_id_fk" FOREIGN KEY ("requested_provider_account_id") REFERENCES "public"."merchant_provider_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routing_decisions" ADD CONSTRAINT "routing_decisions_selected_provider_account_id_merchant_provider_accounts_id_fk" FOREIGN KEY ("selected_provider_account_id") REFERENCES "public"."merchant_provider_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "merchant_provider_accounts_merchant_status_idx" ON "merchant_provider_accounts" USING btree ("merchant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "merchant_provider_accounts_merchant_provider_uq" ON "merchant_provider_accounts" USING btree ("merchant_id","provider_id");--> statement-breakpoint
CREATE INDEX "merchants_status_idx" ON "merchants" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_providers_code_uq" ON "payment_providers" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_health_metrics_window_uq" ON "provider_health_metrics" USING btree ("provider_account_id","window_started_at","window_seconds");--> statement-breakpoint
CREATE INDEX "routing_decisions_merchant_created_idx" ON "routing_decisions" USING btree ("merchant_id","created_at");--> statement-breakpoint
CREATE INDEX "routing_decisions_intent_idx" ON "routing_decisions" USING btree ("payment_intent_id");