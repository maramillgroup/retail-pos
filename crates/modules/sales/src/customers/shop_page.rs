//! Открытое лицо магазина для значка программы на телефоне (ADR-0111): название и логотип по коду магазина. Код тот же,
//! что у страницы регистрации; других данных магазина без входа не отдаётся.

use contracts::customers::PhoneLink;
use platform::files::FileStore;
use platform::{AppResult, Ctx, Db};
use uuid::Uuid;

use super::{repo, signup};

pub struct ShopFace {
    pub name: String,
    /// Файл логотипа: сменили логотип — другой номер.
    pub logo: Option<Uuid>,
}

/// Магазин по коду из адреса страницы; `NotFound` — такого нет.
pub async fn shop_tenant(db: &Db, code: &str) -> AppResult<Uuid> {
    signup::tenant(db, code).await
}

/// `NotFound` — магазина с таким кодом нет.
pub async fn shop_face(db: &Db, code: &str) -> AppResult<ShopFace> {
    let mut tx = db.tenant_tx(signup::tenant(db, code).await?).await?;
    let (name, _) = repo::shop(&mut tx).await?;
    let logo = repo::shop_logo(&mut tx).await?;
    tx.commit().await?;
    Ok(ShopFace { name, logo })
}

/// Картинка логотипа, как её сохранил редактор.
pub async fn shop_logo(db: &Db, files: &FileStore, code: &str) -> AppResult<Vec<u8>> {
    Ok(signup::logo(db, files, code).await?.1)
}

/// Адрес страницы программы для телефона со значком этого магазина.
pub(super) async fn phone_page(db: &Db, ctx: &Ctx) -> AppResult<PhoneLink> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let code = repo::signup_code(&mut tx, ctx.tenant_id).await?;
    tx.commit().await?;
    Ok(PhoneLink {
        path: format!("/phone/?s={code}"),
        code,
    })
}
