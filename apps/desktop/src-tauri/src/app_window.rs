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
    /// Окно было развёрнуто или во весь экран — так и открывается (замечание 152 к b1.6); x/y/размер — обычного окна.
    #[serde(default)]
    maximized: bool,
    #[serde(default)]
    fullscreen: bool,
}

fn read(app: &AppHandle) -> Option<Geometry> {
    let text = fs::read_to_string(geometry_path(app)?).ok()?;
    serde_json::from_str::<Geometry>(&text).ok()
}

fn write(app: &AppHandle, g: &Geometry) {
    if let (Some(path), Ok(text)) = (geometry_path(app), serde_json::to_string(g)) {
        let _ = fs::write(path, text);
    }
}

/// Развёрнуть или открыть во весь экран, как было при выходе. Вызывать после проверки, что окно на экране.
pub fn restore_state(window: &WebviewWindow) {
    let Some(g) = read(window.app_handle()) else {
        return;
    };
    if g.fullscreen {
        let _ = window.set_fullscreen(true);
    } else if g.maximized {
        let _ = window.maximize();
    }
}

fn geometry_path(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    fs::create_dir_all(&dir).ok()?;
    Some(dir.join("window.json"))
}

/// Прежние положение и размер окна.
pub fn restore(window: &WebviewWindow) {
    let Some(g) = read(window.app_handle()) else {
        return;
    };
    if g.width >= 640 && g.height >= 560 {
        let _ = window.set_size(PhysicalSize::new(g.width, g.height));
    }
    let _ = window.set_position(PhysicalPosition::new(g.x, g.y));
}

/// Отрезок окна (`pos`, `len`) внутри отрезка экрана: длиннее экрана — укорачивается, выступает — сдвигается.
fn fit_span(pos: i32, len: u32, area_pos: i32, area_len: u32) -> (i32, u32) {
    let len = len.min(area_len);
    let last = area_pos + (area_len - len) as i32;
    (pos.clamp(area_pos, last), len)
}

/// Окно больше свободной части экрана (без панели задач) — уменьшается и встаёт в неё целиком (замечание 448):
/// 1280×800 не помещалось на ноутбуке 1366×768. Окно, которое помещается, остаётся там, где его оставили.
pub fn fit_to_screen(window: &WebviewWindow) {
    let (Ok(pos), Ok(outer), Ok(inner)) = (window.outer_position(), window.outer_size(), window.inner_size()) else {
        return;
    };
    let monitor = window.current_monitor().ok().flatten();
    let Some(monitor) = monitor.or_else(|| window.primary_monitor().ok().flatten()) else {
        return;
    };
    let area = monitor.work_area();
    if outer.width <= area.size.width && outer.height <= area.size.height {
        return;
    }
    let (x, width) = fit_span(pos.x, outer.width, area.position.x, area.size.width);
    let (y, height) = fit_span(pos.y, outer.height, area.position.y, area.size.height);
    // Размер задаётся без рамки и заголовка.
    let frame = (
        outer.width.saturating_sub(inner.width),
        outer.height.saturating_sub(inner.height),
    );
    let _ = window.set_size(PhysicalSize::new(
        width.saturating_sub(frame.0),
        height.saturating_sub(frame.1),
    ));
    let _ = window.set_position(PhysicalPosition::new(x, y));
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
    if window.is_minimized().unwrap_or(false) {
        return;
    }
    let app = window.app_handle();
    let maximized = window.is_maximized().unwrap_or(false);
    let fullscreen = window.is_fullscreen().unwrap_or(false);
    // Развёрнутое и во весь экран: запоминается только это, размер — прежнего обычного окна.
    if maximized || fullscreen {
        if let Some(mut g) = read(app) {
            g.maximized = maximized;
            g.fullscreen = fullscreen;
            write(app, &g);
        }
        return;
    }
    let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) else {
        return;
    };
    write(
        app,
        &Geometry {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            maximized: false,
            fullscreen: false,
        },
    );
}

