# apps/mobile — программа для телефона

Экраны телефона (ADR-0094). Android — приложение Tauri, iPhone — та же страница в Safari со значком на экране «Домой»
(ADR-0095), её отдаёт сервер учёта под `/phone/`.

- `ui/` — интерфейс. Клиент API, строки, темы и форматы — из программы для компьютера (`@desktop` → `apps/desktop/ui/src`),
  своих запросов и расчётов нет. Свои строки — `ui/src/i18n` (ru и kk, ключи `m.*`).
- Разделы: `app/` — подключение, вход, меню, адреса экранов; `lists/`, `cards/` — списки и карточки; `till/` — касса
  (логика чека — `useSale` из программы для компьютера); `scan/` — камера.
- Экраны, которых на телефоне ещё нет, — вписанные экраны компьютера (`.m-desk`); список — `docs/backlog.md`.

```
pnpm --filter @retail/mobile-ui dev                      # http://127.0.0.1:5174
pnpm --filter @retail/mobile-ui typecheck | lint | test
VITE_API_BASE= pnpm --filter @retail/mobile-ui build     # страница для сервера: запросы — туда, откуда открыта
SEED_FILE=… pnpm --filter @retail/mobile-ui e2e          # нужен сервер с `seed-demo … --goods` и `RETAIL_PHONE_DIR`
ui/looks/ci.sh android                                   # вид всех экранов на наборе телефонов, на своей свежей базе (ADR-0099)
```
