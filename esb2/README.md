# ESB 2 - Back-office (WSO2 Micro Integrator 4.3.0)

ESB 2 carries the back-office calls (C.4 split by ESB). In the reduced PoC scope it exposes one API,
`/maintenance-orders`, used by the maintenance process (B.4). Camunda calls ESB 2, never the service directly.

```
Camunda (HTTP connector) ──► ESB 2 :8290  /maintenance-orders ──► Maintenance Service :8084 ──► maintenance_db
```

## What ESB 2 does

| Concern | How |
|---|---|
| Routing | API `MaintenanceOrdersAPI` (context `/maintenance-orders`) → endpoint `MaintenanceServiceEP`. Path and query string are appended as is. |
| Methods | `POST /` (open), `GET /{orderId}` (read), `PUT /{orderId}` (close) |
| Pass-through | The body is not read: requests and answers, including the services' 4xx `problem+json`, pass unchanged. |
| Correlation id | `X-Correlation-Id` kept from the caller, created (`esb2-<uuid>`) when missing, echoed in the answer. |
| Headers | `X-Agency-Id`, `X-Employee-Id`, `Idempotency-Key` forwarded unchanged. |
| Traceability | One log line per request and per answer (correlation id, method, path, agency, employee, status). |
| Errors | Service down or no answer in 10 s → `esb2-fault`: **503 `SERVICE_UNAVAILABLE`** in RFC 7807. |
| Retries | Not in the ESB: Camunda retries (R3/PT10S, then incident). The endpoint is never suspended, so it works again as soon as the service is back. |

## Files

| File | Role |
|---|---|
| `synapse-configs/default/api/MaintenanceOrdersAPI.xml` | The API and its resources |
| `synapse-configs/default/endpoints/MaintenanceServiceEP.xml` | Address of the Maintenance Service, 10 s timeout, no suspension |
| `synapse-configs/default/sequences/esb2-trace-in.xml` | Correlation id + request log |
| `synapse-configs/default/sequences/esb2-trace-out.xml` | Answer log |
| `synapse-configs/default/sequences/esb2-fault.xml` | 503 RFC 7807 |
| `conf/problem-json.toml` | Lets MI build and format `application/problem+json` |
| `Dockerfile` | `wso2/wso2mi:4.3.0` + the files above |
| `docker-compose.esb2.yml` | Standalone test: PostgreSQL + Maintenance Service + ESB 2 |

## Run

```bash
docker compose -f esb2/docker-compose.esb2.yml up --build
```

ESB 2 listens on **8290 in the container, 8291 on the host** (ESB 1 keeps 8290). In the Docker network,
Camunda calls `http://esb2:8290/maintenance-orders`.

## Demo checks

```bash
# Open, then close (see services/maintenance-service/README.md for the bodies)
curl -i -X POST localhost:8291/maintenance-orders -H 'Idempotency-Key: demo-open-1' ...

# 503 when the service is down
docker compose -f esb2/docker-compose.esb2.yml stop maintenance-service
curl -i localhost:8291/maintenance-orders/MNT-000001 -H 'X-Correlation-Id: demo-503'
# → 503 application/problem+json, code SERVICE_UNAVAILABLE, correlationId demo-503

docker compose -f esb2/docker-compose.esb2.yml logs esb2 | grep ESB2   # request / response / fault lines
```

## For the BPMN (Youssef S.)

| B.4 step | Call | Answer used |
|---|---|---|
| 2 Open maintenance order | `POST http://esb2:8290/maintenance-orders`, `Idempotency-Key: <businessKey>-OpenMaintenanceOrder` | `orderId` from the 201 body |
| 9 Close maintenance order | `PUT http://esb2:8290/maintenance-orders/${orderId}` with `status`, `report`, `cost` | 200 |

`409 OPEN_ORDER_EXISTS` at step 2 means the car is already in maintenance: model it as a business error, not a retry.

## Out of the reduced scope

`/deposits`, `/claims`, `/invoices`, `/employees`, the Billing Wrapper (message store + processor, DLQ),
the event relay ESB 1 → ESB 2 and the Event Log are not built (see the "Minimum à implémenter" section of the task split).
