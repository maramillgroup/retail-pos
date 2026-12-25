//! Товары с тем же заводским артикулом (ADR-0083). Количество складывается в одну карточку само, только когда совпали
//! заводской артикул и все характеристики; отличается хоть одна — решает сотрудник.

use contracts::stock::{AttributeInput, SimilarInput, SimilarProduct, TraitDiff};
use platform::{AppResult, Ctx, Db};
use sqlx::PgConnection;
use uuid::Uuid;

use super::import::norm;
use crate::repo::import::{self as r, SimilarRow};

/// Характеристики принимаемого товара; пол и сезон — кодами.
pub(crate) struct Traits<'a> {
    pub name: &'a str,
    pub category: &'a str,
    pub type_name: &'a str,
    pub gender: &'a str,
    pub season: &'a str,
    pub color: &'a str,
    pub brand: &'a str,
    pub material: &'a str,
    pub country: &'a str,
    pub attributes: &'a [AttributeInput],
}

fn gender_text(code: &str) -> &str {
    match code {
        "female" => i18n::tr("export-gender-female"),
        "male" => i18n::tr("export-gender-male"),
        "unisex" => i18n::tr("export-gender-unisex"),
        "kids" => i18n::tr("export-gender-kids"),
        other => other,
    }
}

fn season_text(code: &str) -> &str {
    match code {
        "winter" => i18n::tr("export-season-winter"),
        "demi" => i18n::tr("export-season-demi"),
        "summer" => i18n::tr("export-season-summer"),
        "all" => i18n::tr("export-season-all"),
        other => other,
    }
}

/// Характеристики карточки «название → значение».
pub(crate) fn attributes(card: &SimilarRow) -> Vec<(&str, &str)> {
    card.attributes
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| Some((x.get("name")?.as_str()?, x.get("value")?.as_str()?)))
        .collect()
}

/// Отличия карточки от принимаемого товара; незаполненное с одной стороны — тоже отличие.
pub(crate) fn differs(card: &SimilarRow, t: &Traits) -> Vec<TraitDiff> {
    let text = |v: &Option<String>| v.clone().unwrap_or_default();
    let (color, brand, material, country) = (
        text(&card.color),
        text(&card.brand),
        text(&card.material),
        text(&card.country),
    );
    let pairs = [
        (i18n::tr("field-name"), card.name.as_str(), t.name),
        (i18n::tr("export-col-category"), card.category.as_str(), t.category),
        (i18n::tr("export-col-type"), card.product_type.as_str(), t.type_name),
        (
            i18n::tr("export-col-gender"),
            gender_text(&card.gender),
            gender_text(t.gender),
        ),
        (
            i18n::tr("export-col-season"),
            season_text(&card.season),
            season_text(t.season),
        ),
        (i18n::tr("color"), color.as_str(), t.color),
        (i18n::tr("brand"), brand.as_str(), t.brand),
        (i18n::tr("material"), material.as_str(), t.material),
        (i18n::tr("country"), country.as_str(), t.country),
    ];
    let own = attributes(card);
    let find = |list: &[(&str, &str)], name: &str| {
        list.iter()
            .find(|(n, _)| norm(n) == norm(name))
            .map_or(String::new(), |(_, v)| (*v).to_owned())
    };
    let incoming: Vec<(&str, &str)> = t
        .attributes
        .iter()
        .filter(|a| !a.name.trim().is_empty())
        .map(|a| (a.name.as_str(), a.value.as_str()))
        .collect();
    let extra = incoming
        .iter()
        .filter(|(n, _)| !own.iter().any(|(o, _)| norm(o) == norm(n)));
    let attrs = own
        .iter()
        .chain(extra)
        .map(|(n, _)| ((*n).to_owned(), find(&own, n), find(&incoming, n)));
    pairs
        .into_iter()
        .map(|(n, a, b)| (n.to_owned(), a.to_owned(), b.to_owned()))
        .chain(attrs)
        .filter(|(_, a, b)| norm(a) != norm(b))
        .map(|(name, card, incoming)| TraitDiff {
            name: name.trim().to_owned(),
            card: card.trim().to_owned(),
            incoming: incoming.trim().to_owned(),
        })
        .collect()
}

pub(crate) fn view(card: &SimilarRow, differs: Vec<TraitDiff>) -> SimilarProduct {
    SimilarProduct {
        product_id: card.id,
        name: card.name.clone(),
        article: card.article.clone(),
        factory_article: card.factory_article.clone(),
        photo_file_id: card.photo_file_id,
        color: card.color.clone(),
        material: card.material.clone(),
        qty: card.qty,
        unit_code: card.unit_code.clone(),
        sale_price: card.sale_price,
        in_this_receipt: card.draft_doc_id.is_some(),
        differs,
    }
}

/// Карточки с этим заводским артикулом — действующие и заведённые в этой же приёмке; ближайшие — первыми.
pub(crate) async fn find_in(
    conn: &mut PgConnection,
    store: Uuid,
    doc: Uuid,
    input: &SimilarInput,
) -> AppResult<Vec<SimilarProduct>> {
    let factory = input.factory_article.trim();
    if factory.is_empty() {
        return Ok(Vec::new());
    }
    let categories = r::categories(conn).await?;
    let traits = Traits {
        name: &input.name,
        category: categories
            .iter()
            .find(|c| Some(c.id) == input.category_id)
            .map_or("", |c| c.name.as_str()),
        type_name: &input.type_name,
        gender: &input.gender,
        season: &input.season,
        color: &input.color,
        brand: &input.brand,
        material: &input.material,
        country: &input.country,
        attributes: &input.attributes,
    };
    let mut out: Vec<SimilarProduct> = r::similar(conn, store, &[factory.to_owned()])
        .await?
        .iter()
        .filter(|c| c.draft_doc_id.is_none_or(|d| d == doc) && Some(c.id) != input.except)
        .map(|c| view(c, differs(c, &traits)))
        .collect();
    out.sort_by_key(|p| p.differs.len());
    Ok(out)
}

pub async fn find(db: &Db, ctx: &Ctx, doc: Uuid, input: &SimilarInput) -> AppResult<Vec<SimilarProduct>> {
    let store = ctx.device()?.store_id;
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let out = find_in(&mut tx, store, doc, input).await?;
    tx.commit().await?;
    Ok(out)
}
