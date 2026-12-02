//! Хранение секретов (ТЗ 4.3): PIN, пароли и токены устройств — только хеш Argon2id.

use argon2::Argon2;
use argon2::password_hash::rand_core::{OsRng, RngCore};
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;

use crate::error::AppError;

pub fn hash(secret: &str) -> Result<String, AppError> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(secret.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| AppError::Internal(format!("argon2: {e}")))
}

pub fn verify(secret: &str, stored_hash: &str) -> bool {
    match PasswordHash::new(stored_hash) {
        Ok(parsed) => Argon2::default().verify_password(secret.as_bytes(), &parsed).is_ok(),
        Err(_) => false,
    }
}

/// Случайный секрет для токена устройства: 32 байта в base64url.
pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Случайное число от 0 до `bound - 1` (временный PIN, код бейджа).
pub fn random_below(bound: u32) -> u32 {
    if bound == 0 {
        return 0;
    }
    let zone = u32::MAX - u32::MAX % bound;
    loop {
        let v = OsRng.next_u32();
        if v < zone {
            return v % bound;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_verifies_only_the_same_secret() {
        let h = hash("4821").unwrap();
        assert!(h.starts_with("$argon2id$"));
        assert!(verify("4821", &h));
        assert!(!verify("4822", &h));
        assert!(!verify("4821", "not-a-hash"));
    }

    #[test]
    fn random_values() {
        assert_eq!(random_token().len(), 43);
        assert_ne!(random_token(), random_token());
        assert!((0..1000).all(|_| random_below(10) < 10));
        assert_eq!(random_below(0), 0);
    }
}
