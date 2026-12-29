//! Уведомления на заблокированный экран телефона (ADR-0104): Web Push. Телефон подписывается у службы своей системы
//! (Apple, Google, Mozilla) и отдаёт серверу адрес и ключи; сервер шифрует текст ключом телефона (RFC 8291), поэтому
//! служба видит только адрес и размер. Отправляет сервер учёта, подписывая запрос своим ключом (VAPID, RFC 8292).
//! Ключ — только в файле переменных окружения (`RETAIL_PUSH_KEY`); нет ключа — возможности в программе нет.

use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use contracts::notify::{PushInput, PushShown};
use platform::{AppError, AppResult, Ctx, Db};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::KeyPair;
use ring::{aead, agreement, hkdf, signature};
use serde_json::json;
use sqlx::{FromRow, PgConnection};
use uuid::Uuid;

use crate::telegram::mask_phones;

/// Служба хранит неотправленное столько секунд: телефон был выключен или без сети.
const TTL: u32 = 12 * 3600;
/// Подпись запроса действует столько секунд (по стандарту — не больше суток).
const SIGNED_FOR: i64 = 6 * 3600;
/// Длина заголовка и строки на экране телефона; всё сообщение службы принимают до 4 КБ.
const MAX_TITLE: usize = 120;
const MAX_BODY: usize = 300;

/// Службы уведомлений систем. Адрес присылает телефон, поэтому на другие сервер не ходит.
const SERVICES: [&str; 4] = [
    "push.apple.com",
    "fcm.googleapis.com",
    "push.services.mozilla.com",
    "notify.windows.com",
];

static KEY: OnceLock<String> = OnceLock::new();

/// Открытый ключ сервера, с которым подписывается телефон; `None` — уведомления на телефон не настроены.
pub fn public_key() -> Option<String> {
    KEY.get().cloned()
}

/// Ключ становится известен программам после запуска отправки (и в тестах).
pub fn set_public_key(key: &str) {
    let _ = KEY.set(key.to_owned());
}

/// Новый ключ для `RETAIL_PUSH_KEY` — команда `retail-server push-key`.
pub fn new_key() -> AppResult<String> {
    signature::EcdsaKeyPair::generate_pkcs8(&signature::ECDSA_P256_SHA256_FIXED_SIGNING, &SystemRandom::new())
        .map(|k| B64.encode(k.as_ref()))
        .map_err(|_| AppError::Internal("push: ключ не создан".into()))
}

/// Отправка уведомлений: ключ сервера и соединение со службами.
#[derive(Clone)]
pub struct Push {
    key: Arc<signature::EcdsaKeyPair>,
    public: String,
    contact: String,
    http: reqwest::Client,
}

