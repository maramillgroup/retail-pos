# Сторонний код с правками

- `postgresql_embedded/` — копия crate `postgresql_embedded` 0.20.0 (theseus-rs, лицензия Apache-2.0 OR MIT;
  https://github.com/theseus-rs/postgresql-embedded). Единственная правка — `src/settings.rs`: архив PostgreSQL
  объявлен `static` вместо `const`, чтобы при сборке с `bundled` он попадал в файл сервера на ПК один раз
  (ADR-0047 п. 5, размер установщика). Подключается через `[patch.crates-io]` в корневом `Cargo.toml`.
