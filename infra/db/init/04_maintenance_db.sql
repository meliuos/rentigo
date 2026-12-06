-- maintenance_db - owned by the Maintenance Service (ESB 2): MaintenanceOrder
\connect maintenance_db

CREATE SEQUENCE maintenance_order_seq;

CREATE TABLE maintenance_order (
    order_id              VARCHAR(10)   PRIMARY KEY
                          DEFAULT 'MNT-' || lpad(nextval('maintenance_order_seq')::text, 6, '0'),
    vehicle_id            VARCHAR(10)   NOT NULL,   -- fleet_db, no cross-database FK
    type                  VARCHAR(17)   NOT NULL,
    description           TEXT          NOT NULL,
    agency_id             VARCHAR(7)    NOT NULL,
    opened_by_employee_id VARCHAR(10),
    mechanic_employee_id  VARCHAR(10),
    contract_id           VARCHAR(10),               -- set when type = RETURN_DAMAGE
    claim_id              VARCHAR(10),               -- set when type = POST_ACCIDENT (claims out of PoC scope)
    process_instance_id   VARCHAR(64),               -- Camunda instance, for traceability
    opened_at             TIMESTAMPTZ   NOT NULL DEFAULT now(),
    closed_at             TIMESTAMPTZ,
    cost                  NUMERIC(10,3),
    report                TEXT,
    status                VARCHAR(9)    NOT NULL DEFAULT 'OPEN',

    CONSTRAINT mnt_id_format        CHECK (order_id ~ '^MNT-[0-9]{6}$'),
    CONSTRAINT mnt_vehicle_format   CHECK (vehicle_id ~ '^VEH-[0-9]{6}$'),
    CONSTRAINT mnt_agency_format    CHECK (agency_id ~ '^AGY-[0-9]{3}$'),
    CONSTRAINT mnt_type_values      CHECK (type IN ('RETURN_DAMAGE', 'SCHEDULED_SERVICE', 'POST_ACCIDENT')),
    CONSTRAINT mnt_status_values    CHECK (status IN ('OPEN', 'CLOSED', 'CANCELLED')),
    CONSTRAINT mnt_return_contract  CHECK (type <> 'RETURN_DAMAGE' OR contract_id IS NOT NULL),
    CONSTRAINT mnt_cost_positive    CHECK (cost IS NULL OR cost >= 0),
    CONSTRAINT mnt_closed_after     CHECK (closed_at IS NULL OR closed_at >= opened_at),
    CONSTRAINT mnt_closed_data      CHECK (status <> 'CLOSED' OR (closed_at IS NOT NULL AND cost IS NOT NULL AND report IS NOT NULL))
);

-- A vehicle has at most one open maintenance order at a time
CREATE UNIQUE INDEX mnt_one_open_order_per_vehicle ON maintenance_order (vehicle_id) WHERE status = 'OPEN';

-- Test data: a closed scheduled service, to show the repair history of a vehicle
INSERT INTO maintenance_order (vehicle_id, type, description, agency_id, opened_by_employee_id, mechanic_employee_id,
                               opened_at, closed_at, cost, report, status)
VALUES ('VEH-000010', 'SCHEDULED_SERVICE', '60 000 km service', 'AGY-004', 'EMP-000004', 'EMP-000007',
        '2026-11-02T08:00:00+01:00', '2026-11-02T16:30:00+01:00', 320.000, 'Oil, filters and brake pads replaced', 'CLOSED');
