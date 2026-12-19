# Paxx PowerGenius XL capture probe (Windows PowerShell, no installation needed).
#
# Pretends to be a PowerGenius XL on TCP port 9008, so a program configured for a PGXL (e.g. OpsLog)
# connects, and logs every line it sends together with the replies. The replies are plausible placeholder
# data in the documented formats (banner V<a.b.c>\r\n, requests C<seq>|<cmd>\n, replies R<seq>|0|<message>),
# enough to keep the client talking - the goal is the capture, not an exact amplifier.
#
#   pgxl-probe.cmd [seconds] [port] [logfile]
#   pgxl-probe.cmd 120 9008 pgxl-probe.log
param(
  [int]$Seconds = 120,
  [int]$Port = 9008,
  [string]$Log = ''
)

$script:logPath = $Log
function Add-Log([string]$text) {
  Write-Host $text
  if ($script:logPath) { Add-Content -Path $script:logPath -Value $text -Encoding ascii }
}

$banner = 'V3.9.9'
$statusLine = 'state=STANDBY bandA=20 bandB=20 bsrcA=FLEX bsrcB=FLEX bsrcAutoA=1 bsrcAutoB=1 flexA=PAXX_PROBE flexB=PAXX_PROBE vac=230 vdd=0 id=0 peakid=0 fwd=30 peakfwd=30 swr=-60 temp=25 hltemp=25 cntfreq=0 cat1freq=0 cat2freq=0 biasA=RADIO_AB biasB=RADIO_AB fanmode=STANDARD meffa=OFF unkey=0 antA=0 ants=0'

function Get-Reply([string]$command) {
  $cmd = $command.Trim()
  if ($cmd -match '^status\b') { return $statusLine }
  if ($cmd -match '^setup read\b') { return 'nickname=PAXX_PROBE fanmode=STANDARD meffa=OFF ledintens=50' }
  if ($cmd -match '^ifconf read\b') { return 'address=192.168.1.50 netmask=255.255.255.0 gateway=192.168.1.1 dhcp=false dhcpstatus=OFF address-status=192.168.1.50 netmask-status=255.255.255.0 gateway-status=192.168.1.1' }
  if ($cmd -match '^catradio read') { return 'type=None baud=9600 parity=N stopbits=1 civ=00 active=0' }
  if ($cmd -match '^flexradio read') { return 'serial=0000-0000-0000-0000 txant=ANT1 ptt=LAN active=0' }
  return ''
}

Add-Log ("# paxx pgxl-probe {0} tcp/{1} banner={2}" -f (Get-Date).ToString('s'), $Port, $banner)
$listener = New-Object System.Net.Sockets.TcpListener ([System.Net.IPAddress]::Any), $Port
$listener.Start()
Add-Log ("# listening, capture time {0} s" -f $Seconds)
$sw = [System.Diagnostics.Stopwatch]::StartNew()
$client = $null
$stream = $null
$lineBuf = ''
try {
  while ($sw.ElapsedMilliseconds -lt ($Seconds * 1000)) {
    if ($null -eq $client) {
      if ($listener.Pending()) {
        $client = $listener.AcceptTcpClient()
        $stream = $client.GetStream()
        $lineBuf = ''
        Add-Log ("CONNECT {0}ms from {1}" -f $sw.ElapsedMilliseconds, $client.Client.RemoteEndPoint)
        $bytes = [System.Text.Encoding]::ASCII.GetBytes($banner + "`r`n")
        $stream.Write($bytes, 0, $bytes.Length)
        Add-Log ("TX {0}ms {1}" -f $sw.ElapsedMilliseconds, $banner)
      } else {
        Start-Sleep -Milliseconds 20
        continue
      }
    }
    $n = $client.Available
    if ($n -gt 0) {
      $buf = New-Object byte[] $n
      $read = $stream.Read($buf, 0, $n)
      if ($read -gt 0) {
        $lineBuf += [System.Text.Encoding]::ASCII.GetString($buf, 0, $read)
        $parts = [regex]::Split($lineBuf, "\r\n|\r|\n")
        $lineBuf = $parts[$parts.Length - 1]
        for ($i = 0; $i -lt ($parts.Length - 1); $i++) {
          $line = $parts[$i]
          if (-not $line) { continue }
          Add-Log ("RX {0}ms {1}" -f $sw.ElapsedMilliseconds, $line)
          if ($line -match '^C(\d+)\|(.*)$') {
            $seq = $Matches[1]
            $reply = 'R' + $seq + '|0|' + (Get-Reply $Matches[2])
            $out = [System.Text.Encoding]::ASCII.GetBytes($reply + "`n")
            $stream.Write($out, 0, $out.Length)
            Add-Log ("TX {0}ms {1}" -f $sw.ElapsedMilliseconds, $reply)
          }
        }
      }
    } elseif ($null -ne $client.Client) {
      # poll: a closed socket shows up as Available 0 and a failed peek
      if ($client.Client.Poll(0, [System.Net.Sockets.SelectMode]::SelectRead) -and $client.Client.Available -eq 0) {
        Add-Log ("DISCONNECT {0}ms" -f $sw.ElapsedMilliseconds)
        $stream.Close()
        $client.Close()
        $client = $null
        $stream = $null
      }
      Start-Sleep -Milliseconds 20
    }
  }
} catch {
  Add-Log ("# error: {0}" -f $_.Exception.Message)
  $code = 1
} finally {
  if ($null -ne $client) { try { $stream.Close(); $client.Close() } catch { } }
  $listener.Stop()
  Add-Log '# done'
}
if ($code) { exit $code }
