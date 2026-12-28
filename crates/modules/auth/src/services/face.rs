//! Вход и подтверждение операций на телефоне по Face ID или отпечатку (ADR-0096): стандарт WebAuthn, ключ P-256 хранит сам телефон.
//!
//! Лицо сверяет телефон, сервер лица не видит: он проверяет подпись одноразового задания. Ключ действует только вместе
//! с токеном того же телефона и только для сотрудника, который его включил своим PIN-кодом.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use chrono::{DateTime, Duration, Utc};
use contracts::api::{
    FaceConfirm, FaceEnableRequest, FaceLoginRequest, FaceLoginStart, FaceStart, FaceStartRequest, FaceStatus,
    LoginResponse,
};
use module_core::audit::{self, Action, Confirmed};
use module_core::devices;
use platform::session::SessionKeys;
use platform::{AppError, AppResult, Ctx, Db};
use ring::rand::SecureRandom;
use ring::signature::{ECDSA_P256_SHA256_ASN1, UnparsedPublicKey};
use sqlx::PgConnection;
use uuid::Uuid;

use super::display_name;
use crate::repo;

/// Сколько действует задание телефону.
const CHALLENGE_MINUTES: i64 = 5;
/// Сколько действует подтверждение: сотрудника добавляют в состав смены раньше, чем её открывают.
const CONFIRM_MINUTES: i64 = 5;
/// Открытый ключ P-256 в виде SPKI: постоянное начало, за ним 65 байт точки.
const SPKI_P256: [u8; 26] = [
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce,
    0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
];
/// Признаки ответа телефона: человек присутствует и узнан (лицо, отпечаток или код телефона).
const PRESENT_AND_VERIFIED: u8 = 0b101;

/// Ключ действует только на личном устройстве и только у его владельца (ADR-0107).
const OWN_KEY: &str =
    "FROM face_keys k JOIN devices d ON d.id = k.device_id AND d.owner_user_id = k.user_id WHERE k.device_id = $1";

fn failed() -> AppError {
    AppError::Validation(i18n::tr("face-login-failed").into())
}

/// Для чего задание: ответ на одно не подходит для другого.
#[derive(Clone, Copy)]
enum Purpose {
    Enable(Uuid),
    Login,
    Confirm(Uuid),
}

impl Purpose {
    fn row(self) -> (Option<Uuid>, bool) {
        match self {
            Purpose::Enable(user) => (Some(user), false),
            Purpose::Login => (None, false),
            Purpose::Confirm(user) => (Some(user), true),
        }
    }
}

fn bytes(text: &str) -> AppResult<Vec<u8>> {
    B64.decode(text).map_err(|_| failed())
}

/// Чей Face ID включён на этом телефоне.
pub async fn status(db: &Db, ctx: &Ctx) -> AppResult<FaceStatus> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let owner: Option<(Uuid, String, Option<String>)> = sqlx::query_as(
        "SELECT u.id, u.first_name, u.last_name FROM face_keys k JOIN users u ON u.id = k.user_id
         JOIN devices d ON d.id = k.device_id AND d.owner_user_id = k.user_id WHERE k.device_id = $1",
    )
    .bind(ctx.device()?.device_id)
    .fetch_optional(&mut *tx)
    .await?;
    let own_device = devices::owner(&mut tx, ctx.device()?.device_id).await? == Some(ctx.user()?);
    tx.commit().await?;
    Ok(FaceStatus {
        user_id: owner.as_ref().map(|o| o.0),
        display_name: owner.map(|(_, first, last)| display_name(&first, last.as_deref())),
        own_device,
    })
}

/// Чей Face ID действует на этом устройстве.
pub(super) async fn owner(conn: &mut PgConnection, device_id: Uuid) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar(&format!("SELECT k.user_id {OWN_KEY}"))
        .bind(device_id)
        .fetch_optional(conn)
        .await?)
}

