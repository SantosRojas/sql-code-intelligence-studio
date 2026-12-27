#Requires -Version 5.1
<#
.SYNOPSIS
    Levanta, detiene y supervisa SQL Code Intelligence Studio en Windows
    usando Docker local, Podman local, Podman en WSL o Docker en WSL.

.DESCRIPTION
    Solo administra los servicios web, api y parser definidos en
    docker-compose.yml + docker-compose.local.yml. Nunca inicia ni detiene
    contenedores SQL Server externos.
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [ValidateSet('start', 'stop', 'restart', 'status', 'logs', 'help')]
    [string]$Action = 'start',

    [ValidateSet('auto', 'docker', 'podman', 'wsl-podman', 'wsl-docker')]
    [string]$Runtime = 'auto',

    [string]$Distro = '',

    [switch]$NoBuild,
    [switch]$NoWait,
    [switch]$Help
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false

$script:RepoRoot = Split-Path -Parent $PSScriptRoot
$script:ComposeFiles = @('-f', 'docker-compose.yml', '-f', 'docker-compose.local.yml')
$script:Services = @('web', 'api', 'parser')
$script:ActiveRuntime = $null

function Write-Info {
    param([string]$Message)
    Write-Host "[sql-studio] $Message" -ForegroundColor Cyan
}

function Write-Ok {
    param([string]$Message)
    Write-Host "[sql-studio] $Message" -ForegroundColor Green
}

function Write-WarnMsg {
    param([string]$Message)
    Write-Host "[sql-studio] Aviso: $Message" -ForegroundColor Yellow
}

function Write-ErrMsg {
    param([string]$Message)
    Write-Host "[sql-studio] Error: $Message" -ForegroundColor Red
}

function Show-Usage {
    Write-Host @'
SQL Code Intelligence Studio - lanzador local para Windows

Uso:
  .\sql-studio.cmd [start] [-NoBuild] [-NoWait] [-Runtime <tipo>] [-Distro <nombre>]
  .\sql-studio.cmd stop
  .\sql-studio.cmd restart
  .\sql-studio.cmd status
  .\sql-studio.cmd logs
  .\sql-studio.cmd help

Acciones:
  start     Crea .env si no existe, construye si hace falta y levanta web, api y parser.
            Es la accion por defecto.
  stop      Detiene web, api y parser. No toca contenedores SQL Server externos.
  restart   Detiene y vuelve a levantar el servicio.
  status    Muestra los contenedores del proyecto y comprueba /health/ready.
  logs      Sigue los logs de web, api y parser (Ctrl+C para salir).
  help      Muestra esta ayuda.

Opciones de start/restart:
  -NoBuild  Omite la reconstruccion de imagenes (usa las imagenes locales actuales).
  -NoWait   No espera a que /health/ready responda antes de terminar.

Runtime (deteccion automatica por defecto):
  auto        Prueba Docker local, Podman en WSL, Docker en WSL y Podman local, en ese orden.
  docker      Docker Desktop / Docker Engine con el comando docker disponible en Windows.
  podman      Podman disponible directamente en Windows (podman-compose o podman compose).
  wsl-podman  Podman dentro de WSL (usa podman-compose o podman compose).
  wsl-docker  Docker dentro de WSL (docker compose o docker-compose).

  -Distro <nombre>  Distribucion WSL concreta (por defecto, la distribucion WSL predeterminada).

Ejemplos:
  .\sql-studio.cmd
  .\sql-studio.cmd start -Runtime wsl-podman
  .\sql-studio.cmd status
  .\sql-studio.cmd logs
  .\sql-studio.cmd stop

El servicio queda disponible en http://localhost:<APP_PORT> (8088 por defecto).
El token de acceso es APP_ACCESS_TOKEN de .env; el script lo crea automaticamente
si falta. Revisa SQL_ALLOWED_HOSTS en .env antes de conectar a tu SQL Server real.
'@
}

function ConvertTo-BashSingleQuoted {
    param([AllowEmptyString()][string]$Value)
    if ($null -eq $Value) { return "''" }
    return "'" + $Value.Replace("'", "'\''") + "'"
}

