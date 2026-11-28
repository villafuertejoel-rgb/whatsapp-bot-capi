-- Migración 001 · Aula Prime (Neon Postgres)
-- Mapeada desde esquema_referencia.sql al repositorio real de whatsapp-bot.
-- Idempotente y reversible mediante esquema dedicado `aula_prime`.

BEGIN;

CREATE SCHEMA IF NOT EXISTS aula_prime;

CREATE TABLE IF NOT EXISTS aula_prime.schema_migrations (
    version text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS aula_prime.agent_config (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    enabled boolean NOT NULL DEFAULT true,
    mode text NOT NULL DEFAULT 'always'
        CHECK (mode IN ('always', 'scheduled', 'keywords', 'paused')),
    pause_on_confirmed_operator_send boolean NOT NULL DEFAULT true,
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    config_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS aula_prime.contacts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    phone_hmac bytea NOT NULL UNIQUE,
    phone_ciphertext bytea NOT NULL,
    display_name_ciphertext bytea,
    last_four text NOT NULL CHECK (last_four ~ '^[0-9]{4}$'),
    marketing_opt_out_at timestamptz,
    manually_excluded_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS aula_prime.threads (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    contact_id bigint NOT NULL REFERENCES aula_prime.contacts,
    connector text NOT NULL,
    remote_account text NOT NULL,
    remote_thread text NOT NULL,
    mode text NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'manual')),
    support_open boolean NOT NULL DEFAULT false,
    support_reason text,
    origin text NOT NULL DEFAULT 'directo',
    ab_variant text CHECK (ab_variant IS NULL OR ab_variant IN ('A', 'B')),
    last_customer_at timestamptz,
    crm_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (connector, remote_account, remote_thread)
);

CREATE TABLE IF NOT EXISTS aula_prime.agent_control_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    thread_id bigint REFERENCES aula_prime.threads,
    thread_ref text,
    actor_ref text NOT NULL,
    previous_state jsonb NOT NULL,
    new_state jsonb NOT NULL,
    reason text NOT NULL CHECK (length(reason) > 0),
    changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_control_audit_changed_idx
    ON aula_prime.agent_control_audit (changed_at DESC);

CREATE TABLE IF NOT EXISTS aula_prime.messages (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    thread_id bigint NOT NULL REFERENCES aula_prime.threads,
    connector text NOT NULL,
    remote_account text NOT NULL,
    remote_message_id text NOT NULL,
    source text NOT NULL CHECK (source IN ('customer', 'agent', 'operator', 'external_bot', 'unknown')),
    event_at timestamptz NOT NULL,
    body_ciphertext bytea,
    attachment_ref text,
    UNIQUE (connector, remote_account, remote_message_id)
);

CREATE INDEX IF NOT EXISTS messages_thread_event_idx
    ON aula_prime.messages (thread_id, event_at DESC);

CREATE TABLE IF NOT EXISTS aula_prime.orders (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    contact_id bigint NOT NULL REFERENCES aula_prime.contacts,
    order_ref text NOT NULL UNIQUE,
    sku text NOT NULL CHECK (sku IN ('CAPI_LIBRO', 'CAPI_MAPAS')),
    catalog_version text NOT NULL,
    amount_centimos integer NOT NULL CHECK (amount_centimos > 0),
    currency text NOT NULL DEFAULT 'PEN' CHECK (currency = 'PEN'),
    status text NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'in_review', 'paid', 'reversed')),
    paid_at timestamptz,
    validated_by text,
    full_reversal_at timestamptz,
    delivery_accepted_at timestamptz,
    delivered_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((status IN ('paid', 'reversed')) = (paid_at IS NOT NULL)),
    CHECK ((paid_at IS NULL) = (validated_by IS NULL)),
    CHECK ((status = 'reversed') = (full_reversal_at IS NOT NULL)),
    CHECK (full_reversal_at IS NULL OR full_reversal_at >= paid_at),
    CHECK (delivery_accepted_at IS NULL OR (paid_at IS NOT NULL AND delivery_accepted_at >= paid_at)),
    CHECK (delivered_at IS NULL OR (delivery_accepted_at IS NOT NULL AND delivered_at >= delivery_accepted_at))
);

