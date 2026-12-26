CREATE TABLE operators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operators_status_chk CHECK (status IN ('active', 'suspended'))
);
--> statement-breakpoint
CREATE TABLE operator_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES operators(id),
  name varchar(120) NOT NULL,
  key_prefix varchar(24) NOT NULL,
  key_hash varchar(64) NOT NULL,
  scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
  status varchar(16) NOT NULL DEFAULT 'active',
  last_used_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT operator_api_keys_status_chk CHECK (status IN ('active', 'revoked'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX operator_api_keys_hash_uq ON operator_api_keys(key_hash);
--> statement-breakpoint
CREATE INDEX operator_api_keys_operator_status_idx ON operator_api_keys(operator_id, status);
--> statement-breakpoint
CREATE TABLE reconciliation_item_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES reconciliation_items(id),
  operator_id uuid NOT NULL REFERENCES operators(id),
  decision varchar(32) NOT NULL,
  rationale varchar(2000) NOT NULL,
  evidence_ref varchar(500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reconciliation_item_reviews_decision_chk CHECK (decision IN ('accept_match', 'flag_exception', 'request_evidence'))
);
--> statement-breakpoint
CREATE INDEX reconciliation_item_reviews_item_created_idx ON reconciliation_item_reviews(item_id, created_at);
--> statement-breakpoint
CREATE TABLE operator_case_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES operators(id),
  merchant_id uuid NOT NULL REFERENCES merchants(id),
  payment_attempt_id uuid NOT NULL REFERENCES payment_attempts(id),
  note varchar(2000) NOT NULL,
  evidence_ref varchar(500),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX operator_case_notes_attempt_created_idx ON operator_case_notes(payment_attempt_id, created_at);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION prevent_operator_record_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Operator review records are append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER reconciliation_item_reviews_immutable BEFORE UPDATE OR DELETE ON reconciliation_item_reviews FOR EACH ROW EXECUTE FUNCTION prevent_operator_record_mutation();
--> statement-breakpoint
CREATE TRIGGER operator_case_notes_immutable BEFORE UPDATE OR DELETE ON operator_case_notes FOR EACH ROW EXECUTE FUNCTION prevent_operator_record_mutation();
