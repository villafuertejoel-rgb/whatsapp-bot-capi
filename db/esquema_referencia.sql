-- Esquema de referencia para Neon Postgres. Úsalo en una base de prueba.
-- En el repositorio real, mapea al esquema vigente y aplica cambios como migraciones.
BEGIN;

CREATE SCHEMA aula_prime_ref;

CREATE TABLE aula_prime_ref.agent_config (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    enabled boolean NOT NULL DEFAULT true,
    mode text NOT NULL DEFAULT 'always'
        CHECK (mode IN ('always', 'scheduled', 'keywords', 'paused')),
    pause_on_confirmed_operator_send boolean NOT NULL DEFAULT true,
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0)
);

CREATE TABLE aula_prime_ref.contacts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    phone_hmac bytea NOT NULL UNIQUE,
    phone_ciphertext bytea NOT NULL,
    last_four text NOT NULL CHECK (last_four ~ '^[0-9]{4}$'),
    marketing_opt_out_at timestamptz,
    manually_excluded_at timestamptz
);

CREATE TABLE aula_prime_ref.threads (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    contact_id bigint NOT NULL REFERENCES aula_prime_ref.contacts,
    connector text NOT NULL,
    remote_account text NOT NULL,
    remote_thread text NOT NULL,
    mode text NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'manual')),
    support_open boolean NOT NULL DEFAULT false,
    last_customer_at timestamptz,
    UNIQUE (connector, remote_account, remote_thread)
);

CREATE TABLE aula_prime_ref.agent_control_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    thread_id bigint REFERENCES aula_prime_ref.threads,
    actor_ref text NOT NULL,
    previous_state jsonb NOT NULL,
    new_state jsonb NOT NULL,
    reason text NOT NULL CHECK (length(reason) > 0),
    changed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE aula_prime_ref.messages (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    thread_id bigint NOT NULL REFERENCES aula_prime_ref.threads,
    connector text NOT NULL,
    remote_account text NOT NULL,
    remote_message_id text NOT NULL,
    source text NOT NULL CHECK (source IN ('customer', 'agent', 'operator', 'external_bot', 'unknown')),
    event_at timestamptz NOT NULL,
    body_ciphertext bytea,
    attachment_ref text,
    UNIQUE (connector, remote_account, remote_message_id)
);

CREATE INDEX messages_thread_event_idx ON aula_prime_ref.messages (thread_id, event_at DESC);

CREATE TABLE aula_prime_ref.orders (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    contact_id bigint NOT NULL REFERENCES aula_prime_ref.contacts,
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

CREATE INDEX orders_paid_at_idx ON aula_prime_ref.orders (paid_at) WHERE paid_at IS NOT NULL;
CREATE INDEX orders_contact_sku_idx ON aula_prime_ref.orders (contact_id, sku, created_at DESC);

CREATE TABLE aula_prime_ref.payment_checks (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id bigint NOT NULL REFERENCES aula_prime_ref.orders,
    receipt_message_id bigint UNIQUE REFERENCES aula_prime_ref.messages,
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

CREATE UNIQUE INDEX payment_check_unique_settlement
    ON aula_prime_ref.payment_checks (rail, receiver_ref, operation_hmac)
    WHERE settled_at IS NOT NULL;

CREATE UNIQUE INDEX payment_check_single_order
    ON aula_prime_ref.payment_checks (order_id)
    WHERE settled_at IS NOT NULL;

CREATE FUNCTION aula_prime_ref.validate_order_transition() RETURNS trigger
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
        FROM aula_prime_ref.payment_checks p
        WHERE p.order_id = NEW.id AND p.settled_at IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'Registra primero una verificación de abono vinculada'
            USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER validate_order_transition
    BEFORE INSERT OR UPDATE ON aula_prime_ref.orders
    FOR EACH ROW EXECUTE FUNCTION aula_prime_ref.validate_order_transition();

-- Procedimiento de aplicación: bloquear la orden, cotejar importe/destino y comprobar
-- fecha y operación en el registro receptor. Registrar verificación, pagar y encolar
-- entrega dentro de la misma transacción. Datos de OCR viven separados de la verificación.
-- El rol de OCR solo envía propuestas. Solo conciliación autorizada puede liquidar.
-- El reverso del ejemplo es total. Mapea devoluciones parciales al ledger existente.

CREATE TABLE aula_prime_ref.map_offers (
    book_order_id bigint PRIMARY KEY REFERENCES aula_prime_ref.orders,
    schedule_at timestamptz NOT NULL,
    first_send_accepted_at timestamptz,
    expires_at timestamptz,
    closed_reason text,
    CHECK ((first_send_accepted_at IS NULL) = (expires_at IS NULL)),
    CHECK (expires_at IS NULL OR expires_at = first_send_accepted_at + interval '5 hours')
);

CREATE TABLE aula_prime_ref.outbox (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    idempotency_key text NOT NULL UNIQUE,
    thread_id bigint NOT NULL REFERENCES aula_prime_ref.threads,
    order_id bigint REFERENCES aula_prime_ref.orders,
    intent text NOT NULL,
    asset_id text,
    run_at timestamptz NOT NULL,
    state text NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'leased', 'accepted', 'retry', 'uncertain', 'cancelled')),
    leased_until timestamptz,
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    provider_message_id text
);

