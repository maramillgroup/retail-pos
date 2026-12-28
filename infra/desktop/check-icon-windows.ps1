# Значок программы — логотип магазина (ADR-0089, п. 8): check-icon-windows.ps1 -Exe <программа>. Ярлыки этой программы
# получают свой значок и сохраняют остальное, чужие не меняются; у окна — большой и малый значок; после снятия всё прежнее.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = "Stop"
$exe = (Resolve-Path $Exe).Path
$shell = New-Object -ComObject WScript.Shell
$pinned = Join-Path $env:APPDATA "Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"
[void](New-Item -ItemType Directory -Force $pinned)
$own = @([Environment]::GetFolderPath("Desktop"), [Environment]::GetFolderPath("Programs"), $pinned) | ForEach-Object { Join-Path $_ "Проверка значка.lnk" }
$other = Join-Path ([Environment]::GetFolderPath("Desktop")) "Чужой.lnk"
foreach ($path in $own + $other) {
  $l = $shell.CreateShortcut($path)
  $l.TargetPath = if ($path -eq $other) { "$env:WINDIR\notepad.exe" } else { $exe }
  $l.Description = "Описание"
  $l.Save()
}
Add-Type -Namespace Check -Name Icon -MemberDefinition @"
[DllImport("user32.dll")] public static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
"@
function Icon([string]$Path) { $shell.CreateShortcut($Path).IconLocation }
function Start-Check([string]$Case) {
  $log = Join-Path $env:RUNNER_TEMP "$Case.log"
  $env:RETAIL_SELFTEST = $Case
  $p = Start-Process -FilePath $exe -RedirectStandardError $log -PassThru
  try {
    foreach ($i in 1..40) {
      Start-Sleep -Seconds 1
      $text = Get-Content $log -Encoding UTF8 -ErrorAction SilentlyContinue
      if (($text -match "значок: ") -and ($text -match "ярлыков")) { break }
    }
    Start-Sleep -Seconds 2
    $p.Refresh()
    $script:icons = @(0, 1) | ForEach-Object { [Check.Icon]::SendMessageW($p.MainWindowHandle, 0x7F, [IntPtr]$_, [IntPtr]::Zero) }
    Get-Content $log -Encoding UTF8 | Write-Host
  } finally {
    if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
    Start-Sleep -Seconds 2
  }
}
try {
  Start-Check "icon"
  foreach ($path in $own) {
    Write-Host "$path -> $(Icon $path)"
    if ((Icon $path) -notmatch "store-icon-[0-9a-f]{16}\.ico,0$") { throw "ярлык без своего значка: $path" }
    $l = $shell.CreateShortcut($path)
    if ($l.TargetPath -ne $exe -or $l.Description -ne "Описание") { throw "в ярлыке изменилось не только изображение: $path" }
  }
  if ((Icon $other) -ne ",0") { throw "изменён чужой ярлык: $(Icon $other)" }
  if ($icons -contains [IntPtr]::Zero) { throw "у окна нет значка: $icons" }
  Start-Check "icon-clear"
  foreach ($path in $own) { if ((Icon $path) -ne ",0") { throw "общий значок не вернулся: $path $(Icon $path)" } }
  Write-Host "Значок ярлыков и окна меняется и возвращается"
} finally {
  Remove-Item $own, $other -ErrorAction SilentlyContinue
}
