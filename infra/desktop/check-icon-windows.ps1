# Значок программы — логотип магазина (ADR-0089, п. 8). Ярлыки этой программы получают свой значок и сохраняют
# остальное, чужие не меняются; у окна — большой и малый значок; после снятия всё прежнее.
#   check-icon-windows.ps1 -Exe <программа>        — ярлыки создаёт сам
#   check-icon-windows.ps1 -Setup <установщик>     — ставит программу; ярлыки настоящие, код программы в них (по нему
#                                                    Windows показывает её уведомления) должен остаться
param([string]$Exe, [string]$Setup)
$ErrorActionPreference = "Stop"
$desktop = [Environment]::GetFolderPath("Desktop")
$programs = [Environment]::GetFolderPath("Programs")
$pinned = Join-Path $env:APPDATA "Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"
[void](New-Item -ItemType Directory -Force $pinned)
$shell = New-Object -ComObject Shell.Application
# С нулём в конце: та же строка есть внутри пути к файлу значка.
$appId = [Text.Encoding]::Unicode.GetBytes("kz.maramill.retail`0")

# Ярлык с русским именем: WScript.Shell пишет только латиницу, поэтому переименовывается готовый.
function New-Link([string]$Path, [string]$Target) {
  $tmp = Join-Path $env:RUNNER_TEMP "check-icon.lnk"
  $l = (New-Object -ComObject WScript.Shell).CreateShortcut($tmp)
  $l.TargetPath = $Target
  $l.Description = "keep"
  $l.Save()
  Move-Item -Force $tmp $Path
}
function Get-Link([string]$Path) {
  $link = $shell.NameSpace((Split-Path $Path)).ParseName((Split-Path $Path -Leaf)).GetLink
  $icon = ""
  [void]$link.GetIconLocation([ref]$icon)
  $hex = [BitConverter]::ToString([IO.File]::ReadAllBytes($Path))
  [pscustomobject]@{ Icon = $icon; Rest = "$($link.Path)|$($link.Description)|$($link.Arguments)|$($hex.Contains([BitConverter]::ToString($appId)))" }
}
Add-Type -Namespace Check -Name Icon -MemberDefinition @"
[DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
"@
function Start-Check([string]$Case, [int]$Times) {
  $log = Join-Path $env:RUNNER_TEMP "$Case.log"
  $env:RETAIL_SELFTEST = $Case
  $p = Start-Process -FilePath $exe -RedirectStandardError $log -PassThru
  try {
    foreach ($i in 1..60) {
      Start-Sleep -Seconds 1
      $text = Get-Content $log -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
      # Ярлыки проверяются после смены значка, а когда он уже стоял — ещё и при запуске.
      if (($text -match "значок: ") -and ([regex]::Matches($text, "shortcuts").Count -ge $Times)) { break }
    }
    $p.Refresh()
    $script:icons = @(0, 1) | ForEach-Object { [Check.Icon]::SendMessageW($p.MainWindowHandle, 0x7F, [IntPtr]$_, [IntPtr]::Zero) }
    Write-Host $text
  } finally {
    if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
    Start-Sleep -Seconds 2
  }
}

$name = "Учёт магазина.lnk"
if ($Setup) {
  Start-Process -FilePath (Resolve-Path $Setup).Path -ArgumentList "/S" -Wait
  $exe = (Get-ChildItem $env:LOCALAPPDATA -Recurse -Depth 2 -Filter "retail-desktop.exe" -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
  if (-not $exe) { throw "программа не установилась" }
  $own = @(@($desktop, $programs) | ForEach-Object { Get-ChildItem $_ -Recurse -Filter "*.lnk" } | Where-Object { (Get-Link $_.FullName).Rest.StartsWith("$exe|") } | ForEach-Object FullName)
  if ($own.Count -eq 0) { throw "установщик не создал ярлыков" }
} else {
  $exe = (Resolve-Path $Exe).Path
  $own = @($desktop, $programs, $pinned) | ForEach-Object { Join-Path $_ $name }
  foreach ($path in $own) { New-Link $path $exe }
}
$other = Join-Path $desktop "Чужой.lnk"
New-Link $other "$env:WINDIR\notepad.exe"

$before = @{}
foreach ($path in @($own) + $other) { $before[$path] = Get-Link $path; Write-Host "$path | $($before[$path].Icon) | $($before[$path].Rest)" }
if ($Setup -and -not ($before.Values.Rest -match "True$")) { throw "в ярлыках установщика нет кода программы" }
Start-Check "icon" 1
foreach ($path in $own) {
  $now = Get-Link $path
  Write-Host "$path -> $($now.Icon)"
  if ($now.Icon -notmatch "store-icon-[0-9a-f]{16}\.ico$" -or -not (Test-Path $now.Icon)) { throw "ярлык без своего значка: $path $($now.Icon)" }
  if ($now.Rest -ne $before[$path].Rest) { throw "в ярлыке изменился не только значок: $($now.Rest)" }
}
$now = Get-Link $other
if ("$($now.Icon)|$($now.Rest)" -ne "$($before[$other].Icon)|$($before[$other].Rest)") { throw "изменён чужой ярлык" }
if ($icons -contains [IntPtr]::Zero) { throw "у окна нет значка: $icons" }
Start-Check "icon-clear" 2
foreach ($path in $own) {
  $now = Get-Link $path
  if ($now.Icon -match "store-icon" -or $now.Rest -ne $before[$path].Rest) { throw "общий значок не вернулся: $path $($now.Icon)" }
}
Write-Host "Значок ярлыков и окна меняется и возвращается"
