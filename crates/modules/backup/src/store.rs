//! Копии на диске сервера: `<папка копий>/<магазин>/<копия>.bak`.

use std::path::PathBuf;
use std::sync::Arc;

use platform::session::SessionKeys;
use platform::{AppError, AppResult};
use tokio::sync::{Mutex, OwnedMutexGuard};
use uuid::Uuid;

#[derive(Clone)]
pub struct Backups {
    dir: PathBuf,
    key: Vec<u8>,
    /// Одна копия или одно восстановление за раз: на слабом сервере две сразу мешают работе касс.
    turn: Arc<Mutex<()>>,
    /// Сервер разработки: копии доступны и при «Проверке без PIN-кодов» на компьютере (ADR-0079).
    dev: bool,
}

impl Backups {
    pub fn new(dir: impl Into<PathBuf>, key: Vec<u8>) -> Backups {
        Backups {
            dir: dir.into(),
            key,
            turn: Arc::default(),
            dev: false,
        }
    }

    pub fn with_dev(self, dev: bool) -> Backups {
        Backups { dev, ..self }
    }

    pub(crate) fn is_dev(&self) -> bool {
        self.dev
    }

    /// `RETAIL_BACKUPS_DIR` — папка (без неё — рядом с папкой фото); `RETAIL_BACKUP_KEY` — ключ шифрования, 64
    /// шестнадцатеричных знака (без него — ключ, выведенный из ключа сессий: сменится он — старые копии не открыть).
    pub fn from_env(sessions: &SessionKeys) -> AppResult<Backups> {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
        let dir = match (var("RETAIL_BACKUPS_DIR"), var("RETAIL_FILES_DIR")) {
            (Some(d), _) => PathBuf::from(d.trim()),
            (None, Some(files)) => PathBuf::from(files.trim()).with_file_name("backups"),
            (None, None) => std::env::temp_dir().join("retail-pos-backups"),
        };
        let key = match var("RETAIL_BACKUP_KEY") {
            Some(k) => {
                hex(k.trim()).ok_or_else(|| AppError::Config("RETAIL_BACKUP_KEY: 64 шестнадцатеричных знака".into()))?
            }
            None => sessions.derive("backup")?,
        };
        let dev = var("RETAIL_DEV_SERVER").is_some_and(|v| v == "1");
        Ok(Backups::new(dir, key).with_dev(dev))
    }

    pub(crate) fn key(&self) -> &[u8] {
        &self.key
    }

    pub(crate) async fn turn(&self) -> OwnedMutexGuard<()> {
        self.turn.clone().lock_owned().await
    }

    /// Папка магазина; доступ — только у сервера.
    pub(crate) fn tenant_dir(&self, tenant: Uuid) -> AppResult<PathBuf> {
        let dir = self.dir.join(tenant.to_string());
        std::fs::create_dir_all(&dir).map_err(|e| AppError::Internal(format!("папка копий: {e}")))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))
                .map_err(|e| AppError::Internal(format!("папка копий: {e}")))?;
        }
        Ok(dir)
    }

    pub(crate) fn file(&self, tenant: Uuid, id: Uuid) -> AppResult<PathBuf> {
        Ok(self.tenant_dir(tenant)?.join(format!("{id}.bak")))
    }
}

fn hex(s: &str) -> Option<Vec<u8>> {
    if s.len() != 64 || !s.is_ascii() {
        return None;
    }
    (0..32)
        .map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).ok())
        .collect()
}
