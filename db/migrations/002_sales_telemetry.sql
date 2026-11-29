CREATE TABLE IF NOT EXISTS aula_prime.sales_telemetry (
    id text PRIMARY KEY,
    event_at timestamptz NOT NULL,
    event jsonb NOT NULL
);

CREATE INDEX IF NOT EXISTS sales_telemetry_event_at_idx
    ON aula_prime.sales_telemetry (event_at);
