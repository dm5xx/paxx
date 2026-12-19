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
  [switch]$List
)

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
  Add-Log '# done'
  if ($Log) { $script:lines | Set-Content -Path $Log -Encoding ascii }
}
exit $code
