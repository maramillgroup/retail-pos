//! Шифрование копии (ТЗ §4.2: копии хранятся зашифрованными): AES-256-GCM частями по 64 КиБ. Каждая часть проверяется
//! вместе с заголовком: подменить заголовок, переставить или отрезать часть файла нельзя.

use std::io::{BufReader, Read, Write};

use aes_gcm::aead::stream::{DecryptorBE32, EncryptorBE32};
use aes_gcm::aead::{KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Key};
use chrono::{DateTime, Utc};
use platform::{AppError, AppResult};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

const MAGIC: &[u8; 10] = b"RETAILBK1\n";
const CHUNK: usize = 64 * 1024;
const TAG: usize = 16;
const NONCE: usize = 7;
/// Заголовок — один магазин и список миграций: больше не бывает.
const MAX_HEADER: usize = 64 * 1024;

/// Открытая часть файла: по ней программа узнаёт свою копию.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Header {
    pub tenant_id: Uuid,
    pub created_at: DateTime<Utc>,
    /// Миграции базы, из которой сделана копия.
    pub migrations: Vec<i64>,
}

fn io(e: std::io::Error) -> AppError {
    AppError::Internal(format!("файл копии: {e}"))
}

fn broken() -> AppError {
    AppError::Validation(i18n::tr("backup-unknown-file").into())
}

fn cipher(key: &[u8]) -> AppResult<Aes256Gcm> {
    if key.len() != 32 {
        return Err(AppError::Config("ключ копий — 32 байта".into()));
    }
    Ok(Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key)))
}

/// Прочитать до `buf.len()` байт; меньше — конец файла.
fn fill(from: &mut impl Read, buf: &mut [u8]) -> std::io::Result<usize> {
    let mut n = 0;
    while n < buf.len() {
        match from.read(&mut buf[n..])? {
            0 => break,
            k => n += k,
        }
    }
    Ok(n)
}

pub fn encrypt(key: &[u8], header: &Header, from: impl Read, to: &mut impl Write) -> AppResult<()> {
    let head = serde_json::to_vec(header).map_err(|e| AppError::Internal(e.to_string()))?;
    let len = u32::try_from(head.len()).map_err(|e| AppError::Internal(e.to_string()))?;
    let mut nonce = [0u8; NONCE];
    rand::rngs::OsRng.fill_bytes(&mut nonce);
    to.write_all(MAGIC).map_err(io)?;
    to.write_all(&len.to_be_bytes()).map_err(io)?;
    to.write_all(&head).map_err(io)?;
    to.write_all(&nonce).map_err(io)?;
    let mut enc = EncryptorBE32::from_aead(cipher(key)?, (&nonce).into());
    let mut from = BufReader::new(from);
    let (mut now, mut next) = (vec![0u8; CHUNK], vec![0u8; CHUNK]);
    let mut n = fill(&mut from, &mut now).map_err(io)?;
    let seal = |_| AppError::Internal("копия не зашифрована".into());
    loop {
        // Последняя часть помечается особо, поэтому читаем на одну вперёд.
        let m = fill(&mut from, &mut next).map_err(io)?;
        let part = Payload {
            msg: &now[..n],
            aad: &head,
        };
        if m == 0 {
            return to.write_all(&enc.encrypt_last(part).map_err(seal)?).map_err(io);
        }
        to.write_all(&enc.encrypt_next(part).map_err(seal)?).map_err(io)?;
        std::mem::swap(&mut now, &mut next);
        n = m;
    }
}

fn open(from: &mut impl Read) -> AppResult<(Header, Vec<u8>)> {
    let mut magic = [0u8; MAGIC.len()];
    let mut len = [0u8; 4];
    from.read_exact(&mut magic).map_err(|_| broken())?;
    from.read_exact(&mut len).map_err(|_| broken())?;
    let len = u32::from_be_bytes(len) as usize;
    if &magic != MAGIC || len > MAX_HEADER {
        return Err(broken());
    }
    let mut head = vec![0u8; len];
    from.read_exact(&mut head).map_err(|_| broken())?;
    let header = serde_json::from_slice(&head).map_err(|_| broken())?;
    Ok((header, head))
}

/// Расшифровать копию в `to`. Заголовку можно верить только после успешного ответа.
pub fn decrypt(key: &[u8], from: impl Read, to: &mut impl Write) -> AppResult<Header> {
    let mut from = BufReader::new(from);
    let (header, head) = open(&mut from)?;
    let mut nonce = [0u8; NONCE];
    from.read_exact(&mut nonce).map_err(|_| broken())?;
    let mut dec = DecryptorBE32::from_aead(cipher(key)?, (&nonce).into());
    let (mut now, mut next) = (vec![0u8; CHUNK + TAG], vec![0u8; CHUNK + TAG]);
    let mut n = fill(&mut from, &mut now).map_err(io)?;
    loop {
        let m = fill(&mut from, &mut next).map_err(io)?;
        let part = Payload {
            msg: &now[..n],
            aad: &head,
        };
        if m == 0 {
            to.write_all(&dec.decrypt_last(part).map_err(|_| broken())?)
                .map_err(io)?;
            return Ok(header);
        }
        to.write_all(&dec.decrypt_next(part).map_err(|_| broken())?)
            .map_err(io)?;
        std::mem::swap(&mut now, &mut next);
        n = m;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: [u8; 32] = [7; 32];

    fn header() -> Header {
        Header {
            tenant_id: Uuid::nil(),
            created_at: Utc::now(),
            migrations: vec![100_001],
        }
    }

    fn sealed(data: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        encrypt(&KEY, &header(), data, &mut out).unwrap();
        out
    }

    #[test]
    fn round_trip_at_chunk_borders() {
        for len in [0, 1, CHUNK - 1, CHUNK, CHUNK + 1, 3 * CHUNK] {
            let data: Vec<u8> = (0..len).map(|i| (i % 251) as u8).collect();
            let mut back = Vec::new();
            decrypt(&KEY, sealed(&data).as_slice(), &mut back).unwrap();
            assert_eq!(back, data, "{len}");
        }
    }

    #[test]
    fn wrong_key_changed_header_and_cut_file_are_refused() {
        let file = sealed(&vec![1u8; 2 * CHUNK]);
        assert!(decrypt(&[8; 32], file.as_slice(), &mut Vec::new()).is_err());
        // Отрезана ровно последняя часть.
        assert!(decrypt(&KEY, &file[..file.len() - CHUNK - TAG], &mut Vec::new()).is_err());
        // Подменён магазин в заголовке.
        let mut other = file.clone();
        let at = other.windows(8).position(|w| w == b"00000000").unwrap();
        other[at] = b'1';
        assert!(decrypt(&KEY, other.as_slice(), &mut Vec::new()).is_err());
        assert!(decrypt(&KEY, b"PK\x03\x04".as_slice(), &mut Vec::new()).is_err());
    }
}
