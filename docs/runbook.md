# Runbook: развёртывание сервера учёта

Сервер — один бинарный файл `retail-server` под systemd и PostgreSQL 16 (ТЗ 3.2, 4.5). Бинарник собирает только GitHub Actions ([`release-server.yml`](../.github/workflows/release-server.yml)): на серверах ничего не компилируется.

## 1. Сервер разработки (сейчас)

ADR-0002: сервер заказчика за рубежом (AWS, США), **только тестовые данные**.

| Что | Где |
| --- | --- |
| Адрес API | `https://<адрес сервера>/api/v1/…` — адрес в переменной Actions `API_BASE` и в Caddyfile на сервере, в репозитории его нет (ADR-0024); Caddy агента сбыта, блок [`infra/caddy/retail-dev.caddy`](../infra/caddy/retail-dev.caddy) |
| Сервер учёта | `retail-pos.service`, слушает `172.18.0.1:8080` — шлюз сети Docker, снаружи недоступен |
| Бинарники | `/opt/retail-pos/releases/<метка>/retail-server`, рабочий — `/opt/retail-pos/current` |
| Переменные | `/etc/retail-pos/retail.env` (права 600, владелец `retail`), образец — [`.env.example`](../.env.example) |
| База | системный PostgreSQL 16, база `retail`, роли `retail_owner` и `retail_app` ([ADR-0009](adr/0009-tehnicheskie-resheniya-v0.md)) |
| CORS | `RETAIL_CORS_ORIGINS=tauri://localhost,http://tauri.localhost` в `retail.env` — окну приложения ПК разрешены запросы к API |
| Сервер разработки | `RETAIL_DEV_SERVER=1` в `retail.env` — владельцу в программе доступна «Имитация отсутствия связи» ([ADR-0053](adr/0053-imitaciya-otsutstviya-svyazi.md)) и «Проверка без PIN-кодов» ([ADR-0079](adr/0079-proverka-bez-pin-kodov.md)); на рабочем сервере строки нет |
| Регистрация покупателей | `RETAIL_SIGNUP_PER_HOUR` в `retail.env` — сколько покупателей могут зарегистрироваться с одного адреса за час ([ADR-0066](adr/0066-pokupateli.md)); нет строки — 60 |
| Файлы | фото товаров и дефектов — `RETAIL_FILES_DIR=/var/lib/retail-pos/files` в `retail.env`; каталог `/var/lib/retail-pos` создаёт systemd (`StateDirectory`). Входит в резервную копию вместе с БД |
| Ограничения | `Nice=10`, `CPUQuota=50%`, `MemoryMax=256M`, пул БД — 4 соединения: рядом работают агент сбыта и торговый бот |

### Первая установка (один раз)

```bash
sudo useradd --system --no-create-home --shell /usr/sbin/nologin retail
sudo -u postgres psql -v ON_ERROR_STOP=1 -v owner_password=… -v app_password=… -f infra/db/roles.sql
sudo -u postgres createdb -O retail_owner retail
sudo install -d -m 755 /opt/retail-pos/releases
sudo install -d -m 750 -o root -g retail /etc/retail-pos
sudo install -m 600 -o retail -g retail /dev/null /etc/retail-pos/retail.env   # заполнить по .env.example
sudo install -m 644 infra/systemd/retail-pos.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable retail-pos
```

### Выпуск и установка новой версии

1. Поставить метку и отправить её: `git tag server-v0.1.0-dev.N && git push origin server-v0.1.0-dev.N`. GitHub Actions соберёт пробный релиз с `retail-server` и `retail-server.sha256`.
2. На сервере выполнить `GITHUB_TOKEN=… infra/deploy/install-release.sh server-v0.1.0-dev.N`. Скрипт:
   - скачивает бинарник и сверяет sha256;
   - применяет миграции;
   - переключает `current` и перезапускает службу;
   - ждёт ответа `/health`, а если ответа нет — возвращает прежний релиз.
3. Проверить: `curl "$API_BASE/api/v1/core/health"` (адрес — из переменной Actions `API_BASE`).

### Обновление программы на компьютерах (ADR-0105)

