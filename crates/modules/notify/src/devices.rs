//! «Мои устройства» (ADR-0102): что приходит сотруднику на устройство, звук, тихие часы и категории Telegram.

use contracts::notify::{CATEGORIES, Level, NotifyDevice, NotifyMineInput};
use platform::{AppError, AppResult};
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

/// Личные настройки сотрудника для одного его устройства.
pub(crate) struct Mine {
    pub differ: bool,
    pub device: NotifyDevice,
    pub telegram_levels: Vec<String>,
}

#[derive(FromRow)]
struct Row {
    differ: bool,
    levels: Vec<String>,
    sound: bool,
    quiet_from: i32,
    quiet_to: i32,
    telegram_levels: Vec<String>,
}

type Own = (Vec<String>, bool, i32, i32);

pub(crate) async fn load(conn: &mut PgConnection, user: Uuid, device: Option<Uuid>) -> AppResult<Mine> {
    let row: Option<Row> = sqlx::query_as(
        "SELECT differ, levels, sound, quiet_from, quiet_to, telegram_levels FROM notify_user_prefs WHERE user_id = $1",
    )
    .bind(user)
    .fetch_optional(&mut *conn)
    .await?;
    let Some(r) = row else {
        return Ok(Mine {
            differ: false,
            device: NotifyDevice::default(),
            telegram_levels: telegram_default(),
        });
    };
    let own: Option<Own> = if r.differ {
        sqlx::query_as(
            "SELECT levels, sound, quiet_from, quiet_to FROM notify_user_devices WHERE user_id = $1 AND device_id = $2",
        )
        .bind(user)
        .bind(device)
        .fetch_optional(&mut *conn)
        .await?
    } else {
        None
    };
    let (levels, sound, quiet_from, quiet_to) = own.unwrap_or((r.levels, r.sound, r.quiet_from, r.quiet_to));
    Ok(Mine {
        differ: r.differ,
        device: NotifyDevice {
            levels,
            sound,
            quiet_from,
            quiet_to,
        },
        telegram_levels: r.telegram_levels,
    })
}

/// Пока сотрудник не выбрал сам: в Telegram — то, что требует внимания.
pub(crate) fn telegram_default() -> Vec<String> {
    [Level::Error, Level::Warning].map(|l| l.code().to_owned()).to_vec()
}

/// Сейчас тихие часы. Начало и конец совпали — их нет.
pub(crate) fn quiet(d: &NotifyDevice, minute: i32) -> bool {
    if d.quiet_from <= d.quiet_to {
        (d.quiet_from..d.quiet_to).contains(&minute)
    } else {
        minute >= d.quiet_from || minute < d.quiet_to
    }
}

/// Категории по порядку и без повторов; «Ошибки» приходят всегда.
fn checked(levels: &[String]) -> AppResult<Vec<String>> {
    if levels.iter().any(|l| !CATEGORIES.contains(&l.as_str())) {
        return Err(AppError::Validation(i18n::tr("notify-bad-category").into()));
    }
    Ok(CATEGORIES
        .iter()
        .filter(|c| **c == Level::Error.code() || levels.iter().any(|l| l == *c))
        .map(|c| (*c).to_owned())
        .collect())
}

pub(crate) async fn save(
    conn: &mut PgConnection,
    tenant: Uuid,
    user: Uuid,
    device: Option<Uuid>,
    req: &NotifyMineInput,
) -> AppResult<()> {
    let day = 0..24 * 60;
    let was = load(&mut *conn, user, device).await?;
    let mut now = req.device.clone().unwrap_or(was.device);
    if !day.contains(&now.quiet_from) || !day.contains(&now.quiet_to) {
        return Err(AppError::Validation(i18n::tr("quiet-hours-format").into()));
    }
    now.levels = checked(&now.levels)?;
    let telegram = checked(req.telegram_levels.as_ref().unwrap_or(&was.telegram_levels))?;
    let differ = req.differ.unwrap_or(was.differ);
    sqlx::query(
        "INSERT INTO notify_user_prefs (user_id, tenant_id, differ, telegram_levels) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id) DO UPDATE SET differ = EXCLUDED.differ, telegram_levels = EXCLUDED.telegram_levels,
             updated_at = now()",
    )
    .bind(user)
    .bind(tenant)
    .bind(differ)
    .bind(&telegram)
    .execute(&mut *conn)
    .await?;
    if differ {
        // Пока на устройстве ничего не меняли, у него общие настройки.
        let (Some(device), Some(_)) = (device, &req.device) else {
            return Ok(());
        };
        sqlx::query(
            "INSERT INTO notify_user_devices (user_id, device_id, tenant_id, levels, sound, quiet_from, quiet_to)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (user_id, device_id) DO UPDATE SET levels = EXCLUDED.levels, sound = EXCLUDED.sound,
                 quiet_from = EXCLUDED.quiet_from, quiet_to = EXCLUDED.quiet_to",
        )
        .bind(user)
        .bind(device)
        .bind(tenant)
        .bind(&now.levels)
        .bind(now.sound)
        .bind(now.quiet_from)
        .bind(now.quiet_to)
        .execute(&mut *conn)
        .await?;
        return Ok(());
    }
    // Выключили «Различные» — везде становится как на этом устройстве.
    sqlx::query(
        "UPDATE notify_user_prefs SET levels = $2, sound = $3, quiet_from = $4, quiet_to = $5 WHERE user_id = $1",
    )
    .bind(user)
    .bind(&now.levels)
    .bind(now.sound)
    .bind(now.quiet_from)
    .bind(now.quiet_to)
    .execute(&mut *conn)
    .await?;
    sqlx::query("DELETE FROM notify_user_devices WHERE user_id = $1")
        .bind(user)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiet_hours_may_cross_midnight() {
        let at = |from, to| NotifyDevice {
            quiet_from: from,
            quiet_to: to,
            ..NotifyDevice::default()
        };
        let night = at(1320, 480);
        assert!(quiet(&night, 1320) && quiet(&night, 0) && quiet(&night, 479));
        assert!(!quiet(&night, 480) && !quiet(&night, 1319));
        assert!(quiet(&at(60, 120), 60) && !quiet(&at(60, 120), 120));
        assert!(!quiet(&at(0, 0), 0));
    }

    #[test]
    fn errors_always_come() {
        assert_eq!(
            checked(&["digest".into(), "info".into()]).unwrap(),
            ["error", "info", "digest"]
        );
        assert!(checked(&["sms".into()]).is_err());
    }
}
