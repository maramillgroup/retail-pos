# Сервер ПК на Windows (ADR-0074): запускается, и PostgreSQL берёт Visual C++ Runtime из своей папки, а не из Windows.
#   check-local-server.ps1 -Exe <retail-server.exe> -Data <папка> [-NoRuntime] [-OldRuntime] [-Upgrade]
# -NoRuntime  — в Windows Runtime быть не должно (чистый контейнер); есть — проверка ничего не докажет, это ошибка.
# -OldRuntime — в System32 подложить негодные файлы Runtime: возьмёт PostgreSQL их — не запустится, как на ноутбуке из
#               замечания 460. Только для одноразового контейнера.
# -Upgrade    — следующие запуски на той же базе: обычные; с недоудалённой pg-bin.old и занятым файлом в ней; с
#               программами PostgreSQL от прежней сборки (без Runtime и без отметки), занятыми и свободными.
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
        $lines | Select-Object -Last 20 | Out-String | Write-Host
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
# Папки программ базы: имя и когда создан postgres.exe. Распаковали заново — время другое.
function Get-Programs {
    Get-ChildItem $Data -Directory -Filter "pg-bin*" | Sort-Object Name | ForEach-Object {
        $exe = Join-Path $_.FullName "bin\postgres.exe"
        "$($_.Name) $(if (Test-Path $exe) { (Get-Item $exe).CreationTimeUtc.Ticks })"
    }
}
function Assert-Programs([string]$what, [string[]]$expected) {
    $now = @(Get-Programs)
    if (($now -join "; ") -ne ($expected -join "; ")) { throw "${what}: папки программ базы [$($now -join '; ')], ожидались [$($expected -join '; ')]" }
}
# Остаток прежней сборки, как на ноутбуке из замечания 477: bin уже пуста, остальное на месте.
function New-Leftover {
    $lib = Join-Path $Data "pg-bin.old\lib"
    New-Item -ItemType Directory -Force $lib, (Join-Path $Data "pg-bin.old\bin") | Out-Null
    Set-Content (Join-Path $lib "plpgsql.dll") "прежняя"
    Join-Path $lib "plpgsql.dll"
}
# Держать файл открытым: удалить его и переименовать папку Windows не даст.
function Lock-File([string]$file) { [IO.File]::Open($file, "Open", "Read", "Read") }

Start-Once "Первый запуск"
if ($Upgrade) {
    $id = { (Get-Content (Join-Path $Data "pg-data\global\pg_control") -Encoding Byte -TotalCount 8) -join "," }
    $base = & $id
    $programs = @(Get-Programs)
    if ($programs.Count -ne 1) { throw "после первого запуска папок программ базы: $($programs -join '; ')" }

    # Замечание 477: программы базы распаковываются один раз.
    foreach ($n in "Второй запуск", "Третий запуск") { Start-Once $n; Assert-Programs $n $programs }

    $busy = Lock-File (New-Leftover)
    try { Start-Once "Запуск с занятой pg-bin.old" } finally { $busy.Close() }
    Assert-Programs "Запуск с занятой pg-bin.old" ($programs + "pg-bin.old ")
    Start-Once "pg-bin.old освободилась"
    Assert-Programs "pg-bin.old освободилась" $programs

    # Программы от прежней сборки, их файл занят, рядом занятая pg-bin.old: новые встают в соседнюю папку.
    Remove-Item (Join-Path $Data "pg-bin\archive-id")
    foreach ($n in $names) { Remove-Item (Join-Path $Data "pg-bin\bin\$n") }
    $busy = (Lock-File (New-Leftover)), (Lock-File (Join-Path $Data "pg-bin\lib\plpgsql.dll"))
    try { Start-Once "Обновление, прежние программы заняты" } finally { $busy | ForEach-Object { $_.Close() } }
    Start-Once "Прежние программы освободились"
    $programs = @(Get-Programs)
    if ($programs.Count -ne 1 -or $programs[0] -notmatch "^pg-bin-2 \d") { throw "после обновления папки программ базы: $($programs -join '; ')" }
    Start-Once "Запуск после обновления"
    Assert-Programs "Запуск после обновления" $programs

    # Программы от прежней сборки, ничего не занято.
    Remove-Item (Join-Path $Data "pg-bin-2\archive-id")
    Start-Once "Обновление прежней сборки"
    $programs = @(Get-Programs)
    if ($programs.Count -ne 1 -or $programs[0] -notmatch "^pg-bin \d") { throw "после обновления папки программ базы: $($programs -join '; ')" }

    # Первые 8 байт pg_control — идентификатор базы: тот же, значит, база прежняя, а не созданная заново.
    if ($base -ne (& $id)) { throw "база после обновления создана заново" }
}
