# Loads this user's DPAPI-encrypted provider settings for this process.
$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot '../.mimic-roulette-local/providers.xml'
$added = @()
Push-Location $PSScriptRoot
try {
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
    & .\gradlew.bat --no-daemon bootRun @args
    $result = $LASTEXITCODE
} finally {
    foreach ($name in $added) { [Environment]::SetEnvironmentVariable($name, $null) }
    Pop-Location
}
exit $result
