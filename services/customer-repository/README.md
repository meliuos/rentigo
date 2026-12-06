# Customer Repository

Owns **Customer** in `customer_db` (C.3). Exposed through ESB 1. Node.js 20+, Express 5, PostgreSQL.
Contract: [`contracts/customer.yaml`](../../contracts/customer.yaml).

## Routes

| Route | Use (B.3) | Success | Business errors |
|---|---|---|---|
| `GET /customers?idDocument=&idDocumentType=` | Step 2: identify the customer | 200 list (`[]` if unknown) | 422 |
| `POST /customers` | Step 3b: create the customer | 201 created, **200 if the identity document already exists** | 400, 409 `EMAIL_ALREADY_USED`, 422 |
| `GET /customers/{id}` | Read a customer | 200 | 404 `CUSTOMER_NOT_FOUND` |
| `GET /health` | Monitoring | 200 | |

- One customer per identity document: `POST` never creates a duplicate, even under concurrent calls
  (`ON CONFLICT` on the `customer_id_doc_unique` constraint). The existing customer comes back with 200.
- Every `POST` needs an `Idempotency-Key` header (400 otherwise); a retry returns the stored answer.
- `X-Correlation-Id`, `X-Agency-Id` and `X-Employee-Id` are read and logged. Errors use RFC 7807.
- Same structure as the Booking Service (`db.js` and `idempotency.js` are the same files).

## Database

`customer_db` is created by `infra/db/init/01_customer_db.sql`. This service adds its Idempotency-Key
table with `infra/db/init/05_customer_db_idempotency.sql`.

## Run

```bash
npm install
DATABASE_URL=postgres://postgres:postgres@localhost:5432/customer_db npm start   # port 8081
```

## Test

Needs `customer_db` created by `infra/db/init` (15 tests, real database):

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/customer_db npm test
```

## docker-compose (for the main file)

```yaml
  customer-repository:
    build: ../services/customer-repository
    environment:
      DATABASE_URL: postgres://postgres:postgres@postgres:5432/customer_db
    ports:
      - "8081:8081"
    depends_on:
      postgres:
        condition: service_healthy
```

## Example

```bash
curl -i -X POST localhost:8081/customers \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: rental-42-CreateCustomer' \
  -H 'X-Correlation-Id: demo-001' -H 'X-Agency-Id: AGY-001' \
  -d '{"firstName":"Lina","lastName":"Trabelsi","phone":"+21655111222",
       "idDocumentType":"CIN","idDocumentNumber":"09876543"}'

curl -s 'localhost:8081/customers?idDocument=09876543' -H 'X-Correlation-Id: demo-001'
```
