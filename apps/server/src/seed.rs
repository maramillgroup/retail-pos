//! Демонстрационный магазин для сервера разработки (ADR-0002: только тестовые данные).

use contracts::RoleCode;
use module_auth::services::owner::{self, Claim};
use module_auth::{NewUser, create_user, issue_badge};
use module_core::tenants::NewTenant;
use platform::{AppResult, Db};
use uuid::Uuid;

use crate::new_store;

pub struct SeededUser {
    pub user_id: Uuid,
    pub name: String,
    pub role: RoleCode,
    pub temporary_pin: String,
    pub badge: String,
}

pub struct Seeded {
    pub tenant_id: Uuid,
    pub store_id: Uuid,
    pub owner_email: String,
    pub users: Vec<SeededUser>,
}

/// Создаёт магазин с тремя встроенными ролями и тремя сотрудниками: Дарья С. — «Владелец»,
/// Марина — «Управляющий», Татьяна — «Продавец» (замечание 46 к b1.2: названия ролей — как в макете).
pub async fn demo(db: &Db, name: &str, owner_email: &str, owner_password: &str) -> AppResult<Seeded> {
    let tenant_id = Uuid::now_v7();
    let mut tx = db.tenant_tx(tenant_id).await?;
    // Демо-магазин женской обуви: «Пол новых товаров» — женский (ADR-0036 п. 3).
    let t = new_store::empty(
        &mut tx,
        tenant_id,
        NewTenant {
            name,
            legal_form: "kz_ip",
            legal_name: "ИП «Демо»",
            // Вымышленный, но с верной контрольной цифрой (замечание 234): месяц регистрации «00» — такого БИН/ИИН
            // у настоящих организаций нет. Из одних нулей «Компания» не сохранялась.
            tax_id: "260040000011",
            tax_id_type: "kz_iin",
            timezone: "Asia/Almaty",
            currency: "KZT",
            country_code: "KZ",
            store_name: name,
            city: "Астана",
        },
        Some("female"),
    )
    .await?;
    if !matches!(
        owner::claim(&mut tx, tenant_id, owner_email, owner_password).await?,
        Claim::New
    ) {
        return Err(platform::AppError::Config(
            "этот e-mail уже у владельца другого магазина".into(),
        ));
    }
    let people: [(&str, Option<&str>, RoleCode); 3] = [
        ("Дарья", Some("С."), RoleCode::Owner),
        ("Марина", None, RoleCode::Manager),
        ("Татьяна", None, RoleCode::Seller),
    ];
    let mut users = Vec::new();
    for (first, last, role) in people {
        let is_owner = role == RoleCode::Owner;
        let created = create_user(
            &mut tx,
            NewUser {
                tenant_id,
                first_name: first,
                last_name: last,
                phone: None,
                role,
                email: is_owner.then_some(owner_email),
                password: is_owner.then_some(owner_password),
            },
        )
        .await?;
        let badge = issue_badge(&mut tx, tenant_id, created.user_id).await?;
        users.push(SeededUser {
            user_id: created.user_id,
            name: first.to_owned(),
            role,
            temporary_pin: created.temporary_pin,
            badge,
        });
    }
    tx.commit().await?;
    Ok(Seeded {
        tenant_id,
        store_id: t.store_id,
        owner_email: owner_email.to_owned(),
        users,
    })
}
