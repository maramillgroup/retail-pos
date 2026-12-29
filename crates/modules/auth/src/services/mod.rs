pub mod asks;
pub mod authz;
pub mod confirm;
pub mod devices;
pub mod face;
pub mod login;
pub mod owner;
pub mod phone;
pub mod rights;
pub mod roles;
pub mod security;
pub mod staff;

/// «Айгерим С.» — имя и первая буква фамилии.
pub(crate) fn display_name(first: &str, last: Option<&str>) -> String {
    match last.and_then(|l| l.chars().next()) {
        Some(initial) => format!("{first} {initial}."),
        None => first.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::display_name;

    #[test]
    fn display_names() {
        assert_eq!(display_name("Айгерим", Some("Сатпаева")), "Айгерим С.");
        assert_eq!(display_name("Дана", None), "Дана");
        assert_eq!(display_name("Дана", Some("")), "Дана");
    }
}