function ConvertTo-WslPath {
    param([string]$Path)
    if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) {
        throw 'WSL no esta instalado o wsl.exe no esta en PATH.'
    }
    $wslArgs = @()
    if (-not [string]::IsNullOrWhiteSpace($Distro)) { $wslArgs += @('-d', $Distro) }
    $wslArgs += @('--', 'wslpath', '-a', '-u', $Path)
    try {
        $converted = & wsl.exe @wslArgs 2>$null | Select-Object -First 1
        if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace([string]$converted)) {
            return ([string]$converted).Trim()
        }
    } catch {
        # Se intenta la conversion manual mas abajo.
    }
    if ($Path -match '^([A-Za-z]):\\(.*)$') {
        $drive = $Matches[1].ToLowerInvariant()
        $rest = $Matches[2] -replace '\\', '/'
        return "/mnt/$drive/$rest"
    }
    throw "No se pudo convertir la ruta '$Path' a una ruta de WSL."
}

function Test-WslBash {
    param([string]$Command)
    if (-not (Get-Command wsl.exe -ErrorAction SilentlyContinue)) { return $false }
    $wslArgs = @()
    if (-not [string]::IsNullOrWhiteSpace($Distro)) { $wslArgs += @('-d', $Distro) }
    $wslArgs += @('--', 'bash', '-lc', $Command)
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & wsl.exe @wslArgs 2>$null | Out-Null
        return ($LASTEXITCODE -eq 0)
    } catch {
        return $false
    } finally {
        $ErrorActionPreference = $previousEap
    }
}

function Get-LocalDockerRuntime {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { return $null }
    try {
        & docker compose version *> $null
        if ($LASTEXITCODE -ne 0) { return $null }
        & docker info *> $null
        if ($LASTEXITCODE -ne 0) { return $null }
    } catch {
        return $null
    }
    return [pscustomobject]@{
        Kind     = 'docker'
        Label    = 'Docker local'
        Mode     = 'local'
        Compose  = @('docker', 'compose')
        Distro   = ''
        WslRepo  = ''
    }
}

function Get-LocalPodmanRuntime {
    if (-not (Get-Command podman -ErrorAction SilentlyContinue)) { return $null }
    try {
        & podman info *> $null
        if ($LASTEXITCODE -ne 0) { return $null }
        if (Get-Command podman-compose -ErrorAction SilentlyContinue) {
            $compose = @('podman-compose')
        } else {
            & podman compose version *> $null
            if ($LASTEXITCODE -ne 0) { return $null }
            $compose = @('podman', 'compose')
        }
    } catch {
        return $null
    }
    return [pscustomobject]@{
        Kind     = 'podman'
        Label    = 'Podman local'
        Mode     = 'local'
        Compose  = $compose
        Distro   = ''
        WslRepo  = ''
    }
}

function New-WslRuntime {
    param(
        [string]$Kind,
        [string]$Label,
        [string[]]$Compose
    )
    $fullLabel = $Label
    if (-not [string]::IsNullOrWhiteSpace($Distro)) { $fullLabel = "$Label ($Distro)" }
    return [pscustomobject]@{
        Kind     = $Kind
        Label    = $fullLabel
        Mode     = 'wsl'
        Compose  = $Compose
        Distro   = $Distro
        WslRepo  = (ConvertTo-WslPath -Path $script:RepoRoot)
    }
}

function Get-WslPodmanRuntime {
    if (-not (Test-WslBash -Command 'command -v podman >/dev/null 2>&1 && podman info >/dev/null 2>&1')) {
        return $null
    }
    if (Test-WslBash -Command 'command -v podman-compose >/dev/null 2>&1') {
        $compose = @('podman-compose')
    } elseif (Test-WslBash -Command 'podman compose version >/dev/null 2>&1') {
        $compose = @('podman', 'compose')
    } else {
        return $null
    }
    return New-WslRuntime -Kind 'wsl-podman' -Label 'Podman en WSL' -Compose $compose
}

function Get-WslDockerRuntime {
    if (-not (Test-WslBash -Command 'command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1')) {
        return $null
    }
    if (Test-WslBash -Command 'docker compose version >/dev/null 2>&1') {
        $compose = @('docker', 'compose')
    } elseif (Test-WslBash -Command 'command -v docker-compose >/dev/null 2>&1') {
        $compose = @('docker-compose')
    } else {
        return $null
    }
    return New-WslRuntime -Kind 'wsl-docker' -Label 'Docker en WSL' -Compose $compose
}

