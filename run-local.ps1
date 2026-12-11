# Without switches, run the original foreground Gradle task and forward its arguments.
param([switch]$WithAiBrain, [switch]$Demo, [switch]$WithFrontend, [switch]$Lan)

$ErrorActionPreference = 'Stop'
if ($Demo -and -not $WithAiBrain) { throw '-Demo requires -WithAiBrain.' }
$startFrontend = $WithFrontend -or $Lan
$managed = $WithAiBrain -or $startFrontend
$path = Join-Path $PSScriptRoot '../.mimic-roulette-local/providers.xml'
$added = @()
$previous = @{}
$children = [ordered]@{}

function Set-LaunchEnv($name, $value) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name)
    [Environment]::SetEnvironmentVariable($name, $value)
}

function Start-Child($label, $executable, $arguments, $directory) {
    $children[$label] = Start-Process -FilePath $executable -ArgumentList $arguments `
        -WorkingDirectory $directory -WindowStyle Hidden -PassThru
}

function Wait-Ready($label, $url, $seconds) {
    $deadline = [DateTime]::UtcNow.AddSeconds($seconds)
    do {
        foreach ($name in $children.Keys) {
            if ($children[$name].HasExited) { throw "$name exited with code $($children[$name].ExitCode)." }
        }
        try {
            if ((Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200) {
                Write-Host "$label ready at $url"
                return
            }
        } catch {
            # The endpoint may refuse connections or time out while the service starts.
        }
        Start-Sleep -Milliseconds 300
    } while ([DateTime]::UtcNow -lt $deadline)
    throw "$label did not become ready at $url within $seconds seconds."
}

Push-Location $PSScriptRoot
try {
    if ($managed) {
        $ports = @(8080)
        if ($WithAiBrain) { $ports += 8001 }
        if ($startFrontend) { $ports += 5173 }
        $busy = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port
        foreach ($port in $ports) {
            if ($busy -contains $port) { throw "Port $port is already in use. Stop its owner or free the port before launching." }
        }
    }

    if ($startFrontend) {
        $frontendDir = Join-Path $PSScriptRoot 'frontend'
        $vite = 'node_modules/vite/bin/vite.js'
        if (-not (Test-Path -LiteralPath (Join-Path $frontendDir $vite))) {
            throw 'Install frontend dependencies first: cd frontend; pnpm install --frozen-lockfile'
        }
        $node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
        $bind = '127.0.0.1'
        $webBase = 'http://127.0.0.1:5173'
        if ($Lan) {
            $bind = '0.0.0.0'
            $adapters = [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
                Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -in 'Wireless80211','Ethernet' } |
                Sort-Object { $_.GetIPProperties().GatewayAddresses.Count } -Descending
            $ip = $adapters | ForEach-Object { $_.GetIPProperties().UnicastAddresses } |
                Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' -and $_.Address -notlike '169.254.*' } |
                Select-Object -First 1 -ExpandProperty Address
            if (-not $ip) { throw 'No active LAN IPv4 address found. Connect to Wi-Fi or Ethernet and retry.' }
            $webBase = "http://${ip}:5173"
        }
    }

    if ($WithAiBrain) {
        $python = Join-Path $PSScriptRoot 'ai_brain/.venv/Scripts/python.exe'
        if (-not (Test-Path -LiteralPath $python)) {
            $python = (Get-Command python -CommandType Application | Select-Object -First 1).Source
        }
        Start-Child 'AI brain' $python @('-m','uvicorn','ai_brain.main:app','--host','127.0.0.1','--port','8001') $PSScriptRoot
        Wait-Ready 'AI brain' 'http://127.0.0.1:8001/tts/presets' 45
        Set-LaunchEnv AI_BRAIN_ENABLED true
        Set-LaunchEnv AI_BRAIN_BASE_URL 'http://127.0.0.1:8001'
        if ($Demo) { Set-LaunchEnv AI_BRAIN_DEMO_MODE true }
    }

    if ($startFrontend) {
        Set-LaunchEnv VITE_USE_MOCK false
        Set-LaunchEnv VITE_WS_PORT 8080
        Start-Child 'Frontend' $node @($vite,'--host',$bind,'--port','5173','--strictPort') $frontendDir
        Wait-Ready 'Frontend' 'http://127.0.0.1:5173/' 45
    }
    if ($managed) { Set-LaunchEnv SERVER_PORT 8080 }
    if ($Lan) {
        Set-LaunchEnv MIMIC_JOINBASEURL "$webBase/join"
        Set-LaunchEnv SERVER_ADDRESS '0.0.0.0'
    }

    # Loads this user's DPAPI-encrypted provider settings for the Java process.
    if (Test-Path -LiteralPath $path) {
        $settings = Import-Clixml -LiteralPath $path
        foreach ($name in 'DASHSCOPE_API_KEY','SILICONFLOW_API_KEY','BAILIAN_BASE_URL') {
            if (-not [Environment]::GetEnvironmentVariable($name)) {
                $value = if ($name -eq 'BAILIAN_BASE_URL') { $settings[$name] }
                         else { [System.Net.NetworkCredential]::new('', $settings[$name]).Password }
                [Environment]::SetEnvironmentVariable($name, $value)
                $added += $name
            }
        }
    }

    if (-not $managed) {
        & .\gradlew.bat --no-daemon bootRun @args
        $result = $LASTEXITCODE
    } else {
        # Give Gradle its own process tree so Ctrl+C can also stop its daemon and JVM.
        $quotedArgs = foreach ($arg in $args) { "'" + ([string]$arg).Replace("'","''") + "'" }
        $command = '& .\gradlew.bat --no-daemon bootRun ' + ($quotedArgs -join ' ') + '; exit $LASTEXITCODE'
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
        Start-Child 'Java' 'powershell.exe' @('-NoProfile','-NonInteractive','-EncodedCommand',$encoded) $PSScriptRoot
        Wait-Ready 'Java' 'http://127.0.0.1:8080/' 300
        if ($startFrontend) {
            Write-Host "Create a room: $webBase/#/join"
            Write-Host "Screen: $webBase/#/screen"
            if ($Lan) { Write-Host "Screen with scannable QR: http://${ip}:8080/screen.html" }
            Write-Host "Phone (replace <roomId> with the four-digit room number): $webBase/join/<roomId>"
        }
        Write-Host 'Press Ctrl+C to stop the services started here.'
        while (-not $children.Java.HasExited) {
            foreach ($name in $children.Keys) {
                if ($name -ne 'Java' -and $children[$name].HasExited) { throw "$name exited with code $($children[$name].ExitCode)." }
            }
            Start-Sleep -Milliseconds 400
        }
        $result = $children.Java.ExitCode
    }
} finally {
    foreach ($process in $children.Values) {
        if (-not $process.HasExited) {
            & "$env:SystemRoot\System32\taskkill.exe" /PID $process.Id /T /F > $null
        }
    }
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name]) }
    foreach ($name in $added) { [Environment]::SetEnvironmentVariable($name, $null) }
    Pop-Location
}
exit $result