1. Сервер учёта обновить раньше компьютеров (выше). До метки сервера — описание версии для владельцев (ADR-0137): `crates/modules/core/changes/{ru,kk}/<сборка>.md` (дата выпуска, строки «- **Название.** Описание») и строка в `changes.rs`; без него сервер не соберётся.
2. Метка `desktop-v…` собирает установщики, файлы обновления с подписями и `desktop-update.json` в релизе.
   До шага 3 «Обновление программы» (Actions › Run workflow) должно пройти на Windows и Mac: программа обновляется и со значком магазина. Машину `macos-latest` не дают — выбрать другую на Apple Silicon, например `macos-26`.
3. На сервере: `infra/deploy/publish-desktop.sh desktop-v0.1.0-b1.22`. Программы покажут значок загрузки, магазины получат уведомление.
   Ссылка «Подробнее об обновлении» ведёт на страницу этого сервера `/api/v1/core/changes/<версия>`. Появится сайт — задать `RETAIL_CHANGES_URL=https://…/{version}?lang={lang}` и перезапустить службу, программу обновлять не нужно.
4. Что предлагается сейчас: `retail-server desktop-release show`. Больше не предлагать: `infra/deploy/publish-desktop.sh off`; уже установленное это не меняет.
5. Ключ подписи: секреты Actions `TAURI_SIGNING_PRIVATE_KEY` и `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, переменная `UPDATE_PUBKEY`. Не менять и хранить вторую копию отдельно: программы с прежним открытым ключом обновления с новым не примут.

### Откат

`sudo ln -sfn /opt/retail-pos/releases/<прежняя метка> /opt/retail-pos/current && sudo systemctl restart retail-pos`.

Миграции обратимы (ТЗ 4.2), но откатываются только вручную: `retail-server migrate-undo` откатывает **все** миграции. Поэтому на рабочем сервере откат версии со схемой БД делается из резервной копии.

### Изменение Caddy (общий с агентом сбыта)

1. Сохранить копию: `sudo cp /opt/sales-agent/caddy/Caddyfile /opt/sales-agent/caddy/Caddyfile.bak-<дата>`.
2. Проверить новый файл внутри контейнера: `docker cp new.Caddyfile sales-agent-caddy-1:/tmp/Caddyfile && docker exec sales-agent-caddy-1 caddy validate --config /tmp/Caddyfile --adapter caddyfile`.
3. Записать **на место**, сохранив inode: `sudo sh -c 'cat new.Caddyfile > /opt/sales-agent/caddy/Caddyfile'`. Файл подключён в контейнер по одному файлу, поэтому замена файла новым контейнер не увидит.
4. Применить без остановки: `docker exec sales-agent-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile`.
5. Проверить агента сбыта (`/health` → 200) и сервер учёта.

Со сборки b1.16 в блоке сервера учёта нужен `handle /reg/*` (страница регистрации покупателя, ADR-0066): без него QR-код ведёт на «Not found».

### Программа для телефона в браузере (ADR-0095)

1. В `retail.env` добавить `RETAIL_PHONE_DIR=/opt/retail-pos/current/phone`. Файлы приходят вместе с релизом сервера, `install-release.sh` раскладывает их сам.
2. В блоке сервера учёта в Caddy нужен `handle /phone*` ([`infra/caddy/retail-dev.caddy`](../infra/caddy/retail-dev.caddy)); порядок — «Изменение Caddy» выше.
3. Проверить: `<адрес сервера>/phone/` открывается, в «Подключение телефона» магазин отвечает.
4. На iPhone: открыть адрес в Safari, «Поделиться» → «На экран „Домой“», дальше — только с этого значка. Подключать телефон нужно уже в программе со значка: у неё своё хранилище, не то, что у вкладки Safari.

### Уведомления на заблокированный экран телефона (ADR-0104)

1. На сервере создать ключ и сразу записать в файл, не выводя на экран: `/opt/retail-pos/current/retail-server push-key | sudo tee -a /etc/retail-pos/retail.env > /dev/null`. У каждого сервера свой ключ; права файла остаются 600.
2. Перезапустить: `sudo systemctl restart retail-pos`. Серверу нужен выход на `web.push.apple.com` и `fcm.googleapis.com`.
3. На телефоне: «Настройки › Уведомления › Мои устройства», включить «На заблокированном экране», заблокировать телефон и вызвать событие с компьютера.
4. Ключ не менять без нужды: после замены телефоны подключатся заново только при следующем входе. Причины отказов — в журнале сервера, строки `push:`.

### Помощник: ключи, модели, поддержка (ADR-0069)

1. Ключи — секреты Actions: `ANTHROPIC_API_KEY`; `YANDEX_SPEECH_API_KEY` — только если речь распознаёт Yandex. Запустить «AI keys» в Actions для нужного сервера, затем на сервере `GITHUB_TOKEN=… infra/deploy/install-ai-keys.sh dev`.
2. Какой службе и модели отправлять каждую задачу: `retail-server ai-config show`. Изменить — `retail-server ai-config set <chat|receipt|speech|limits|links> '<json>'`; в JSON — только отличия от значений по умолчанию, действует со следующего вопроса, без новой сборки и без перезапуска. Примеры:
   - другая модель: `ai-config set chat '{"model":"…"}'` (если её цены нет в `prices`, расход считается по самой дорогой из указанных);
   - своя модель, которая понимает запросы Claude: `ai-config set chat '{"base_url":"http://…","model":"…","key_env":""}'`;
   - предел магазина в месяц, в центах: `ai-config set limits '{"month_cents":2000}'`;
   - голосовой ввод через свой сервер Whisper (пока он не задан, микрофона в программе нет): `ai-config set speech '{"enabled":true,"base_url":"http://…","model":"large-v3-turbo"}'`. Подойдёт любой сервер, который принимает запись на `/v1/audio/transcriptions`; имя переменной с ключом — `key_env`, один язык вместо автоматического — `"options":{"language":"ru"}`;
   - голосовой ввод через Yandex SpeechKit: `ai-config set speech '{"enabled":true,"provider":"yandex","model":"general","key_env":"YANDEX_SPEECH_API_KEY","second_nano":150000,"min_seconds":15}'` (цена секунды — с запасом к 0,0673 ₸);
   - свой ИИ владельца (ADR-0130): выключить — `ai-config set links '{"enabled":false}'`; разрешить ещё одну службу — `ai-config set links '{"services":{"claude.ai":"Claude","claude.com":"Claude","chatgpt.com":"ChatGPT","<узел адреса возврата службы>":"<название>"}}'`. Нужны `handle /mcp*` и `handle /.well-known/oauth-*` в Caddy ([`infra/caddy/retail-dev.caddy`](../infra/caddy/retail-dev.caddy)). Проверка: `curl https://<адрес сервера>/.well-known/oauth-protected-resource/mcp` показывает этот же адрес;
   - включив голосовой ввод, вернуть о нём раздел «Голосом» в статью «Помощник» (ru и kk) и строку в «Что нового».
3. Обращения: `retail-server support-code` печатает код; отправить его боту из чата, где будет отвечать поддержка. Нового кода достаточно, чтобы сменить чат.

### Демо-данные

`retail-server seed-demo <e-mail>` с переменными из `retail.env` создаёт демо-магазин и печатает пароль владельца, временные PIN и коды бейджей. Только тестовые данные.

### Новый пустой магазин

`retail-server create-store <файл.json>` с переменными из `retail.env` создаёт магазин с одним владельцем: роли, категории, размеры и причины есть, товаров, документов и других сотрудников нет. Команда печатает пароль для регистрации компьютера, временный PIN и код бейджа владельца; показываются они один раз.

```json
{
  "name": "Название магазина",
  "city": "Город",
  "owner_email": "e-mail владельца",
  "owner_first_name": "Имя",
  "owner_last_name": "",
  "legal_form": "kz_ip",
  "legal_name": "",
  "tax_id": "",
  "new_product_gender": "female"
}
```

- Обязательны название, город, e-mail и имя владельца. Организацию и БИН/ИИН можно заполнить потом в «Профиле компании».
- E-mail — не тот, что у владельца другого магазина на этом сервере, в том числе демо-магазина.
- Файл хранить только на сервере, в репозиторий не класть; после создания удалить.
- Другие магазины сервера команда не меняет.

### Магазины, которые создают сами владельцы (ADR-0110)

- `RETAIL_STORE_SIGNUP=1` в `retail.env` и перезапуск службы — на первом экране программы появляется «Создать магазин». Убрать строку — кнопка исчезает, созданные магазины работают дальше.
- Пределы — `RETAIL_STORES_PER_HOUR` (с одного адреса в интернете), `RETAIL_STORES_PER_DAY` (всего), `RETAIL_MAILS_PER_DAY`.
- Письма с кодами — `RETAIL_SMTP_HOST`, `RETAIL_SMTP_USER`, `RETAIL_SMTP_PASSWORD`, `RETAIL_MAIL_FROM`; права файла — 600. Для Gmail — `smtp.gmail.com` и «пароль приложения» (нужна двухэтапная проверка), до 500 писем в сутки. Проверка: `curl -s <сервер>/api/v1/owner/signup` отвечает `"mail":true`, затем пройти «Забыли пароль?».
- Письма не уходят — причина в журнале службы, без адресов.

### Резервные копии магазинов (ADR-0068)

- **Настройка** (`retail.env`): `RETAIL_BACKUPS_DIR` — папка, `RETAIL_BACKUP_KEY` — ключ (`openssl rand -hex 32`). Ключ хранить и отдельно от сервера: без него копии не открыть. Задать до первой копии и больше не менять.
- **Когда**: ночью после 03:00 по времени магазина, хранятся 30 дней. Сбой — уведомление владельцу и запись в журнале службы.
- **Один магазин** восстанавливает владелец в программе: «Настройки › Связь и копии › Восстановить из копии».
- **Весь сервер** (отказ диска): поставить систему заново (раздел 2), вернуть прежние `RETAIL_BACKUP_KEY` и базу из дампа PostgreSQL. Копия магазина подходит только к магазину с тем же кодом, поэтому без дампа базы её загрузить некуда: дамп (`pg_dump -Fc`) делать отдельно и хранить не на этом сервере.
- Папка копий лежит на том же диске, что и база: до переноса в РК это защита от ошибки человека, а не от отказа диска.

## 2. Перенос на сервер в РК (до реальных персональных данных, ADR-0002)

Срок — до регистрации реальных покупателей и до опытной эксплуатации (В3, В9). На сервере разработки только тестовые данные, поэтому данные **не переносятся**: в РК ставится чистая система.

1. **Сервер.** Арендовать у провайдера с ЦОД в РК (вопрос В3): Ubuntu Server 24.04 LTS x86_64, от 2 vCPU и 4 ГБ. Открыть наружу только 22 (по ключу), 80 и 443.
2. **База.** Установить PostgreSQL 16, выполнить `infra/db/roles.sql` с новыми паролями, создать базу `retail`.
3. **Служба.** Пользователь `retail`, каталоги, `retail.env` с новыми секретами (`openssl rand -hex 32` для `RETAIL_SESSION_SECRET`), установить `retail-pos.service`. Сервер слушает `127.0.0.1:8080`.
4. **Веб-сервер.** Caddy с доменом магазина (`api.<домен>`), сертификат Let's Encrypt, наружу только `/api/*`, `/reg/*` (страница регистрации покупателя, ADR-0066) `/phone*` (программа для телефона, ADR-0095), `/mcp*` и `/.well-known/oauth-*` (свой ИИ владельца, ADR-0130). Сменился адрес — владельцы подключают свой ИИ заново.
5. **Релиз.** `install-release.sh` с той же меткой, что проверена на сервере разработки.
6. **Резервные копии** (ТЗ 4.2): ночная копия и WAL-архивирование в отдельное хранилище в РК (копии магазинов делает сервер, ADR-0068; отдельное хранилище и WAL настраиваются при переносе). До их проверки реальные данные не заводятся.
7. **Магазин.** Владелец заводится командой сервера, компьютеры регистрируются заново на новом адресе. Адрес сервера в приложении ПК меняется настройкой.
8. **Сервер разработки** остаётся для тестов следующих вех; реальные данные туда не попадают.
