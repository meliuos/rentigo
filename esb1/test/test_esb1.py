"""
Tests d'ESB 1 contre les vrais services (plateforme lancée). Sans dépendance (Python 3 standard).

  docker compose up -d                       # à la racine du dépôt
  python esb1/test/test_esb1.py              # ESB 1 sur http://localhost:8290
  python esb1/test/test_esb1.py <url>        # autre adresse

Les tests écrivent dans les vraies bases (un client, deux réservations, un contrat) et remettent le
véhicule de test à AVAILABLE. Chaque lancement utilise de nouvelles dates et de nouvelles clés.
"""
import json, random, sys, time, urllib.request, urllib.error

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8290"
TRACE = {"X-Agency-Id": "AGY-001", "X-Employee-Id": "EMP-000001"}
RUN = f"t{int(time.time())}"          # rend les Idempotency-Key uniques à chaque lancement
VEH = "VEH-000003"                    # véhicule de test des données de départ
results = []


def call(method, path, body=None, headers=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    t = time.time()
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            status, hdrs, raw = r.status, r.headers, r.read()
    except urllib.error.HTTPError as e:
        status, hdrs, raw = e.code, e.headers, e.read()
    try:
        js = json.loads(raw) if raw else None
    except ValueError:
        js = None
    return status, hdrs, js, time.time() - t


def write(key):
    return {**TRACE, "Idempotency-Key": f"{RUN}:{key}"}


def check(name, cond, info=""):
    results.append(bool(cond))
    print(("  OK   " if cond else "  FAIL ") + name + ("" if cond else f"   -> {info}"))


def problem(name, s, hd, js, status, code):
    check(f"{name} -> {status} {code}",
          s == status and isinstance(js, dict) and js.get("code") == code
          and "problem+json" in (hd.get("Content-Type") or ""), (s, hd.get("Content-Type"), js))


print(f"ESB 1 : {BASE}\n")

print("1. Scénario complet à travers ESB 1")
year = random.randint(2030, 2090)
day = random.randint(1, 20)
period = lambda month: {"pickupDateTime": f"{year}-{month:02d}-{day:02d}T09:00:00+01:00",
                        "returnDateTime": f"{year}-{month:02d}-{day + 3:02d}T18:00:00+01:00"}

s, hd, js, _ = call("GET", "/customers?idDocument=08123456")
check("GET /customers?idDocument= -> client de test trouvé",
      s == 200 and isinstance(js, list) and js and js[0].get("customerId") == "CUS-000001", (s, js))
s, hd, js, _ = call("GET", "/customers?idDocument=00000000")
check("GET /customers?idDocument= inconnu -> 200 []", s == 200 and js == [], (s, js))
cin = f"{random.randint(10000000, 99999999)}"
s, hd, js, _ = call("POST", "/customers", {"firstName": "Test", "lastName": "Esb", "phone": "+21620000000",
                                           "idDocumentType": "CIN", "idDocumentNumber": cin}, write("cus"))
cus = (js or {}).get("customerId") if isinstance(js, dict) else None
check(f"POST /customers -> {s} {cus}", s in (200, 201) and cus, (s, js))
s, hd, js, _ = call("GET", f"/customers/{cus}")
check("GET /customers/{id}", s == 200 and js.get("idDocumentNumber") == cin, (s, js))

s, hd, js, _ = call("GET", "/vehicles/availability?agencyId=AGY-001")
check("GET /vehicles/availability -> {count, vehicles}",
      s == 200 and isinstance(js, dict) and "vehicles" in js and js.get("count") == len(js["vehicles"]), (s, js))
s, hd, js, _ = call("GET", f"/vehicles/{VEH}")
check(f"GET /vehicles/{{id}} -> {VEH} {(js or {}).get('status')}", s == 200 and js.get("vehicleId") == VEH, (s, js))

booking = {"customerId": cus, "vehicleId": VEH, "channel": "AGENCY", "pickupAgencyId": "AGY-001",
           "returnAgencyId": "AGY-001", "estimatedPrice": {"amount": 270, "currency": "TND"}}
print("   -- scénario clé : véhicule en maintenance => réservation refusée")
s, hd, js, _ = call("PUT", f"/vehicles/{VEH}/status",
                    {"status": "IN_MAINTENANCE", "reason": "MAINTENANCE_OPENED"}, TRACE)
check("PUT /vehicles/{id}/status IN_MAINTENANCE", s == 200 and js.get("status") == "IN_MAINTENANCE", (s, js))
s, hd, js, _ = call("POST", "/bookings", {**booking, **period(3)}, write("bkg-refused"))
problem("POST /bookings sur ce véhicule", s, hd, js, 409, "VEHICLE_UNAVAILABLE")
s, hd, js, _ = call("PUT", f"/vehicles/{VEH}/status",
                    {"status": "AVAILABLE", "reason": "MAINTENANCE_CLOSED"}, TRACE)
check("PUT /vehicles/{id}/status AVAILABLE", s == 200 and js.get("status") == "AVAILABLE", (s, js))

s, hd, js, _ = call("POST", "/bookings", {**booking, **period(3)}, write("bkg"))
bkg = (js or {}).get("bookingId")
check(f"POST /bookings -> {s} {bkg}", s == 201 and js.get("status") == "CONFIRMED", (s, js))
s, hd, js, _ = call("POST", "/bookings", {**booking, **period(3)}, write("bkg"))
check("même Idempotency-Key -> même réservation (Idempotent-Replayed)",
      s == 201 and js.get("bookingId") == bkg and hd.get("Idempotent-Replayed") == "true", (s, dict(hd), js))
s, hd, js, _ = call("POST", "/bookings", {**booking, **period(3)}, write("bkg-double"))
problem("même période, autre clé (double réservation)", s, hd, js, 409, "VEHICLE_UNAVAILABLE")
s, hd, js, _ = call("GET", f"/bookings?vehicleId={VEH}&status=CONFIRMED")
check("GET /bookings?vehicleId=&status= contient la réservation",
      s == 200 and any(b.get("bookingId") == bkg for b in js), (s, js))
s, hd, js, _ = call("GET", f"/bookings/{bkg}")
check("GET /bookings/{id}", s == 200 and js.get("bookingId") == bkg, (s, js))

s, hd, js, _ = call("POST", "/bookings", {**booking, **period(6)}, write("bkg2"))
bkg2 = (js or {}).get("bookingId")
s, hd, js, _ = call("POST", f"/bookings/{bkg2}/cancel", None, write("cancel"))
check(f"POST /bookings/{{id}}/cancel (sans corps) -> {bkg2} CANCELLED",
      s == 200 and js.get("status") == "CANCELLED", (s, js))

s, hd, js, _ = call("POST", f"/bookings/{bkg}/contract",
                    {"startMileage": 8000, "pickupInspection": "No damage, fuel full."}, write("ctr"))
ctr = (js or {}).get("contractId")
check(f"POST /bookings/{{id}}/contract -> {s} {ctr}", s == 201 and js.get("status") == "ACTIVE", (s, js))
s, hd, js, _ = call("GET", f"/contracts/{ctr}")
check("GET /contracts/{id}", s == 200 and js.get("bookingId") == bkg, (s, js))
time.sleep(1)
s, hd, js, _ = call("POST", f"/contracts/{ctr}/return",
                    {"endMileage": 8420, "returnInspection": "OK", "damage": False}, write("ret"))
check("POST /contracts/{id}/return -> CLOSED", s == 200 and js.get("status") == "CLOSED"
      and js.get("damage") is False, (s, js))

print("\n2. Traçabilité (en-têtes)")
s, hd, js, _ = call("GET", "/customers?idDocument=08123456")
check("X-Correlation-Id créé quand il manque", bool(hd.get("X-Correlation-Id")), dict(hd))
s, hd, js, _ = call("POST", "/customers", {"idDocumentNumber": "1"},
                    {**write("cus-2"), "X-Correlation-Id": "CID-TEST-42"})
check("X-Correlation-Id existant gardé", hd.get("X-Correlation-Id") == "CID-TEST-42", dict(hd))
check("... et repris par le service dans son erreur (422, correlationId)",
      s == 422 and js.get("correlationId") == "CID-TEST-42", (s, js))

print("\n3. Contrôles de l'ESB (RFC 7807)")
s, hd, js, _ = call("POST", "/bookings", {"vehicleId": "VEH-000001"}, TRACE)
problem("POST sans Idempotency-Key", s, hd, js, 400, "IDEMPOTENCY_KEY_REQUIRED")
check("format : type en minuscules, instance, correlationId",
      isinstance(js, dict) and js.get("type") == "https://rentigo.tn/problems/idempotency-key-required"
      and js.get("instance") == "/bookings" and js.get("correlationId") == hd.get("X-Correlation-Id")
      and js.get("status") == 400 and js.get("title") and js.get("detail"), js)
s, hd, js, _ = call("PUT", "/vehicles/VEH-000001/status", {"status": "AVAILABLE"}, {})
problem("PUT sans X-Agency-Id / X-Employee-Id", s, hd, js, 400, "MISSING_TRACE_HEADERS")
s, hd, js, _ = call("POST", "/customers", {}, {"X-Agency-Id": "AGY-009", "X-Employee-Id": "E", "Idempotency-Key": "k"})
problem("agence inconnue AGY-009", s, hd, js, 422, "UNKNOWN_AGENCY")
s, hd, js, _ = call("PUT", "/vehicles/VEH-000001/status", {"status": "BROKEN"}, TRACE)
problem("statut de véhicule hors énumération", s, hd, js, 422, "INVALID_STATUS")
s, hd, js, _ = call("DELETE", "/bookings/BKG-000001")
problem("méthode non prévue sur une route existante", s, hd, js, 405, "METHOD_NOT_ALLOWED")
s, hd, js, _ = call("GET", "/bookings/BKG-000001/invoice/1")
problem("route inexistante", s, hd, js, 404, "ROUTE_NOT_FOUND")
check("... avec un correlationId", bool((js or {}).get("correlationId")), js)

print("\n4. Erreurs métier renvoyées telles quelles")
s, hd, js, _ = call("GET", "/customers/CUS-999999")
problem("GET /customers/CUS-999999", s, hd, js, 404, "CUSTOMER_NOT_FOUND")
s, hd, js, _ = call("GET", "/vehicles/VEH-999999", None, {"X-Correlation-Id": "CID-TEST-404"})
problem("GET /vehicles/VEH-999999", s, hd, js, 404, "VEHICLE_NOT_FOUND")
check("... correlationId de bout en bout dans l'erreur du service", (js or {}).get("correlationId") == "CID-TEST-404", js)

print("\n5. Notification asynchrone")
s, hd, js, dt = call("POST", "/notifications",
                     {"customerId": "CUS-000001", "channel": "EMAIL", "subject": "Your booking",
                      "message": "The vehicle of your booking is in maintenance."}, write("ntf"))
check(f"202 sans attendre le service ({dt:.2f} s)", s == 202 and dt < 1.5, (s, dt))

print(f"\n{sum(results)}/{len(results)} tests OK")
print("Test manuel du 503 : arrêter un service (docker compose stop booking-service) puis rappeler l'ESB.")
sys.exit(0 if all(results) else 1)
