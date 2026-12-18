//! Окно программы (замечания 31 и 33 к b1.2): русское меню macOS со «Справкой»; положение и размер окна
//! запоминаются между запусками (за край экрана окно не уходит — `keep_on_screen`).

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

#[derive(Serialize, Deserialize, Clone, Copy)]
struct Geometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

fn geometry_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    fs::create_dir_all(&dir).ok()?;
    Some(dir.join("window.json"))
}

/// Прежние положение и размер окна.
pub fn restore(window: &WebviewWindow) {
    let Some(path) = geometry_path(window.app_handle()) else {
        return;
    };
    let Ok(text) = fs::read_to_string(path) else {
        return;
    };
    let Ok(g) = serde_json::from_str::<Geometry>(&text) else {
        return;
    };
    if g.width >= 640 && g.height >= 560 {
        let _ = window.set_size(PhysicalSize::new(g.width, g.height));
    }
    let _ = window.set_position(PhysicalPosition::new(g.x, g.y));
}

/// Запоминать положение и размер при каждом перемещении и изменении окна.
pub fn remember(window: &WebviewWindow) {
    let w = window.clone();
    window.on_window_event(move |e| {
        if matches!(e, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
            save(&w);
        }
    });
}

fn save(window: &WebviewWindow) {
    // Развёрнутое, свёрнутое и во весь экран не запоминаются — иначе обычное окно откроется не того размера.
    if window.is_maximized().unwrap_or(false)
        || window.is_minimized().unwrap_or(false)
        || window.is_fullscreen().unwrap_or(false)
    {
        return;
    }
    let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) else {
        return;
    };
    let Some(path) = geometry_path(window.app_handle()) else {
        return;
    };
    let g = Geometry {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
    };
    if let Ok(text) = serde_json::to_string(&g) {
        let _ = fs::write(path, text);
    }
}

/// Пункты «Справки» выполняет окно: журнал и номер поддержки — там.
pub fn menu_event(app: &AppHandle, id: &str) {
    if !matches!(id, "send-log" | "support") {
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        let js = format!("window.__retailMenu && window.__retailMenu({id:?})");
        let _ = w.eval(&js);
    }
}

/// Меню macOS по-русски: программа, правка, вид, окно, справка (версия и поддержка).
#[cfg(target_os = "macos")]
pub fn russian_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
    let version = option_env!("RETAIL_BUILD_LABEL").unwrap_or(env!("CARGO_PKG_VERSION"));
    // Одинаковые «Version» и сборка — macOS показывает версию один раз (замечание 110 к b1.6).
    let about = AboutMetadata {
        version: Some(version.to_owned()),
        short_version: Some(version.to_owned()),
        copyright: Some("© Maramill, 2026".to_owned()),
        credits: Some("Написать в поддержку — «Справка › Написать в поддержку»".to_owned()),
        ..Default::default()
    };
    let program = Submenu::with_items(
        app,
        "Учёт магазина",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("О программе «Учёт магазина»"), Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some("Скрыть «Учёт магазина»"))?,
            &PredefinedMenuItem::hide_others(app, Some("Скрыть остальные"))?,
            &PredefinedMenuItem::show_all(app, Some("Показать все"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some("Завершить «Учёт магазина»"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Правка",
        true,
        &[
            &PredefinedMenuItem::undo(app, Some("Отменить"))?,
            &PredefinedMenuItem::redo(app, Some("Повторить"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some("Вырезать"))?,
            &PredefinedMenuItem::copy(app, Some("Копировать"))?,
            &PredefinedMenuItem::paste(app, Some("Вставить"))?,
            &PredefinedMenuItem::select_all(app, Some("Выбрать всё"))?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "Вид",
        true,
        &[&PredefinedMenuItem::fullscreen(app, Some("Во весь экран"))?],
    )?;
    // «Окно» — меню окон системы: macOS сама добавляет «Заполнить», «По центру» и список окон (замечание 37 к b1.3).
    let window = Submenu::with_items(
        app,
        "Окно",
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some("Свернуть"))?,
            &PredefinedMenuItem::maximize(app, Some("Изменить масштаб"))?,
            &PredefinedMenuItem::close_window(app, Some("Закрыть окно"))?,
        ],
    )?;
    window.set_as_windows_menu_for_nsapp()?;
    // «Написать в поддержку» добавляет окно, когда номер поддержки задан на сервере (`support_menu`, замечание 36).
    let help = Submenu::with_id_and_items(
        app,
        "help",
        "Справка",
        true,
        &[
            &MenuItem::with_id(app, "version", format!("Версия {version}"), false, None::<&str>)?,
            &MenuItem::with_id(app, "send-log", "Отправить журнал в поддержку", true, None::<&str>)?,
        ],
    )?;
    help.set_as_help_menu_for_nsapp()?;
    Menu::with_items(app, &[&program, &edit, &view, &window, &help])
}

/// Показать или убрать «Написать в поддержку» в «Справке» macOS: пункт есть, только если номер поддержки задан.
#[tauri::command]
pub fn support_menu(app: AppHandle, show: bool) {
    #[cfg(target_os = "macos")]
    {
        use tauri::menu::{MenuItem, MenuItemKind};
        let Some(MenuItemKind::Submenu(help)) = app.menu().and_then(|m| m.get("help")) else {
            return;
        };
        match (show, help.get("support")) {
            (true, None) => {
                if let Ok(item) = MenuItem::with_id(&app, "support", "Написать в поддержку", true, None::<&str>) {
                    let _ = help.append(&item);
                }
            }
            (false, Some(item)) => {
                let _ = help.remove(&item);
            }
            _ => {}
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, show);
}
