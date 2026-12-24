//! Распакованные программы PostgreSQL сервера на ПК (ADR-0044 п. 1, ADR-0074): папка `pg-bin` рядом с базой.
//! Программа обновилась — вместе с ней обновляются и они; папка базы (`pg-data`) здесь не упоминается и не меняется.

use std::path::{Path, PathBuf};
use std::time::Duration;

use platform::{AppError, AppResult};

/// Файл с отпечатком архива, из которого распакованы программы.
const MARK: &str = "archive-id";

/// Папка программ PostgreSQL: `<dir>/<версия>/bin`, `lib`, `share`.
pub struct PgInstall {
    dir: PathBuf,
    /// Отпечаток архива внутри этой версии программы; `None` — архив не встроен (разработка).
    archive: Option<String>,
    /// Без этих файлов база не заработает.
    required: &'static [&'static str],
}

impl PgInstall {
    pub fn new(dir: &Path, archive: Option<String>, required: &'static [&'static str]) -> Self {
        Self {
            dir: dir.to_owned(),
            archive,
            required,
        }
    }

    /// Распакованные версии («16.16.0»); временные папки прерванной распаковки — не в счёт.
    pub fn versions(&self) -> Vec<PathBuf> {
        let mut all: Vec<PathBuf> = std::fs::read_dir(&self.dir)
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with(|c: char| c.is_ascii_digit())
            })
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        all.sort();
        all
    }

    /// Все нужные файлы на месте.
    fn whole(&self) -> bool {
        let versions = self.versions();
        !versions.is_empty()
            && versions
                .iter()
                .all(|v| self.required.iter().all(|f| v.join(f).exists()))
    }

    /// Программы целы и распакованы из архива этой версии программы.
    pub fn current(&self) -> bool {
        let same = match &self.archive {
            Some(id) => std::fs::read_to_string(self.dir.join(MARK)).is_ok_and(|m| m.trim() == id),
            None => true,
        };
        same && self.whole()
    }

    /// Убрать прежние программы, чтобы распаковать новые. Папка переименовывается целиком: она или прежняя, или её нет —
    /// половины не бывает. Занята (антивирус, ещё не вышедшая база) — несколько попыток; не вышло, а прежние программы
    /// целы — работа продолжается на них, обновятся при следующем запуске.
    pub async fn set_aside(&self) -> AppResult<()> {
        let old = self.dir.with_extension("old");
        let mut tries = 0;
        loop {
            std::fs::remove_dir_all(&old).ok();
            match std::fs::rename(&self.dir, &old) {
                Ok(()) => break,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(_) if tries < 20 => {
                    tries += 1;
                    tokio::time::sleep(Duration::from_millis(500)).await;
                }
                Err(e) if self.whole() => {
                    tracing::warn!(error = %e, "local: программы базы не обновлены, работают прежние");
                    return Ok(());
                }
                Err(e) => {
                    return Err(AppError::Internal(format!(
                        "программы базы не обновлены: папка {} занята: {e}",
                        self.dir.display()
                    )));
                }
            }
        }
        std::fs::remove_dir_all(&old).ok();
        Ok(())
    }

    /// Программы распакованы — записать, из какого архива. Прежние, которые не удалось заменить, отметку не получают.
    pub fn mark(&self, fresh: bool) {
        if let (true, Some(id)) = (fresh, &self.archive)
            && let Err(e) = std::fs::write(self.dir.join(MARK), id)
        {
            tracing::warn!(error = %e, "local: отметка о версии программ базы не записана");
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
            Self(dir)
        }

        fn unpack(&self, version: &str, files: &[&str]) {
            for f in files {
                let p = self.0.join("pg-bin").join(version).join(f);
                std::fs::create_dir_all(p.parent().unwrap()).unwrap();
                std::fs::write(p, version).unwrap();
            }
        }

        fn install(&self, archive: Option<&str>) -> PgInstall {
            PgInstall::new(&self.0.join("pg-bin"), archive.map(str::to_owned), FILES)
        }

        fn base_kept(&self) -> bool {
            std::fs::read_to_string(self.0.join("pg-data/PG_VERSION")).unwrap() == "16"
        }
    }

    impl Drop for Pc {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).ok();
        }
    }

    /// Замечание 460: сборка b1.15 распаковала базу без Visual C++ Runtime — новая заменяет программы, база остаётся.
    #[tokio::test]
    async fn old_programs_are_replaced_and_data_is_kept() {
        let pc = Pc::new();
        pc.unpack("16.16.0", &["bin/postgres.exe"]);
        let i = pc.install(Some("new"));
        assert!(!i.current());
        i.set_aside().await.unwrap();
        assert!(i.versions().is_empty());
        assert!(!pc.0.join("pg-bin.old").exists());
        assert!(pc.base_kept());

        pc.unpack("16.16.0", FILES);
        i.mark(true);
        assert!(i.current());
        // Следующая версия программы — с другим архивом, та же версия PostgreSQL.
        assert!(!pc.install(Some("newer")).current());
    }

    /// Файл пропал (антивирус) — программы распаковываются заново, хотя архив тот же.
    #[test]
    fn missing_file_is_noticed() {
        let pc = Pc::new();
        pc.unpack("16.16.0", FILES);
        let i = pc.install(Some("a"));
        i.mark(true);
        assert!(i.current());
        std::fs::remove_file(pc.0.join("pg-bin/16.16.0/bin/msvcp140.dll")).unwrap();
        assert!(!i.current());
    }

    /// Первый запуск, прерванная распаковка и разработка без встроенного архива.
    #[tokio::test]
    async fn first_run_and_interrupted_unpack() {
        let pc = Pc::new();
        let i = pc.install(Some("a"));
        assert!(!i.current());
        i.set_aside().await.unwrap();
        pc.unpack(".tmpX1", &["bin/postgres.exe"]);
        assert!(!i.current());
        i.set_aside().await.unwrap();
        assert!(!pc.0.join("pg-bin").exists());

        pc.unpack("16.16.0", FILES);
        assert!(pc.install(None).current());
    }
}
