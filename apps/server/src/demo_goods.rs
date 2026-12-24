//! Наполнение демо-магазина выдуманными товарами и документами (`seed-demo <e-mail> --goods`): чтобы в программе было
//! что смотреть без ручного заведения. Идёт обычными запросами API внутри сервера — те же проверки, что у кассира:
//! регистрация компьютера «Демо-наполнение», вход владельца и смена его временного PIN (с временным PIN сервер к данным
//! не пускает; новый PIN выводится командой), поставщики, приёмки с новыми товарами, списание, уценка.
//! Только выдуманные данные: репозиторий открыт, на сервере разработки — только тестовые данные (ADR-0002, ADR-0024).

use axum::Router;
use axum::body::Body;
use axum::http::Request;
use http_body_util::BodyExt;
use platform::{AppError, AppResult};
use serde_json::{Value, json};
use tower::ServiceExt;

use crate::seed::SeededUser;

struct Api {
    app: Router,
    device: String,
    auth: String,
}

impl Api {
    async fn call(&self, method: &str, path: &str, body: Option<Value>) -> AppResult<Value> {
        let mut req = Request::builder()
            .method(method)
            .uri(format!("/api/v1/{path}"))
            .header("x-device-token", &self.device);
        if !self.auth.is_empty() {
            req = req.header("authorization", &self.auth);
        }
        let req = match body {
            Some(b) => req
                .header("content-type", "application/json")
                .body(Body::from(b.to_string())),
            None => req.body(Body::empty()),
        }
        .map_err(|e| AppError::Internal(e.to_string()))?;
        let resp = self
            .app
            .clone()
            .oneshot(req)
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?;
        let status = resp.status();
        let bytes = resp
            .into_body()
            .collect()
            .await
            .map_err(|e| AppError::Internal(e.to_string()))?
            .to_bytes();
        let value: Value = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap_or(Value::Null)
        };
        if !status.is_success() {
            return Err(AppError::Internal(format!("{method} {path}: {status} {value}")));
        }
        Ok(value)
    }
}

fn id(v: &Value) -> AppResult<String> {
    v.as_str()
        .map(str::to_owned)
        .ok_or_else(|| AppError::Internal(format!("нет id в ответе: {v}")))
}

fn find<'a>(list: &'a Value, key: &str, val: &str) -> AppResult<&'a Value> {
    list.as_array()
        .and_then(|a| a.iter().find(|x| x[key] == val))
        .ok_or_else(|| AppError::Internal(format!("не найдено: {key} = {val}")))
}

/// Товар приёмки: название, артикул, тип, пол, сезон, закуп и цена (₸), размеры и количество.
type Good = (
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    i64,
    i64,
    &'static [(&'static str, i64)],
);

const FIRST: &[Good] = &[
    (
        "Ботильоны замша, чёрные",
        "D-101",
        "Ботильоны",
        "female",
        "demi",
        12_000,
        24_000,
        &[("36", 1), ("37", 2), ("38", 2), ("39", 1)],
    ),
    (
        "Ботильоны лак, бордо",
        "D-102",
        "Ботильоны",
        "female",
        "demi",
        13_500,
        26_000,
        &[("37", 2), ("38", 1)],
    ),
    (
        "Туфли лодочки кожа, беж.",
        "D-103",
        "Туфли",
        "female",
        "summer",
        11_000,
        21_000,
        &[("36", 1), ("37", 2), ("38", 2), ("39", 1)],
    ),
    (
        "Кроссовки текстиль, белые",
        "D-104",
        "Кроссовки",
        "unisex",
        "all",
        9_000,
        18_000,
        &[("38", 2), ("39", 2), ("40", 1)],
    ),
    (
        "Мокасины кожа, коричн.",
        "D-105",
        "Мокасины",
        "female",
        "summer",
        10_500,
        19_500,
        &[("37", 1), ("38", 1), ("39", 1)],
    ),
    (
        "Лоферы нубук, синие",
        "D-106",
        "Лоферы",
        "female",
        "demi",
        12_500,
        23_000,
        &[("37", 1), ("38", 2)],
    ),
];

const SECOND: &[Good] = &[
    (
        "Сапоги зимние кожа/мех",
        "D-201",
        "Сапоги",
        "female",
        "winter",
        20_000,
        35_000,
        &[("37", 1), ("38", 2), ("39", 2), ("40", 1)],
    ),
    (
        "Дутики зимние, чёрные",
        "D-202",
        "Дутики",
        "female",
        "winter",
        12_000,
        21_000,
        &[("38", 3), ("39", 3)],
    ),
    (
        "Полусапоги замша, серые",
        "D-203",
        "Полусапоги",
        "female",
        "demi",
        15_000,
        28_000,
        &[("36", 1), ("37", 1), ("38", 1)],
    ),
    (
        "Сапоги замша, серые",
        "D-204",
        "Сапоги",
        "female",
        "winter",
        17_500,
        33_000,
        &[("38", 1), ("39", 1), ("40", 1)],
    ),
];

