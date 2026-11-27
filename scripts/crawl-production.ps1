# Roda o crawler apontando para a API de produção.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$keyFile = Join-Path $root 'ADMIN_KEY.production.txt'
if (Test-Path $keyFile) {
  $env:API_KEY = (Get-Content $keyFile -Raw).Trim()
  $env:ADMIN_KEY = $env:API_KEY
} elseif ($env:API_KEY) {
  # ok
} else {
  Write-Error 'Defina API_KEY ou crie ADMIN_KEY.production.txt na raiz do projeto.'
}

$env:API_URL = if ($env:API_URL) { $env:API_URL } else { 'https://api.coresystemstgr.com' }

pnpm crawl
