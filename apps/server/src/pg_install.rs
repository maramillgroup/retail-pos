//! Распакованные программы PostgreSQL сервера на ПК (ADR-0044 п. 1, ADR-0074): папка `pg-bin` рядом с базой.
//! Программа обновилась — вместе с ней обновляются и они; папка базы (`pg-data`) здесь не упоминается и не меняется.
//!
//! Новые программы распаковываются в свободную папку: `pg-bin`, а занята — `pg-bin-2`, `pg-bin-3`… Прежние папки
//! удаляются, как получится: файл держит антивирус или невышедшая база — удалятся при следующем запуске. Запуск от этого
//! не зависит (замечание 477).

use std::path::{Path, PathBuf};

use platform::{AppError, AppResult};

/// Файл с отпечатком архива, из которого распакованы программы.
const MARK: &str = "archive-id";
const NAME: &str = "pg-bin";
/// Столько занятых папок подряд бывает, только если папка данных недоступна вовсе.
const MAX_DIRS: u32 = 50;

/// Папки программ PostgreSQL в папке данных. Встроенный архив распаковывается прямо в папку (`pg-bin/bin`), скачанный
/// при разработке — в папку версии (`pg-bin/bin`).
#[derive(Clone)]
pub struct PgInstall {
    data: PathBuf,
    /// Отпечаток архива внутри этой версии программы; `None` — архив не встроен (разработка).
    archive: Option<String>,
    /// Без этих файлов база не заработает.
    required: &'static [&'static str],
}

fn dirs(parent: &Path, wanted: impl Fn(&str) -> bool) -> Vec<PathBuf> {
    let mut all: Vec<PathBuf> = std::fs::read_dir(parent)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|e| wanted(&e.file_name().to_string_lossy()))
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    all.sort();
    all
}

