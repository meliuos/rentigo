-- customer_db - owned by the Customer Repository (ESB 1)
\connect customer_db

CREATE SEQUENCE customer_seq;

CREATE TABLE customer (
    customer_id            VARCHAR(10)  PRIMARY KEY
                           DEFAULT 'CUS-' || lpad(nextval('customer_seq')::text, 6, '0'),
    type                   VARCHAR(10)  NOT NULL,
    first_name             VARCHAR(80),
    last_name              VARCHAR(80),
    company_name           VARCHAR(150),
    email                  VARCHAR(254),
    phone                  VARCHAR(20)  NOT NULL,
    id_document_type       VARCHAR(10)  NOT NULL,
    id_document_number     VARCHAR(30)  NOT NULL,
    driving_license_number VARCHAR(30),
    license_expiry         DATE,
    address                VARCHAR(255),
    nationality            CHAR(2),
    created_at             TIMESTAMPTZ  NOT NULL DEFAULT now(),

    CONSTRAINT customer_id_format     CHECK (customer_id ~ '^CUS-[0-9]{6}$'),
    CONSTRAINT customer_type_values   CHECK (type IN ('INDIVIDUAL', 'COMPANY')),
    CONSTRAINT customer_names_by_type CHECK (
        (type = 'INDIVIDUAL' AND first_name IS NOT NULL AND last_name IS NOT NULL)
        OR (type = 'COMPANY' AND company_name IS NOT NULL)),
    CONSTRAINT customer_id_doc_values CHECK (id_document_type IN ('CIN', 'PASSPORT', 'TAX_ID')),
    CONSTRAINT customer_cin_format    CHECK (id_document_type <> 'CIN' OR id_document_number ~ '^[0-9]{8}$'),
    CONSTRAINT customer_email_format  CHECK (email IS NULL OR email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
    CONSTRAINT customer_license_pair  CHECK ((driving_license_number IS NULL) = (license_expiry IS NULL)),
    -- One customer record per person, whatever the channel (C.1 business rule)
    CONSTRAINT customer_id_doc_unique UNIQUE (id_document_type, id_document_number)
);

CREATE UNIQUE INDEX customer_email_unique ON customer (lower(email)) WHERE email IS NOT NULL;

INSERT INTO customer (type, first_name, last_name, email, phone, id_document_type, id_document_number,
                      driving_license_number, license_expiry, address, nationality) VALUES
    ('INDIVIDUAL', 'Ahmed', 'Ben Salah', 'ahmed.bensalah@example.tn', '+21620123456', 'CIN', '08123456',
     'TN-DL-551203', '2030-05-31', '12 rue de Marseille, Tunis', 'TN'),
    ('INDIVIDUAL', 'Claire', 'Martin', 'claire.martin@example.fr', '+33612345678', 'PASSPORT', '19FR45821',
     'FR-DL-77120', '2031-02-28', 'Lyon, France', 'FR');

INSERT INTO customer (type, company_name, email, phone, id_document_type, id_document_number, address, nationality) VALUES
    ('COMPANY', 'Sahel Consulting SARL', 'contact@sahel-consulting.tn', '+21673456789', 'TAX_ID', '1234567ABM000',
     'Avenue Habib Bourguiba, Sousse', 'TN');