impl Push {
    pub fn new(key: &str, contact: &str) -> AppResult<Self> {
        let bad = || AppError::Config("RETAIL_PUSH_KEY: неверный ключ, создайте его командой push-key".into());
        let pkcs8 = B64.decode(key.trim()).map_err(|_| bad())?;
        let key = signature::EcdsaKeyPair::from_pkcs8(
            &signature::ECDSA_P256_SHA256_FIXED_SIGNING,
            &pkcs8,
            &SystemRandom::new(),
        )
        .map_err(|_| bad())?;
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| AppError::Internal(format!("push: {}", e.without_url())))?;
        Ok(Self {
            public: B64.encode(key.public_key().as_ref()),
            key: Arc::new(key),
            contact: contact.to_owned(),
            http,
        })
    }

    /// `RETAIL_PUSH_KEY`; нет ключа — отправки нет, неверный ключ — причина в журнале. `RETAIL_PUSH_CONTACT` — адрес
    /// для служб (`mailto:…` или `https://…`), куда писать при сбоях.
    pub fn from_env() -> Option<Self> {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
        let contact = var("RETAIL_PUSH_CONTACT").unwrap_or_else(|| "mailto:push@example.com".into());
        match Self::new(&var("RETAIL_PUSH_KEY")?, contact.trim()) {
            Ok(p) => Some(p),
            Err(e) => {
                tracing::error!(error = %e, "push: уведомления на телефон выключены");
                None
            }
        }
    }

    pub fn public(&self) -> &str {
        &self.public
    }

    /// `Authorization` запроса: кто отправляет и какой службе (RFC 8292).
    fn authorization(&self, origin: &str, now: i64) -> AppResult<String> {
        let claims = json!({ "aud": origin, "exp": now + SIGNED_FOR, "sub": self.contact });
        let head = B64.encode(r#"{"typ":"JWT","alg":"ES256"}"#);
        let text = format!("{head}.{}", B64.encode(claims.to_string()));
        let sign = self
            .key
            .sign(&SystemRandom::new(), text.as_bytes())
            .map_err(|_| AppError::Internal("push: запрос не подписан".into()))?;
        Ok(format!(
            "vapid t={text}.{}, k={}",
            B64.encode(sign.as_ref()),
            self.public
        ))
    }

    async fn send(&self, to: &Target, text: &str, urgent: bool) -> Answer {
        let (Ok(url), Some(body)) = (reqwest::Url::parse(&to.endpoint), to.seal(text.as_bytes())) else {
            return Answer::Gone;
        };
        let auth = match self.authorization(&url.origin().ascii_serialization(), chrono::Utc::now().timestamp()) {
            Ok(a) => a,
            Err(e) => return Answer::Later(e.to_string()),
        };
        let sent = self
            .http
            .post(url)
            .header("Authorization", auth)
            .header("Content-Encoding", "aes128gcm")
            .header("Content-Type", "application/octet-stream")
            .header("TTL", TTL)
            .header("Urgency", if urgent { "high" } else { "normal" })
            .body(body)
            .send()
            .await;
        match sent.map(|r| r.status().as_u16()) {
            Ok(200..=299) => Answer::Sent,
            // Уведомления на телефоне запретили или программу удалили.
            Ok(404 | 410) => Answer::Gone,
            Ok(code @ (429 | 500..=599)) => Answer::Later(format!("HTTP {code}")),
            Ok(code) => Answer::Refused(code),
            Err(e) => Answer::Later(e.without_url().to_string()),
        }
    }
}

enum Answer {
    Sent,
    /// Подписки больше нет.
    Gone,
    /// Служба не приняла сообщение — повторять бессмысленно.
    Refused(u16),
    /// Нет связи или служба занята — попробовать позже.
    Later(String),
}

/// Телефон: адрес у службы и ключи, которыми он расшифрует сообщение.
struct Target {
    endpoint: String,
    p256dh: String,
    auth: String,
}

struct Len(usize);
impl hkdf::KeyType for Len {
    fn len(&self) -> usize {
        self.0
    }
}

fn expand(salt: &[u8], secret: &[u8], info: &[&[u8]], out: &mut [u8]) -> Option<()> {
    let len = out.len();
    hkdf::Salt::new(hkdf::HKDF_SHA256, salt)
        .extract(secret)
        .expand(info, Len(len))
        .and_then(|okm| okm.fill(out))
        .ok()
}

impl Target {
    fn keys(&self) -> Option<(Vec<u8>, Vec<u8>)> {
        // Браузеры отдают ключи без «=», но стандарт этого не требует.
        let get = |t: &str| B64.decode(t.trim_end_matches('=')).ok();
        let (theirs, auth) = (get(&self.p256dh)?, get(&self.auth)?);
        (theirs.len() == 65 && theirs[0] == 4 && auth.len() == 16).then_some((theirs, auth))
    }

    /// Текст, зашифрованный для этого телефона: ключ — новый на каждое сообщение.
    fn seal(&self, text: &[u8]) -> Option<Vec<u8>> {
        let (theirs, auth) = self.keys()?;
        let rng = SystemRandom::new();
        let mut salt = [0_u8; 16];
        rng.fill(&mut salt).ok()?;
        let private = agreement::EphemeralPrivateKey::generate(&agreement::ECDH_P256, &rng).ok()?;
        let ours = private.compute_public_key().ok()?;
        let peer = agreement::UnparsedPublicKey::new(&agreement::ECDH_P256, &theirs);
        agreement::agree_ephemeral(private, &peer, |secret| {
            seal_with(secret, ours.as_ref(), &theirs, &auth, salt, text)
        })
        .ok()?
    }
}

