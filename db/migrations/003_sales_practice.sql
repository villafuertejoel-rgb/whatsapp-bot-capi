CREATE TABLE IF NOT EXISTS aula_prime.sales_practice_state (
    name text PRIMARY KEY,
    saved_at timestamptz NOT NULL,
    document jsonb NOT NULL
);
