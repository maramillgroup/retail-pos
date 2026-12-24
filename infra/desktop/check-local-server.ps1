# Сервер ПК на Windows (ADR-0074): запускается, и PostgreSQL берёт Visual C++ Runtime из своей папки, а не из Windows.
#   check-local-server.ps1 -Exe <retail-server.exe> -Data <папка> [-NoRuntime] [-OldRuntime] [-Upgrade]
# -NoRuntime  — в Windows Runtime быть не должно (чистый контейнер); есть — проверка ничего не докажет, это ошибка.
# -OldRuntime — в System32 подложить негодные файлы Runtime: возьмёт PostgreSQL их — не запустится, как на ноутбуке из
#               замечания 460. Только для одноразового контейнера.
# -Upgrade    — второй запуск на той же базе, у которой программы PostgreSQL от прежней сборки: без Runtime и без отметки.
param([string]$Exe, [string]$Data, [switch]$NoRuntime, [switch]$OldRuntime, [switch]$Upgrade)
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$names = "msvcp140.dll", "vcruntime140.dll", "vcruntime140_1.dll"
$system = Join-Path $env:SystemRoot "System32"

function Start-Once([string]$what) {
    $info = New-Object Diagnostics.ProcessStartInfo $Exe, "local --data `"$Data`""
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $p = [Diagnostics.Process]::Start($info)
    $lines = @()
    $port = $null
    while ($null -ne ($line = $p.StandardOutput.ReadLine())) {
        $lines += $line
        if ($line -match "^RETAIL_LOCAL_LISTEN (\d+)") { $port = $Matches[1]; break }
    }
    if (-not $port) {
        $p.WaitForExit()
        $lines | Select-Object -Last 20 | Write-Host
        throw "${what}: сервер ПК не запустился, код $($p.ExitCode)"
    }
    try {
        $r = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/api/v1/core/health"
        if ($r.StatusCode -ne 200) { throw "${what}: сервер ПК не отвечает" }
        # Откуда загружена Runtime: только из папки PostgreSQL внутри папки данных.
        $own = (Get-Item (Join-Path $Data "pg-bin")).FullName
        $found = @{}
        foreach ($pg in Get-Process postgres | Where-Object { $_.Path -and $_.Path.StartsWith($own, "OrdinalIgnoreCase") }) {
            foreach ($m in $pg.Modules | Where-Object { $_.ModuleName -match "^(msvcp|vcruntime|concrt)\d" }) { # msvcp_win.dll — часть самой Windows
                if (-not $m.FileName.StartsWith($own, "OrdinalIgnoreCase")) { throw "${what}: Runtime взята не из папки программы: $($m.FileName)" }
                $found[$m.ModuleName.ToLower()] = $m.FileVersionInfo.FileVersion
            }
        }
        foreach ($n in $names) { if (-not $found.ContainsKey($n)) { throw "${what}: $n не загружен из папки программы" } }
        Write-Host "${what}: база, миграции, API работают; Runtime своя: $(($found.GetEnumerator() | ForEach-Object { "$($_.Key) $($_.Value)" }) -join ', ')"
    } finally {
        # Закрытый вход — сигнал остановиться, как при закрытии программы.
        $p.StandardInput.Close()
        $rest = $p.StandardOutput.ReadToEndAsync()
        if (-not $p.WaitForExit(60000)) { $p.Kill(); throw "${what}: сервер ПК не остановился" }
        [void]$rest
    }
}

if ($NoRuntime) {
    foreach ($n in $names) { if (Test-Path (Join-Path $system $n)) { throw "в этой Windows уже есть $n — проверка чистой Windows невозможна" } }
}
if ($OldRuntime) {
    foreach ($n in $names) { Set-Content -Path (Join-Path $system $n) -Value "не библиотека" }
}
Start-Once "Первый запуск"
if ($Upgrade) {
    $base = Get-Content (Join-Path $Data "pg-data\global\pg_control") -Encoding Byte -TotalCount 8
    Remove-Item (Join-Path $Data "pg-bin\archive-id")
    foreach ($n in $names) { Remove-Item (Join-Path $Data "pg-bin\*\bin\$n") }
    Start-Once "Обновление прежней сборки"
    # Первые 8 байт pg_control — идентификатор базы: тот же, значит, база прежняя, а не созданная заново.
    $now = Get-Content (Join-Path $Data "pg-data\global\pg_control") -Encoding Byte -TotalCount 8
    if (($base -join ",") -ne ($now -join ",")) { throw "база после обновления создана заново" }
}
