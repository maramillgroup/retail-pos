# Сервер ПК на Windows без Visual C++ Runtime (ADR-0074): в чистом контейнере Windows Server Core, который удаляется
# после проверки. Сначала Runtime нет вовсе, затем в System32 — негодная.
param([string]$Exe)
$ErrorActionPreference = "Stop"
$image = "mcr.microsoft.com/windows/servercore:ltsc2025"
# На машине сборки служба Docker есть, но может быть не запущена.
Get-Service docker | Format-List Name, Status, StartType | Out-String | Write-Host
if ((Get-Service docker).Status -ne "Running") {
    Set-Service docker -StartupType Manual
    Start-Service docker
}
foreach ($i in 1..3) {
    docker pull --quiet $image
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep 15
}
$dir = Join-Path $env:RUNNER_TEMP "clean-windows"
New-Item -ItemType Directory -Force $dir | Out-Null
Copy-Item $Exe (Join-Path $dir "retail-server.exe")
Copy-Item (Join-Path $PSScriptRoot "check-local-server.ps1") $dir
foreach ($mode in "-NoRuntime -Upgrade", "-OldRuntime") {
    Write-Host "Чистая Windows: $mode"
    docker run --rm -v "${dir}:C:\check:ro" $image powershell -NoProfile -ExecutionPolicy Bypass -Command "& C:\check\check-local-server.ps1 -Exe C:\check\retail-server.exe -Data C:\pc $mode"
    if ($LASTEXITCODE -ne 0) { throw "сервер ПК не работает на чистой Windows ($mode)" }
}
