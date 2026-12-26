CREATE TABLE IF NOT EXISTS ywsp_disputes (
 id text PRIMARY KEY,
 payment_id text NOT NULL UNIQUE REFERENCES ywsp_payments(id),
 merchant_id text NOT NULL,
 idempotency_key text NOT NULL,
 request_hash text NOT NULL,
 amount bigint NOT NULL CHECK(amount > 0),
 currency text NOT NULL CHECK(currency IN ('YER','SAR','USD')),
 reason_code text NOT NULL CHECK(reason_code IN ('unauthorized','duplicate','not_received','not_as_described','incorrect_amount','other')),
 description text NOT NULL CHECK(length(trim(description)) BETWEEN 10 AND 2000),
 status text NOT NULL CHECK(status IN ('open','evidence_submitted','merchant_won','customer_won_pending_chargeback','chargeback_posted')),
 response_due_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(merchant_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS ywsp_disputes_merchant_status_idx ON ywsp_disputes(merchant_id,status,created_at DESC);
CREATE TABLE IF NOT EXISTS ywsp_dispute_evidence (
 id text PRIMARY KEY,
 dispute_id text NOT NULL REFERENCES ywsp_disputes(id),
 evidence_type text NOT NULL CHECK(evidence_type IN ('transaction_receipt','delivery_proof','customer_communication','service_record','other')),
 evidence_ref text NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 3 AND 256),
 description text NOT NULL CHECK(length(trim(description)) BETWEEN 10 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ywsp_dispute_evidence_dispute_idx ON ywsp_dispute_evidence(dispute_id,created_at);
CREATE TABLE IF NOT EXISTS ywsp_dispute_transitions (
 id bigserial PRIMARY KEY,
 dispute_id text NOT NULL REFERENCES ywsp_disputes(id),
 from_status text,
 to_status text NOT NULL,
 rationale text NOT NULL CHECK(length(trim(rationale)) BETWEEN 10 AND 1000),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ywsp_chargebacks (
 id text PRIMARY KEY,
 dispute_id text NOT NULL UNIQUE REFERENCES ywsp_disputes(id),
 payment_id text NOT NULL REFERENCES ywsp_payments(id),
 merchant_id text NOT NULL,
 idempotency_key text NOT NULL,
 request_hash text NOT NULL,
 amount bigint NOT NULL CHECK(amount > 0),
 currency text NOT NULL CHECK(currency IN ('YER','SAR','USD')),
 status text NOT NULL CHECK(status IN ('posted')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(merchant_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS ywsp_chargebacks_payment_idx ON ywsp_chargebacks(payment_id,created_at);

CREATE OR REPLACE FUNCTION ywsp_reject_immutable_mutation() RETURNS trigger AS $$
BEGIN
 RAISE EXCEPTION '% is append-only; UPDATE and DELETE are prohibited', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS ywsp_ledger_entries_immutable ON ywsp_ledger_entries;
CREATE TRIGGER ywsp_ledger_entries_immutable BEFORE UPDATE OR DELETE ON ywsp_ledger_entries FOR EACH ROW EXECUTE FUNCTION ywsp_reject_immutable_mutation();
DROP TRIGGER IF EXISTS ywsp_dispute_evidence_immutable ON ywsp_dispute_evidence;
CREATE TRIGGER ywsp_dispute_evidence_immutable BEFORE UPDATE OR DELETE ON ywsp_dispute_evidence FOR EACH ROW EXECUTE FUNCTION ywsp_reject_immutable_mutation();
DROP TRIGGER IF EXISTS ywsp_dispute_transitions_immutable ON ywsp_dispute_transitions;
CREATE TRIGGER ywsp_dispute_transitions_immutable BEFORE UPDATE OR DELETE ON ywsp_dispute_transitions FOR EACH ROW EXECUTE FUNCTION ywsp_reject_immutable_mutation();
DROP TRIGGER IF EXISTS ywsp_chargebacks_immutable ON ywsp_chargebacks;
CREATE TRIGGER ywsp_chargebacks_immutable BEFORE UPDATE OR DELETE ON ywsp_chargebacks FOR EACH ROW EXECUTE FUNCTION ywsp_reject_immutable_mutation();
DROP TRIGGER IF EXISTS ywsp_refund_transitions_immutable ON ywsp_refund_transitions;
CREATE TRIGGER ywsp_refund_transitions_immutable BEFORE UPDATE OR DELETE ON ywsp_refund_transitions FOR EACH ROW EXECUTE FUNCTION ywsp_reject_immutable_mutation();
DROP TRIGGER IF EXISTS ywsp_payment_transitions_immutable ON ywsp_payment_transitions;
CREATE TRIGGER ywsp_payment_transitions_immutable BEFORE UPDATE OR DELETE ON ywsp_payment_transitions FOR EACH ROW EXECUTE FUNCTION ywsp_reject_immutable_mutation();
DROP TRIGGER IF EXISTS ywsp_webhook_events_immutable ON ywsp_webhook_events;
CREATE TRIGGER ywsp_webhook_events_immutable BEFORE UPDATE OR DELETE ON ywsp_webhook_events FOR EACH ROW EXECUTE FUNCTION ywsp_reject_immutable_mutation();
DROP TRIGGER IF EXISTS ywsp_statement_items_immutable ON ywsp_statement_items;
CREATE TRIGGER ywsp_statement_items_immutable BEFORE UPDATE OR DELETE ON ywsp_statement_items FOR EACH ROW EXECUTE FUNCTION ywsp_reject_immutable_mutation();
