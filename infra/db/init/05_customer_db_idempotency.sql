-- customer_db - Idempotency-Key store of the Customer Repository (C.4)
-- Same table as in booking_db: a retried POST /customers returns the stored answer, with no second effect.
-- Runs after 01_customer_db.sql (files run in alphabetical order).
\connect customer_db

CREATE TABLE IF NOT EXISTS idempotency_key (
    idempotency_key VARCHAR(200) PRIMARY KEY,
    route           VARCHAR(100) NOT NULL,
    request_hash    CHAR(64)     NOT NULL,
    response_status SMALLINT     NOT NULL,
    response_body   JSONB        NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);
