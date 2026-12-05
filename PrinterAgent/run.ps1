$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($env:PRINTER_AGENT_ALLOWED_ORIGINS)) {
    $env:PRINTER_AGENT_ALLOWED_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173"
}

$dotnetCommand = Get-Command dotnet -ErrorAction SilentlyContinue
if ($dotnetCommand) {
    $dotnetPath = $dotnetCommand.Source
} else {
    $dotnetPath = "C:\Program Files\dotnet\dotnet.exe"
}

if (-not (Test-Path -LiteralPath $dotnetPath)) {
    throw "The .NET 8 SDK is required. Install it or add dotnet to PATH."
}

& $dotnetPath run --project (Join-Path $PSScriptRoot "PrinterAgent.csproj")
exit $LASTEXITCODE
