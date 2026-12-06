-- fleet_db - owned by the Fleet Service (ESB 1): Agency, Vehicle, Tariff, Transfer
\connect fleet_db

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE agency (
    agency_id  VARCHAR(7)   PRIMARY KEY,
    name       VARCHAR(80)  NOT NULL UNIQUE,
    type       VARCHAR(7)   NOT NULL,
    city       VARCHAR(60)  NOT NULL,
    address    VARCHAR(255) NOT NULL,
    phone      VARCHAR(20)  NOT NULL,

    CONSTRAINT agency_id_format   CHECK (agency_id ~ '^AGY-[0-9]{3}$'),
    CONSTRAINT agency_type_values CHECK (type IN ('CITY', 'AIRPORT'))
);

CREATE SEQUENCE tariff_seq;

CREATE TABLE tariff (
    tariff_id                VARCHAR(10)   PRIMARY KEY
                             DEFAULT 'TAR-' || lpad(nextval('tariff_seq')::text, 6, '0'),
    vehicle_category         VARCHAR(10)   NOT NULL,
    season                   VARCHAR(4)    NOT NULL,
    rental_type              VARCHAR(10)   NOT NULL,
    daily_rate               NUMERIC(10,3) NOT NULL,
    driver_fee_per_day       NUMERIC(10,3) NOT NULL DEFAULT 0,
    one_way_fee              NUMERIC(10,3) NOT NULL DEFAULT 0,
    included_km_per_day      INTEGER       NOT NULL,
    extra_km_rate            NUMERIC(10,3) NOT NULL DEFAULT 0,
    late_return_fee_per_hour NUMERIC(10,3) NOT NULL DEFAULT 0,
    valid_from               DATE          NOT NULL,
    valid_to                 DATE          NOT NULL,

    CONSTRAINT tariff_id_format       CHECK (tariff_id ~ '^TAR-[0-9]{6}$'),
    CONSTRAINT tariff_category_values CHECK (vehicle_category IN ('ECONOMY', 'COMPACT', 'SEDAN', 'SUV', 'VAN')),
    CONSTRAINT tariff_season_values   CHECK (season IN ('LOW', 'HIGH')),
    CONSTRAINT tariff_rental_values   CHECK (rental_type IN ('SHORT_TERM', 'LONG_TERM')),
    CONSTRAINT tariff_amounts         CHECK (daily_rate > 0 AND driver_fee_per_day >= 0 AND one_way_fee >= 0
                                             AND extra_km_rate >= 0 AND late_return_fee_per_hour >= 0),
    CONSTRAINT tariff_km              CHECK (included_km_per_day > 0),
    CONSTRAINT tariff_validity        CHECK (valid_to > valid_from),
    -- Only one tariff applies to a category, season and rental type at any date
    CONSTRAINT tariff_no_overlap EXCLUDE USING gist (
        vehicle_category WITH =, season WITH =, rental_type WITH =,
        daterange(valid_from, valid_to, '[)') WITH &&)
);

CREATE SEQUENCE vehicle_seq;

