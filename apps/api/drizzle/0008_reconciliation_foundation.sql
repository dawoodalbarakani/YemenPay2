CREATE TABLE reconciliation_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES merchants(id),
  provider_account_id uuid NOT NULL REFERENCES merchant_provider_accounts(id),
  source varchar(24) NOT NULL,
  external_batch_ref varchar(200),
  currency varchar(3) NOT NULL,
  status varchar(24) NOT NULL DEFAULT 'imported',
  row_count integer NOT NULL DEFAULT 0,
  matched_count integer NOT NULL DEFAULT 0,
  unmatched_count integer NOT NULL DEFAULT 0,
  exception_count integer NOT NULL DEFAULT 0,
  imported_by varchar(160) NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT reconciliation_batches_counts_nonnegative_chk CHECK (row_count >= 0 AND matched_count >= 0 AND unmatched_count >= 0 AND exception_count >= 0),
  CONSTRAINT reconciliation_batches_source_chk CHECK (source IN ('provider_api', 'csv', 'manual')),
  CONSTRAINT reconciliation_batches_status_chk CHECK (status IN ('imported', 'reviewing', 'completed', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX reconciliation_batches_merchant_created_idx ON reconciliation_batches(merchant_id, created_at);
--> statement-breakpoint
CREATE INDEX reconciliation_batches_account_status_idx ON reconciliation_batches(provider_account_id, status);
--> statement-breakpoint
CREATE UNIQUE INDEX reconciliation_batches_external_ref_uq ON reconciliation_batches(provider_account_id, external_batch_ref) WHERE external_batch_ref IS NOT NULL;
--> statement-breakpoint
CREATE TABLE reconciliation_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES reconciliation_batches(id),
  external_transaction_ref varchar(200) NOT NULL,
  payment_attempt_id uuid REFERENCES payment_attempts(id),
  payment_intent_id uuid REFERENCES payment_intents(id),
  amount bigint NOT NULL,
  currency varchar(3) NOT NULL,
  direction varchar(16) NOT NULL,
  provider_status varchar(40) NOT NULL,
  outcome varchar(24) NOT NULL DEFAULT 'unmatched',
  occurred_at timestamptz NOT NULL,
  row_fingerprint varchar(64) NOT NULL,
  source_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reconciliation_items_amount_positive_chk CHECK (amount > 0),
  CONSTRAINT reconciliation_items_direction_chk CHECK (direction IN ('credit', 'debit')),
  CONSTRAINT reconciliation_items_outcome_chk CHECK (outcome IN ('matched', 'unmatched', 'amount_mismatch', 'status_mismatch', 'duplicate'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX reconciliation_items_batch_fingerprint_uq ON reconciliation_items(batch_id, row_fingerprint);
--> statement-breakpoint
CREATE INDEX reconciliation_items_batch_outcome_idx ON reconciliation_items(batch_id, outcome);
--> statement-breakpoint
CREATE INDEX reconciliation_items_external_ref_idx ON reconciliation_items(external_transaction_ref);
--> statement-breakpoint
CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid REFERENCES merchants(id),
  actor_type varchar(24) NOT NULL,
  actor_id varchar(160) NOT NULL,
  action varchar(120) NOT NULL,
  target_type varchar(80) NOT NULL,
  target_id varchar(160) NOT NULL,
  request_id varchar(160),
  ip_address varchar(64),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT audit_logs_actor_type_chk CHECK (actor_type IN ('operator', 'system', 'merchant'))
);
--> statement-breakpoint
CREATE INDEX audit_logs_merchant_created_idx ON audit_logs(merchant_id, created_at);
--> statement-breakpoint
CREATE INDEX audit_logs_target_idx ON audit_logs(target_type, target_id, created_at);
--> statement-breakpoint
CREATE INDEX audit_logs_actor_idx ON audit_logs(actor_type, actor_id, created_at);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_logs_immutable BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();
