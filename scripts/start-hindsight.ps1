# Starts a local Hindsight server (API on http://localhost:8888) using the LLM key in .env.
# First run: creates a Python 3.12 venv in a short path (Windows path-length limits) and installs hindsight-api (needs uv: https://docs.astral.sh/uv/).
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

if (Test-Path .env) {
  Get-Content .env | Where-Object { $_ -match '^\s*([A-Z_]+)\s*=\s*(.*)$' } | ForEach-Object {
    $k = $Matches[1]; $v = $Matches[2].Trim()
    if ($v) { Set-Item -Path "Env:$k" -Value $v }
  }
}
if (-not $env:HINDSIGHT_API_LLM_API_KEY) { $env:HINDSIGHT_API_LLM_API_KEY = $env:LLM_API_KEY }
if (-not $env:HINDSIGHT_API_LLM_PROVIDER) { $env:HINDSIGHT_API_LLM_PROVIDER = 'groq' }
if (-not $env:HINDSIGHT_API_LLM_API_KEY) { throw 'Set LLM_API_KEY (or HINDSIGHT_API_LLM_API_KEY) in .env first.' }

$venv = Join-Path $env:USERPROFILE '.cp-hs'
if (-not (Test-Path "$venv\Scripts\hindsight-api.exe")) {
  uv venv $venv --python 3.12
  uv pip install --python "$venv\Scripts\python.exe" hindsight-api
}
Write-Host "Starting Hindsight on http://localhost:8888 (provider: $env:HINDSIGHT_API_LLM_PROVIDER)"
& "$venv\Scripts\hindsight-api.exe"
