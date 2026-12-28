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

# Окно открыто, но работают в другой программе (notify-behind, замечание 1202).
$log = Join-Path $env:RUNNER_TEMP "notify-behind.log"
$env:RETAIL_SELFTEST = "notify-behind"
$shell = New-Object -ComObject WScript.Shell
function Wait-Log([string]$Text, [string]$Why, [scriptblock]$Each) {
  foreach ($i in 1..40) {
    & $Each
    Start-Sleep -Seconds 1
    if ((Get-Content $log -Encoding UTF8 -ErrorAction SilentlyContinue) -match $Text) { return }
  }
  Get-Content $log -Encoding UTF8
  throw $Why
}
Add-Type -Namespace Check -Name Win -MemberDefinition @"
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
"@
# Windows отдаёт передний план чужому окну только после нажатия клавиши — Alt.
function Set-Front([int]$Id) {
  $front = [uint32]0
  [void][Check.Win]::GetWindowThreadProcessId([Check.Win]::GetForegroundWindow(), [ref]$front)
  if ($front -eq $Id) { return }
  Write-Host "впереди $((Get-Process -Id $front -ErrorAction SilentlyContinue).ProcessName), нужна $((Get-Process -Id $Id).ProcessName)"
  $shell.SendKeys("%")
  [void]$shell.AppActivate($Id)
}
$other = $null
$p = Start-Process -FilePath (Resolve-Path $Exe) -RedirectStandardError $log -PassThru
try {
  Wait-Log "за окном: window_open" "работают в программе, а система показала уведомление" { Set-Front $p.Id }
  $other = Start-Process notepad -PassThru
  Wait-Log "впереди, уведомление показано" "работают в другой программе, а уведомления нет" { if (-not $other.HasExited) { Set-Front $other.Id } }
  Get-Content $log -Encoding UTF8
  Write-Host "Окно закрыто другой программой: уведомление показано"
} finally {
  foreach ($x in $p, $other) { if ($x -and -not $x.HasExited) { Stop-Process -Id $x.Id -Force } }
}
