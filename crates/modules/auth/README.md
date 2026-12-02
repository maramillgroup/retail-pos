# Модуль `auth`

Вход по бейджу и PIN, сессии, роли и права (ТЗ 3.7, 4.3, 5.1). ТЗ модуля — [docs/tz/auth.md](../../../docs/tz/auth.md).

| | |
| --- | --- |
| Таблицы | roles, role_permissions, users (учётные поля), badges (миграции `11xxxx`) |
| Права | объявляет `settings.roles`, `settings.security`, `self.pin.change`, `self.look` |
| Публичный интерфейс | `granted` (права сотрудника для проверки доступа), `create_builtin_roles`, `create_user`, `issue_badge` |

| Маршрут `/api/v1/auth` | Доступ | Что делает |
| --- | --- | --- |
| `POST /devices/register` | Public | владелец регистрирует компьютер по e-mail и паролю, получает токен устройства |
| `GET /lock-screen/users` | Device | сотрудники для экрана блокировки |
| `POST /login/pin` | Device | вход по PIN; 5 неверных — пауза 5 минут |
| `POST /login/badge` | Device | вход по бейджу |
| `GET /me` | Session | сотрудник, роль, права, меню по правам |
| `POST /pin/change` | Session | смена своего PIN; временный PIN обязательно меняется при первом входе |
| `GET /roles` | `settings.roles` | роли магазина |

Каждый вход, смена PIN и пауза после неверных PIN пишутся в журнал аудита.