/// Программу открыли ещё раз — показать уже открытое окно, в том числе свёрнутое (замечание 813).
pub fn bring_to_front(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn title_path(app: &AppHandle) -> Option<PathBuf> {
    Some(geometry_path(app)?.with_file_name("title.txt"))
}

/// Заголовок окна — название магазина (ADR-0089) — уже при открытии, до загрузки интерфейса.
pub fn restore_title(window: &WebviewWindow) {
    let saved = title_path(window.app_handle()).and_then(|p| fs::read_to_string(p).ok());
    if let Some(title) = saved.filter(|t| !t.trim().is_empty()) {
        let _ = window.set_title(&title);
    }
}

/// Название магазина в строке заголовка; `None` — компьютер не подключён, название программы.
#[tauri::command]
pub fn window_title(window: WebviewWindow, title: Option<String>) {
    let title = title.filter(|t| !t.trim().is_empty());
    if let Some(path) = title_path(window.app_handle()) {
        let _ = match &title {
            Some(t) => fs::write(path, t),
            None => fs::remove_file(path),
        };
    }
    let _ = window.set_title(title.as_deref().unwrap_or(i18n::tr("app-name")));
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
    let about = AboutMetadata {
        version: Some(version.to_owned()),
        // Одна версия (замечание 190): «Version» окна macOS показывается в скобках после основной — «0.1.0-b1.7
        // (0.1.0-b1.7)»; пустая строка его прячет (без неё macOS взяла бы CFBundleVersion).
        short_version: Some(String::new()),
        copyright: Some("© Maramill, 2026".to_owned()),
        credits: Some(i18n::tr("app-help-support").to_owned()),
        ..Default::default()
    };
    let program = Submenu::with_items(
        app,
        i18n::tr("app-name"),
        true,
        &[
            &PredefinedMenuItem::about(app, Some(i18n::tr("menu-about")), Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some(i18n::tr("menu-hide")))?,
            &PredefinedMenuItem::hide_others(app, Some(i18n::tr("menu-hide-others")))?,
            &PredefinedMenuItem::show_all(app, Some(i18n::tr("menu-show-all")))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some(i18n::tr("menu-quit")))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        i18n::tr("menu-edit"),
        true,
        &[
            &PredefinedMenuItem::undo(app, Some(i18n::tr("menu-undo")))?,
            &PredefinedMenuItem::redo(app, Some(i18n::tr("menu-redo")))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some(i18n::tr("menu-cut")))?,
            &PredefinedMenuItem::copy(app, Some(i18n::tr("menu-copy")))?,
            &PredefinedMenuItem::paste(app, Some(i18n::tr("menu-paste")))?,
            &PredefinedMenuItem::select_all(app, Some(i18n::tr("menu-select-all")))?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        i18n::tr("menu-view"),
        true,
        &[&PredefinedMenuItem::fullscreen(app, Some(i18n::tr("menu-fullscreen")))?],
    )?;
    // «Окно» — меню окон системы: macOS сама добавляет «Заполнить», «По центру» и список окон (замечание 37 к b1.3).
    let window = Submenu::with_items(
        app,
        i18n::tr("menu-window"),
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(i18n::tr("menu-minimize")))?,
            &PredefinedMenuItem::maximize(app, Some(i18n::tr("menu-zoom")))?,
            &PredefinedMenuItem::close_window(app, Some(i18n::tr("menu-close-window")))?,
        ],
    )?;
    window.set_as_windows_menu_for_nsapp()?;
    // «Написать в поддержку» добавляет окно, когда номер поддержки задан на сервере (`support_menu`, замечание 36).
    let help = Submenu::with_id_and_items(
        app,
        "help",
        i18n::tr("menu-help"),
        true,
        &[
            &MenuItem::with_id(
                app,
                "version",
                i18n::t!("menu-version", version = version),
                false,
                None::<&str>,
            )?,
            &MenuItem::with_id(app, "send-log", i18n::tr("menu-send-journal"), true, None::<&str>)?,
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
                if let Ok(item) = MenuItem::with_id(&app, "support", i18n::tr("menu-write-support"), true, None::<&str>)
                {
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

#[cfg(test)]
mod tests {
    use super::fit_span;

    #[test]
    fn window_fits_the_free_part_of_a_1366x768_screen() {
        // Экран 1366×768, панель задач 40 внизу: свободно 1366×728. Окно с рамкой 1296×839 по центру экрана.
        assert_eq!(fit_span(35, 1296, 0, 1366), (35, 1296));
        assert_eq!(fit_span(-35, 839, 0, 728), (0, 728));
        // Второй монитор слева: положение отрицательное.
        assert_eq!(fit_span(-1300, 1296, -1366, 1366), (-1300, 1296));
        assert_eq!(fit_span(-60, 1296, -1366, 1366), (-1296, 1296));
    }
}
