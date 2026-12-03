//! Запросы к таблицам модуля catalog. Бизнес-правил здесь нет (ТЗ 3.8).

pub mod locations;
pub mod products;
pub mod references;
pub mod suppliers;

/// Нарушение уникальности PostgreSQL (23505) с именем ограничения.
pub fn unique_violation(e: &sqlx::Error) -> Option<String> {
    match e {
        sqlx::Error::Database(d) if d.code().as_deref() == Some("23505") => {
            Some(d.constraint().unwrap_or_default().to_owned())
        }
        _ => None,
    }
}
