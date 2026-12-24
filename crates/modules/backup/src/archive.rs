//! Содержимое копии: zip — `data/<таблица>.jsonl` (строка таблицы — строка JSON) и `files/<ключ>` (фото).

use std::fs::File;
use std::io::{BufRead, BufReader, Read, Write};

use futures_util::TryStreamExt;
use module_sync::{data, tables};
use platform::files::FileStore;
use platform::{AppError, AppResult};
use serde_json::Value;
use sqlx::PgConnection;
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

/// Строк таблицы в памяти за раз.
const CHUNK: usize = 500;

fn zip_err(e: impl std::fmt::Display) -> AppError {
    AppError::Internal(format!("архив копии: {e}"))
}

/// Записать данные магазина; `conn` — транзакция-снимок ([`platform::Db::tenant_snapshot`]).
pub async fn write(conn: &mut PgConnection, tenant: Uuid, files: &FileStore, to: File) -> AppResult<File> {
    let mut zip = ZipWriter::new(to);
    let packed = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .large_file(true);
    for t in tables::PUSHED.iter().chain(tables::COUNTED) {
        zip.start_file(format!("data/{t}.jsonl"), packed).map_err(zip_err)?;
        let sql = data::select_rows(t);
        let mut rows = sqlx::query_scalar::<_, Value>(&sql).bind(tenant).fetch(&mut *conn);
        while let Some(row) = rows.try_next().await? {
            serde_json::to_writer(&mut zip, &row).map_err(zip_err)?;
            zip.write_all(b"\n").map_err(zip_err)?;
        }
    }
    let keys: Vec<String> = sqlx::query_scalar("SELECT storage_key FROM files WHERE tenant_id = $1 ORDER BY id")
        .bind(tenant)
        .fetch_all(conn)
        .await?;
    // Фото уже сжаты.
    let plain = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for key in keys {
        match files.get(&key).await {
            Ok(bytes) => {
                zip.start_file(format!("files/{key}"), plain).map_err(zip_err)?;
                zip.write_all(&bytes).map_err(zip_err)?;
            }
            // Содержимое фото, снятого на компьютере без связи, могло ещё не прийти.
            Err(AppError::NotFound) => tracing::debug!(key, "backup: файла нет на диске"),
            Err(e) => return Err(e),
        }
    }
    zip.finish().map_err(zip_err)
}

pub struct Reader {
    zip: ZipArchive<File>,
}

impl Reader {
    pub fn open(f: File) -> AppResult<Reader> {
        Ok(Reader {
            zip: ZipArchive::new(f).map_err(zip_err)?,
        })
    }

    pub fn tables(&self) -> Vec<String> {
        self.zip
            .file_names()
            .filter_map(|n| Some(n.ok()?.strip_prefix("data/")?.strip_suffix(".jsonl")?.to_owned()))
            .collect()
    }

    /// Строки таблицы частями; пусто — конец.
    pub fn rows(&mut self, table: &str) -> AppResult<impl FnMut() -> AppResult<Vec<Value>> + '_> {
        let entry = self.zip.by_name(&format!("data/{table}.jsonl")).map_err(zip_err)?;
        let mut lines = BufReader::new(entry).lines();
        Ok(move || {
            let mut out = Vec::new();
            for line in lines.by_ref().take(CHUNK) {
                out.push(serde_json::from_str(&line.map_err(zip_err)?).map_err(zip_err)?);
            }
            Ok(out)
        })
    }

    /// Вернуть на диск фото, которых там уже нет.
    pub async fn restore_files(&mut self, files: &FileStore) -> AppResult<()> {
        let keys: Vec<String> = self
            .zip
            .file_names()
            .filter_map(|n| n.ok()?.strip_prefix("files/").map(str::to_owned))
            .collect();
        for key in keys {
            if files.get(&key).await.is_ok() {
                continue;
            }
            let mut bytes = Vec::new();
            self.zip
                .by_name(&format!("files/{key}"))
                .map_err(zip_err)?
                .read_to_end(&mut bytes)
                .map_err(zip_err)?;
            files.put(&key, &bytes).await?;
        }
        Ok(())
    }
}
