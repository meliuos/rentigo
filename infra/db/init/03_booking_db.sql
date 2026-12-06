-- booking_db - owned by the Booking Service (ESB 1): Booking, Contract
\connect booking_db

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE SEQUENCE booking_seq;

CREATE TABLE booking (
    booking_id             VARCHAR(10)   PRIMARY KEY
                           DEFAULT 'BKG-' || lpad(nextval('booking_seq')::text, 6, '0'),
    -- Ids owned by other services: stored as values, never as cross-database FKs
    customer_id            VARCHAR(10)   NOT NULL,
    vehicle_id             VARCHAR(10)   NOT NULL,
    tariff_id              VARCHAR(10),
    pickup_agency_id       VARCHAR(7)    NOT NULL,
    return_agency_id       VARCHAR(7)    NOT NULL,
    channel                VARCHAR(11)   NOT NULL,
    partner_reference      VARCHAR(50),
    pickup_date_time       TIMESTAMPTZ   NOT NULL,
    return_date_time       TIMESTAMPTZ   NOT NULL,
    -- Return + preparation buffer (inspection, cleaning, fuel, late return), set by trigger
    available_again_at     TIMESTAMPTZ   NOT NULL,
    rental_type           VARCHAR(10)   NOT NULL DEFAULT 'SHORT_TERM',
    with_driver            BOOLEAN       NOT NULL DEFAULT false,
    estimated_price        NUMERIC(10,3),
    currency               CHAR(3)       NOT NULL DEFAULT 'TND',
    status                 VARCHAR(9)    NOT NULL DEFAULT 'CONFIRMED',
    agency_id              VARCHAR(7)    NOT NULL,   -- X-Agency-Id: where the booking was taken
    created_by_employee_id VARCHAR(10),              -- X-Employee-Id: null for website and partners
    correlation_id         VARCHAR(64),
    created_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
    updated_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),

    CONSTRAINT booking_id_format        CHECK (booking_id ~ '^BKG-[0-9]{6}$'),
    CONSTRAINT booking_customer_format  CHECK (customer_id ~ '^CUS-[0-9]{6}$'),
    CONSTRAINT booking_vehicle_format   CHECK (vehicle_id ~ '^VEH-[0-9]{6}$'),
    CONSTRAINT booking_tariff_format    CHECK (tariff_id IS NULL OR tariff_id ~ '^TAR-[0-9]{6}$'),
    CONSTRAINT booking_agencies_format  CHECK (pickup_agency_id ~ '^AGY-[0-9]{3}$' AND return_agency_id ~ '^AGY-[0-9]{3}$'
                                               AND agency_id ~ '^AGY-[0-9]{3}$'),
    CONSTRAINT booking_channel_values   CHECK (channel IN ('AGENCY', 'AIRPORT', 'WEBSITE', 'PARTNER_API')),
    CONSTRAINT booking_partner_ref      CHECK ((channel = 'PARTNER_API') = (partner_reference IS NOT NULL)),
    CONSTRAINT booking_desk_employee    CHECK (channel NOT IN ('AGENCY', 'AIRPORT') OR created_by_employee_id IS NOT NULL),
    CONSTRAINT booking_period           CHECK (return_date_time > pickup_date_time),
    CONSTRAINT booking_buffer_after     CHECK (available_again_at >= return_date_time),
    CONSTRAINT booking_rental_values    CHECK (rental_type IN ('SHORT_TERM', 'LONG_TERM')),
    CONSTRAINT booking_price_positive   CHECK (estimated_price IS NULL OR estimated_price >= 0),
    CONSTRAINT booking_currency_values  CHECK (currency = 'TND'),
    CONSTRAINT booking_status_values    CHECK (status IN ('CONFIRMED', 'CANCELLED', 'CONVERTED')),
    -- 0 double bookings: two active bookings of one vehicle can never overlap in time,
    -- preparation buffer included
    CONSTRAINT booking_no_double_booking EXCLUDE USING gist (
        vehicle_id WITH =,
        tstzrange(pickup_date_time, available_again_at, '[)') WITH &&)
        WHERE (status IN ('CONFIRMED', 'CONVERTED'))
);

