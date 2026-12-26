CREATE TABLE IF NOT EXISTS ywsp_wallets (
 id text PRIMARY KEY, merchant_id text NOT NULL, currency text NOT NULL CHECK(currency IN ('YER','SAR','USD')),
 available_balance bigint NOT NULL CHECK(available_balance >= 0), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,merchant_id,currency)
);
CREATE TABLE IF NOT EXISTS ywsp_payments (
 id text PRIMARY KEY, merchant_id text NOT NULL, wallet_id text NOT NULL REFERENCES ywsp_wallets(id),
 client_reference text NOT NULL, amount bigint NOT NULL CHECK(amount > 0), currency text NOT NULL CHECK(currency IN ('YER','SAR','USD')),
 status text NOT NULL CHECK(status IN ('pending','succeeded','failed','unknown','cancelled','reversed')),
 description text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(merchant_id,client_reference)
);
CREATE TABLE IF NOT EXISTS ywsp_idempotency (
 merchant_id text NOT NULL, idempotency_key text NOT NULL, request_hash text NOT NULL,
 payment_id text NOT NULL REFERENCES ywsp_payments(id), created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(merchant_id,idempotency_key)
);
CREATE TABLE IF NOT EXISTS ywsp_ledger_entries (
 id bigserial PRIMARY KEY, payment_id text NOT NULL REFERENCES ywsp_payments(id),
 wallet_id text NOT NULL REFERENCES ywsp_wallets(id), entry_type text NOT NULL CHECK(entry_type IN ('debit','credit')),
 account_code text NOT NULL CHECK(account_code IN ('wallet_available','sandbox_provider_clearing')),
 amount bigint NOT NULL CHECK(amount > 0), currency text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ywsp_ledger_entries ADD COLUMN IF NOT EXISTS account_code text NOT NULL DEFAULT 'wallet_available' CHECK(account_code IN ('wallet_available','sandbox_provider_clearing'));
CREATE TABLE IF NOT EXISTS ywsp_simulations (
 merchant_id text PRIMARY KEY, scenario text NOT NULL, processing_delay_ms integer NOT NULL DEFAULT 0 CHECK(processing_delay_ms BETWEEN 0 AND 60000),
 webhook_delay_ms integer NOT NULL DEFAULT 0 CHECK(webhook_delay_ms BETWEEN 0 AND 60000),
 webhook_delivery text NOT NULL DEFAULT 'once' CHECK(webhook_delivery IN ('once','twice','none')), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ywsp_webhook_events (
 event_id text PRIMARY KEY, payment_id text NOT NULL REFERENCES ywsp_payments(id), event_type text NOT NULL,
 payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ywsp_payments_merchant_created_idx ON ywsp_payments(merchant_id,created_at DESC);
CREATE TABLE IF NOT EXISTS ywsp_webhook_deliveries (
 id bigserial PRIMARY KEY,
 event_id text NOT NULL REFERENCES ywsp_webhook_events(event_id),
 delivery_index integer NOT NULL DEFAULT 1 CHECK(delivery_index > 0),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','delivered','dead')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts >= 0),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 lease_until timestamptz,
 last_http_status integer,
 last_error text,
 delivered_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(event_id,delivery_index)
);
CREATE INDEX IF NOT EXISTS ywsp_webhook_delivery_ready_idx
 ON ywsp_webhook_deliveries(next_attempt_at,created_at)
 WHERE status IN ('pending','processing');
CREATE INDEX IF NOT EXISTS ywsp_webhook_delivery_event_idx
 ON ywsp_webhook_deliveries(event_id,delivery_index);

CREATE TABLE IF NOT EXISTS ywsp_webhook_admin_actions (
 id bigserial PRIMARY KEY,
 delivery_id bigint NOT NULL REFERENCES ywsp_webhook_deliveries(id),
 action text NOT NULL CHECK(action IN ('replay')),
 rationale text NOT NULL CHECK(length(trim(rationale)) >= 10),
 created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE ywsp_webhook_events ADD COLUMN IF NOT EXISTS event_sequence integer NOT NULL DEFAULT 1 CHECK(event_sequence > 0);
CREATE TABLE IF NOT EXISTS ywsp_payment_transitions (
 id bigserial PRIMARY KEY,
 payment_id text NOT NULL REFERENCES ywsp_payments(id),
 from_status text NOT NULL,
 to_status text NOT NULL,
 rationale text NOT NULL CHECK(length(trim(rationale)) >= 10),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ywsp_webhook_event_payment_sequence_idx
 ON ywsp_webhook_events(payment_id,event_sequence);

CREATE UNIQUE INDEX IF NOT EXISTS ywsp_webhook_event_payment_sequence_uq
 ON ywsp_webhook_events(payment_id,event_sequence);
