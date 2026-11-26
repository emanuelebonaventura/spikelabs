# Priorita' di rete per il telefono collegato in Tethering USB.
#
# La scheda del tether e' una rete Ethernet per Windows: puo' prendere il percorso verso Internet, oppure far
# disconnettere il Wi-Fi ("riduci al minimo le connessioni simultanee"). Il video del telefono non ne ha bisogno:
# usa la rete locale del cavo, che resta attiva anche con la priorita' piu' bassa.
#
#   -Azione stato      legge schede e percorsi, JSON (non servono privilegi)
#   -Azione installa   connessioni simultanee permesse + operazione pianificata che abbassa la priorita' del tether
#   -Azione rimuovi    rimette tutto com'era
#   -Azione firewall   regola in entrata UDP 9710 per l'ffmpeg di -Ffmpeg, tutti i profili; disattiva le regole
#                      di blocco per lo stesso programma (nascono chiudendo la finestra "Consenti accesso" di Windows)
#   -Ffmpeg <percorso> con stato: aggiunge le regole del firewall per quel programma (lettura senza privilegi)
#   -Prova             con installa, rimuovi o firewall: scrive cosa farebbe, senza modificare niente
param(
    [ValidateSet("stato", "installa", "rimuovi", "firewall")] [string]$Azione = "stato",
    [string]$Ffmpeg = "",
    [switch]$Prova
)
$ErrorActionPreference = "Stop"

$Tether = "Remote NDIS|RNDIS|UsbNcm"
$Metrica = 9000
$NomeTask = "SpikeLabs - Priorita rete telefono"
$CriterioKey = "HKLM:\SOFTWARE\Policies\Microsoft\Windows\WcmSvc\GroupPolicy"
$CriterioVal = "fMinimizeConnections"
$MioKey = "HKLM:\SOFTWARE\SpikeLabs\Rete"
$NomeRegola = "SpikeLabs - Telefono (UDP 9710)"
$PortaVideo = 9710

# Quello che fa l'operazione pianificata: gira da sola a ogni rete che si collega, anche con una porta USB nuova
# (per Windows ogni porta e' una scheda diversa), e non dipende dalla cartella del programma.
$Applica = @"
Get-NetAdapter | Where-Object { `$_.InterfaceDescription -match '$Tether' } | ForEach-Object {
  foreach (`$f in 'IPv4','IPv6') {
    Set-NetIPInterface -InterfaceIndex `$_.ifIndex -AddressFamily `$f -AutomaticMetric Disabled -InterfaceMetric $Metrica -ErrorAction SilentlyContinue
  }
}
"@

function Stato {
    $schede = @(Get-NetAdapter | Where-Object { $_.Status -eq "Up" } | ForEach-Object {
        [pscustomobject]@{ nome = $_.Name; descrizione = $_.InterfaceDescription; indice = [int]$_.ifIndex }
    })
    $percorsi = @(Get-NetRoute -DestinationPrefix "0.0.0.0/0" -AddressFamily IPv4 -ErrorAction SilentlyContinue | ForEach-Object {
        $i = Get-NetIPInterface -InterfaceIndex $_.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue
        [pscustomobject]@{ indice = [int]$_.ifIndex; metrica = [int]$_.RouteMetric + [int]$i.InterfaceMetric }
    })
    $criterio = (Get-ItemProperty $CriterioKey -Name $CriterioVal -ErrorAction SilentlyContinue).$CriterioVal
    $installata = [bool](Get-ItemProperty $MioKey -Name "Installata" -ErrorAction SilentlyContinue).Installata
    $fw = $null
    if ($Ffmpeg) { $fw = StatoFirewall }
    [pscustomobject]@{ schede = $schede; percorsi = $percorsi; criterio = $criterio; installata = $installata; firewall = $fw } |
        ConvertTo-Json -Depth 5 -Compress
}

# Regole in entrata per il programma (il filtro per percorso non distingue maiuscole) e profili di rete attivi.
# Profilo: 0 = tutti, 1 = dominio, 2 = privato, 4 = pubblico (somma di bit).
function StatoFirewall {
    $regole = @(Get-NetFirewallApplicationFilter -Program $Ffmpeg -ErrorAction SilentlyContinue | Get-NetFirewallRule |
        Where-Object { $_.Direction.ToString() -eq "Inbound" } | ForEach-Object {
            [pscustomobject]@{ nome = $_.DisplayName; azione = $_.Action.ToString(); profilo = [int]$_.Profile
                               attiva = ($_.Enabled.ToString() -eq "True"); nostra = ($_.DisplayName -eq $NomeRegola) }
        })
    $reti = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | ForEach-Object {
        [pscustomobject]@{ scheda = $_.InterfaceAlias; categoria = $_.NetworkCategory.ToString() }
    })
    $profili = @(Get-NetFirewallProfile -ErrorAction SilentlyContinue | ForEach-Object {
        [pscustomobject]@{ nome = $_.Name; attivo = ($_.Enabled.ToString() -eq "True") }
    })
    [pscustomobject]@{ programma = $Ffmpeg; esiste = (Test-Path -LiteralPath $Ffmpeg); regole = $regole; reti = $reti; profili = $profili }
}