-- timestamptz + interval is not IMMUTABLE, so it cannot sit in the constraint itself:
-- the trigger stores it, and every insert or change of dates recomputes it.
CREATE FUNCTION set_available_again_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.available_again_at := NEW.return_date_time + interval '2 hours';
    RETURN NEW;
END $$;

CREATE TRIGGER booking_available_again_at
    BEFORE INSERT OR UPDATE OF return_date_time, available_again_at ON booking
    FOR EACH ROW EXECUTE FUNCTION set_available_again_at();

CREATE INDEX booking_vehicle_status_idx ON booking (vehicle_id, status);
CREATE INDEX booking_customer_idx ON booking (customer_id);
CREATE UNIQUE INDEX booking_partner_ref_unique ON booking (partner_reference) WHERE partner_reference IS NOT NULL;

CREATE SEQUENCE contract_seq;

CREATE TABLE contract (
    contract_id             VARCHAR(10)   PRIMARY KEY
                            DEFAULT 'CTR-' || lpad(nextval('contract_seq')::text, 6, '0'),
    booking_id              VARCHAR(10)   NOT NULL UNIQUE REFERENCES booking (booking_id),
    signed_at               TIMESTAMPTZ   NOT NULL DEFAULT now(),
    signed_by_employee_id   VARCHAR(10)   NOT NULL,
    driver_employee_id      VARCHAR(10),
    actual_pickup_date_time TIMESTAMPTZ   NOT NULL DEFAULT now(),
    actual_return_date_time TIMESTAMPTZ,
    start_mileage           INTEGER       NOT NULL,
    end_mileage             INTEGER,
    pickup_inspection       TEXT          NOT NULL,
    return_inspection       TEXT,
    damage                  BOOLEAN,
    status                  VARCHAR(9)    NOT NULL DEFAULT 'ACTIVE',
    updated_at              TIMESTAMPTZ   NOT NULL DEFAULT now(),

    CONSTRAINT contract_id_format      CHECK (contract_id ~ '^CTR-[0-9]{6}$'),
    CONSTRAINT contract_status_values  CHECK (status IN ('ACTIVE', 'CLOSED', 'CANCELLED')),
    CONSTRAINT contract_start_mileage  CHECK (start_mileage >= 0),
    CONSTRAINT contract_end_mileage    CHECK (end_mileage IS NULL OR end_mileage >= start_mileage),
    CONSTRAINT contract_return_after   CHECK (actual_return_date_time IS NULL OR actual_return_date_time > actual_pickup_date_time),
    CONSTRAINT contract_closed_data    CHECK (status <> 'CLOSED' OR (actual_return_date_time IS NOT NULL AND end_mileage IS NOT NULL
                                              AND return_inspection IS NOT NULL AND damage IS NOT NULL))
);

-- Idempotency-Key (C.4): a retried creating call returns the stored answer, with no second effect
CREATE TABLE idempotency_key (
    idempotency_key VARCHAR(200) PRIMARY KEY,
    route           VARCHAR(100) NOT NULL,
    request_hash    CHAR(64)     NOT NULL,
    response_status SMALLINT     NOT NULL,
    response_body   JSONB        NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Test data: one booking on VEH-000002 so that GET /bookings?vehicleId=VEH-000002 returns something
INSERT INTO booking (customer_id, vehicle_id, tariff_id, pickup_agency_id, return_agency_id, channel,
                     pickup_date_time, return_date_time, estimated_price, agency_id, created_by_employee_id)
VALUES ('CUS-000001', 'VEH-000002', 'TAR-000002', 'AGY-001', 'AGY-001', 'AGENCY',
        '2026-12-20T09:00:00+01:00', '2026-12-23T09:00:00+01:00', 285.000, 'AGY-001', 'EMP-000001');