CREATE TABLE vehicle (
    vehicle_id        VARCHAR(10)  PRIMARY KEY
                      DEFAULT 'VEH-' || lpad(nextval('vehicle_seq')::text, 6, '0'),
    plate_number      VARCHAR(15)  NOT NULL UNIQUE,
    vin               CHAR(17)     NOT NULL UNIQUE,
    brand             VARCHAR(40)  NOT NULL,
    model             VARCHAR(40)  NOT NULL,
    category          VARCHAR(10)  NOT NULL,
    fuel_type         VARCHAR(8)   NOT NULL,
    transmission      VARCHAR(9)   NOT NULL,
    seats             SMALLINT     NOT NULL,
    mileage           INTEGER      NOT NULL DEFAULT 0,
    status            VARCHAR(14)  NOT NULL DEFAULT 'AVAILABLE',
    current_agency_id VARCHAR(7)   NOT NULL REFERENCES agency (agency_id),
    gps_device_id     VARCHAR(30)  UNIQUE,
    last_latitude     NUMERIC(9,6),
    last_longitude    NUMERIC(9,6),
    last_position_at  TIMESTAMPTZ,
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),

    CONSTRAINT vehicle_id_format       CHECK (vehicle_id ~ '^VEH-[0-9]{6}$'),
    CONSTRAINT vehicle_plate_format    CHECK (plate_number ~ '^[0-9]{1,3} TU [0-9]{1,4}$'),
    CONSTRAINT vehicle_vin_format      CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
    CONSTRAINT vehicle_category_values CHECK (category IN ('ECONOMY', 'COMPACT', 'SEDAN', 'SUV', 'VAN')),
    CONSTRAINT vehicle_fuel_values     CHECK (fuel_type IN ('PETROL', 'DIESEL', 'HYBRID', 'ELECTRIC')),
    CONSTRAINT vehicle_gearbox_values  CHECK (transmission IN ('MANUAL', 'AUTOMATIC')),
    CONSTRAINT vehicle_seats_range     CHECK (seats BETWEEN 2 AND 9),
    CONSTRAINT vehicle_mileage_min     CHECK (mileage >= 0),
    CONSTRAINT vehicle_status_values   CHECK (status IN ('AVAILABLE', 'BOOKED', 'RENTED', 'IN_MAINTENANCE', 'IN_TRANSFER')),
    CONSTRAINT vehicle_position_range  CHECK (last_latitude BETWEEN -90 AND 90 AND last_longitude BETWEEN -180 AND 180),
    CONSTRAINT vehicle_position_pair   CHECK ((last_latitude IS NULL) = (last_longitude IS NULL)
                                              AND (last_latitude IS NULL) = (last_position_at IS NULL))
);

CREATE INDEX vehicle_availability_idx ON vehicle (current_agency_id, category, status);

CREATE SEQUENCE transfer_seq;

CREATE TABLE transfer (
    transfer_id         VARCHAR(10) PRIMARY KEY
                        DEFAULT 'TRF-' || lpad(nextval('transfer_seq')::text, 6, '0'),
    vehicle_id          VARCHAR(10) NOT NULL REFERENCES vehicle (vehicle_id),
    from_agency_id      VARCHAR(7)  NOT NULL REFERENCES agency (agency_id),
    to_agency_id        VARCHAR(7)  NOT NULL REFERENCES agency (agency_id),
    booking_id          VARCHAR(10),            -- booking_db, no cross-database FK
    driver_employee_id  VARCHAR(10),            -- HR tools, no cross-database FK
    planned_departure   TIMESTAMPTZ NOT NULL,
    planned_arrival     TIMESTAMPTZ NOT NULL,
    actual_arrival      TIMESTAMPTZ,
    status              VARCHAR(9)  NOT NULL DEFAULT 'PLANNED',

    CONSTRAINT transfer_id_format       CHECK (transfer_id ~ '^TRF-[0-9]{6}$'),
    CONSTRAINT transfer_distinct_agency CHECK (from_agency_id <> to_agency_id),
    CONSTRAINT transfer_planned_dates   CHECK (planned_arrival > planned_departure),
    CONSTRAINT transfer_status_values   CHECK (status IN ('PLANNED', 'COMPLETED', 'CANCELLED')),
    CONSTRAINT transfer_completed_data  CHECK (status <> 'COMPLETED' OR actual_arrival IS NOT NULL)
);

-- Test data: the 4 agencies of the report, 4 categories x 2 seasons, 10 vehicles
INSERT INTO agency (agency_id, name, type, city, address, phone) VALUES
    ('AGY-001', 'Tunis Centre',           'CITY',    'Tunis',    '25 avenue Habib Bourguiba, Tunis',     '+21671100001'),
    ('AGY-002', 'Sousse Centre',          'CITY',    'Sousse',   '8 boulevard du 7 Novembre, Sousse',     '+21673100002'),
    ('AGY-003', 'Tunis-Carthage Airport', 'AIRPORT', 'Tunis',    'Aeroport Tunis-Carthage, Hall arrivee', '+21671100003'),
    ('AGY-004', 'Monastir Airport',       'AIRPORT', 'Monastir', 'Aeroport Habib Bourguiba, Monastir',    '+21673100004');