const DRAFT: &[Good] = &[
    (
        "Босоножки кожа, золото",
        "D-301",
        "Босоножки",
        "female",
        "summer",
        7_500,
        15_000,
        &[("37", 2), ("38", 2)],
    ),
    (
        "Кеды текстиль, бордо",
        "D-302",
        "Кеды",
        "unisex",
        "summer",
        6_000,
        12_000,
        &[("38", 1), ("39", 1), ("40", 1)],
    ),
];

/// Что вывести командой: строки о наполнении и PIN владельца (временный заменён).
pub struct Filled {
    pub lines: Vec<String>,
    pub owner_pin: String,
}

/// PIN владельца после наполнения: первый, который сервер примет (не простой и не равный временному).
const OWNER_PINS: [&str; 4] = ["4826", "7391", "5928", "3847"];

/// Заполняет магазин.
pub async fn fill(
    app: Router,
    owner_email: &str,
    owner_password: &str,
    owner: &SeededUser,
    today: &str,
) -> AppResult<Filled> {
    let mut api = Api {
        app,
        device: String::new(),
        auth: String::new(),
    };
    let reg = api
        .call(
            "POST",
            "auth/devices/register",
            Some(json!({ "email": owner_email, "password": owner_password, "device_name": "Демо-наполнение", "platform": "windows", "app_version": "0.1.0" })),
        )
        .await?;
    api.device = id(&reg["device_token"])?;
    let login = api
        .call(
            "POST",
            "auth/login/pin",
            Some(json!({ "user_id": owner.user_id, "pin": owner.temporary_pin })),
        )
        .await?;
    api.auth = format!("Bearer {}", id(&login["session_token"])?);
    let mut owner_pin = None;
    for candidate in OWNER_PINS.iter().filter(|p| **p != owner.temporary_pin) {
        let changed = api
            .call(
                "POST",
                "auth/pin/change",
                Some(json!({ "current_pin": owner.temporary_pin, "new_pin": candidate })),
            )
            .await;
        if changed.is_ok() {
            owner_pin = Some((*candidate).to_owned());
            break;
        }
    }
    let owner_pin = owner_pin.ok_or_else(|| AppError::Internal("не удалось сменить временный PIN владельца".into()))?;
    let pin = json!({ "confirmation": { "by": "pin", "pin": owner_pin } });

    let refs = api.call("GET", "catalog/references", None).await?;
    let shoes = id(&find(&refs["categories"], "name", "Обувь")?["id"])?;
    let scale = find(&refs["size_scales"], "name", "Обувь RU")?;
    let size = |label: &str| -> AppResult<String> { id(&find(&scale["values"], "label", label)?["id"]) };
    let writeoff_reason = id(&find(&refs["reasons"], "operation", "writeoff")?["id"])?;
    let revalue_reason = id(&find(&refs["reasons"], "operation", "revalue")?["id"])?;

    let mut suppliers = Vec::new();
    // Выдуманные БИН с верной контрольной цифрой (пакет страны, замечание 7 к b1.3).
    for (name, city, bin) in [
        ("ТОО «Обувь Опт»", "Алматы", "100000000001"),
        ("ИП «Сапоги Плюс»", "Астана", "200000000002"),
    ] {
        let s = api
            .call(
                "POST",
                "catalog/suppliers",
                Some(json!({ "name": name, "tax_id": bin, "contact_name": null, "phone": "+7 701 000-00-00", "whatsapp": null,
                             "city": city, "address": null, "payment_delay_days": 14, "delivery_terms": null })),
            )
            .await?;
        suppliers.push(id(&s["id"])?);
    }

    // Приёмка: черновик с поставщиком, новые товары через «Форму товара», при `post` — проведение с PIN.
    let receipt = async |goods: &[Good], supplier: &str, doc_no: &str, post: bool| -> AppResult<Value> {
        let d = api
            .call(
                "POST",
                "stock/receipts",
                Some(json!({ "doc_date": today, "supplier_id": supplier, "supplier_doc_no": doc_no, "lines": [] })),
            )
            .await?;
        let doc = id(&d["id"])?;
        let mut version = d["version"].clone();
        let mut last = d;
        for (name, article, kind, gender, season, cost, price, sizes) in goods {
            let sizes: Vec<Value> = sizes
                .iter()
                .map(|(l, q)| size(l).map(|v| json!({ "size_value_id": v, "qty": q })))
                .collect::<AppResult<_>>()?;
            last = api
                .call(
                    "POST",
                    &format!("stock/receipts/{doc}/products"),
                    Some(json!({ "version": version, "name": name, "article": article, "category_id": shoes, "type_name": kind,
                                 "gender": gender, "season": season, "unit_cost": cost * 100, "sale_price": price * 100, "sizes": sizes })),
                )
                .await?;
            version = last["version"].clone();
        }
        if post {
            last = api
                .call("POST", &format!("stock/receipts/{doc}/post"), Some(pin.clone()))
                .await?;
        }
        Ok(last)
    };
    let r1 = receipt(FIRST, &suppliers[0], "НК-17", true).await?;
    let r2 = receipt(SECOND, &suppliers[1], "СП-4", true).await?;
    let _r3 = receipt(DRAFT, &suppliers[0], "НК-18", false).await?;

    // Списание: 1 пара «Ботильоны замша» 37 — брак.
    let sku = |doc: &Value, name: &str, label: &str| -> AppResult<String> {
        doc["lines"]
            .as_array()
            .and_then(|ls| ls.iter().find(|l| l["name"] == name && l["size_label"] == label))
            .map(|l| id(&l["sku_id"]))
            .transpose()?
            .ok_or_else(|| AppError::Internal(format!("нет строки {name} {label}")))
    };
    let w = api
        .call(
            "POST",
            "stock/writeoffs",
            Some(json!({ "doc_date": today, "lines": [{ "sku_id": sku(&r1, "Ботильоны замша, чёрные", "37")?, "qty": 1, "reason_id": writeoff_reason }] })),
        )
        .await?;
    api.call(
        "POST",
        &format!("stock/writeoffs/{}/post", id(&w["id"])?),
        Some(pin.clone()),
    )
    .await?;

    // Уценка: «Сапоги замша, серые» 33 000 → 28 000 ₸ (все размеры).
    let rv = api
        .call(
            "POST",
            "stock/revaluations",
            Some(json!({ "doc_date": today, "lines": [] })),
        )
        .await?;
    let rv_id = id(&rv["id"])?;
    let lines: Vec<Value> = ["38", "39", "40"]
        .iter()
        .map(|l| sku(&r2, "Сапоги замша, серые", l).map(|s| json!({ "sku_id": s, "new_price": 2_800_000 })))
        .collect::<AppResult<_>>()?;
    api.call(
        "POST",
        &format!("stock/revaluations/{rv_id}"),
        Some(json!({ "version": rv["version"], "doc_date": today, "reason_id": revalue_reason, "lines": lines })),
    )
    .await?;
    api.call("POST", &format!("stock/revaluations/{rv_id}/post"), Some(pin))
        .await?;

    // Покупатели: владелец сохраняет правила, покупатели заполняют анкету на странице регистрации.
    let settings = api.call("GET", "sales/customers/settings", None).await?;
    let mut form = settings["settings"].clone();
    form["sizes"] = json!({ id(&scale["id"])?: { "ask": true, "required": false } });
    let saved = api.call("POST", "sales/customers/settings", Some(form)).await?;
    let version = id(&saved["settings"]["rules_version"])?;
    let code = id(&saved["invite"]["path"])?.replace("/reg/", "");
    let soon = chrono::Utc::now().date_naive() + chrono::Days::new(3);
    let soon = format!("1994-{}", soon.format("%m-%d")).replace("02-29", "03-01");
    for (first, last, tail, birth, size, marketing) in [
        ("Айжан", "Тестова", "0001", soon.as_str(), "37", true),
        ("Динара", "Примерова", "0002", "1988-05-14", "38", true),
        ("Мадина", "Образцова", "0003", "2001-09-02", "36", false),
        ("Ольга", "Пробная", "0004", "1979-11-20", "39", false),
    ] {
        api.call(
            "POST",
            &format!("public/signup/{code}"),
            Some(
                json!({ "phone": format!("+7 700 000-{}-{}", &tail[..2], &tail[2..]), "first_name": first,
                         "last_name": last, "birth_date": birth, "sizes": { id(&scale["id"])?: size },
                         "preferences": null, "agree": true, "rules_version": version, "marketing": marketing,
                         "source": "qr" }),
            ),
        )
        .await?;
    }

    Ok(Filled {
        lines: vec![
            "Наполнение (выдуманные данные): 2 поставщика, 12 товаров;".to_owned(),
            "  приёмки № 1 и № 2 проведены, № 3 — черновик; списание № 1 (брак) и переоценка № 1 (уценка) проведены."
                .to_owned(),
            "  4 покупателя, правила регистрации сохранены.".to_owned(),
            format!(
                "  {}: временный PIN заменён наполнением, PIN для входа {owner_pin}.",
                owner.name
            ),
            "  Компьютер «Демо-наполнение» в списке устройств — служебный, его можно отключить.".to_owned(),
        ],
        owner_pin,
    })
}
