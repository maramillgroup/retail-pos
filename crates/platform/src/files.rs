//! Хранилище файлов (фото товаров и дефектов): каталог на диске сервера, ключ — `<тенант>/<id>`.
//! Каталог задаёт `RETAIL_FILES_DIR` (на сервере — `/var/lib/retail-pos/files`, его создаёт systemd
//! через `StateDirectory`); без переменной — временный каталог (тесты, разработка).

use std::path::{Path, PathBuf};

use crate::{AppError, AppResult};

#[derive(Clone, Debug)]
pub struct FileStore {
    dir: PathBuf,
}

impl FileStore {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        FileStore { dir: dir.into() }
    }

    pub fn from_env() -> Self {
        match std::env::var("RETAIL_FILES_DIR") {
            Ok(d) if !d.trim().is_empty() => FileStore::new(d.trim()),
            _ => FileStore::new(std::env::temp_dir().join("retail-pos-files")),
        }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Путь файла по ключу; ключ — только из `[0-9a-f-/]`, без выхода за каталог.
    fn path(&self, key: &str) -> AppResult<PathBuf> {
        let ok = !key.is_empty()
            && !key.contains("..")
            && key.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-' || b == b'/');
        if !ok {
            return Err(AppError::Internal(format!("недопустимый ключ файла: {key}")));
        }
        Ok(self.dir.join(Path::new(key)))
    }

    pub async fn put(&self, key: &str, bytes: &[u8]) -> AppResult<()> {
        let path = self.path(key)?;
        if let Some(parent) = path.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| AppError::Internal(format!("каталог файлов: {e}")))?;
        }
        // Сначала рядом, потом на место: выключение посреди записи не оставит половину файла.
        let part = path.with_extension(format!("{}.part", uuid::Uuid::now_v7().simple()));
        let write = async {
            tokio::fs::write(&part, bytes).await?;
            tokio::fs::rename(&part, &path).await
        };
        write
            .await
            .map_err(|e| AppError::Internal(format!("запись файла: {e}")))
    }

    /// Размер файла; `None` — файла нет.
    pub async fn size(&self, key: &str) -> AppResult<Option<u64>> {
        match tokio::fs::metadata(self.path(key)?).await {
            Ok(m) => Ok(Some(m.len())),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(AppError::Internal(format!("чтение файла: {e}"))),
        }
    }

    pub async fn get(&self, key: &str) -> AppResult<Vec<u8>> {
        let path = self.path(key)?;
        tokio::fs::read(&path).await.map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => AppError::NotFound,
            _ => AppError::Internal(format!("чтение файла: {e}")),
        })
    }
}

/// SHA-256 содержимого в шестнадцатеричном виде (`files.sha256`).
pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::{FileStore, sha256_hex};

    #[test]
    fn sha256_of_known_text() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[tokio::test]
    async fn stores_and_reads_back_and_rejects_escaping_keys() {
        let dir = std::env::temp_dir().join(format!("retail-files-test-{}", std::process::id()));
        let store = FileStore::new(&dir);
        store.put("0a1b/ff-01", b"photo").await.unwrap();
        assert_eq!(store.get("0a1b/ff-01").await.unwrap(), b"photo");
        assert!(store.get("0a1b/none").await.is_err());
        assert!(store.put("../etc/passwd", b"x").await.is_err());
        assert!(store.put("abc/../../x", b"x").await.is_err());
        let _ = std::fs::remove_dir_all(dir);
    }
}