function Resolve-Runtime {
    if ($Runtime -eq 'auto') {
        $order = @('docker', 'wsl-podman', 'wsl-docker', 'podman')
    } else {
        $order = @($Runtime)
    }
    foreach ($kind in $order) {
        $candidate = $null
        switch ($kind) {
            'docker'     { $candidate = Get-LocalDockerRuntime }
            'podman'     { $candidate = Get-LocalPodmanRuntime }
            'wsl-podman' { $candidate = Get-WslPodmanRuntime }
            'wsl-docker' { $candidate = Get-WslDockerRuntime }
        }
        if ($null -ne $candidate) { return $candidate }
    }
    if ($Runtime -ne 'auto') {
        throw "El runtime '$Runtime' no esta disponible o su demonio no responde. Revisa la instalacion o usa -Runtime auto."
    }
    throw 'No se encontro un runtime de contenedores utilizable. Instala Docker Desktop, Podman para Windows o Podman/Docker dentro de WSL (con docker compose o podman-compose).'
}

function Get-DotEnvValues {
    param([string]$Path)
    $values = @{}
    if (-not (Test-Path -LiteralPath $Path)) { return $values }
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
            $key = $Matches[1]
            $value = $Matches[2]
            if ($value.Length -ge 2) {
                $first = $value.Substring(0, 1)
                $last = $value.Substring($value.Length - 1, 1)
                if (($first -eq '"' -and $last -eq '"') -or ($first -eq "'" -and $last -eq "'")) {
                    $value = $value.Substring(1, $value.Length - 2)
                }
            }
            $values[$key] = $value
        }
    }
    return $values
}

function Set-DotEnvValue {
    param(
        [string]$Path,
        [string]$Key,
        [string]$Value
    )
    $text = ''
    if (Test-Path -LiteralPath $Path) {
        $text = [System.IO.File]::ReadAllText($Path)
    }
    $pattern = '(?m)^\s*' + [regex]::Escape($Key) + '\s*=.*$'
    if ([regex]::IsMatch($text, $pattern)) {
        $regex = New-Object System.Text.RegularExpressions.Regex($pattern)
        $replacement = "$Key=$Value".Replace('$', '$$')
        $text = $regex.Replace($text, $replacement, 1)
    } else {
        if ($text.Length -gt 0 -and -not $text.EndsWith("`n")) { $text += "`r`n" }
        $text += "$Key=$Value`r`n"
    }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $text, $utf8NoBom)
}

