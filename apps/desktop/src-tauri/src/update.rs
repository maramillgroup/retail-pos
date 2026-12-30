//! Обновление программы (ADR-0105): есть ли новая версия, загрузка, установка. Какую сборку предлагать и откуда её
//! брать, решает сервер учёта; файл ставится, только если подписан нашим ключом. Открытый ключ добавляет в
//! `plugins.updater.pubkey` сборка установщика (`infra/desktop/updater-config.mjs`); без ключа обновлений нет.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Версия этой сборки — как в меню магазина («0.1.0-b1.22»); номер в `tauri.conf.json` от сборки к сборке не меняется.
const LABEL: Option<&str> = option_env!("RETAIL_BUILD_LABEL");

/// Найденная версия.
struct Offer {
    update: Update,
    /// Откуда пришло предложение: от этого адреса считается страница изменений.
    endpoint: Url,
    /// Загруженный файл с проверенной подписью.
    file: Option<Vec<u8>>,
    /// Идёт загрузка, проценты.
    percent: Option<u64>,
    /// Поставить не удалось.
    failed: bool,
}

#[derive(Default)]
pub struct Found(Mutex<Option<Offer>>);

impl Found {
    fn with<T>(&self, f: impl FnOnce(&mut Option<Offer>) -> T) -> Result<T, String> {
        self.0.lock().map(|mut o| f(&mut o)).map_err(|e| e.to_string())
    }

    /// Изменить найденную версию, если это всё ещё она: пока файл загружался, могла выйти следующая.
    fn change(&self, signature: &str, f: impl FnOnce(&mut Offer)) -> Result<bool, String> {
        self.with(|o| match o {
            Some(o) if o.update.signature == signature => {
                f(o);
                true
            }
            _ => false,
        })
    }
}

/// Что показать в шапке программы.
#[derive(Serialize)]
pub struct UpdateState {
    version: String,
    ready: bool,
    percent: Option<u64>,
    failed: bool,
    /// Что изменилось: названия на каждом языке (ADR-0137); прежний сервер их не присылает.
    changes: Value,
    /// Есть страница с подробностями.
    page: bool,
}

/// Адрес страницы изменений: с сервера учёта или с сайта, только по защищённому соединению.
fn page_url(endpoint: &Url, page: Option<&str>, lang: &str) -> Option<Url> {
    let url = endpoint.join(&page?.replace("{lang}", lang)).ok()?;
    (url.scheme() == "https" || url.origin() == endpoint.origin()).then_some(url)
}

/// Предлагаемая версия новее этой. Номера сборок сравниваются как числа: b1.9 < b1.10.
fn newer(offered: &str, current: &str) -> bool {
    match (parts(offered), parts(current)) {
        (Some(o), Some(c)) => o > c,
        _ => false,
    }
}

/// Числа версии по порядку: «0.1.0-b1.22» — 0, 1, 0, 1, 22. Другой вид (сборка для проверки) — `None`.
fn parts(version: &str) -> Option<Vec<u64>> {
    let (base, build) = version.split_once("-b")?;
    base.split('.')
        .chain(build.split('.'))
        .map(|n| n.parse().ok())
        .collect()
}

/// Спросить сервер учёта (`endpoint`) о новой версии. Сборка без номера или без ключа не спрашивает.
#[tauri::command]
pub async fn update_check(app: AppHandle, endpoint: String) -> Result<Option<UpdateState>, String> {
    let signed = app
        .config()
        .plugins
        .0
        .get("updater")
        .is_some_and(|c| c["pubkey"].as_str().is_some_and(|k| !k.is_empty()));
    let Some(label) = LABEL.filter(|_| signed) else {
        return Ok(None);
    };
    let url: Url = endpoint.parse().map_err(|_| "endpoint".to_owned())?;
    let handle = app.clone();
    let updater = app
        .updater_builder()
        .endpoints(vec![url.clone()])
        .map_err(|e| e.to_string())?
        .version_comparator(move |_, release| newer(&release.version.to_string(), label))
        // Windows: установщик заменяет файлы, поэтому сервер ПК и база останавливаются до него.
        .on_before_exit(move || {
            crate::local_server::stop(&handle);
            handle.cleanup_before_exit();
        })
        .timeout(Duration::from_secs(1800))
        .build()
        .map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;
    app.state::<Found>().with(|found| {
        let known = found.take();
        *found = update.map(|update| match known {
            // Описание могли поправить уже после публикации.
            Some(o) if o.update.signature == update.signature => Offer { update, ..o },
            _ => Offer {
                update,
                endpoint: url,
                file: None,
                percent: None,
                failed: false,
            },
        });
    })?;
    update_state(app)
}

/// Найденная версия и ход загрузки; `None` — новой версии нет.
#[tauri::command]
pub fn update_state(app: AppHandle) -> Result<Option<UpdateState>, String> {
    app.state::<Found>().with(|found| {
        found.as_ref().map(|o| UpdateState {
            version: o.update.version.clone(),
            ready: o.file.is_some(),
            percent: o.percent,
            failed: o.failed,
            changes: o.update.raw_json["changes"].clone(),
            page: page_url(&o.endpoint, o.update.raw_json["page"].as_str(), "ru").is_some(),
        })
    })
}

