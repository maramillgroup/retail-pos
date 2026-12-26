# Системное уведомление Windows из свёрнутого окна (замечание 826): check-notify-windows.ps1 -Exe <программа из target\debug>.
# Программа (RETAIL_SELFTEST=notify) сворачивает окно и показывает два уведомления; они должны лежать в центре
# уведомлений Windows. Из target\debug плагин показывает их от имени PowerShell. Нужна Windows PowerShell 5.1 (WinRT).
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = "Stop"
$appId = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"
[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$log = Join-Path $env:RUNNER_TEMP "notify.log"
$env:RETAIL_SELFTEST = "notify"
$p = Start-Process -FilePath (Resolve-Path $Exe) -RedirectStandardError $log -PassThru
try {
  $texts = @()
  foreach ($i in 1..60) {
    Start-Sleep -Seconds 1
    $texts = @([Windows.UI.Notifications.ToastNotificationManager]::History.GetHistory($appId) | ForEach-Object { $_.Content.InnerText })
    if ($texts -match "2") { break }
  }
  Get-Content $log -Encoding UTF8
  Write-Host "В центре уведомлений Windows: $($texts.Count)"
  $texts | ForEach-Object { Write-Host "  $_" }
  if ($texts.Count -lt 2) { throw "уведомления не показаны" }
} finally {
  if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
}
