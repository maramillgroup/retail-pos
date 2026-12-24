//! Одинаковое — под одним id. Два компьютера без связи заводят один и тот же вид, размер товара или место: id считается
//! из того, что делает запись единственной, поэтому при обмене это одна запись, а не две спорящие (ADR-0063).

use platform::AppResult;
use platform::files::sha256_hex;
use sqlx::PgConnection;
use uuid::{Builder, Uuid};

/// Id записи таблицы `table` по её признакам. Занят (запись с этими признаками переименовали) — обычный новый.
pub async fn same_id(conn: &mut PgConnection, table: &'static str, signs: &[&str]) -> AppResult<Uuid> {
    let id = from_signs(table, signs);
    let taken: bool = sqlx::query_scalar(&format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE id = $1)"))
        .bind(id)
        .fetch_one(conn)
        .await?;
    Ok(if taken { Uuid::now_v7() } else { id })
}

fn from_signs(table: &str, signs: &[&str]) -> Uuid {
    let hex = sha256_hex(format!("{table}\n{}", signs.join("\n")).as_bytes());
    let mut bytes = [0u8; 16];
    for (b, pair) in bytes.iter_mut().zip(hex.as_bytes().chunks(2)) {
        *b = std::str::from_utf8(pair)
            .ok()
            .and_then(|p| u8::from_str_radix(p, 16).ok())
            .unwrap_or(0);
    }
    Builder::from_random_bytes(bytes).into_uuid()
}

#[cfg(test)]
mod tests {
    use super::from_signs;

    #[test]
    fn same_signs_give_the_same_id() {
        assert_eq!(from_signs("skus", &["p", "38"]), from_signs("skus", &["p", "38"]));
        assert_ne!(from_signs("skus", &["p", "38"]), from_signs("skus", &["p", "39"]));
        assert_ne!(from_signs("skus", &["p", "38"]), from_signs("locations", &["p", "38"]));
        assert_ne!(from_signs("skus", &["p3", "8"]), from_signs("skus", &["p", "38"]));
    }
}