function Firewall {
    if (-not (Test-Path -LiteralPath $Ffmpeg)) { throw "Programma non trovato: $Ffmpeg" }
    Passo "Regole di blocco in entrata per $Ffmpeg disattivate" {
        Get-NetFirewallApplicationFilter -Program $Ffmpeg -ErrorAction SilentlyContinue | Get-NetFirewallRule |
            Where-Object { $_.Direction.ToString() -eq "Inbound" -and $_.Action.ToString() -eq "Block" } |
            Set-NetFirewallRule -Enabled False
    }
    Passo "Regola '$NomeRegola': UDP $PortaVideo in entrata per $Ffmpeg, tutti i profili" {
        Get-NetFirewallRule -DisplayName $NomeRegola -ErrorAction SilentlyContinue | Remove-NetFirewallRule
        New-NetFirewallRule -DisplayName $NomeRegola -Direction Inbound -Action Allow -Protocol UDP `
            -LocalPort $PortaVideo -Program $Ffmpeg -Profile Any -Description "Video di SpikeLabs Camera (SRT)" | Out-Null
    }
}

function Passo($testo, [scriptblock]$fai) {
    Write-Output $testo
    if (-not $Prova) { & $fai }
}

function Installa {
    Passo "Criterio ${CriterioVal} = 0 (connessioni simultanee permesse)" {
        New-Item $CriterioKey -Force | Out-Null
        New-Item $MioKey -Force | Out-Null
        $prima = (Get-ItemProperty $CriterioKey -Name $CriterioVal -ErrorAction SilentlyContinue).$CriterioVal
        if ($null -ne $prima) { New-ItemProperty $MioKey -Name "CriterioPrima" -Value ([int]$prima) -PropertyType DWord -Force | Out-Null }
        New-ItemProperty $CriterioKey -Name $CriterioVal -Value 0 -PropertyType DWord -Force | Out-Null
    }
    Passo "Operazione pianificata '$NomeTask' (SYSTEM, a ogni rete collegata)" {
        $codificato = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Applica))
        $az = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand $codificato"
        $classe = Get-CimClass -ClassName MSFT_TaskEventTrigger -Namespace Root/Microsoft/Windows/TaskScheduler
        $ev = New-CimInstance -CimClass $classe -ClientOnly
        $ev.Enabled = $true
        $ev.Subscription = '<QueryList><Query Id="0" Path="Microsoft-Windows-NetworkProfile/Operational"><Select Path="Microsoft-Windows-NetworkProfile/Operational">*[System[EventID=10000]]</Select></Query></QueryList>'
        $regole = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
        $chi = New-ScheduledTaskPrincipal -UserId "SYSTEM" -RunLevel Highest
        Register-ScheduledTask -TaskName $NomeTask -Action $az -Trigger $ev -Settings $regole -Principal $chi -Force | Out-Null
    }
    Passo "Priorita' $Metrica sulle schede di tether gia' presenti" { Invoke-Expression $Applica }
    Passo "Segno di configurazione in $MioKey" {
        New-ItemProperty $MioKey -Name "Installata" -Value 1 -PropertyType DWord -Force | Out-Null
    }
}

function Rimuovi {
    Passo "Rimozione dell'operazione pianificata '$NomeTask'" {
        Unregister-ScheduledTask -TaskName $NomeTask -Confirm:$false -ErrorAction SilentlyContinue
    }
    Passo "Criterio ${CriterioVal} riportato al valore precedente" {
        $prima = (Get-ItemProperty $MioKey -Name "CriterioPrima" -ErrorAction SilentlyContinue).CriterioPrima
        if ($null -ne $prima) { New-ItemProperty $CriterioKey -Name $CriterioVal -Value ([int]$prima) -PropertyType DWord -Force | Out-Null }
        else { Remove-ItemProperty $CriterioKey -Name $CriterioVal -ErrorAction SilentlyContinue }
    }
    Passo "Metrica automatica sulle schede di tether" {
        Get-NetAdapter | Where-Object { $_.InterfaceDescription -match $Tether } | ForEach-Object {
            foreach ($f in "IPv4", "IPv6") {
                Set-NetIPInterface -InterfaceIndex $_.ifIndex -AddressFamily $f -AutomaticMetric Enabled -ErrorAction SilentlyContinue
            }
        }
    }
    Passo "Rimozione del segno di configurazione" { Remove-Item $MioKey -Recurse -Force -ErrorAction SilentlyContinue }
}

switch ($Azione) {
    "stato" { Stato }
    "installa" { Installa }
    "rimuovi" { Rimuovi }
    "firewall" { Firewall }
}
