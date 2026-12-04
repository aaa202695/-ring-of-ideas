param(
  [int]$FrontendPort = 3000,
  [int]$BackendPort = 8787
)

$ErrorActionPreference = "Stop"
$workspace = Split-Path -Parent $MyInvocation.MyCommand.Path
$frontend = $workspace
$python = (Get-Command python -ErrorAction Stop).Source
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source

function Test-LocalPortAvailable {
  param([int]$Port)
  $netstat = & netstat.exe -ano
  foreach ($line in $netstat) {
    if ($line -match "LISTENING" -and $line -match ":$Port\s") {
      return $false
    }
  }

  $listener = $null
  try {
    $listener = [System.Net.Sockets.TcpListener]::new(
      [System.Net.IPAddress]::Loopback,
      $Port
    )
    $listener.Start()
    return $true
  } catch {
    return $false
  } finally {
    if ($listener) {
      $listener.Stop()
    }
  }
}

function Select-AvailablePort {
  param(
    [int]$PreferredPort,
    [string]$ServiceName
  )
  for ($port = $PreferredPort; $port -lt ($PreferredPort + 20); $port++) {
    if (Test-LocalPortAvailable -Port $port) {
      if ($port -ne $PreferredPort) {
        Write-Host "$ServiceName port $PreferredPort is busy; using $port."
      }
      return $port
    }
  }
  throw "No free $ServiceName port found near $PreferredPort."
}

if (-not (Test-Path -LiteralPath (Join-Path $frontend "package.json"))) {
  throw "Frontend directory not found: $frontend"
}

$BackendPort = Select-AvailablePort -PreferredPort $BackendPort -ServiceName "backend"
$FrontendPort = Select-AvailablePort -PreferredPort $FrontendPort -ServiceName "frontend"

$env:BACKEND_API_URL = "http://127.0.0.1:$BackendPort"
$backend = Start-Process `
  -FilePath $python `
  -ArgumentList @(
    "-m", "zhihu_api.server",
    "--host", "127.0.0.1",
    "--port", "$BackendPort",
    "--data-dir", (Join-Path $frontend "data")
  ) `
  -WorkingDirectory $workspace `
  -WindowStyle Hidden `
  -PassThru

try {
  $ready = $false
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    Start-Sleep -Milliseconds 250
    try {
      $health = Invoke-RestMethod `
        -Uri "http://127.0.0.1:$BackendPort/api/health" `
        -TimeoutSec 2
      if ($health.status -eq "ok") {
        $ready = $true
        break
      }
    } catch {
      # The service is still starting.
    }
  }
  if (-not $ready) {
    throw "Backend did not start within 10 seconds."
  }

  Write-Host "Backend: http://127.0.0.1:$BackendPort"
  Write-Host "Frontend: http://localhost:$FrontendPort"
  Push-Location $frontend
  try {
    & $npm run dev -- -p $FrontendPort
  } finally {
    Pop-Location
  }
} finally {
  if ($backend -and -not $backend.HasExited) {
    Stop-Process -Id $backend.Id -Force
  }
}
