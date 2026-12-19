# Paxx PowerGenius XL capture probe (Windows PowerShell, no installation needed).
#
# Pretends to be a PowerGenius XL on TCP port 9008, so a program configured for a PGXL (e.g. OpsLog)
# connects, and logs every line it sends together with the replies. The replies are plausible placeholder
# data in the documented formats (banner V<a.b.c>\r\n, requests C<seq>|<cmd>\n, replies R<seq>|0|<message>),
# enough to keep the client talking - the goal is the capture, not an exact amplifier.
#
# Several connections are served at the same time (OpsLog opens more than one; each gets its own banner and
# its own line buffer). Every log line names the client port:
#   CONNECT <ms> :<port>   TX <ms> :<port> <line>   RX <ms> :<port> <line>   DISCONNECT <ms> :<port>
#
#   pgxl-probe.cmd [seconds] [port] [logfile]
#   pgxl-probe.cmd 120 9008 pgxl-probe.log
param(
  [int]$Seconds = 120,
  [int]$Port = 9008,
  [string]$Log = ''
)

$script:logPath = $Log
if ($script:logPath) { Set-Content -Path $script:logPath -Value '' -Encoding ascii } # a new run starts a new log
function Add-Log([string]$text) {
  Write-Host $text
  if ($script:logPath) { Add-Content -Path $script:logPath -Value $text -Encoding ascii }
}

$banner = 'V3.9.9'
$script:nickname = 'PAXX_PROBE'
$script:fanmode = 'STANDARD'
$script:state = 'STANDBY'

function Get-StatusLine {
  return ('state=' + $script:state + ' bandA=20 bandB=20 bsrcA=FLEX bsrcB=FLEX bsrcAutoA=1 bsrcAutoB=1 flexA=PAXX_PROBE flexB=PAXX_PROBE vac=230 vdd=0 id=0 peakid=0 fwd=30 peakfwd=30 swr=-60 temp=25 hltemp=25 cntfreq=0 cat1freq=0 cat2freq=0 biasA=RADIO_AB biasB=RADIO_AB fanmode=' + $script:fanmode + ' meffa=OFF unkey=0 antA=0 ants=0')
}

# Reply bodies follow the formats a real PGXL uses (seen in the AetherSDR protocol tests, see
# docs/protocol/pgxl-client-expectations.md): info / setup read / status answer key=value pairs,
# "setup <fields>" carries the whole group and changes fanmode/nickname here.
function Get-Reply([string]$command) {
  $cmd = $command.Trim()
  if ($cmd -match '^status\b') { return (Get-StatusLine) }
  # OpsLog switches the amplifier with a bare key=value command: "operate=1" / "operate=0".
  # A real PGXL answers such a command with the new state in the next status: IDLE (operate) or STANDBY.
  if ($cmd -match '^operate=([01])$') {
    if ($Matches[1] -eq '1') { $script:state = 'IDLE' } else { $script:state = 'STANDBY' }
    return ''
  }
  if ($cmd -match '^info\b') { return 'serial=PAXX-0000 version=3.9.9 protocol=1.0 mains=240' }
  if ($cmd -match '^setup read\b') {
    return ('nickname=' + $script:nickname + ' ledintens=141 txdelay=16 inactivity-timeout=0 fanmode=' + $script:fanmode + ' meffa=OFF')
  }
  if ($cmd -match '^setup\s+(.+)$') {
    $fields = $Matches[1]
    if ($fields -match 'fanmode=(\w+)') { $script:fanmode = $Matches[1] }
    if ($fields -match 'nickname=(\S+)') { $script:nickname = $Matches[1] }
    return ''
  }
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
$clients = New-Object System.Collections.ArrayList
$code = 0
try {
  while ($sw.ElapsedMilliseconds -lt ($Seconds * 1000)) {
    while ($listener.Pending()) {
      $tcp = $listener.AcceptTcpClient()
      $tcp.NoDelay = $true
      $stream = $tcp.GetStream()
      $peerPort = $tcp.Client.RemoteEndPoint.Port
      $bytes = [System.Text.Encoding]::ASCII.GetBytes($banner + "`r`n")
      $stream.Write($bytes, 0, $bytes.Length)
      Add-Log ("CONNECT {0}ms :{1} from {2}" -f $sw.ElapsedMilliseconds, $peerPort, $tcp.Client.RemoteEndPoint)
      Add-Log ("TX {0}ms :{1} {2}" -f $sw.ElapsedMilliseconds, $peerPort, $banner)
      [void]$clients.Add(@{ tcp = $tcp; stream = $stream; port = $peerPort; buf = '' })
    }
    for ($ci = $clients.Count - 1; $ci -ge 0; $ci--) {
      $c = $clients[$ci]
      $n = $c.tcp.Available
      if ($n -gt 0) {
        $buf = New-Object byte[] $n
        $read = $c.stream.Read($buf, 0, $n)
        if ($read -gt 0) {
          $c.buf += [System.Text.Encoding]::ASCII.GetString($buf, 0, $read)
          $parts = [regex]::Split($c.buf, "\r\n|\r|\n")
          $c.buf = $parts[$parts.Length - 1]
          for ($i = 0; $i -lt ($parts.Length - 1); $i++) {
            $line = $parts[$i]
            if (-not $line) { continue }
            Add-Log ("RX {0}ms :{1} {2}" -f $sw.ElapsedMilliseconds, $c.port, $line)
            if ($line -match '^C(\d+)\|(.*)$') {
              $reply = 'R' + $Matches[1] + '|0|' + (Get-Reply $Matches[2])
              $out = [System.Text.Encoding]::ASCII.GetBytes($reply + "`n")
              $c.stream.Write($out, 0, $out.Length)
              Add-Log ("TX {0}ms :{1} {2}" -f $sw.ElapsedMilliseconds, $c.port, $reply)
            }
          }
        }
      } elseif ($c.tcp.Client.Poll(0, [System.Net.Sockets.SelectMode]::SelectRead) -and $c.tcp.Available -eq 0) {
        Add-Log ("DISCONNECT {0}ms :{1}" -f $sw.ElapsedMilliseconds, $c.port)
        try { $c.stream.Close(); $c.tcp.Close() } catch { }
        $clients.RemoveAt($ci)
      }
    }
    Start-Sleep -Milliseconds 5
  }
} catch {
  Add-Log ("# error: {0}" -f $_.Exception.Message)
  $code = 1
} finally {
  foreach ($c in $clients) { try { $c.stream.Close(); $c.tcp.Close() } catch { } }
  $listener.Stop()
  Add-Log '# done'
}
if ($code) { exit $code }
