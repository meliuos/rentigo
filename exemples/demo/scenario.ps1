# Scénario de la démo multi-portables, lancé sur le portable du projecteur.
#   powershell -ExecutionPolicy Bypass -File exemples\demo\scenario.ps1            (toutes les étapes)
#   powershell -ExecutionPolicy Bypass -File exemples\demo\scenario.ps1 -Step 2    (une étape)
# Adresses lues dans .env (modèle : exemples\demo\ips.env).
param([int]$Step = -1, [switch]$NoPause)

[Console]::OutputEncoding = [Text.Encoding]::UTF8
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$ip = @{}
$envFile = Join-Path $root '.env'
if (Test-Path $envFile) {
    Get-Content $envFile | ForEach-Object { if ($_ -match '^\s*(IP_[A-Z]+)\s*=\s*(\S+)') { $ip[$Matches[1]] = $Matches[2] } }
}
foreach ($k in 'IP_YASSINE', 'IP_OUSSAMA', 'IP_SARRA', 'IP_EYA', 'IP_ADAM', 'IP_MOOTEZ') {
    if (-not $ip[$k]) { Write-Host "$k manque dans .env" -ForegroundColor Red; exit 1 }
}
$customer = "http://$($ip.IP_YASSINE):8081"
$fleet = "http://$($ip.IP_OUSSAMA):8082"
$booking = "http://$($ip.IP_SARRA):8083"
$esb1 = "http://$($ip.IP_EYA):8290"
$esb2 = "http://$($ip.IP_ADAM):8291"
$camunda = "http://$($ip.IP_MOOTEZ):8080"
# Réservation prise au comptoir d'une agence : Booking exige l'agence et l'employé.
$desk = @{ 'X-Agency-Id' = 'AGY-001'; 'X-Employee-Id' = 'EMP-000001' }

# Appel HTTP avec curl.exe : code, en-têtes, JSON.
function Invoke-Api([string]$Method, [string]$Url, [string]$File, [string]$Data, [hashtable]$Headers = @{}, [int]$Timeout = 15) {
    $curlArgs = @('-s', '-i', '-X', $Method, '--max-time', "$Timeout")
    foreach ($k in $Headers.Keys) { $curlArgs += @('-H', "${k}: $($Headers[$k])") }
    if ($File) { $curlArgs += @('-H', 'Content-Type: application/json', '--data-binary', "@$(Join-Path $root $File)") }
    if ($Data) { $curlArgs += @('-H', 'Content-Type: application/json', '--data-binary', $Data) }
    $lines = @(& curl.exe @curlArgs $Url)
    $r = [pscustomobject]@{ Code = 0; Headers = @{}; Json = $null }
    if ($lines.Count -eq 0) { return $r }
    $r.Code = [int](($lines[0] -split ' ')[1])
    $i = 1
    while ($i -lt $lines.Count -and $lines[$i].Trim() -ne '') {
        $p = $lines[$i] -split ':\s*', 2
        if ($p.Count -eq 2) { $r.Headers[$p[0].ToLower()] = $p[1].Trim() }
        $i++
    }
    if ($i + 1 -le $lines.Count - 1) {
        try { $r.Json = ($lines[($i + 1)..($lines.Count - 1)] -join "`n") | ConvertFrom-Json } catch { }
    }
    return $r
}

# Une ligne de résultat : code HTTP et champs utiles.
function Show-Result($r) {
    if ($r.Code -eq 0) { Write-Host '   -> pas de réponse (portable injoignable ?)' -ForegroundColor Red; return }
    $color = 'Red'
    if ($r.Code -lt 300) { $color = 'Green' } elseif ($r.Code -lt 500) { $color = 'Yellow' }
    $parts = @("$($r.Code)")
    $j = $r.Json
    if ($j -is [array]) { $j = $j[0] }
    if ($j -and $j.PSObject.Properties['code']) {
        # Erreur RFC 7807 : code métier et titre.
        $parts += $j.code
        $parts += $j.title
    }
    elseif ($j) {
        foreach ($f in 'bookingId', 'customerId', 'firstName', 'lastName', 'vehicleId', 'status') {
            if ($j.PSObject.Properties[$f]) { $parts += "$f=$($j.$f)" }
        }
    }
    if ($r.Headers['idempotent-replayed']) { $parts += 'Idempotent-Replayed=true' }
    Write-Host ('   -> ' + ($parts -join '  ')) -ForegroundColor $color
    if ($j -and $j.PSObject.Properties['detail']) { Write-Host "      $($j.detail)" -ForegroundColor DarkGray }
}