CREATE INDEX outbox_ready_idx ON aula_prime_ref.outbox (run_at)
    WHERE state IN ('pending', 'retry');

CREATE TABLE aula_prime_ref.intent_observations (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    thread_id bigint NOT NULL REFERENCES aula_prime_ref.threads,
    evidence_message_id bigint NOT NULL REFERENCES aula_prime_ref.messages,
    sku text NOT NULL CHECK (sku IN ('CAPI_LIBRO', 'CAPI_MAPAS')),
    label text NOT NULL,
    evidence_redacted text NOT NULL,
    classifier_version text NOT NULL,
    observed_at timestamptz NOT NULL,
    UNIQUE (thread_id, evidence_message_id, sku, classifier_version)
);

-- La aplicación valida que la evidencia pertenezca al hilo y provenga del cliente.
-- Catálogo, estados de pedidos y exclusiones prevalecen sobre etiquetas de clasificación.

CREATE TABLE aula_prime_ref.knowledge_sources (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sku text NOT NULL CHECK (sku IN ('CAPI_LIBRO', 'CAPI_MAPAS', 'CAPI_TARJETAS')),
    edition text NOT NULL,
    sha256 text NOT NULL CHECK (length(sha256) = 64),
    storage_key text NOT NULL,
    is_active boolean NOT NULL DEFAULT false,
    UNIQUE (sku, edition, sha256)
);

CREATE UNIQUE INDEX current_edition_per_sku ON aula_prime_ref.knowledge_sources (sku)
    WHERE is_active;

CREATE TABLE aula_prime_ref.knowledge_fragments (
    source_id bigint NOT NULL REFERENCES aula_prime_ref.knowledge_sources,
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

CREATE INDEX knowledge_search_idx ON aula_prime_ref.knowledge_fragments USING GIN (searchable);

CREATE TABLE aula_prime_ref.learning_cases (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_fingerprint bytea NOT NULL,
    case_version integer NOT NULL CHECK (case_version > 0),
    case_data_redacted jsonb NOT NULL,
    outcome text,
    state text NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending', 'approved', 'rejected', 'archived')),
    reviewed_at timestamptz,
    reviewed_by text,
    UNIQUE (source_fingerprint, case_version),
    CHECK (state <> 'approved' OR (reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL))
);

CREATE TABLE aula_prime_ref.practice_daily_budget (
    local_day date PRIMARY KEY,
    reserved_usd_micros bigint NOT NULL DEFAULT 0 CHECK (reserved_usd_micros >= 0),
    spent_usd_micros bigint NOT NULL DEFAULT 0 CHECK (spent_usd_micros >= 0),
    calls_allocated integer NOT NULL DEFAULT 0 CHECK (calls_allocated >= 0),
    cases_allocated integer NOT NULL DEFAULT 0 CHECK (cases_allocated >= 0)
);

-- Reserva por fecha America/Lima bajo bloqueo de fila antes de invocar Gemini.
-- Gastos, candidatos, fuentes, aprobaciones y métricas se exponen en la vista de práctica.
-- Ejecuta jobs de práctica con credenciales sin acceso a órdenes ni a envíos reales.

CREATE VIEW aula_prime_ref.financial_events AS
SELECT id AS order_id, contact_id, sku, paid_at AS event_at,
       'payment' AS event_kind, amount_centimos AS centimos
FROM aula_prime_ref.orders
WHERE paid_at IS NOT NULL
UNION ALL
SELECT id, contact_id, sku, full_reversal_at,
       'full_reversal', -amount_centimos
FROM aula_prime_ref.orders
WHERE full_reversal_at IS NOT NULL;

-- Panel y Ventas y Pagos leen la misma consulta y el mismo rango de instantes.
-- Cuenta pagos por kind y compradores con COUNT(DISTINCT contact_id) condicionado.
-- Agrupa por (event_at AT TIME ZONE 'America/Lima')::date para el día del cliente.
-- El estado comercial del Embudo se deriva por SKU, sin sumar complementos al libro.

COMMIT;
