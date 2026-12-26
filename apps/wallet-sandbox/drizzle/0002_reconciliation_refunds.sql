CREATE TABLE IF NOT EXISTS ywsp_statement_batches (
 id text PRIMARY KEY, merchant_id text NOT NULL, wallet_id text NOT NULL REFERENCES ywsp_wallets(id),
 source_ref text NOT NULL, fingerprint text NOT NULL, row_count integer NOT NULL CHECK(row_count BETWEEN 1 AND 5000),
 matched_count integer NOT NULL DEFAULT 0, exception_count integer NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(merchant_id,wallet_id,source_ref), UNIQUE(merchant_id,wallet_id,fingerprint)
);
CREATE TABLE IF NOT EXISTS ywsp_statement_items (
 id bigserial PRIMARY KEY, batch_id text NOT NULL REFERENCES ywsp_statement_batches(id),
 external_transaction_ref text NOT NULL, amount bigint NOT NULL CHECK(amount > 0), currency text NOT NULL CHECK(currency IN ('YER','SAR','USD')),
 direction text NOT NULL CHECK(direction IN ('debit','credit')), provider_status text NOT NULL CHECK(provider_status IN ('succeeded','failed','pending','unknown','reversed')),
 occurred_at timestamptz NOT NULL, match_status text NOT NULL CHECK(match_status IN ('matched','unmatched','amount_mismatch','currency_mismatch','direction_mismatch','status_mismatch','duplicate')),
 payment_id text REFERENCES ywsp_payments(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ywsp_statement_items_batch_idx ON ywsp_statement_items(batch_id,id);
CREATE TABLE IF NOT EXISTS ywsp_refunds (
 id text PRIMARY KEY, payment_id text NOT NULL REFERENCES ywsp_payments(id), merchant_id text NOT NULL,
 idempotency_key text NOT NULL, request_hash text NOT NULL, amount bigint NOT NULL CHECK(amount > 0),
 currency text NOT NULL CHECK(currency IN ('YER','SAR','USD')), status text NOT NULL CHECK(status IN ('succeeded')),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 10 AND 500), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(merchant_id,idempotency_key)
);
CREATE INDEX IF NOT EXISTS ywsp_refunds_payment_idx ON ywsp_refunds(payment_id,created_at);
CREATE TABLE IF NOT EXISTS ywsp_refund_transitions (
 id bigserial PRIMARY KEY, refund_id text NOT NULL REFERENCES ywsp_refunds(id), from_status text,
 to_status text NOT NULL, rationale text NOT NULL CHECK(length(trim(rationale)) >= 10), created_at timestamptz NOT NULL DEFAULT now()
);