impl PgInstall {
    pub fn new(data: &Path, archive: Option<String>, required: &'static [&'static str]) -> Self {
        Self {
            data: data.to_owned(),
            archive,
            required,
        }
    }

    /// Все папки программ, вместе с `pg-bin.old` прежних сборок.
    fn all(&self) -> Vec<PathBuf> {
        dirs(&self.data, |name| {
            name.strip_prefix(NAME)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with(['-', '.']))
        })
    }

    /// Почему программы из этой папки не подходят; `None` — подходят: целы и распакованы из архива этой версии.
    fn unfit(&self, dir: &Path) -> Option<String> {
        if let Some(id) = &self.archive {
            match std::fs::read_to_string(dir.join(MARK)) {
                Ok(mark) if mark.trim() == id => {}
                Ok(mark) => return Some(format!("отпечаток {}, нужен {id}", mark.trim())),
                Err(e) => return Some(format!("нет отпечатка: {e}")),
            }
        }
        let mut roots = dirs(dir, |name| name.starts_with(|c: char| c.is_ascii_digit()));
        if roots.is_empty() {
            roots.push(dir.to_owned());
        }
        roots
            .iter()
            .flat_map(|v| self.required.iter().map(|f| v.join(f)))
            .find_map(|f| match f.try_exists() {
                Ok(true) => None,
                Ok(false) => Some(format!("нет файла {}", f.display())),
                Err(e) => Some(format!("не читается файл {}: {e}", f.display())),
            })
    }

    /// Папка с программами этой версии. Нет такой — почему не подошла каждая, остаётся в журнале.
    pub fn current(&self) -> Option<PathBuf> {
        self.all().into_iter().find(|dir| match self.unfit(dir) {
            None => true,
            Some(why) => {
                tracing::info!(dir = %dir.display(), why, "local: программы базы из этой папки не подходят");
                false
            }
        })
    }

    /// Свободное имя папки для новых программ. Саму папку создаёт распаковка: существующую она считает готовой.
    pub fn fresh(&self) -> AppResult<PathBuf> {
        for n in 1..=MAX_DIRS {
            let dir = self.data.join(match n {
                1 => NAME.to_owned(),
                n => format!("{NAME}-{n}"),
            });
            // Недоудалённая папка в Windows отвечает «нет доступа» — это тоже занято.
            if matches!(std::fs::symlink_metadata(&dir), Err(e) if e.kind() == std::io::ErrorKind::NotFound) {
                return Ok(dir);
            }
        }
        Err(AppError::Internal(format!(
            "программы базы не обновлены: в папке {} нет свободного имени",
            self.data.display()
        )))
    }

    /// Программы распакованы — записать, из какого архива.
    pub fn mark(&self, dir: &Path) {
        if let Some(id) = &self.archive
            && let Err(e) = std::fs::write(dir.join(MARK), id)
        {
            tracing::warn!(error = %e, "local: отметка о версии программ базы не записана");
        }
    }

    /// Удалить папки программ, кроме `keep`, и временные папки прерванной распаковки. Что занято — остаётся до следующего запуска.
    pub fn clean(&self, keep: Option<&Path>) {
        let broken = dirs(&self.data, |name| name.starts_with(".tmp"));
        for dir in self.all().into_iter().chain(broken) {
            if keep == Some(dir.as_path()) {
                continue;
            }
            // Отметка — первой: удалённая наполовину папка не сойдёт за целую.
            let gone = match std::fs::remove_file(dir.join(MARK)) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
                _ => std::fs::remove_dir_all(&dir),
            };
            if let Err(e) = gone {
                tracing::info!(dir = %dir.display(), error = %e, "local: прежние программы базы пока не удалены");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILES: &[&str] = &["bin/postgres.exe", "bin/msvcp140.dll"];

    struct Pc(PathBuf);

    impl Pc {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!("retail-pg-{}", uuid::Uuid::now_v7()));
            std::fs::create_dir_all(dir.join("pg-data")).unwrap();
            std::fs::write(dir.join("pg-data/PG_VERSION"), "16").unwrap();
            std::fs::write(dir.join("pg-password"), "x").unwrap();
            Self(dir)
        }

        fn unpack(&self, dir: &str, files: &[&str]) {
            for f in files {
                let p = self.0.join(dir).join(f);
                std::fs::create_dir_all(p.parent().unwrap()).unwrap();
                std::fs::write(p, "x").unwrap();
            }
        }

        fn install(&self, archive: Option<&str>) -> PgInstall {
            PgInstall::new(&self.0, archive.map(str::to_owned), FILES)
        }

        /// Папки программ по именам; база и пароль при этом на месте.
        fn left(&self) -> Vec<String> {
            assert_eq!(
                std::fs::read_to_string(self.0.join("pg-data/PG_VERSION")).unwrap(),
                "16"
            );
            assert!(self.0.join("pg-password").exists());
            self.install(None)
                .all()
                .iter()
                .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
                .collect()
        }
    }

    impl Drop for Pc {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }

    /// Замечание 460: сборка b1.15 распаковала базу без Visual C++ Runtime — новая заменяет программы, база остаётся.
    #[test]
    fn old_programs_are_replaced_and_data_is_kept() {
        let pc = Pc::new();
        pc.unpack("pg-bin", &["bin/postgres.exe"]);
        let i = pc.install(Some("new"));
        assert_eq!(i.current(), None);
        let dir = i.fresh().unwrap();
        assert_eq!(dir, pc.0.join("pg-bin-2"));
        pc.unpack("pg-bin-2", FILES);
        // Распаковка не закончена, пока нет отметки.
        assert_eq!(i.current(), None);
        i.mark(&dir);
        i.clean(Some(&dir));
        assert_eq!(pc.left(), ["pg-bin-2"]);

        // Второй и третий запуск ничего не распаковывают.
        assert_eq!(i.current(), Some(dir.clone()));
        assert_eq!(pc.install(Some("new")).current(), Some(dir));
        // Следующая версия программы — с другим архивом, та же версия PostgreSQL.
        assert_eq!(pc.install(Some("newer")).current(), None);
    }

    /// Замечание 477: рядом с целыми программами осталась недоудалённая `pg-bin.old` — она не мешает.
    #[test]
    fn half_deleted_leftover_is_harmless() {
        let pc = Pc::new();
        pc.unpack("pg-bin", FILES);
        pc.unpack("pg-bin.old", &["lib/pg_trgm.dll"]);
        std::fs::create_dir_all(pc.0.join("pg-bin.old/bin")).unwrap();
        let i = pc.install(Some("a"));
        i.mark(&pc.0.join("pg-bin"));
        assert_eq!(i.current(), Some(pc.0.join("pg-bin")));
        i.clean(i.current().as_deref());
        assert_eq!(pc.left(), ["pg-bin"]);
    }

    /// Файл пропал (антивирус) — программы распаковываются заново, хотя архив тот же.
    #[test]
    fn missing_file_is_noticed() {
        let pc = Pc::new();
        pc.unpack("pg-bin", FILES);
        let i = pc.install(Some("a"));
        i.mark(&pc.0.join("pg-bin"));
        std::fs::remove_file(pc.0.join("pg-bin/bin/msvcp140.dll")).unwrap();
        assert_eq!(i.current(), None);
        assert!(i.unfit(&pc.0.join("pg-bin")).unwrap().contains("msvcp140.dll"));
    }

    /// Папка не удаляется — отметки в ней уже нет, и новые программы встают рядом.
    #[cfg(unix)]
    #[test]
    fn busy_folder_does_not_stop_the_start() {
        use std::os::unix::fs::PermissionsExt;
        let pc = Pc::new();
        pc.unpack("pg-bin", FILES);
        let i = pc.install(Some("b"));
        pc.install(Some("a")).mark(&pc.0.join("pg-bin"));
        let bin = pc.0.join("pg-bin/bin");
        let mode = |m| std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(m)).unwrap();
        mode(0o555);
        i.clean(None);
        // Администратору (root) права не мешают — тогда папка просто удалена.
        let busy = bin.exists();
        if busy {
            assert!(!pc.0.join("pg-bin").join(MARK).exists());
            mode(0o755);
        }
        let dir = i.fresh().unwrap();
        assert_eq!(dir, pc.0.join(if busy { "pg-bin-2" } else { "pg-bin" }));
    }

    /// Первый запуск, прерванная распаковка и разработка без встроенного архива.
    #[test]
    fn first_run_and_interrupted_unpack() {
        let pc = Pc::new();
        let i = pc.install(Some("a"));
        assert_eq!(i.current(), None);
        assert_eq!(i.fresh().unwrap(), pc.0.join("pg-bin"));
        pc.unpack(".tmpX1", &["bin/postgres.exe"]);
        assert_eq!(i.current(), None);
        i.clean(None);
        assert!(!pc.0.join(".tmpX1").exists());
        assert!(pc.left().is_empty());

        // Скачанная PostgreSQL лежит в папке версии.
        pc.unpack("pg-bin/16.16.0", FILES);
        assert_eq!(pc.install(None).current(), Some(pc.0.join("pg-bin")));
        pc.unpack("pg-bin/16.17.0", &["bin/postgres.exe"]);
        assert_eq!(pc.install(None).current(), None);
    }
}