function New-AccessToken {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    return -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

function Initialize-StudioEnvironment {
    $envPath = Join-Path $script:RepoRoot '.env'
    $examplePath = Join-Path $script:RepoRoot '.env.example'
    if (-not (Test-Path -LiteralPath $envPath)) {
        if (-not (Test-Path -LiteralPath $examplePath)) {
            throw "No se encontro .env ni .env.example en $($script:RepoRoot)."
        }
        Copy-Item -LiteralPath $examplePath -Destination $envPath
        Write-Info 'Se creo .env a partir de .env.example.'
    }

    $values = Get-DotEnvValues -Path $envPath
    $token = ''
    if ($values.ContainsKey('APP_ACCESS_TOKEN')) { $token = [string]$values['APP_ACCESS_TOKEN'] }
    if ([string]::IsNullOrWhiteSpace($token) -or $token.Length -lt 32 -or $token.StartsWith('replace-')) {
        $newToken = New-AccessToken
        Set-DotEnvValue -Path $envPath -Key 'APP_ACCESS_TOKEN' -Value $newToken
        Write-Info 'Se genero un APP_ACCESS_TOKEN aleatorio en .env.'
        $values = Get-DotEnvValues -Path $envPath
    }

    $allowedHosts = ''
    if ($values.ContainsKey('SQL_ALLOWED_HOSTS')) { $allowedHosts = [string]$values['SQL_ALLOWED_HOSTS'] }
    if ([string]::IsNullOrWhiteSpace($allowedHosts)) {
        Set-DotEnvValue -Path $envPath -Key 'SQL_ALLOWED_HOSTS' -Value 'sql01.internal'
        Write-WarnMsg "SQL_ALLOWED_HOSTS estaba vacio; se uso 'sql01.internal'. Edita .env con tus servidores SQL permitidos."
        $values = Get-DotEnvValues -Path $envPath
    }
    return $values
}

function Get-EffectiveSetting {
    param(
        [hashtable]$DotEnv,
        [string]$Name,
        [string]$Default = ''
    )
    $envValue = [Environment]::GetEnvironmentVariable($Name)
    if (-not [string]::IsNullOrWhiteSpace($envValue)) { return $envValue }
    if ($DotEnv.ContainsKey($Name)) {
        $fileValue = [string]$DotEnv[$Name]
        if (-not [string]::IsNullOrWhiteSpace($fileValue)) { return $fileValue }
    }
    return $Default
}

function Get-StudioPort {
    param([hashtable]$DotEnv)
    $raw = Get-EffectiveSetting -DotEnv $DotEnv -Name 'APP_PORT' -Default '8088'
    $port = 0
    if (-not [int]::TryParse($raw, [ref]$port) -or $port -lt 1 -or $port -gt 65535) {
        throw "APP_PORT no es valido: '$raw'."
    }
    return $port
}

function Invoke-Compose {
    param([string[]]$Arguments)
    $rt = $script:ActiveRuntime
    $allArguments = @($script:ComposeFiles) + $Arguments
    if ($rt.Mode -eq 'wsl') {
        $commandParts = @()
        foreach ($part in (@($rt.Compose) + $allArguments)) {
            $commandParts += ConvertTo-BashSingleQuoted -Value ([string]$part)
        }
        $command = 'cd ' + (ConvertTo-BashSingleQuoted -Value $rt.WslRepo) + ' && exec ' + ($commandParts -join ' ')
        $wslArgs = @()
        if (-not [string]::IsNullOrWhiteSpace($rt.Distro)) { $wslArgs += @('-d', $rt.Distro) }
        $wslArgs += @('--', 'bash', '-lc', $command)
        & wsl.exe @wslArgs | Out-Host
        return $LASTEXITCODE
    }

    Push-Location -LiteralPath $script:RepoRoot
    try {
        $exe = [string]$rt.Compose[0]
        $prefix = @()
        if ($rt.Compose.Count -gt 1) {
            $prefix = @($rt.Compose[1..($rt.Compose.Count - 1)])
        }
        & $exe @prefix @allArguments | Out-Host
        return $LASTEXITCODE
    } finally {
        Pop-Location
    }
}

function Test-StudioReady {
    param([int]$Port)
    $url = "http://127.0.0.1:$Port/health/ready"
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
        if ($curl) {
            & $curl.Source -fsS -m 3 $url 2>$null | Out-Null
            return ($LASTEXITCODE -eq 0)
        }
        try {
            $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
            return ($response.StatusCode -eq 200)
        } catch {
            return $false
        }
    } catch {
        return $false
    } finally {
        $ErrorActionPreference = $previousEap
    }
}