/// Тело сообщения `aes128gcm` из одной записи (RFC 8188, RFC 8291).
fn seal_with(secret: &[u8], ours: &[u8], theirs: &[u8], auth: &[u8], salt: [u8; 16], text: &[u8]) -> Option<Vec<u8>> {
    let mut ikm = [0_u8; 32];
    expand(auth, secret, &[b"WebPush: info\0", theirs, ours], &mut ikm)?;
    let mut key = [0_u8; 16];
    expand(&salt, &ikm, &[b"Content-Encoding: aes128gcm\0"], &mut key)?;
    let mut nonce = [0_u8; 12];
    expand(&salt, &ikm, &[b"Content-Encoding: nonce\0"], &mut nonce)?;
    let mut data = text.to_vec();
    // Отметка последней записи.
    data.push(2);
    aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_128_GCM, &key).ok()?)
        .seal_in_place_append_tag(aead::Nonce::assume_unique_for_key(nonce), aead::Aad::empty(), &mut data)
        .ok()?;
    let mut out = salt.to_vec();
    out.extend(4096_u32.to_be_bytes());
    out.push(u8::try_from(ours.len()).ok()?);
    out.extend(ours);
    out.extend(data);
    Some(out)
}

/// Адрес — у известной службы уведомлений.
fn known_service(endpoint: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(endpoint) else {
        return false;
    };
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && SERVICES
            .iter()
            .any(|s| host == *s || host.strip_suffix(s).is_some_and(|rest| rest.ends_with('.')))
}

