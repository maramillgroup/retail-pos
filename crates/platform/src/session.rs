//! Токен сессии: подписанные HMAC-SHA256 данные о магазине, сотруднике, устройстве и сроке.
//! Сервер не хранит сессии; права читаются из БД при каждом запросе.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{DateTime, Duration, Utc};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use subtle::ConstantTimeEq;
use uuid::Uuid;

use crate::error::AppError;

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct Claims {
    pub tenant_id: Uuid,
    pub user_id: Uuid,
    pub device_id: Uuid,
    /// Окончание сессии, секунды UNIX.
    pub exp: i64,
}

#[derive(Clone)]
pub struct SessionKeys {
    secret: Vec<u8>,
    lifetime: Duration,
}

impl SessionKeys {
    pub fn new(secret: Vec<u8>, lifetime_hours: i64) -> Self {
        SessionKeys {
            secret,
            lifetime: Duration::hours(lifetime_hours),
        }
    }

    pub fn issue(
        &self,
        tenant_id: Uuid,
        user_id: Uuid,
        device_id: Uuid,
        now: DateTime<Utc>,
    ) -> Result<(String, DateTime<Utc>), AppError> {
        let expires = now + self.lifetime;
        let claims = Claims {
            tenant_id,
            user_id,
            device_id,
            exp: expires.timestamp(),
        };
        let payload = serde_json::to_vec(&claims).map_err(|e| AppError::Internal(e.to_string()))?;
        let body = URL_SAFE_NO_PAD.encode(payload);
        let sig = URL_SAFE_NO_PAD.encode(self.sign(body.as_bytes())?);
        Ok((format!("{body}.{sig}"), expires))
    }

    pub fn verify(&self, token: &str, now: DateTime<Utc>) -> Result<Claims, AppError> {
        let (body, sig) = token.split_once('.').ok_or(AppError::Unauthorized)?;
        let sig = URL_SAFE_NO_PAD.decode(sig).map_err(|_| AppError::Unauthorized)?;
        let expected = self.sign(body.as_bytes())?;
        if expected.ct_eq(&sig).unwrap_u8() != 1 {
            return Err(AppError::Unauthorized);
        }
        let payload = URL_SAFE_NO_PAD.decode(body).map_err(|_| AppError::Unauthorized)?;
        let claims: Claims = serde_json::from_slice(&payload).map_err(|_| AppError::Unauthorized)?;
        if claims.exp <= now.timestamp() {
            return Err(AppError::Unauthorized);
        }
        Ok(claims)
    }

    /// Отдельный ключ для другой цели: по нему нельзя узнать ключ сессий.
    pub fn derive(&self, purpose: &str) -> Result<Vec<u8>, AppError> {
        self.sign(format!("derive:{purpose}").as_bytes())
    }

    fn sign(&self, data: &[u8]) -> Result<Vec<u8>, AppError> {
        let mut mac = HmacSha256::new_from_slice(&self.secret).map_err(|e| AppError::Internal(e.to_string()))?;
        mac.update(data);
        Ok(mac.finalize().into_bytes().to_vec())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys() -> SessionKeys {
        SessionKeys::new(b"0123456789abcdef0123456789abcdef".to_vec(), 12)
    }

    #[test]
    fn issued_token_verifies() {
        let now = Utc::now();
        let (t, d, u) = (Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7());
        let (token, exp) = keys().issue(t, u, d, now).unwrap();
        let c = keys().verify(&token, now).unwrap();
        assert_eq!((c.tenant_id, c.user_id, c.device_id), (t, u, d));
        assert_eq!(c.exp, exp.timestamp());
    }

    #[test]
    fn tampered_or_expired_or_foreign_tokens_are_rejected() {
        let now = Utc::now();
        let (token, _) = keys()
            .issue(Uuid::now_v7(), Uuid::now_v7(), Uuid::now_v7(), now)
            .unwrap();
        let (body, sig) = token.split_once('.').unwrap();
        let mut forged = body.to_owned();
        forged.push('A');
        assert!(keys().verify(&format!("{forged}.{sig}"), now).is_err());
        assert!(keys().verify(&token, now + Duration::hours(13)).is_err());
        let other = SessionKeys::new(b"another-secret-another-secret-xx".to_vec(), 12);
        assert!(other.verify(&token, now).is_err());
        assert!(keys().verify("garbage", now).is_err());
    }
}
