# Foglio Gara: incolla le immagini delle analisi nel file Excel dell'utente (foglio_gara.py).
# Per ogni riquadro: toglie le immagini che cominciano dentro l'area, mette la nuova adattata all'area
# (proporzioni conservate, centrata con 3 punti di margine). Il resto del file non si tocca.
# Con -Misura restituisce solo larghezza e altezza delle aree (per disegnare le immagini con le stesse proporzioni).
# Se il file e' gia' aperto in Excel si lavora li' e NON si salva (le modifiche dell'utente restano sue);
# se no si apre in un Excel nascosto, si salva e si chiude.
param([string]$Dati, [switch]$Misura)
$ErrorActionPreference = 'Stop'
$xl = $null; $wb = $null; $aperto = $false; $nuovo = $false
function ChiudiExcel() {
  try { if (-not $aperto -and $wb) { $wb.Close($false) } } catch {}
  try { if ($nuovo -and $xl) { $xl.Quit() } } catch {}
  try { if ($nuovo -and $xl) { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($xl) } } catch {}
  $script:wb = $null; $script:xl = $null
}
function Fine($o) { $o | ConvertTo-Json -Compress -Depth 5 | Write-Output; exit 0 }
try {
  $d = Get-Content -LiteralPath $Dati -Raw -Encoding UTF8 | ConvertFrom-Json
  $file = [System.IO.Path]::GetFullPath($d.file)
  try { $xl = [Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application') } catch { $xl = $null }
  if ($xl) {
    foreach ($w in $xl.Workbooks) { if ($w.FullName -ieq $file) { $wb = $w; $aperto = $true; break } }
  }
  if (-not $wb) {
    $xl = New-Object -ComObject Excel.Application
    $nuovo = $true
    $xl.Visible = $false
    $xl.DisplayAlerts = $false
    $wb = $xl.Workbooks.Open($file, 0, $false)
    if ($wb.ReadOnly) { ChiudiExcel; Fine @{ errore = "Il file e' aperto in sola lettura (forse in un'altra finestra di Excel o da un altro utente)" } }
  }
  if ($Misura) {                                                     # solo le misure delle aree (punti)
    $m = @()
    foreach ($p in $d.posti) {
      $ws = $null
      foreach ($s in $wb.Worksheets) { if ($s.Name -eq $p.scheda) { $ws = $s; break } }
      if (-not $ws) { ChiudiExcel; Fine @{ errore = "Scheda non trovata nel file: $($p.scheda)" } }
      $r = $ws.Range($p.area); $m += ,@([double]$r.Width, [double]$r.Height)
    }
    ChiudiExcel
    Fine @{ ok = $true; misure = $m }
  }
  $fatti = @(); $tolte = 0
  foreach ($p in $d.posti) {
    $ws = $null
    foreach ($s in $wb.Worksheets) { if ($s.Name -eq $p.scheda) { $ws = $s; break } }
    if (-not $ws) { ChiudiExcel; Fine @{ errore = "Scheda non trovata nel file: $($p.scheda)" } }
    $r = $ws.Range($p.area)
    $r0 = $r.Row; $c0 = $r.Column; $r1 = $r0 + $r.Rows.Count - 1; $c1 = $c0 + $r.Columns.Count - 1
    $via = @()
    foreach ($sh in $ws.Shapes) {
      if ($sh.Type -ne 13 -and $sh.Type -ne 11) { continue }          # 13 immagine, 11 immagine collegata
      $tl = $sh.TopLeftCell
      if ($tl.Row -ge $r0 -and $tl.Row -le $r1 -and $tl.Column -ge $c0 -and $tl.Column -le $c1) { $via += $sh }
    }
    foreach ($sh in $via) { $sh.Delete(); $tolte++ }
    $m = 3.0                                                           # margine dai bordi del riquadro
    $W = [double]$r.Width - 2 * $m; $H = [double]$r.Height - 2 * $m
    if ($W -le 0 -or $H -le 0 -or [double]$p.w -le 0 -or [double]$p.h -le 0) {
      ChiudiExcel; Fine @{ errore = "Area o immagine con dimensioni non valide: $($p.scheda) $($p.area)" }
    }
    $k = [Math]::Min($W / [double]$p.w, $H / [double]$p.h)
    $iw = [double]$p.w * $k; $ih = [double]$p.h * $k
    $x = [double]$r.Left + $m + ($W - $iw) / 2; $y = [double]$r.Top + $m + ($H - $ih) / 2    # centrata
    $pic = $ws.Shapes.AddPicture($p.png, 0, -1, $x, $y, $iw, $ih)
    # Excel a volte ridimensiona rispetto a quanto chiesto (misurato +3%): misure e posizione rimesse dopo
    $pic.LockAspectRatio = 0
    $pic.Width = $iw; $pic.Height = $ih; $pic.Left = $x; $pic.Top = $y
    $pic.LockAspectRatio = -1
    $pic.Placement = 2                                                # si sposta con le celle, non si ridimensiona
    $fatti += "$($p.scheda) $($p.area)"
  }
  if ($aperto) {
    Fine @{ ok = $true; aperto = $true; inseriti = $fatti.Count; tolte = $tolte; posti = $fatti }
  }
  $wb.Save()
  ChiudiExcel
  Fine @{ ok = $true; aperto = $false; inseriti = $fatti.Count; tolte = $tolte; posti = $fatti }
} catch {
  ChiudiExcel
  Fine @{ errore = "Excel: " + $_.Exception.Message }
}
