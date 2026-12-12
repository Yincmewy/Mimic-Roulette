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

function Find-JavaHome {
    $roots = @(
        $env:JAVA_HOME
        "$env:ProgramFiles\JetBrains\*\jbr"
        "$env:ProgramFiles\Java\jdk*"
        "$env:ProgramFiles\Eclipse Adoptium\jdk*"
        "$env:ProgramFiles\Microsoft\jdk*"
        "$env:USERPROFILE\.jdks\*"
        Get-Command java.exe -All -ErrorAction SilentlyContinue | ForEach-Object { Split-Path -Parent (Split-Path -Parent $_.Source) }
    )
    foreach ($root in $roots) {
        if (-not $root) { continue }
        foreach ($candidate in (Get-Item -Path $root -ErrorAction SilentlyContinue)) {
            $jdk = $candidate.FullName
            if (-not (Test-Path -LiteralPath "$jdk\bin\javac.exe" -PathType Leaf)) { continue }
            if (-not (Test-Path -LiteralPath "$jdk\bin\java.exe" -PathType Leaf)) { continue }
            # java -version writes to stderr even on success in Windows PowerShell.
            $probe = [Diagnostics.ProcessStartInfo]::new("$jdk\bin\java.exe", '-version')
            $probe.UseShellExecute = $false
            $probe.CreateNoWindow = $true
            $probe.RedirectStandardError = $true
            $probe.RedirectStandardOutput = $true
            try { $jvm = [Diagnostics.Process]::Start($probe) }
            catch [System.ComponentModel.Win32Exception] { continue }
            try {
                if (-not $jvm.WaitForExit(5000)) { $jvm.Kill(); continue }
                $version = $jvm.StandardError.ReadToEnd() + $jvm.StandardOutput.ReadToEnd()
                if ($jvm.ExitCode -eq 0 -and $version -match 'version "(\d+)' -and [int]$Matches[1] -ge 17) {
                    return $jdk
                }
            } finally { $jvm.Dispose() }
        }
    }
    throw '找不到可用的 JDK 17 或更高版本。请安装完整 JDK，将 JAVA_HOME 指向含 bin\java.exe 与 bin\javac.exe 的目录。'
}

# A Windows job owns the entire tree, including grandchildren after Gradle's wrapper exits.
# Drain both pipes asynchronously into a bounded in-memory tail (no temporary log files).
function Initialize-ChildProcess {
    if ('MimicChildProcess' -as [type]) { return }
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public sealed class MimicChildProcess : Process {
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool SetInformationJobObject(SafeFileHandle job, int type, byte[] limits, int size);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);
    readonly SafeFileHandle job = CreateJobObject(IntPtr.Zero, null);
    readonly Queue<string> lines = new Queue<string>();

    void Capture(object sender, DataReceivedEventArgs e) {
        if (e.Data == null) return;
        lock (lines) {
            if (lines.Count == 40) lines.Dequeue();
            lines.Enqueue(e.Data);
        }
    }
    public string[] Tail() { lock (lines) return lines.ToArray(); }

    public void Launch(string executable, string args, string directory) {
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION: LimitFlags follows two LARGE_INTEGERs.
        var limits = new byte[IntPtr.Size == 8 ? 144 : 112];
        BitConverter.GetBytes(0x2000).CopyTo(limits, 16);  // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (job.IsInvalid || !SetInformationJobObject(job, 9, limits, limits.Length))
            throw new Win32Exception();
        StartInfo = new ProcessStartInfo(executable, args) {
            WorkingDirectory = directory, CreateNoWindow = true, UseShellExecute = false,
            RedirectStandardOutput = true, RedirectStandardError = true
        };
        OutputDataReceived += Capture;
        ErrorDataReceived += Capture;
        Start();
        if (!AssignProcessToJobObject(job, Handle)) {
            var error = new Win32Exception();
            if (!HasExited) Kill();
            throw error;
        }
        BeginOutputReadLine();
        BeginErrorReadLine();
    }
    protected override void Dispose(bool disposing) {
        if (disposing) job.Dispose();
        base.Dispose(disposing);
    }
}
'@
}

function Start-Child($label, $executable, $arguments, $directory) {
    $children[$label] = [MimicChildProcess]::new()
    $children[$label].Launch($executable, ($arguments -join ' '), $directory)
}

function Stop-WithDiagnostics($label, $reason) {
    $secrets = @(foreach ($name in 'DASHSCOPE_API_KEY','SILICONFLOW_API_KEY','LLM_API_KEY') {
        [Environment]::GetEnvironmentVariable($name)
    })
    $dotenv = Join-Path $PSScriptRoot 'ai_brain/.env'
    if (Test-Path -LiteralPath $dotenv) {
        $secrets += @(Get-Content -LiteralPath $dotenv | ForEach-Object {
            if ($_ -match '^\s*(?:export\s+)?\w+_API_KEY\s*=\s*["'']?([^\s"'']+)') { $Matches[1] }
        })
    }
    Write-Host "[$label] stdout + stderr (last 40 lines)"
    $tail = $children[$label].Tail()
    if (-not $tail.Count) {
        $info = $children[$label].StartInfo
        Write-Host "子进程未输出日志。程序 $($info.FileName)，工作目录 $($info.WorkingDirectory)，JDK $env:JAVA_HOME"
    }
    foreach ($line in $tail) {
        foreach ($secret in $secrets) {
            if ($secret) { $line = $line.Replace($secret, '[redacted]') }
        }
        Write-Host ($line -replace '(?i)\b(?:s[k]-|Bearer\s+)\S+', '[redacted]')
    }
    throw "$label $reason"
}

function Wait-Ready($label, $url, $seconds) {
    $deadline = [DateTime]::UtcNow.AddSeconds($seconds)
    do {
        foreach ($name in $children.Keys) {
            if ($children[$name].HasExited) { Stop-WithDiagnostics $name "exited with code $($children[$name].ExitCode)." }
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
    Stop-WithDiagnostics $label "did not become ready at $url within $seconds seconds."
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

    Set-LaunchEnv CLASSPATH $null
    Set-LaunchEnv JAVA_HOME (Find-JavaHome)
    if ($managed) { Initialize-ChildProcess }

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
        # Run the batch wrapper directly so its diagnostics flow into the same pipes.
        $quotedArgs = foreach ($arg in $args) { '"' + ([string]$arg).Replace('"','""') + '"' }
        Start-Child 'Java' $env:ComSpec (@('/d','/s','/c','.\gradlew.bat','--no-daemon','bootRun') + $quotedArgs) $PSScriptRoot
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
                if ($name -ne 'Java' -and $children[$name].HasExited) { Stop-WithDiagnostics $name "exited with code $($children[$name].ExitCode)." }
            }
            Start-Sleep -Milliseconds 400
        }
        $result = $children.Java.ExitCode
        if ($result -ne 0) { Stop-WithDiagnostics 'Java' "exited with code $result." }
    }
} finally {
    foreach ($process in $children.Values) { $process.Dispose() }
    foreach ($name in $previous.Keys) { [Environment]::SetEnvironmentVariable($name, $previous[$name]) }
    foreach ($name in $added) { [Environment]::SetEnvironmentVariable($name, $null) }
    Pop-Location
}
exit $result
