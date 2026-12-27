//! Несколько значений одного фильтра списка (ADR-0101): в адресе — через «;», например `status=draft;posted`.

use std::fmt::Display;
use std::str::FromStr;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// Выбранные значения фильтра. Пусто — фильтра нет: подходит всё.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Many<T>(Vec<T>);

impl<T> Default for Many<T> {
    fn default() -> Self {
        Self(Vec::new())
    }
}

impl<T> Many<T> {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn as_slice(&self) -> &[T] {
        &self.0
    }

    pub fn iter(&self) -> std::slice::Iter<'_, T> {
        self.0.iter()
    }

    /// Подходит строка, для которой верно хотя бы одно выбранное значение; ничего не выбрано — любая.
    pub fn any(&self, fits: impl FnMut(&T) -> bool) -> bool {
        self.is_empty() || self.iter().any(fits)
    }
}

impl<T: PartialEq> Many<T> {
    /// Значение выбрано или фильтра нет.
    pub fn allows(&self, value: &T) -> bool {
        self.any(|v| v == value)
    }
}

impl Many<String> {
    /// Код выбран или фильтра нет.
    pub fn allows_code(&self, value: &str) -> bool {
        self.any(|v| v == value)
    }

    /// Коды через «;» — как в адресе.
    pub fn codes(text: &str) -> Self {
        text.split(';')
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_owned)
            .collect()
    }

    /// Код выбран явно.
    pub fn has(&self, value: &str) -> bool {
        self.iter().any(|v| v == value)
    }
}

impl<T> FromIterator<T> for Many<T> {
    fn from_iter<I: IntoIterator<Item = T>>(values: I) -> Self {
        Self(values.into_iter().collect())
    }
}

impl<T: Display> Serialize for Many<T> {
    fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        let text: Vec<String> = self.iter().map(T::to_string).collect();
        to.serialize_str(&text.join(";"))
    }
}

impl<'de, T> Deserialize<'de> for Many<T>
where
    T: FromStr,
    T::Err: Display,
{
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let text = Option::<String>::deserialize(from)?.unwrap_or_default();
        text.split(';')
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(|v| v.parse().map_err(serde::de::Error::custom))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use super::Many;

    fn parse<T: std::str::FromStr<Err: std::fmt::Display>>(text: &str) -> Result<Many<T>, serde_json::Error> {
        serde_json::from_value(serde_json::Value::String(text.into()))
    }

    #[test]
    fn values_are_split_by_semicolon() {
        let v: Many<String> = parse("draft; posted;").unwrap();
        assert_eq!(v.as_slice(), ["draft", "posted"]);
        assert!(v.allows_code("posted") && !v.allows_code("counting"));
    }

    #[test]
    fn empty_means_no_filter() {
        let v: Many<String> = parse("").unwrap();
        assert!(v.is_empty() && v.allows_code("draft") && !v.has("draft"));
    }

    #[test]
    fn wrong_id_is_an_error() {
        assert!(parse::<Uuid>("не номер").is_err());
    }
}