/// Включить на этом телефоне для вошедшего сотрудника. Включал другой — уведомления переходят к вошедшему. Повтор с
/// того же телефона обновляет адрес, но не присылает пришедшее раньше.
pub async fn subscribe(db: &Db, ctx: &Ctx, req: &PushInput) -> AppResult<()> {
    let user = ctx.user()?;
    let bad = || AppError::Validation(i18n::tr("push-bad-subscription").into());
    let device = ctx.device_id.ok_or_else(bad)?;
    if public_key().is_none() {
        return Err(AppError::Validation(i18n::tr("push-not-configured").into()));
    }
    let to = Target {
        endpoint: req.endpoint.clone(),
        p256dh: req.p256dh.clone(),
        auth: req.auth.clone(),
    };
    if req.endpoint.len() > 2000 || !known_service(&req.endpoint) || to.keys().is_none() {
        return Err(bad());
    }
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if module_core::devices::owner(&mut tx, device).await? != Some(user) {
        return Err(AppError::Validation(i18n::tr("push-shared-device").into()));
    }
    // Телефон подключили заново: прежняя запись — тот же адрес, вторая копия не нужна.
    sqlx::query("DELETE FROM notify_push WHERE endpoint = $1 AND device_id <> $2")
        .bind(&req.endpoint)
        .bind(device)
        .execute(&mut *tx)
        .await?;
    let had: bool = sqlx::query_scalar("SELECT EXISTS (SELECT FROM notify_push WHERE device_id = $1 AND user_id = $2)")
        .bind(device)
        .bind(user)
        .fetch_one(&mut *tx)
        .await?;
    // Телефон присылает подписку при каждом запуске: в журнал — только когда её включили.
    if !had {
        crate::services::log(&mut tx, ctx, serde_json::json!({ "event": "push", "on": true })).await?;
    }
    sqlx::query(
        "INSERT INTO notify_push (device_id, tenant_id, user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (device_id) DO UPDATE SET user_id = EXCLUDED.user_id, endpoint = EXCLUDED.endpoint,
             p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth,
             created_at = CASE WHEN notify_push.user_id = EXCLUDED.user_id THEN notify_push.created_at ELSE now() END",
    )
    .bind(device)
    .bind(ctx.tenant_id)
    .bind(user)
    .bind(&req.endpoint)
    .bind(&req.p256dh)
    .bind(&req.auth)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Выключить на этом телефоне — свои; включил другой сотрудник — у него остаётся.
pub async fn unsubscribe(db: &Db, ctx: &Ctx) -> AppResult<()> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let had = sqlx::query("DELETE FROM notify_push WHERE device_id = $1 AND user_id = $2")
        .bind(ctx.device_id)
        .bind(user)
        .execute(&mut *tx)
        .await?
        .rows_affected()
        > 0;
    if had {
        crate::services::log(&mut tx, ctx, serde_json::json!({ "event": "push", "on": false })).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Программа на экране телефона спрашивает новое раз в 20 секунд. Не спросила столько секунд — её нет на экране, даже
/// если сказать об этом она не успела.
const OPEN_FOR: i32 = 30;

/// Программа вошедшего сотрудника открыта на экране: о новом скажет она сама.
pub(crate) async fn opened(conn: &mut PgConnection, user: Uuid, device: Option<Uuid>) -> AppResult<()> {
    sqlx::query(
        "UPDATE notify_push SET open_until = now() + make_interval(secs => $3) WHERE device_id = $1 AND user_id = $2",
    )
    .bind(device)
    .bind(user)
    .bind(f64::from(OPEN_FOR))
    .execute(conn)
    .await?;
    Ok(())
}

/// Показанное программой на экран телефона не отправляется; не показанное уйдёт, как только программу закроют.
pub async fn shown(db: &Db, ctx: &Ctx, req: &PushShown) -> AppResult<()> {
    let user = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    sqlx::query(
        "INSERT INTO notify_push_sent (notification_id, device_id, tenant_id)
         SELECT n.id, s.device_id, s.tenant_id
         FROM notify_push s JOIN notifications n ON n.id = ANY ($3) AND n.user_id = s.user_id
         WHERE s.device_id = $1 AND s.user_id = $2
         ON CONFLICT DO NOTHING",
    )
    .bind(ctx.device_id)
    .bind(user)
    .bind(&req.ids)
    .execute(&mut *tx)
    .await?;
    if req.closed {
        sqlx::query("UPDATE notify_push SET open_until = NULL WHERE device_id = $1 AND user_id = $2")
            .bind(ctx.device_id)
            .bind(user)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Запуск на сервере учёта.
pub fn start(db: Db, push: Push) {
    set_public_key(push.public());
    tokio::spawn(async move {
        loop {
            if let Err(e) = deliver_once(&db, &push).await {
                tracing::warn!(error = %e, "push: уведомления не отправлены");
            }
            tokio::time::sleep(Duration::from_secs(10)).await;
        }
    });
}

#[derive(FromRow)]
struct Pending {
    id: Uuid,
    device_id: Uuid,
    endpoint: String,
    p256dh: String,
    auth: String,
    event: String,
    level: String,
    title: String,
    sub: String,
    object_kind: String,
    object_id: Option<Uuid>,
}

/// Отправить накопившееся: телефону — одно сообщение, даже если уведомлений несколько. Возвращает число отправленных
/// уведомлений.
pub async fn deliver_once(db: &Db, push: &Push) -> AppResult<usize> {
    let mut tx = db.system_tx().await?;
    let pending: Vec<Pending> = sqlx::query_as("SELECT * FROM notify_push_pending(500)")
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    let mut by_phone: BTreeMap<Uuid, Vec<Pending>> = BTreeMap::new();
    for p in pending {
        by_phone.entry(p.device_id).or_default().push(p);
    }
    let mut sent = 0;
    for (device, items) in by_phone {
        let to = Target {
            endpoint: items[0].endpoint.clone(),
            p256dh: items[0].p256dh.clone(),
            auth: items[0].auth.clone(),
        };
        let urgent = items.iter().any(|p| p.level == "error");
        let mut tx = match push.send(&to, &message(&items), urgent).await {
            Answer::Later(e) => {
                tracing::warn!(error = %e, "push: нет связи, повтор позже");
                continue;
            }
            Answer::Gone => {
                tracing::info!("push: телефон больше не принимает уведомления");
                let mut tx = db.system_tx().await?;
                sqlx::query("SELECT notify_push_drop($1, $2)")
                    .bind(device)
                    .bind(&to.endpoint)
                    .execute(&mut *tx)
                    .await?;
                tx.commit().await?;
                continue;
            }
            Answer::Refused(code) => {
                tracing::warn!(code, "push: служба не приняла сообщение");
                db.system_tx().await?
            }
            Answer::Sent => {
                sent += items.len();
                db.system_tx().await?
            }
        };
        let ids: Vec<Uuid> = items.iter().map(|p| p.id).collect();
        sqlx::query("SELECT notify_push_mark($1, $2)")
            .bind(device)
            .bind(&ids)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
    }
    Ok(sent)
}

fn cut(text: &str, max: usize) -> String {
    let text = mask_phones(text);
    if text.chars().count() <= max {
        return text;
    }
    text.chars().take(max - 1).chain(['…']).collect()
}

/// Столько знаков заголовка видно на заблокированном экране iPhone рядом со временем.
const LINE: usize = 30;

/// Заголовок и текст одного уведомления. Длинный заголовок делится по двоеточию: «Размер заканчивается», а товар —
/// первой строкой текста, иначе телефон его обрежет.
fn split(title: &str, sub: &str) -> (String, String) {
    let (head, tail) = match title.split_once(": ") {
        Some((head, tail)) if title.chars().count() > LINE => (head, tail),
        _ => (title, ""),
    };
    let body: Vec<&str> = [tail, sub].into_iter().filter(|t| !t.is_empty()).collect();
    (cut(head, MAX_TITLE), cut(&body.join("\n"), MAX_BODY))
}

/// Сообщение телефону: одно уведомление — с объектом, который откроется по нажатию; несколько — «Уведомлений: N» и
/// последние заголовки, по нажатию — список уведомлений. В заголовках сводок уже есть число событий, поэтому со
/// сводками общего числа нет: «Уведомлений: 3» над «2», «2» и «2» выглядит ошибкой.
fn message(items: &[Pending]) -> String {
    match items {
        [n] => {
            let (title, body) = split(&n.title, &n.sub);
            json!({
                "id": n.id, "event": n.event, "title": title, "body": body,
                "object_kind": n.object_kind, "object_id": n.object_id,
            })
        }
        _ => {
            let digests = items.iter().filter(|n| n.object_kind == "digest").count();
            let title = match digests {
                0 => i18n::t!("telegram-digest", count = items.len()),
                n if n == items.len() => i18n::tr("push-digests").to_string(),
                _ => i18n::tr("push-several").to_string(),
            };
            let shown = if items.len() > 4 { 3 } else { items.len() };
            let mut last: Vec<String> = items.iter().rev().take(shown).map(|n| n.title.clone()).collect();
            if items.len() > shown {
                last.push(i18n::t!("push-more", count = items.len() - shown));
            }
            json!({
                "id": null, "event": "", "title": title, "body": cut(&last.join("\n"), MAX_BODY), "object_kind": "", "object_id": null,
            })
        }
    }
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(t: &str) -> Vec<u8> {
        B64.decode(t).unwrap()
    }

    /// Пример из стандарта (RFC 8291, приложение A).
    #[test]
    fn message_is_sealed_as_in_the_standard() {
        let ours = raw("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
        let theirs = raw("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4");
        let salt: [u8; 16] = raw("DGv6ra1nlYgDCS1FRnbzlw").try_into().unwrap();
        let body = seal_with(
            &raw("kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs"),
            &ours,
            &theirs,
            &raw("BTBZMqHH6r4Tts7J_aSIgg"),
            salt,
            b"When I grow up, I want to be a watermelon",
        )
        .unwrap();
        assert_eq!(
            B64.encode(body),
            "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl\
             7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
        );
    }

    #[test]
    fn request_is_signed_by_the_server_key() {
        let push = Push::new(&new_key().unwrap(), "mailto:push@example.com").unwrap();
        let auth = push.authorization("https://web.push.apple.com", 1_800_000_000).unwrap();
        let (token, key) = auth.strip_prefix("vapid t=").unwrap().split_once(", k=").unwrap();
        assert_eq!(key, push.public());
        let (text, sign) = token.rsplit_once('.').unwrap();
        signature::UnparsedPublicKey::new(&signature::ECDSA_P256_SHA256_FIXED, raw(key))
            .verify(text.as_bytes(), &raw(sign))
            .unwrap();
        let claims: serde_json::Value = serde_json::from_slice(&raw(text.split_once('.').unwrap().1)).unwrap();
        assert_eq!(claims["aud"], "https://web.push.apple.com");
        assert_eq!(claims["exp"], 1_800_000_000 + SIGNED_FOR);
        assert!(Push::new("не ключ", "").is_err());
    }

    #[test]
    fn only_known_services() {
        for ok in [
            "https://web.push.apple.com/QGuQ",
            "https://fcm.googleapis.com/fcm/send/abc",
            "https://updates.push.services.mozilla.com/wpush/v2/x",
        ] {
            assert!(known_service(ok), "{ok}");
        }
        for bad in [
            "http://web.push.apple.com/a",
            "https://127.0.0.1/a",
            "https://evilpush.apple.com/a",
            "https://push.apple.com.evil.test/a",
            "https://web.push.apple.com:8080/a",
            "https://web.push.apple.com@evil.test/a",
            "file:///etc/passwd",
        ] {
            assert!(!known_service(bad), "{bad}");
        }
    }

    #[test]
    fn several_notifications_are_one_message() {
        let one = |title: &str, sub: &str| Pending {
            id: Uuid::nil(),
            device_id: Uuid::nil(),
            endpoint: String::new(),
            p256dh: String::new(),
            auth: String::new(),
            event: "pos.return".into(),
            level: "info".into(),
            title: title.into(),
            sub: sub.into(),
            object_kind: "check".into(),
            object_id: Some(Uuid::nil()),
        };
        let v: serde_json::Value = serde_json::from_str(&message(&[one("Возврат", "+7 701 234 56 78")])).unwrap();
        assert_eq!(
            (v["body"].as_str(), v["object_kind"].as_str()),
            (Some("•••"), Some("check"))
        );
        let long = "я".repeat(1000);
        let text = message(&[one(&long, &long)]);
        assert!(text.len() < 3000, "{}", text.len());
        let v: serde_json::Value = serde_json::from_str(&message(&[one("А", ""), one("Б", "")])).unwrap();
        assert_eq!(v["title"], "Уведомлений: 2");
        assert_eq!(v["body"], "Б\nА");
        assert_eq!(v["object_id"], serde_json::Value::Null);

        let digest = |title: &str| Pending {
            object_kind: "digest".into(),
            ..one(title, "")
        };
        let text = |items: &[Pending]| {
            let v: serde_json::Value = serde_json::from_str(&message(items)).unwrap();
            (
                v["title"].as_str().unwrap().to_owned(),
                v["body"].as_str().unwrap().to_owned(),
            )
        };
        let three = [digest("Цены: 2"), digest("Остаток: 2"), digest("Наличные: 2")];
        assert_eq!(text(&three).0, "Сводка событий");
        assert_eq!(text(&[digest("Цены: 2"), one("Возврат", "")]).0, "Новые уведомления");
        let five: Vec<Pending> = ["1", "2", "3", "4", "5"].map(|t| one(t, "")).into();
        assert_eq!(text(&five), ("Уведомлений: 5".into(), "5\n4\n3\nи ещё 2".into()));

        // Главное видно на заблокированном экране: длинный заголовок делится, короткий — нет.
        assert_eq!(
            text(&[one("Размер заканчивается: Туфли лаковые, 37", "остаток: 1")]),
            ("Размер заканчивается".into(), "Туфли лаковые, 37\nостаток: 1".into())
        );
        assert_eq!(
            text(&[one("Изъятие наличных: 25 000 ₸", "")]).0,
            "Изъятие наличных: 25 000 ₸"
        );
    }
}