CREATE INDEX IF NOT EXISTS orders_paid_at_idx
    ON aula_prime.orders (paid_at) WHERE paid_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_contact_sku_idx
    ON aula_prime.orders (contact_id, sku, created_at DESC);

CREATE TABLE IF NOT EXISTS aula_prime.payment_checks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id bigint NOT NULL REFERENCES aula_prime.orders,
    receipt_message_id bigint UNIQUE REFERENCES aula_prime.messages,
    rail text NOT NULL,
    receiver_ref text NOT NULL,
    operation_hmac bytea,
    settled_at timestamptz,
    authorized_checker text,
    extracted_fields jsonb,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    CHECK (
        settled_at IS NULL OR (authorized_checker IS NOT NULL AND operation_hmac IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS payment_check_unique_settlement
    ON aula_prime.payment_checks (rail, receiver_ref, operation_hmac)
    WHERE settled_at IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS payment_check_single_order
    ON aula_prime.payment_checks (order_id)
    WHERE settled_at IS NOT NULL;

CREATE OR REPLACE FUNCTION aula_prime.validate_order_transition() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.status = 'reversed' AND NEW.status <> 'reversed' THEN
            RAISE EXCEPTION 'El reverso es terminal en este modelo'
                USING ERRCODE = '23514';
        END IF;
        IF OLD.paid_at IS NOT NULL AND (
            NEW.status NOT IN ('paid', 'reversed') OR
            (NEW.paid_at, NEW.validated_by, NEW.amount_centimos, NEW.currency, NEW.sku, NEW.contact_id)
                IS DISTINCT FROM
            (OLD.paid_at, OLD.validated_by, OLD.amount_centimos, OLD.currency, OLD.sku, OLD.contact_id)
        ) THEN
            RAISE EXCEPTION 'Una orden pagada conserva sus datos verificados'
                USING ERRCODE = '23514';
        END IF;
    END IF;
    IF NEW.status IN ('paid', 'reversed') AND NOT EXISTS (
        SELECT 1
        FROM aula_prime.payment_checks p
        WHERE p.order_id = NEW.id AND p.settled_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Registra primero una verificación de abono vinculada'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_order_transition ON aula_prime.orders;
CREATE TRIGGER validate_order_transition
    BEFORE INSERT OR UPDATE ON aula_prime.orders
    FOR EACH ROW EXECUTE FUNCTION aula_prime.validate_order_transition();

CREATE TABLE IF NOT EXISTS aula_prime.map_offers (
    book_order_id bigint PRIMARY KEY REFERENCES aula_prime.orders,
    schedule_at timestamptz NOT NULL,
    first_send_accepted_at timestamptz,
    expires_at timestamptz,
    closed_reason text,
    CHECK ((first_send_accepted_at IS NULL) = (expires_at IS NULL)),
    CHECK (expires_at IS NULL OR expires_at = first_send_accepted_at + interval '5 hours')
);

CREATE TABLE IF NOT EXISTS aula_prime.outbox (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    idempotency_key text NOT NULL UNIQUE,
    thread_id bigint NOT NULL REFERENCES aula_prime.threads,
    order_id bigint REFERENCES aula_prime.orders,
    intent text NOT NULL,
    asset_id text,
    run_at timestamptz NOT NULL,
    state text NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'leased', 'accepted', 'retry', 'uncertain', 'cancelled')),
    leased_until timestamptz,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    provider_message_id text
);

CREATE INDEX IF NOT EXISTS outbox_ready_idx
    ON aula_prime.outbox (run_at)
    WHERE state IN ('pending', 'retry');

CREATE TABLE IF NOT EXISTS aula_prime.intent_observations (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    thread_id bigint NOT NULL REFERENCES aula_prime.threads,
    evidence_message_id bigint NOT NULL REFERENCES aula_prime.messages,
    sku text NOT NULL CHECK (sku IN ('CAPI_LIBRO', 'CAPI_MAPAS')),
    label text NOT NULL,
    evidence_redacted text NOT NULL,
    classifier_version text NOT NULL,
    observed_at timestamptz NOT NULL,
    UNIQUE (thread_id, evidence_message_id, sku, classifier_version)
);

CREATE TABLE IF NOT EXISTS aula_prime.knowledge_sources (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku text NOT NULL CHECK (sku IN ('CAPI_LIBRO', 'CAPI_MAPAS', 'CAPI_TARJETAS')),
    edition text NOT NULL,
    sha256 text NOT NULL CHECK (length(sha256) = 64),
    storage_key text NOT NULL,
    is_active boolean NOT NULL DEFAULT false,
    UNIQUE (sku, edition, sha256)
);

CREATE UNIQUE INDEX IF NOT EXISTS current_edition_per_sku
    ON aula_prime.knowledge_sources (sku)
    WHERE is_active;

CREATE TABLE IF NOT EXISTS aula_prime.knowledge_fragments (
    source_id bigint NOT NULL REFERENCES aula_prime.knowledge_sources,
    page integer NOT NULL CHECK (page > 0),
    part integer NOT NULL DEFAULT 1 CHECK (part > 0),
    method text NOT NULL CHECK (method IN ('capa_texto', 'ocr', 'revision_humana')),
    access_scope text NOT NULL CHECK (access_scope IN ('internal', 'approved_preview')),
    content text NOT NULL,
    searchable tsvector GENERATED ALWAYS AS (
        to_tsvector('spanish'::regconfig, content)
    ) STORED,
    PRIMARY KEY (source_id, page, part)
);

CREATE INDEX IF NOT EXISTS knowledge_search_idx
    ON aula_prime.knowledge_fragments USING GIN (searchable);

CREATE TABLE IF NOT EXISTS aula_prime.learning_cases (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_fingerprint bytea NOT NULL,
    case_version integer NOT NULL CHECK (case_version > 0),
    case_data_redacted jsonb NOT NULL,
    outcome text,
    state text NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'approved', 'rejected', 'archived')),
    reviewed_at timestamptz,
    reviewed_by text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (source_fingerprint, case_version),
    CHECK (state <> 'approved' OR (reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS aula_prime.practice_daily_budget (
    local_day date PRIMARY KEY,
    reserved_usd_micros bigint NOT NULL DEFAULT 0 CHECK (reserved_usd_micros >= 0),
    spent_usd_micros bigint NOT NULL DEFAULT 0 CHECK (spent_usd_micros >= 0),
    calls_allocated integer NOT NULL DEFAULT 0 CHECK (calls_allocated >= 0),
    cases_allocated integer NOT NULL DEFAULT 0 CHECK (cases_allocated >= 0)
);

CREATE TABLE IF NOT EXISTS aula_prime.video_ab_exposures (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    contact_hmac bytea NOT NULL UNIQUE,
    variant text NOT NULL CHECK (variant IN ('A', 'B')),
    origin text NOT NULL DEFAULT 'directo',
    clip_delivered boolean NOT NULL DEFAULT false,
    skip_reason text,
    exposed_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE VIEW aula_prime.financial_events AS
SELECT id AS order_id, contact_id, sku, paid_at AS event_at,
       'payment' AS event_kind, amount_centimos AS centimos
FROM aula_prime.orders
WHERE paid_at IS NOT NULL
UNION ALL
SELECT id, contact_id, sku, full_reversal_at,
       'full_reversal', -amount_centimos
FROM aula_prime.orders
WHERE full_reversal_at IS NOT NULL;

INSERT INTO aula_prime.schema_migrations (version)
VALUES ('001_aula_prime_neon')
ON CONFLICT (version) DO NOTHING;

COMMIT;
