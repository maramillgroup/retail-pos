# 0011. Подпись Developer ID и нотаризация приложения для macOS

- Статус: принято; в CI подготовлено и **выключено** до появления сертификата
- Дата: 02.12.2026
- Кто решил: заказчик (проверка на macOS 26.2), исполнитель — способ
- Основание в ТЗ: §2.1 п. 1.2 («установщики, подписанные сертификатом разработчика»), риск Р9 (§13.2)

## Контекст
Заказчик проверил ad-hoc сборку `desktop-v0.1.0-dev.4` на MacBook (macOS 26.2, Apple Silicon):
- «Всё равно открыть» не помогает: `spctl` — rejected, запуск — killed (карантин браузера);
- после `xattr -cr` подпись проходит `codesign --verify --deep --strict`, приложение запускается.

Вывод: сборка и ad-hoc подпись исправны, но на новых macOS программа без подписи Developer ID и нотаризации Apple не ставится обычным способом.

## Решение
1. **До сертификата** — ad-hoc подпись и первый запуск через `xattr -cr` (инструкция в `apps/desktop/README.md`). Для клиентов это неприемлемо — риск Р9.
2. **В CI подготовлены подпись и нотаризация** (`desktop-bundle.yml`):
   - если в секретах репозитория есть `APPLE_CERTIFICATE` и `APPLE_API_KEY_P8`, сборка macOS сама переключается на Developer ID: hardened runtime, подпись, нотаризация через Apple notary service (`notarytool`, Tauri 2), штамп нотаризации в приложении;
   - `infra/macos/verify-dmg.sh` в этом режиме требует подпись Developer ID, hardened runtime, `stapler validate` и ответ Gatekeeper «accepted — Notarized Developer ID» для копии с карантином;
   - без секретов сборка идёт как сейчас (ad-hoc).
3. **Секреты вводит заказчик** в GitHub: репозиторий → Settings → Secrets and variables → Actions → New repository secret. Исполнитель их не получает и не видит.

## Что понадобится от заказчика

| № | Что | Где взять | Секрет GitHub |
| --- | --- | --- | --- |
| 1 | Участие в Apple Developer Program — 99 $ в год. На организацию (ТОО) нужен номер D-U-N-S; на ИП — регистрация как физлицо, тогда в окне установки будет имя владельца | developer.apple.com → Account | — |
| 2 | Сертификат **Developer ID Application**, выгруженный с ключом в файл `.p12`, и пароль к нему | Xcode → Settings → Accounts → Manage Certificates → «+» → Developer ID Application; затем «Связка ключей» → экспорт в .p12 | `APPLE_CERTIFICATE` — содержимое .p12 в base64 (`base64 -i cert.p12`), `APPLE_CERTIFICATE_PASSWORD` — пароль |
| 3 | Имя сертификата целиком, вида `Developer ID Application: Имя или организация (ABCDE12345)` | «Связка ключей» → сертификат → имя | `APPLE_SIGNING_IDENTITY` |
| 4 | Ключ App Store Connect API для нотаризации: Issuer ID, Key ID и файл `AuthKey_XXXX.p8` (скачивается один раз) | appstoreconnect.apple.com → Users and Access → Integrations → App Store Connect API → «+», роль Developer | `APPLE_API_ISSUER`, `APPLE_API_KEY` (Key ID), `APPLE_API_KEY_P8` — текст файла .p8 |

После ввода секретов исполнитель ставит метку `desktop-v…`. Первый прогон с подписью проверяется скриптом в CI и установкой на Mac заказчика без Терминала.

## Последствия
- Режим Developer ID в CI ещё ни разу не запускался: без сертификата его не проверить. Первый прогон после ввода секретов — часть приёмки.
- Подпись Windows — отдельное решение заказчика (сертификат подписи кода или облачная подпись); до неё SmartScreen показывает «Неизвестный издатель».
