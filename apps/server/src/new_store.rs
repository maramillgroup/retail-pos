//! Новый пустой магазин (`retail-server create-store <файл>`): роли, категории, размеры и причины есть сразу, из
//! сотрудников — только владелец, товаров и документов нет. Сведения о магазине — в файле на сервере, не в коде.

use contracts::RoleCode;
use module_auth::services::owner::{self, Claim};
use module_auth::{CreatedUser, NewUser, create_builtin_roles, create_user, issue_badge};
use module_core::country::pack;
use module_core::tenants::{self, CreatedTenant, NewTenant};
use platform::{AppError, AppResult, Db};
use serde::Deserialize;
use sqlx::PgConnection;
use uuid::Uuid;

/// Файл с данными магазина. Обязательны название, город и владелец; организацию можно заполнить потом в «Профиле
/// компании».
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StoreFile {
    pub name: String,
    pub city: String,
    pub owner_email: String,
    pub owner_first_name: String,
    #[serde(default)]
    pub owner_last_name: String,
    /// Код формы организации страны; пусто — первая в списке страны.
    #[serde(default)]
    pub legal_form: String,
    #[serde(default)]
    pub legal_name: String,
    #[serde(default)]
    pub tax_id: String,
    /// «Пол новых товаров»: `female`, `male` или пусто.
    #[serde(default)]
    pub new_product_gender: String,
}

pub struct NewStore {
    pub tenant_id: Uuid,
    pub owner_id: Uuid,
    pub temporary_pin: String,
    pub badge: String,
}

/// Магазин со встроенными ролями и справочниками, без сотрудников. Транзакция открыта для `tenant_id`.
pub(crate) async fn empty(
    conn: &mut PgConnection,
    tenant_id: Uuid,
    t: NewTenant<'_>,
    new_product_gender: Option<&str>,
) -> AppResult<CreatedTenant> {
    let t = tenants::create(conn, tenant_id, t).await?;
    sqlx::query("UPDATE stores SET new_product_gender = $2 WHERE id = $1")
        .bind(t.store_id)
        .bind(new_product_gender)
        .execute(&mut *conn)
        .await?;
    create_builtin_roles(conn, tenant_id).await?;
    module_catalog::setup_defaults(conn, tenant_id).await?;
    Ok(t)
}

pub async fn create(db: &Db, f: &StoreFile, password: &str) -> AppResult<NewStore> {
    let tenant_id = Uuid::now_v7();
    let mut tx = db.tenant_tx(tenant_id).await?;
    let owner = insert(&mut tx, tenant_id, f, password, false).await?;
    let badge = issue_badge(&mut tx, tenant_id, owner.user_id).await?;
    tx.commit().await?;
    Ok(NewStore {
        tenant_id,
        owner_id: owner.user_id,
        temporary_pin: owner.temporary_pin,
        badge,
    })
}

/// Магазин и его владелец с временным PIN-кодом. Транзакция открыта для `tenant_id`. `claimed` — e-mail уже
/// занят для этого владельца (`owner::claim`); иначе он должен быть свободен.
pub(crate) async fn insert(
    tx: &mut PgConnection,
    tenant_id: Uuid,
    f: &StoreFile,
    password: &str,
    claimed: bool,
) -> AppResult<CreatedUser> {
    let (name, city, email) = (f.name.trim(), f.city.trim(), f.owner_email.trim());
    if name.is_empty() || name.chars().count() > 120 {
        return Err(AppError::Config("name — название магазина, от 1 до 120 знаков".into()));
    }
    if city.is_empty() {
        return Err(AppError::Config("city — город магазина".into()));
    }
    if !email.contains('@') {
        return Err(AppError::Config("owner_email — e-mail владельца".into()));
    }
    let gender = match f.new_product_gender.trim() {
        "" => None,
        g @ ("female" | "male") => Some(g),
        _ => return Err(AppError::Config("new_product_gender — female, male или пусто".into())),
    };
    let pack = pack();
    let form = match f.legal_form.trim() {
        "" => pack.legal_forms().first().copied().unwrap_or_default(),
        x if pack.legal_forms().contains(&x) => x,
        _ => {
            return Err(AppError::Config(format!(
                "legal_form — один из: {}",
                pack.legal_forms().join(", ")
            )));
        }
    };
    let tax_id = f.tax_id.trim();
    if !tax_id.is_empty()
        && let Some(e) = pack.tax_id_error(tax_id)
    {
        return Err(AppError::Validation(e));
    }
    let region = pack.region();
    let timezone = region.timezones.first().map(String::as_str).unwrap_or_default();

    if !claimed && !matches!(owner::claim(&mut *tx, tenant_id, email, password).await?, Claim::New) {
        return Err(AppError::Config(
            "этот e-mail уже у владельца другого магазина: ещё один магазин он создаёт сам в программе".into(),
        ));
    }
    empty(
        &mut *tx,
        tenant_id,
        NewTenant {
            name,
            legal_form: form,
            legal_name: f.legal_name.trim(),
            tax_id,
            tax_id_type: if form == "kz_ip" { "kz_iin" } else { "kz_bin" },
            timezone,
            currency: &region.currency_code,
            country_code: "KZ",
            store_name: name,
            city,
        },
        gender,
    )
    .await?;
    create_user(
        tx,
        NewUser {
            tenant_id,
            first_name: &f.owner_first_name,
            last_name: Some(f.owner_last_name.trim()).filter(|l| !l.is_empty()),
            phone: None,
            role: RoleCode::Owner,
            email: Some(email),
            password: Some(password),
        },
    )
    .await
}