/// Включение, шаг 1: свой PIN-код — в ответ задание для телефона.
pub async fn start(db: &Db, ctx: &Ctx, req: &FaceStartRequest, now: DateTime<Utc>) -> AppResult<FaceStart> {
    let user_id = ctx.user()?;
    super::confirm::own_pin(db, ctx, &req.pin, now).await?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    if devices::owner(&mut tx, ctx.device()?.device_id).await? != Some(user_id) {
        return Err(AppError::Validation(i18n::tr("face-shared-device").into()));
    }
    let challenge = challenge(&mut tx, ctx, Purpose::Enable(user_id), now).await?;
    tx.commit().await?;
    Ok(FaceStart { challenge })
}

/// Включение, шаг 2: открытый ключ телефона. Прежний ключ этого телефона, чей бы он ни был, заменяется.
pub async fn enable(db: &Db, ctx: &Ctx, host: &str, req: &FaceEnableRequest, now: DateTime<Utc>) -> AppResult<()> {
    let user_id = ctx.user()?;
    let expected = take_challenge(db, ctx, Purpose::Enable(user_id), now).await?;
    let origin = client_data(&bytes(&req.client_data)?, "webauthn.create", &expected)?;
    if host.is_empty() || origin.split_once("://").map(|(_, h)| h) != Some(host) {
        return Err(failed());
    }
    let spki = bytes(&req.public_key)?;
    let point = spki
        .strip_prefix(&SPKI_P256)
        .filter(|p| p.len() == 65)
        .ok_or_else(failed)?;
    bytes(&req.credential_id)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    sqlx::query(
        "INSERT INTO face_keys (device_id, tenant_id, user_id, credential_id, public_key, origin)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (device_id) DO UPDATE SET user_id = excluded.user_id, credential_id = excluded.credential_id,
             public_key = excluded.public_key, origin = excluded.origin, created_at = now()",
    )
    .bind(ctx.device()?.device_id)
    .bind(ctx.tenant_id)
    .bind(user_id)
    .bind(&req.credential_id)
    .bind(point)
    .bind(&origin)
    .execute(&mut *tx)
    .await?;
    record(&mut tx, ctx, user_id, Confirmed::Pin, i18n::tr("face-on")).await?;
    tx.commit().await?;
    Ok(())
}

