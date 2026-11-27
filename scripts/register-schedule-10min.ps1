# Registra tarefa do Windows: crawler a cada 10 minutos (produção).
# Execute uma vez como administrador:  powershell -ExecutionPolicy Bypass -File scripts/register-schedule-10min.ps1

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$taskName = 'CoreSystemsTGR-Crawler-10min'
$scriptPath = Join-Path $root 'scripts\crawl-production.ps1'
$logDir = Join-Path $root 'data\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$scriptPath`" >> `"$logDir\crawl-schedule.log`" 2>&1"
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 10) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description 'CoreSystemsTGR Crawler Hub — pnpm crawl a cada 10 min' -Force

Write-Host "Tarefa '$taskName' criada. Próxima execução em ~1 min, depois a cada 10 min."
Write-Host "Log: $logDir\crawl-schedule.log"
