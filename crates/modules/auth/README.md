# Модуль `auth`

Вход по бейджу и PIN, сессии, роли и права (ТЗ 3.7, 4.3, 5.1). ТЗ модуля — [docs/tz/auth.md](../../../docs/tz/auth.md).

| | |
| --- | --- |
| Таблицы | roles, role_permissions, users (учётные поля), badges, face_keys, face_challenges, face_confirms, email_codes, owner_requests, phone_codes, permission_asks (миграции `11xxxx`) |
| Права | объявляет `settings.roles`, `settings.security`, `settings.devices`, `self.pin.change`, `self.look` |
| Публичный интерфейс | `granted` (права сотрудника для проверки доступа), `confirm` (подтверждение важного действия PIN или бейджем), `create_builtin_roles`, `create_user`, `issue_badge`, `services::owner` (коды из писем, новый пароль и пределы обращений до входа, ADR-0110) |

| Маршрут `/api/v1/auth` | Доступ | Что делает |
| --- | --- | --- |
| `POST /devices/register` | Public | владелец регистрирует компьютер по e-mail и паролю, получает токен устройства |
| `POST /devices/register/stores` | Public | магазины владельца по его e-mail и паролю: какой подключить (ADR-0110) |
| `POST /devices/register/people` | Public | сотрудники магазина по e-mail и паролю владельца: чьим сделать телефон (ADR-0107) |
| `GET /devices` | `settings.devices` | устройства магазина: общее или чьё, когда было на связи, открыта ли смена |
| `POST /devices/{id}/unlink` | `settings.devices` + PIN или бейдж | отвязать другое устройство (ADR-0109); личное владельца — только он сам |
| `POST /devices/{id}/owner` | `settings.devices` + PIN или бейдж | сделать устройство личным или общим |
| `POST /devices/{id}/till` | `settings.devices` + PIN или бейдж | касса устройства: общая или отдельная (ADR-0141) |
| `POST /devices/codes` | `settings.devices` + PIN или бейдж | одноразовый код для личного телефона сотрудника (ADR-0117) |
| `POST /devices/codes/{user}/cancel` | `settings.devices` | отменить код |
| `GET /lock-screen/users` | Device | сотрудники для экрана блокировки; на личном устройстве — только его владелец |
| `POST /login/pin` | Device | вход по PIN; 5 неверных — пауза 5 минут |
| `POST /login/badge` | Device | вход по бейджу |
| `POST /login/computer` | Device | вход сотрудника, который уже вошёл на компьютере: сессия для изменений на сервере учёта (ADR-0108) |
| `POST /login/face/start`, `POST /login/face` | Device | вход на телефоне по Face ID: одноразовое задание и подпись телефона (ADR-0096) |
| `GET /face` | Session | чей Face ID включён на этом телефоне |
| `POST /face/start`, `POST /face` | Session + свой PIN | включить Face ID для себя |
| `POST /confirm/face/start`, `POST /confirm/face` | Session | подтверждение операции по Face ID: подпись телефона меняется на код для `Confirmation::Face` (5 минут) |
| `POST /face/off` | Session | выключить свой Face ID |
| `GET /me` | Session | сотрудник, роль, права, меню по правам |
| `GET /confirmers` | Session | кто может подтвердить действие за другого: сотрудники и их права из `BY_ANY` |
| `POST /asks`, `GET /asks/{id}`, `POST /asks/{id}/cancel`, `POST /asks/{id}/answer` | Session | запрос разрешения на телефон (ADR-0121): кто спросил — ждёт ответа и отменяет, кому разрешено — отвечает |
| `POST /computer/{user}/asks`, `GET /computer/{user}/asks/{id}`, `POST /computer/{user}/asks/{id}/cancel` | Device | то же с компьютера: запрос за сотрудника, который на нём работает, и после входа без связи (ADR-0131); телефону — 404, ответа здесь нет |
| `POST /pin/change` | Session | смена своего PIN; временный PIN обязательно меняется при первом входе |
| `POST /password/change` | Session, только владелец | смена пароля владельца, прежний обязателен (ADR-0109) |
| `GET /security/overview` | `settings.security` | для «Обзора»: временные PIN-коды, число устройств |
| `GET /roles` | `settings.roles` | роли магазина |
| `POST /roles/{id}/name` | `settings.roles` | переименовать роль, в том числе встроенную; права не меняются |
| `GET /roles/{id}` | `settings.roles` | роль: права по разделам матрицы 5.2, блоки Главной, можно ли менять права |
| `POST /roles` | `settings.roles` | новая роль: права и блоки Главной из выбранной роли или пустые |
| `POST /roles/{id}` | `settings.roles` + PIN или бейдж | сохранить роль: название, права, блоки Главной; у «Владельца» права не снимаются, у своей роли не снять «Роли и права» |

Ручная скидка (`pos.discount.manual`) — не у роли, а у сотрудника: `users.discount_max_bp` (ADR-0055).

Каждый вход, смена PIN и пауза после неверных PIN пишутся в журнал аудита.

**Подтверждение действия другим сотрудником** (`confirm_by_any`): PIN выбранного сотрудника или его бейдж; у него должно быть право на действие. Для кассы (В2): продажа при нулевом остатке — PIN управляющего.

**Подтверждение действия** (`confirm`, ТЗ 4.3, 5.2). Если у роли право отмечено «PIN» (`role_permissions.require_pin`), действие выполняется только с PIN или бейджем сотрудника, вошедшего в сессию (ADR-0012):
- без подтверждения — ответ 428 `confirm_required`;
- неверный PIN — 422 `wrong_pin`, а не 401, чтобы приложение не завершало сессию;
- счётчик неверных PIN и пауза — общие со входом;
- чем подтверждено, пишется в аудит действия (`confirmed_by`).