function Show-Title([string]$Text, [string]$Path) {
    Write-Host ''
    Write-Host $Text -ForegroundColor Cyan
    if ($Path) { Write-Host "   $Path" -ForegroundColor DarkGray }
}

function Wait-Next([string]$Text = 'Entrée : étape suivante') {
    if (-not $NoPause) { Read-Host "   $Text" | Out-Null }
}

function Invoke-Step([int]$n) {
    switch ($n) {
        0 {
            Show-Title '0. Réseau : chaque portable répond'
            $checks = @(
                @('Yassine', 'Customer', 'GET', "$customer/health", $null),
                @('Oussama', 'Fleet', 'GET', "$fleet/health", $null),
                @('Sarra', 'Booking', 'GET', "$booking/health", $null),
                @('Eya', 'ESB 1 -> Fleet', 'GET', "$esb1/vehicles/availability?vehicleId=VEH-000010", $null),
                @('Adam B.', 'ESB 2 -> Maintenance', 'GET', "$esb2/maintenance-orders/MNT-000001", $null),
                @('Mootez', 'Camunda', 'GET', "$camunda/engine-rest/engine", $null))
            foreach ($c in $checks) {
                $r = Invoke-Api $c[2] $c[3] -Data $c[4] -Timeout 5
                $ok = 'KO'; $color = 'Red'
                if ($r.Code -ge 200 -and $r.Code -lt 300) { $ok = 'OK'; $color = 'Green' }
                Write-Host ('   {0,-3} {1,-8} {2,-21} {3}' -f $ok, $c[0], $c[1], $r.Code) -ForegroundColor $color
            }
            # Données de départ : aucune réservation de la démo, VEH-000003 disponible.
            $left = @()
            foreach ($v in 'VEH-000010', 'VEH-000003') {
                $list = @((Invoke-Api GET "$booking/bookings?vehicleId=$v" -Timeout 5).Json)
                if ($list | Where-Object { $_ -and $_.pickupDateTime -like '2027-0*' -and $_.status -ne 'CANCELLED' }) { $left += "réservation de $v (Sarra)" }
            }
            $veh = (Invoke-Api GET "$fleet/vehicles/VEH-000003" -Timeout 5).Json
            if ($veh -and $veh.status -ne 'AVAILABLE') { $left += "VEH-000003 en $($veh.status) (Oussama)" }
            if ($left.Count) { Write-Host ('   !   Reste d''une répétition : ' + ($left -join ', ') + '. Remettre la base à zéro.') -ForegroundColor Yellow }
            else { Write-Host '   OK  Données de départ propres' -ForegroundColor Green }
        }
        1 {
            Show-Title '1. Client -> Customer (Yassine)' "GET $customer/customers?idDocument=08123456&idDocumentType=CIN"
            Show-Result (Invoke-Api GET "$customer/customers?idDocument=08123456&idDocumentType=CIN" -Headers @{ 'X-Correlation-Id' = 'demo-001' })
        }
        2 {
            Show-Title '2. Réservation : Booking (Sarra) -> ESB 1 (Eya) -> Fleet (Oussama)' "POST $booking/bookings   X-Correlation-Id: demo-002"
            Show-Result (Invoke-Api POST "$booking/bookings" -File 'exemples\reservation.json' -Headers @{ 'Idempotency-Key' = 'demo-002'; 'X-Correlation-Id' = 'demo-002' })
            Write-Host '   Journaux : Sarra, Eya et Oussama voient demo-002.' -ForegroundColor DarkGray
        }
        3 {
            Show-Title '3. Même requête, même Idempotency-Key : pas de doublon' "POST $booking/bookings"
            Show-Result (Invoke-Api POST "$booking/bookings" -File 'exemples\reservation.json' -Headers @{ 'Idempotency-Key' = 'demo-002'; 'X-Correlation-Id' = 'demo-003' })
        }
        4 {
            Show-Title '4. Mêmes dates, autre clé : refusée par la base de Sarra' "POST $booking/bookings"
            Show-Result (Invoke-Api POST "$booking/bookings" -File 'exemples\reservation.json' -Headers @{ 'Idempotency-Key' = 'demo-004'; 'X-Correlation-Id' = 'demo-004' })
        }
        5 {
            Show-Title '5. VEH-000003 en maintenance : ESB 1 (Eya) -> Fleet (Oussama)' "PUT $esb1/vehicles/VEH-000003/status"
            Show-Result (Invoke-Api PUT "$esb1/vehicles/VEH-000003/status" -File 'exemples\demo\statut-maintenance.json' -Headers (@{ 'X-Correlation-Id' = 'demo-005' } + $desk))
        }
        6 {
            Show-Title '6. Réservation de VEH-000003 : le Fleet Service répond indisponible' "POST $booking/bookings   X-Correlation-Id: demo-006"
            Show-Result (Invoke-Api POST "$booking/bookings" -File 'exemples\demo\reservation-2.json' -Headers (@{ 'Idempotency-Key' = 'demo-006'; 'X-Correlation-Id' = 'demo-006' } + $desk))
        }
        7 {
            Show-Title '7. Camunda (Mootez) -> ESB 1 (Eya) -> Fleet, puis ESB 2 (Adam B.) -> Maintenance' "POST $camunda/engine-rest/process-definition/key/exemple-connecteur-http/start"
            $r = Invoke-Api POST "$camunda/engine-rest/process-definition/key/exemple-connecteur-http/start" -Data '{}'
            if (-not $r.Json -or -not $r.Json.id) { Show-Result $r; return }
            $v = (Invoke-Api GET "$camunda/engine-rest/process-instance/$($r.Json.id)/variables").Json
            Write-Host ("   -> instance {0}  esb1Status={1}  esb1ErrorStatus={2}  esb2Status={3}" -f $r.Json.id, $v.esb1Status.value, $v.esb1ErrorStatus.value, $v.esb2Status.value) -ForegroundColor Green
            Write-Host '   Cockpit : variables de l''instance. Tasklist : tâche « Vérifier les résultats ».' -ForegroundColor DarkGray
        }
        8 {
            Show-Title '8. VEH-000003 de nouveau disponible' "PUT $esb1/vehicles/VEH-000003/status"
            Show-Result (Invoke-Api PUT "$esb1/vehicles/VEH-000003/status" -File 'exemples\demo\statut-disponible.json' -Headers (@{ 'X-Correlation-Id' = 'demo-008' } + $desk))
        }
        9 {
            Show-Title '9. Panne : Fleet arrêté chez Oussama' "POST $booking/bookings   Idempotency-Key: demo-009"
            Show-Result (Invoke-Api POST "$booking/bookings" -File 'exemples\demo\reservation-2.json' -Headers (@{ 'Idempotency-Key' = 'demo-009'; 'X-Correlation-Id' = 'demo-009' } + $desk))
        }
        10 {
            Show-Title '10. Reprise : même requête, même clé' "POST $booking/bookings   Idempotency-Key: demo-009"
            # Attend que le Fleet Service réponde de nouveau à travers l'ESB 1 (60 s au plus).
            $t0 = Get-Date
            while (((Get-Date) - $t0).TotalSeconds -lt 60) {
                if ((Invoke-Api GET "$esb1/vehicles/availability?vehicleId=VEH-000003" -Timeout 3).Code -eq 200) { break }
                Start-Sleep -Seconds 2
            }
            Write-Host ('   Fleet joignable à travers l''ESB 1 après {0:N0} s' -f ((Get-Date) - $t0).TotalSeconds) -ForegroundColor DarkGray
            Show-Result (Invoke-Api POST "$booking/bookings" -File 'exemples\demo\reservation-2.json' -Headers (@{ 'Idempotency-Key' = 'demo-009'; 'X-Correlation-Id' = 'demo-010' } + $desk))
        }
    }
}

if ($Step -ge 0) { Invoke-Step $Step; exit 0 }
Write-Host 'Portables : ' -NoNewline
Write-Host ("Yassine {0} · Oussama {1} · Sarra {2} · Eya {3} · Adam B. {4} · Mootez {5}" -f $ip.IP_YASSINE, $ip.IP_OUSSAMA, $ip.IP_SARRA, $ip.IP_EYA, $ip.IP_ADAM, $ip.IP_MOOTEZ) -ForegroundColor DarkGray
foreach ($n in 0..10) {
    Invoke-Step $n
    if ($n -eq 8) { Wait-Next 'Oussama : docker compose stop fleet-service, puis Entrée' }
    elseif ($n -eq 9) { Wait-Next 'Oussama : docker compose start fleet-service, puis Entrée' }
    elseif ($n -lt 10) { Wait-Next }
}