function Wait-StudioReady {
    param(
        [int]$Port,
        [int]$TimeoutSeconds = 150
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    do {
        if (Test-StudioReady -Port $Port) { return $true }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    return $false
}

function Start-Studio {
    param(
        [hashtable]$DotEnv,
        [int]$Port,
        [bool]$SkipBuild,
        [bool]$SkipWait
    )
    $token = Get-EffectiveSetting -DotEnv $DotEnv -Name 'APP_ACCESS_TOKEN' -Default ''
    if ([string]::IsNullOrWhiteSpace($token) -or $token.Length -lt 32 -or $token.StartsWith('replace-')) {
        throw 'APP_ACCESS_TOKEN efectivo no es valido: debe tener al menos 32 caracteres (revisa .env y variables de entorno).'
    }
    $allowedHosts = Get-EffectiveSetting -DotEnv $DotEnv -Name 'SQL_ALLOWED_HOSTS' -Default ''
    if ($allowedHosts -match 'sql01\.internal|192\.0\.2\.10') {
        Write-WarnMsg 'SQL_ALLOWED_HOSTS aun contiene valores de ejemplo; edita .env antes de conectar a tu SQL Server real.'
    }

    Write-Info "Runtime seleccionado: $($script:ActiveRuntime.Label)"
    $upArgs = @('up', '-d')
    if (-not $SkipBuild) {
        # podman-compose no siempre recrea al cambiar la imagen tras --build.
        $upArgs += @('--build', '--force-recreate')
    }
    $upArgs += $script:Services
    $code = Invoke-Compose -Arguments $upArgs
    if ($code -ne 0) {
        throw "No se pudo iniciar el servicio (codigo $code)."
    }

    if (-not $SkipWait) {
        Write-Info "Esperando a que el servicio este listo en http://127.0.0.1:$Port ..."
        if (-not (Wait-StudioReady -Port $Port -TimeoutSeconds 150)) {
            throw "El servicio no respondio en http://127.0.0.1:$Port/health/ready. Revisa los logs con '.\sql-studio.cmd logs'."
        }
    }

    Write-Ok 'SQL Code Intelligence Studio esta activo.'
    Write-Host "  URL:   http://localhost:$Port"
    Write-Host "  Token: $token"
    Write-Host '  Logs:  .\sql-studio.cmd logs'
    Write-Host '  Stop:  .\sql-studio.cmd stop'
}

function Stop-Studio {
    Write-Info "Runtime seleccionado: $($script:ActiveRuntime.Label)"
    Write-Info 'Deteniendo web, api y parser (sin tocar contenedores SQL externos)...'
    $code = Invoke-Compose -Arguments (@('stop') + $script:Services)
    if ($code -ne 0) {
        throw "No se pudo detener el servicio (codigo $code)."
    }
    Write-Ok 'Servicio detenido. Los contenedores SQL externos no se modificaron.'
}

function Show-StudioStatus {
    param([int]$Port)
    Write-Info "Runtime seleccionado: $($script:ActiveRuntime.Label)"
    $code = Invoke-Compose -Arguments @('ps')
    if ($code -ne 0) {
        Write-WarnMsg "No se pudo consultar el estado de los contenedores (codigo $code)."
    }
    if (Test-StudioReady -Port $Port) {
        Write-Ok "Servicio activo en http://localhost:$Port (health/ready OK)."
        return 0
    }
    Write-WarnMsg "El servicio no responde en http://127.0.0.1:$Port/health/ready (detenido o iniciandose)."
    return 1
}

$exitCode = 0
try {
    if ($Help -or $Action -eq 'help') {
        Show-Usage
        exit 0
    }

    foreach ($requiredFile in @('docker-compose.yml', 'docker-compose.local.yml')) {
        if (-not (Test-Path -LiteralPath (Join-Path $script:RepoRoot $requiredFile))) {
            throw "No se encontro $requiredFile junto al proyecto ($($script:RepoRoot))."
        }
    }

    $envPath = Join-Path $script:RepoRoot '.env'
    $dotenv = Get-DotEnvValues -Path $envPath
    $port = Get-StudioPort -DotEnv $dotenv
    $script:ActiveRuntime = Resolve-Runtime

    switch ($Action) {
        'start' {
            $dotenv = Initialize-StudioEnvironment
            $port = Get-StudioPort -DotEnv $dotenv
            Start-Studio -DotEnv $dotenv -Port $port -SkipBuild ([bool]$NoBuild) -SkipWait ([bool]$NoWait)
        }
        'stop' {
            Stop-Studio
        }
        'restart' {
            $dotenv = Initialize-StudioEnvironment
            $port = Get-StudioPort -DotEnv $dotenv
            Stop-Studio
            Start-Studio -DotEnv $dotenv -Port $port -SkipBuild ([bool]$NoBuild) -SkipWait ([bool]$NoWait)
        }
        'status' {
            $exitCode = Show-StudioStatus -Port $port
        }
        'logs' {
            $code = Invoke-Compose -Arguments (@('logs', '-f', '--tail=100') + $script:Services)
            if ($code -ne 0 -and $code -ne 130) {
                throw "No se pudieron leer los logs (codigo $code)."
            }
        }
    }
} catch {
    Write-ErrMsg $_.Exception.Message
    exit 1
}
exit $exitCode