/// Открыть в браузере страницу изменений найденной версии. Адрес — только из ответа сервера, окно его не задаёт.
#[tauri::command]
pub fn update_page(app: AppHandle, lang: String) -> Result<(), String> {
    let lang = if lang == "kk" { "kk" } else { "ru" };
    let url = app.state::<Found>().with(|found| {
        found
            .as_ref()
            .and_then(|o| page_url(&o.endpoint, o.update.raw_json["page"].as_str(), lang))
    })?;
    crate::journal::open_in_browser(url.ok_or("page")?.as_str())
}

/// Загрузить найденную версию и проверить подпись.
#[tauri::command]
pub async fn update_download(app: AppHandle) -> Result<(), String> {
    let st = app.state::<Found>();
    let update = st.with(|found| match found {
        Some(o) if o.percent.is_none() && o.file.is_none() => {
            o.percent = Some(0);
            Some(o.update.clone())
        }
        _ => None,
    })?;
    // Уже загружается или загружена.
    let Some(update) = update else {
        return Ok(());
    };
    let mut got = 0u64;
    let result = update
        .download(
            |chunk, total| {
                got += chunk as u64;
                let percent = total.filter(|t| *t > 0).map_or(0, |t| (got * 100 / t).min(100));
                let _ = st.change(&update.signature, |o| o.percent = Some(percent));
            },
            || {},
        )
        .await;
    let error = result.as_ref().err().map(ToString::to_string);
    st.change(&update.signature, |o| {
        o.percent = None;
        o.file = result.ok();
    })?;
    error.map_or(Ok(()), Err)
}

/// Поставить загруженную версию и открыть программу снова. Возвращается только с ошибкой: тогда работает прежняя версия.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    let ready = app
        .state::<Found>()
        .with(|found| found.as_ref().and_then(|o| Some((o.update.clone(), o.file.clone()?))))?;
    let (update, bytes) = ready.ok_or("update")?;
    let signature = update.signature.clone();
    let done = tauri::async_runtime::spawn_blocking(move || update.install(bytes))
        .await
        .map_err(|e| e.to_string())?;
    if let Err(e) = done {
        // Windows не запустила установщик, а сервер ПК уже остановлен.
        crate::local_server::revive(&app);
        app.state::<Found>().change(&signature, |o| o.failed = true)?;
        return Err(e.to_string());
    }
    // macOS: файлы программы уже новые; сервер ПК останавливается при выходе, как всегда.
    app.request_restart();
    Ok(())
}

/// Самопроверка на машине сборки (`infra/desktop/check-update.mjs`): `RETAIL_SELFTEST=update` — дождаться сервера ПК,
/// найти версию по адресу `RETAIL_SELFTEST_UPDATE`, загрузить и поставить. Без переменной не делает ничего.
pub fn selftest(app: &AppHandle) {
    let Ok(endpoint) = std::env::var("RETAIL_SELFTEST_UPDATE") else {
        return;
    };
    if std::env::var("RETAIL_SELFTEST").as_deref() != Ok("update") {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let done = async {
            crate::local_server::local_api(app.clone()).await?;
            match update_check(app.clone(), endpoint).await? {
                None => Ok("no update".to_owned()),
                Some(found) => {
                    update_download(app.clone()).await?;
                    crate::selftest_log(format!("downloaded {}", found.version));
                    update_install(app).await.map(|()| "installed".to_owned())
                }
            }
        };
        let result: Result<String, String> = done.await;
        crate::selftest_log(format!("update: {result:?}"));
    });
}

#[cfg(test)]
mod tests {
    use super::{newer, page_url};

    #[test]
    fn builds_are_compared_as_numbers() {
        assert!(newer("0.1.0-b1.22", "0.1.0-b1.21"));
        assert!(newer("0.1.0-b1.10", "0.1.0-b1.9"));
        assert!(newer("0.1.0-b10.0", "0.1.0-b9.3"));
        assert!(newer("0.2.0-b1.1", "0.1.0-b1.99"));
        assert!(!newer("0.1.0-b1.22", "0.1.0-b1.22"));
        assert!(!newer("0.1.0-b1.21", "0.1.0-b1.22"));
    }

    #[test]
    fn a_test_build_is_not_updated() {
        assert!(!newer("0.1.0-b1.22", "проба-7"));
        assert!(!newer("0.1.0-dev.4", "0.1.0-b1.21"));
    }

    #[test]
    fn the_page_opens_only_from_the_server_or_a_secure_site() {
        let server = "https://sauda.test/api/v1/core/desktop-release".parse().unwrap();
        let open = |page| page_url(&server, Some(page), "kk").map(|u| u.to_string());
        assert_eq!(
            open("/api/v1/core/changes/0.1.0-b1.25?lang={lang}").as_deref(),
            Some("https://sauda.test/api/v1/core/changes/0.1.0-b1.25?lang=kk")
        );
        assert_eq!(open("https://site.test/{lang}/b1.25").as_deref(), Some("https://site.test/kk/b1.25"));
        assert_eq!(open("http://site.test/"), None);
        assert_eq!(open("file:///etc/passwd"), None);
        assert_eq!(page_url(&server, None, "ru"), None);
    }
}
