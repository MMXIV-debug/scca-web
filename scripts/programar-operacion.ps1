param([switch]$Quitar)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$taskNames = @('SCCA-RespaldoDiario', 'SCCA-MonitorDisponibilidad')
if ($Quitar) {
    foreach ($taskName in $taskNames) {
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    }
    Write-Output 'Tareas de operación retiradas.'
    exit
}
$nodeExe = (Get-Command node.exe -ErrorAction Stop).Source
$scriptPath = Join-Path $PSScriptRoot 'operacion.cjs'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 10)
$daily = New-ScheduledTaskTrigger -Daily -At '02:00'
$minute = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$backupAction = New-ScheduledTaskAction -Execute $nodeExe -Argument ('"{0}" respaldo' -f $scriptPath) -WorkingDirectory $projectRoot
$monitorAction = New-ScheduledTaskAction -Execute $nodeExe -Argument ('"{0}" monitor' -f $scriptPath) -WorkingDirectory $projectRoot
Register-ScheduledTask -TaskName $taskNames[0] -Action $backupAction -Trigger $daily -Settings $settings -Description 'SCCA: PostgreSQL y modelos ML; respaldo diario a las 02:00 del equipo.' -Force | Out-Null
Register-ScheduledTask -TaskName $taskNames[1] -Action $monitorAction -Trigger $minute -Settings $settings -Description 'SCCA: disponibilidad de panel, API, ML y PostgreSQL cada minuto.' -Force | Out-Null
Get-ScheduledTask -TaskName $taskNames | Select-Object TaskName, State
