# Paxx SPE Expert read-only probe (Windows PowerShell, no installation needed).
#
# Opens the serial port with DTR and RTS LOW (they are the amplifier's remote-on lines; opening must not
# pulse them), sends only the STATUS key (55 55 55 01 90 90) every 500 ms and writes every received byte
# chunk to the log as hex. It sends no other key and changes nothing on the amplifier.
#
#   spe-probe.cmd -List                 list the COM ports of this PC
#   spe-probe.cmd COM3 10 > spe-probe.log
param(
  [string]$Port = '',
  [int]$Seconds = 8,
  [int]$BaudRate = 115200,
  [string]$Log = '',
  [switch]$List,
  [switch]$SelfTest
)

# Scans received bytes for status frames (AA AA AA 43 <67 bytes> <chkLo> <chkHi>) and returns
# frames / checksum ok / checksum bad plus the first few CSV payloads.
function Get-StatusSummary([System.Collections.Generic.List[byte]]$bytes) {
  $result = @{ frames = 0; ok = 0; bad = 0; csv = @() }
  $n = $bytes.Count
  $i = 0
  while ($i + 4 + 67 + 2 -le $n) {
    if ($bytes[$i] -eq 0xaa -and $bytes[$i + 1] -eq 0xaa -and $bytes[$i + 2] -eq 0xaa -and $bytes[$i + 3] -eq 0x43) {
      $sum = 0
      for ($k = 0; $k -lt 67; $k++) { $sum += $bytes[$i + 4 + $k] }
      $result.frames += 1
      if ($bytes[$i + 4 + 67] -eq ($sum -band 0xff) -and $bytes[$i + 4 + 68] -eq (($sum -shr 8) -band 0xff)) {
        $result.ok += 1
        if ($result.csv.Count -lt 3) {
          $chars = New-Object char[] 67
          for ($k = 0; $k -lt 67; $k++) { $chars[$k] = [char]$bytes[$i + 4 + $k] }
          $result.csv += (-join $chars)
        }
      } else {
        $result.bad += 1
      }
      $i += 4 + 67 + 2
    } else {
      $i += 1
    }
  }
  return $result
}

if ($SelfTest) {
  $csv = ',20K,S,R,x,1,00,1a,0r,L,0000, 0.00, 0.00, 0.0, 0.0,033,000,000,N,N,'
  if ($csv.Length -ne 67) { Write-Host "selftest FAILED: sample payload is $($csv.Length) chars"; exit 1 }
  $bytes = New-Object System.Collections.Generic.List[byte]
  foreach ($b in [byte[]](0xaa, 0xaa, 0xaa, 0x43)) { $bytes.Add($b) }
  $sum = 0
  foreach ($ch in $csv.ToCharArray()) { $v = [byte]$ch; $bytes.Add($v); $sum += $v }
  $bytes.Add([byte]($sum -band 0xff))
  $bytes.Add([byte](($sum -shr 8) -band 0xff))
  $bytes.Add([byte]0x0d)
  $bytes.Add([byte]0x0a)
  $s = Get-StatusSummary $bytes
  $pass = ($s.frames -eq 1 -and $s.ok -eq 1 -and $s.bad -eq 0 -and $s.csv[0] -eq $csv)
  Write-Host ("selftest {0}: frames={1} ok={2} bad={3} csv={4}" -f $(if ($pass) { 'ok' } else { 'FAILED' }), $s.frames, $s.ok, $s.bad, $s.csv[0])
  if ($pass) { exit 0 } else { exit 1 }
}

if ($List) {
  $names = [System.IO.Ports.SerialPort]::GetPortNames()
  if ($names.Count -eq 0) { Write-Host '(no COM port found)' } else { $names | ForEach-Object { Write-Host $_ } }
  exit 0
}
if (-not $Port) {
  Write-Host 'usage: spe-probe.cmd -List | spe-probe.cmd <COMx> [seconds] [baud] [logfile]'
  exit 2
}

$script:lines = New-Object System.Collections.Generic.List[string]
function Add-Log([string]$text) { $script:lines.Add($text); Write-Host $text }

Add-Log ("# paxx spe-probe {0} port={1} baud={2} 8N1 dtr=low rts=low" -f (Get-Date).ToString('s'), $Port, $BaudRate)
$sp = New-Object System.IO.Ports.SerialPort
$sp.PortName = $Port
$sp.BaudRate = $BaudRate
$sp.DataBits = 8
$sp.Parity = [System.IO.Ports.Parity]::None
$sp.StopBits = [System.IO.Ports.StopBits]::One
$sp.Handshake = [System.IO.Ports.Handshake]::None
$sp.DtrEnable = $false
$sp.RtsEnable = $false
$code = 0
$script:all = New-Object System.Collections.Generic.List[byte]
try {
  $sp.Open()
  Add-Log ("# opened {0} isOpen={1}" -f $Port, $sp.IsOpen)
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $nextPoll = 0
  $req = [byte[]](0x55, 0x55, 0x55, 0x01, 0x90, 0x90)
  while ($sw.ElapsedMilliseconds -lt ($Seconds * 1000)) {
    if ($sw.ElapsedMilliseconds -ge $nextPoll) {
      $sp.Write($req, 0, $req.Length)
      Add-Log ("TX {0}ms 6 55 55 55 01 90 90" -f $sw.ElapsedMilliseconds)
      $nextPoll += 500
    }
    Start-Sleep -Milliseconds 20
    $n = $sp.BytesToRead
    if ($n -gt 0) {
      $buf = New-Object byte[] $n
      $read = $sp.Read($buf, 0, $n)
      if ($read -gt 0) {
        for ($k = 0; $k -lt $read; $k++) { $script:all.Add($buf[$k]) }
        $hex = ($buf[0..($read - 1)] | ForEach-Object { $_.ToString('x2') }) -join ' '
        Add-Log ("RX {0}ms {1} {2}" -f $sw.ElapsedMilliseconds, $read, $hex)
      }
    }
  }
} catch {
  Add-Log ("# error: {0}" -f $_.Exception.Message)
  $code = 1
} finally {
  if ($sp.IsOpen) { $sp.Close() }
  $sp.Dispose()
  $summary = Get-StatusSummary $script:all
  Add-Log ("# summary: rx_bytes={0} status_frames={1} checksum_ok={2} checksum_bad={3}" -f $script:all.Count, $summary.frames, $summary.ok, $summary.bad)
  foreach ($csv in $summary.csv) { Add-Log ("# status: " + $csv) }
  if ($summary.ok -gt 0) { Add-Log '# communication works: valid status frames received' }
  elseif ($script:all.Count -eq 0) { Add-Log '# no bytes received: wrong COM port, amplifier off, or another program holds the port' }
  else { Add-Log '# bytes received but no valid status frame: check baud rate (115200) and the log' }
  Add-Log '# done'
  if ($Log) { $script:lines | Set-Content -Path $Log -Encoding ascii }
}
exit $code