/// Выключить свой Face ID на этом телефоне.
pub async fn disable(db: &Db, ctx: &Ctx) -> AppResult<()> {
    let user_id = ctx.user()?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let gone = sqlx::query("DELETE FROM face_keys WHERE device_id = $1 AND user_id = $2")
        .bind(ctx.device()?.device_id)
        .bind(user_id)
        .execute(&mut *tx)
        .await?
        .rows_affected();
    if gone > 0 {
        record(&mut tx, ctx, user_id, Confirmed::None, i18n::tr("face-off")).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Вход, шаг 1: задание и ключ этого телефона; ключа нет — Face ID на телефоне ещё не включали.
pub async fn login_start(db: &Db, ctx: &Ctx, now: DateTime<Utc>) -> AppResult<FaceLoginStart> {
    ask(db, ctx, Purpose::Login, now).await
}

/// Подтверждение операции, шаг 1: задание вошедшему сотруднику.
pub async fn confirm_start(db: &Db, ctx: &Ctx, now: DateTime<Utc>) -> AppResult<FaceLoginStart> {
    ask(db, ctx, Purpose::Confirm(ctx.user()?), now).await
}

async fn ask(db: &Db, ctx: &Ctx, purpose: Purpose, now: DateTime<Utc>) -> AppResult<FaceLoginStart> {
    let device = ctx.device()?;
    let mut tx = db.tenant_tx(device.tenant_id).await?;
    let key: Option<(String, Uuid)> = sqlx::query_as(&format!("SELECT k.credential_id, k.user_id {OWN_KEY}"))
        .bind(device.device_id)
        .fetch_optional(&mut *tx)
        .await?;
    let (credential_id, user_id) = key.unzip();
    let challenge = challenge(&mut tx, ctx, purpose, now).await?;
    tx.commit().await?;
    Ok(FaceLoginStart {
        challenge,
        credential_id,
        user_id,
    })
}

/// Вход, шаг 2: подпись телефона. Проверки сотрудника — те же, что у бейджа; временный PIN-код сначала меняют.
pub async fn login(
    db: &Db,
    keys: &SessionKeys,
    ctx: &Ctx,
    req: &FaceLoginRequest,
    now: DateTime<Utc>,
) -> AppResult<LoginResponse> {
    let device = ctx.device()?;
    let expected = take_challenge(db, ctx, Purpose::Login, now).await?;
    let mut tx = db.tenant_tx(device.tenant_id).await?;
    let user_id = recognized(&mut tx, ctx, &expected, req).await?;
    let comment = Some(i18n::tr("face-login"));
    super::login::finish_login(tx, keys, device, user_id, false, (Confirmed::None, comment), now).await
}

/// Подтверждение операции, шаг 2: подпись телефона меняется на код. Подтверждает владелец ключа, а не тот, кого
/// выбрали в окне: чужой Face ID даёт только права его владельца.
pub async fn confirm(db: &Db, ctx: &Ctx, req: &FaceLoginRequest, now: DateTime<Utc>) -> AppResult<FaceConfirm> {
    let session_user = ctx.user()?;
    let refused = |e| match e {
        AppError::Validation(_) => AppError::Validation(i18n::tr("face-confirm-failed").into()),
        other => other,
    };
    let expected = take_challenge(db, ctx, Purpose::Confirm(session_user), now)
        .await
        .map_err(refused)?;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let user_id = recognized(&mut tx, ctx, &expected, req).await.map_err(refused)?;
    let device_id = ctx.device()?.device_id;
    sqlx::query("DELETE FROM face_confirms WHERE device_id = $1 AND expires_at <= $2")
        .bind(device_id)
        .bind(now)
        .execute(&mut *tx)
        .await?;
    let code = random()?;
    sqlx::query(
        "INSERT INTO face_confirms (code, tenant_id, device_id, session_user_id, user_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(&code)
    .bind(ctx.tenant_id)
    .bind(device_id)
    .bind(session_user)
    .bind(user_id)
    .bind(now + Duration::minutes(CONFIRM_MINUTES))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(FaceConfirm { code })
}

/// Кого узнал телефон, выдавший код: код действует в этом входе, на этом телефоне и пока включён ключ.
pub(super) async fn confirmed(
    conn: &mut PgConnection,
    ctx: &Ctx,
    code: &str,
    session_user: Uuid,
    now: DateTime<Utc>,
) -> AppResult<Option<Uuid>> {
    Ok(sqlx::query_scalar(
        "SELECT c.user_id FROM face_confirms c JOIN face_keys k ON k.device_id = c.device_id AND k.user_id = c.user_id
         JOIN devices d ON d.id = k.device_id AND d.owner_user_id = k.user_id
         WHERE c.code = $1 AND c.device_id = $2 AND c.session_user_id = $3 AND c.expires_at > $4",
    )
    .bind(code)
    .bind(ctx.device()?.device_id)
    .bind(session_user)
    .bind(now)
    .fetch_optional(conn)
    .await?)
}

/// Проверить ответ телефона его ключом. Возвращает владельца ключа; доступ закрыт или PIN-код временный — отказ.
async fn recognized(conn: &mut PgConnection, ctx: &Ctx, expected: &str, req: &FaceLoginRequest) -> AppResult<Uuid> {
    let (user_id, public_key, origin): (Uuid, Vec<u8>, String) =
        sqlx::query_as(&format!("SELECT k.user_id, k.public_key, k.origin {OWN_KEY}"))
            .bind(ctx.device()?.device_id)
            .fetch_optional(&mut *conn)
            .await?
            .ok_or_else(failed)?;
    let client = bytes(&req.client_data)?;
    if client_data(&client, "webauthn.get", expected)? != origin {
        return Err(failed());
    }
    let answer = bytes(&req.authenticator_data)?;
    verify(&public_key, &origin, &answer, &client, &bytes(&req.signature)?)?;
    let user = repo::user_auth(conn, user_id).await?.ok_or_else(failed)?;
    if user.access_closed_at.is_some() || user.pin_temporary {
        return Err(failed());
    }
    Ok(user_id)
}

/// Ответ телефона: адрес страницы, признаки «человек узнан» и подпись.
fn verify(public_key: &[u8], origin: &str, answer: &[u8], client: &[u8], signature: &[u8]) -> AppResult<()> {
    // Имя сайта в ответе — без схемы и порта.
    let site = origin.split_once("://").map_or("", |(_, h)| h);
    let site = site.rsplit_once(':').map_or(site, |(h, _)| h);
    let (Some(place), Some(flags)) = (answer.get(..32), answer.get(32)) else {
        return Err(failed());
    };
    let known = ring::digest::digest(&ring::digest::SHA256, site.as_bytes());
    if place != known.as_ref() || flags & PRESENT_AND_VERIFIED != PRESENT_AND_VERIFIED {
        return Err(failed());
    }
    let mut signed = answer.to_vec();
    signed.extend_from_slice(ring::digest::digest(&ring::digest::SHA256, client).as_ref());
    UnparsedPublicKey::new(&ECDSA_P256_SHA256_ASN1, public_key)
        .verify(&signed, signature)
        .map_err(|_| failed())
}

#[derive(serde::Deserialize)]
struct ClientData {
    #[serde(rename = "type")]
    kind: String,
    challenge: String,
    origin: String,
}

/// Что подписывал телефон: вид действия и задание должны совпасть. Возвращает адрес страницы.
fn client_data(raw: &[u8], kind: &str, challenge: &str) -> AppResult<String> {
    let c: ClientData = serde_json::from_slice(raw).map_err(|_| failed())?;
    if c.kind != kind || c.challenge != challenge {
        return Err(failed());
    }
    Ok(c.origin)
}

fn random() -> AppResult<String> {
    let mut raw = [0u8; 32];
    ring::rand::SystemRandom::new()
        .fill(&mut raw)
        .map_err(|_| AppError::Config("нет источника случайных чисел".into()))?;
    Ok(B64.encode(raw))
}

/// Новое задание; прежнее этого телефона перестаёт действовать.
async fn challenge(conn: &mut PgConnection, ctx: &Ctx, purpose: Purpose, now: DateTime<Utc>) -> AppResult<String> {
    let (user, confirms) = purpose.row();
    let text = random()?;
    sqlx::query(
        "INSERT INTO face_challenges (device_id, tenant_id, user_id, challenge, expires_at, confirms) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (device_id) DO UPDATE SET user_id = excluded.user_id, challenge = excluded.challenge,
             expires_at = excluded.expires_at, confirms = excluded.confirms",
    )
    .bind(ctx.device()?.device_id)
    .bind(ctx.tenant_id)
    .bind(user)
    .bind(&text)
    .bind(now + Duration::minutes(CHALLENGE_MINUTES))
    .bind(confirms)
    .execute(conn)
    .await?;
    Ok(text)
}

/// Забрать задание: отдельной транзакцией, чтобы и неверный ответ его израсходовал.
async fn take_challenge(db: &Db, ctx: &Ctx, purpose: Purpose, now: DateTime<Utc>) -> AppResult<String> {
    let (user, confirms) = purpose.row();
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let text: Option<String> = sqlx::query_scalar(
        "DELETE FROM face_challenges WHERE device_id = $1 AND user_id IS NOT DISTINCT FROM $2 AND expires_at > $3
             AND confirms = $4
         RETURNING challenge",
    )
    .bind(ctx.device()?.device_id)
    .bind(user)
    .bind(now)
    .bind(confirms)
    .fetch_optional(&mut *tx)
    .await?;
    tx.commit().await?;
    text.ok_or_else(failed)
}

async fn record(conn: &mut PgConnection, ctx: &Ctx, user_id: Uuid, by: Confirmed, comment: &str) -> AppResult<()> {
    audit::record(
        conn,
        audit::Entry {
            tenant_id: ctx.tenant_id,
            user_id: Some(user_id),
            device_id: ctx.device_id,
            entity: "users",
            entity_id: user_id,
            action: Action::Update,
            confirmed_by: by,
            diff: None,
            comment: Some(comment),
        },
    )
    .await
}