INSERT INTO tariff (vehicle_category, season, rental_type, daily_rate, driver_fee_per_day, one_way_fee,
                    included_km_per_day, extra_km_rate, late_return_fee_per_hour, valid_from, valid_to) VALUES
    ('ECONOMY', 'LOW',  'SHORT_TERM',  70.000, 60.000, 40.000, 200, 0.250, 10.000, '2026-01-01', '2027-01-01'),
    ('ECONOMY', 'HIGH', 'SHORT_TERM',  95.000, 60.000, 40.000, 200, 0.250, 12.000, '2026-01-01', '2027-01-01'),
    ('COMPACT', 'LOW',  'SHORT_TERM',  90.000, 60.000, 50.000, 200, 0.300, 12.000, '2026-01-01', '2027-01-01'),
    ('COMPACT', 'HIGH', 'SHORT_TERM', 120.000, 60.000, 50.000, 200, 0.300, 15.000, '2026-01-01', '2027-01-01'),
    ('SEDAN',   'LOW',  'SHORT_TERM', 130.000, 70.000, 60.000, 250, 0.350, 18.000, '2026-01-01', '2027-01-01'),
    ('SEDAN',   'HIGH', 'SHORT_TERM', 170.000, 70.000, 60.000, 250, 0.350, 20.000, '2026-01-01', '2027-01-01'),
    ('SUV',     'LOW',  'SHORT_TERM', 160.000, 80.000, 70.000, 250, 0.400, 20.000, '2026-01-01', '2027-01-01'),
    ('SUV',     'HIGH', 'SHORT_TERM', 210.000, 80.000, 70.000, 250, 0.400, 25.000, '2026-01-01', '2027-01-01'),
    ('ECONOMY', 'LOW',  'LONG_TERM',   55.000, 50.000, 40.000, 150, 0.250, 10.000, '2026-01-01', '2027-01-01'),
    ('COMPACT', 'LOW',  'LONG_TERM',   70.000, 50.000, 50.000, 150, 0.300, 12.000, '2026-01-01', '2027-01-01');

INSERT INTO vehicle (plate_number, vin, brand, model, category, fuel_type, transmission, seats, mileage, current_agency_id, gps_device_id) VALUES
    ('215 TU 4821', 'VF1RJA00X68123451', 'Renault',    'Clio',     'ECONOMY', 'PETROL', 'MANUAL',    5, 15000, 'AGY-001', 'GPS-0001'),
    ('198 TU 1034', 'VF3UHZKXX7S123452', 'Peugeot',    '208',      'ECONOMY', 'DIESEL', 'MANUAL',    5, 42000, 'AGY-001', 'GPS-0002'),
    ('221 TU 7750', 'KMHCT41BAEU123453', 'Hyundai',    'i20',      'COMPACT', 'PETROL', 'AUTOMATIC', 5,  8000, 'AGY-001', 'GPS-0003'),
    ('205 TU 3318', 'VSSZZZKJZMR123454', 'Seat',       'Ibiza',    'COMPACT', 'PETROL', 'MANUAL',    5, 23000, 'AGY-002', 'GPS-0004'),
    ('230 TU 0091', 'WVWZZZAWZNU123455', 'Volkswagen', 'Polo',     'COMPACT', 'DIESEL', 'MANUAL',    5, 31000, 'AGY-002', 'GPS-0005'),
    ('226 TU 5402', 'JTDKB20U793123456', 'Toyota',     'Corolla',  'SEDAN',   'HYBRID', 'AUTOMATIC', 5, 12000, 'AGY-003', 'GPS-0006'),
    ('219 TU 8846', 'KNAPH81ABL7123457', 'Kia',        'Sportage', 'SUV',     'DIESEL', 'AUTOMATIC', 5, 27000, 'AGY-003', 'GPS-0007'),
    ('211 TU 6623', 'VF1HJD20X65123458', 'Dacia',      'Duster',   'SUV',     'DIESEL', 'MANUAL',    5, 54000, 'AGY-003', 'GPS-0008'),
    ('224 TU 2207', 'KMHLM41DBMU123459', 'Hyundai',    'Accent',   'SEDAN',   'PETROL', 'MANUAL',    5, 19000, 'AGY-004', 'GPS-0009'),
    ('217 TU 9514', 'VF1RFB00X61123450', 'Renault',    'Symbol',   'ECONOMY', 'PETROL', 'MANUAL',    5, 61000, 'AGY-004', 'GPS-0010');
