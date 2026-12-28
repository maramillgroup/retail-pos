//! Значок программы — логотип магазина (ADR-0089, п. 8). Готовый файл рисует окно (`ui-kit/src/app-icon.ts`), здесь он
//! хранится и ставится: на окно и панель задач или в Dock, пока программа открыта, и на то, чем её открывают, — ярлыки
//! Windows и пакет программы macOS. Файл программы не меняется: подпись и обновление (ADR-0105) — прежние. Обновление
//! заменяет пакет и ярлыки, поэтому при каждом запуске значок сверяется.

use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, WebviewWindow};

const EXT: &str = if cfg!(windows) { "ico" } else { "png" };
const PREFIX: &str = "store-icon-";

fn dir(app: &AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

/// Сохранённые значки. Имя — по содержимому: значок с прежним именем Windows показывает из своей памяти.
fn saved(dir: &Path) -> Vec<PathBuf> {
    let Ok(list) = fs::read_dir(dir) else {
        return Vec::new();
    };
    list.filter_map(|e| Some(e.ok()?.path()))
        .filter(|p| {
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default();
            name.starts_with(PREFIX) && name.ends_with(EXT)
        })
        .collect()
}

/// Сохранить новый значок вместо прежнего; пустой — убрать.
fn store(dir: &Path, data: &[u8]) -> std::io::Result<Option<PathBuf>> {
    let path = (!data.is_empty()).then(|| {
        let mut h = DefaultHasher::new();
        data.hash(&mut h);
        dir.join(format!("{PREFIX}{:016x}.{EXT}", h.finish()))
    });
    if let Some(p) = &path {
        fs::write(p, data)?;
    }
    for old in saved(dir).iter().filter(|p| Some(*p) != path.as_ref()) {
        let _ = fs::remove_file(old);
    }
    Ok(path)
}

/// Поставить значком программы логотип магазина: файл — телом вызова, пустой — вернуть общий значок.
#[tauri::command]
pub fn app_icon(window: WebviewWindow, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let data = crate::body(&request)?;
    let dir = dir(window.app_handle()).ok_or("config dir")?;
    let icon = store(&dir, &data).map_err(|e| e.to_string())?;
    platform::apply(&window, &dir, icon.as_deref());
    Ok(())
}

/// При запуске: значок окна — сразу, ярлыки или пакет — если после обновления на них снова общий.
pub fn restore(window: &WebviewWindow) {
    if let Some(dir) = dir(window.app_handle())
        && let Some(icon) = saved(&dir).first()
    {
        platform::apply(window, &dir, Some(icon));
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use std::fs;
    use std::path::{Path, PathBuf};

    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage, NSWorkspace, NSWorkspaceIconCreationOptions};
    use objc2_foundation::{NSBundle, NSString};
    use tauri::WebviewWindow;

    /// Какой значок стоит на пакете: сам файл значка macOS хранит внутри пакета в своём виде.
    const MARK: &str = "bundle-icon.txt";

    pub fn apply(_: &WebviewWindow, dir: &Path, icon: Option<&Path>) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let image = icon
            .and_then(|p| NSImage::initWithContentsOfFile(NSImage::alloc(), &NSString::from_str(&p.to_string_lossy())));
        // Dock, пока программа открыта; `None` возвращает значок пакета.
        // SAFETY: главный поток, картинка — готовая.
        unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(image.as_deref()) };
        // Finder, «Программы» и Dock, когда программа закрыта. Запуск не из пакета (разработка) — нечего менять.
        let bundle = PathBuf::from(NSBundle::mainBundle().bundlePath().to_string());
        if bundle.extension().is_none_or(|e| e != "app") {
            return;
        }
        let want = icon.and_then(Path::file_name).map(|n| n.to_string_lossy().into_owned());
        let marked = fs::read_to_string(dir.join(MARK)).ok();
        let stands = bundle.join("Icon\r").exists();
        if want.is_some() == stands && (want.is_none() || want == marked) {
            return;
        }
        let done = NSWorkspace::sharedWorkspace().setIcon_forFile_options(
            image.as_deref(),
            &NSString::from_str(&bundle.to_string_lossy()),
            NSWorkspaceIconCreationOptions(0),
        );
        crate::selftest_log(format!("значок пакета: {done}"));
        if done {
            let _ = fs::write(dir.join(MARK), want.unwrap_or_default());
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};

    use tauri::WebviewWindow;
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile,
        STGM_READWRITE,
    };
    use windows::Win32::UI::Shell::{
        ExtractIconExW, FOLDERID_Desktop, FOLDERID_Programs, FOLDERID_RoamingAppData, IShellLinkW, KF_FLAG_DEFAULT,
        SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify, SHGetKnownFolderPath, ShellLink,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        HICON, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_LOADFROMFILE, LoadImageW, SendMessageW, WM_SETICON,
    };
    use windows::core::{GUID, HSTRING, Interface, PCWSTR};

    pub fn apply(window: &WebviewWindow, _: &Path, icon: Option<&Path>) {
        let Ok(exe) = std::env::current_exe() else {
            return;
        };
        on_window(window, icon, &exe);
        let icon = icon.map(Path::to_path_buf);
        // Ярлыки — в стороне от окна: на старом компьютере это доли секунды.
        std::thread::spawn(move || {
            // SAFETY: COM открывается и закрывается в этом потоке, все его объекты живут внутри `on_shortcuts`.
            unsafe {
                let com = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
                let changed = on_shortcuts(&exe, icon.as_deref());
                if changed > 0 {
                    SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
                }
                if com.is_ok() {
                    CoUninitialize();
                }
                crate::selftest_log(format!("ярлыков со своим значком: {changed}"));
            }
        });
    }

    /// Строка заголовка (малый значок) и панель задач с Alt+Tab (большой). Нет логотипа — значки из файла программы.
    fn on_window(window: &WebviewWindow, icon: Option<&Path>, exe: &Path) {
        let Ok(hwnd) = window.hwnd() else {
            return;
        };
        let scale = window.scale_factor().unwrap_or(1.0);
        let (mut small, mut big) = (HICON::default(), HICON::default());
        // SAFETY: строки живут до конца вызова; значки остаются у окна, пока открыта программа.
        unsafe {
            if let Some(path) = icon {
                let path = HSTRING::from(path);
                let load = |side: f64| {
                    let px = (side * scale).round() as i32;
                    LoadImageW(None, &path, IMAGE_ICON, px, px, LR_LOADFROMFILE).map(|h| HICON(h.0))
                };
                small = load(16.0).unwrap_or_default();
                big = load(32.0).unwrap_or_default();
            } else {
                ExtractIconExW(&HSTRING::from(exe), 0, Some(&mut big), Some(&mut small), 1);
            }
            for (kind, h) in [(ICON_SMALL, small), (ICON_BIG, big)] {
                if !h.is_invalid() {
                    SendMessageW(
                        hwnd,
                        WM_SETICON,
                        Some(WPARAM(kind as usize)),
                        Some(LPARAM(h.0 as isize)),
                    );
                }
            }
        }
    }

    fn known(id: &GUID) -> Option<PathBuf> {
        // SAFETY: строку выделяет система, после копии она освобождается.
        unsafe {
            let p = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
            let path = p.to_string().ok().map(PathBuf::from);
            windows::Win32::System::Com::CoTaskMemFree(Some(p.0.cast()));
            path
        }
    }

    /// Рабочий стол, «Пуск» и закреплённые на панели задач.
    fn shortcuts() -> Vec<PathBuf> {
        let programs = known(&FOLDERID_Programs);
        let pinned = known(&FOLDERID_RoamingAppData)
            .map(|p| p.join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"));
        let mut dirs: Vec<PathBuf> = [known(&FOLDERID_Desktop), programs.clone(), pinned]
            .into_iter()
            .flatten()
            .collect();
        // Установщик может положить ярлык в свою папку «Пуска».
        if let Some(list) = programs.and_then(|p| std::fs::read_dir(p).ok()) {
            dirs.extend(list.filter_map(|e| Some(e.ok()?.path())).filter(|p| p.is_dir()));
        }
        dirs.iter()
            .filter_map(|d| std::fs::read_dir(d).ok())
            .flatten()
            .filter_map(|e| Some(e.ok()?.path()))
            .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("lnk")))
            .collect()
    }

    /// Ярлыкам этой программы — свой значок; сколько изменено. Чужие ярлыки не трогаются.
    ///
    /// # Safety
    /// COM в этом потоке открыт.
    unsafe fn on_shortcuts(exe: &Path, icon: Option<&Path>) -> usize {
        let want = icon.map(Path::to_path_buf).unwrap_or_default();
        let one = |path: &Path| -> windows::core::Result<bool> {
            // SAFETY: см. выше; буферы живут до конца вызова.
            unsafe {
                let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
                let file: IPersistFile = link.cast()?;
                file.Load(&HSTRING::from(path), STGM_READWRITE)?;
                let mut buf = [0u16; 1024];
                link.GetPath(&mut buf, std::ptr::null_mut(), 0)?;
                if !same(&buf, exe) {
                    return Ok(false);
                }
                let mut at = 0;
                link.GetIconLocation(&mut buf, &mut at)?;
                if same(&buf, &want) {
                    return Ok(false);
                }
                link.SetIconLocation(&HSTRING::from(want.as_path()), 0)?;
                file.Save(PCWSTR::null(), true)?;
                Ok(true)
            }
        };
        shortcuts().iter().filter(|p| one(p).unwrap_or(false)).count()
    }

    fn same(buf: &[u16], path: &Path) -> bool {
        let len = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        let want: Vec<u16> = path.as_os_str().encode_wide().collect();
        String::from_utf16_lossy(&buf[..len]).to_lowercase() == String::from_utf16_lossy(&want).to_lowercase()
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod platform {
    pub fn apply(_: &tauri::WebviewWindow, _: &std::path::Path, _: Option<&std::path::Path>) {}
}

#[cfg(test)]
mod tests {
    use super::{saved, store};

    #[test]
    fn one_icon_is_kept_and_an_empty_one_removes_it() {
        let dir = std::env::temp_dir().join(format!("retail-icon-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("window.json"), "{}").unwrap();
        let first = store(&dir, b"one").unwrap().unwrap();
        let second = store(&dir, b"two").unwrap().unwrap();
        assert_ne!(first, second);
        assert_eq!(saved(&dir), [second.clone()]);
        assert_eq!(std::fs::read(&second).unwrap(), b"two");
        assert_eq!(store(&dir, b"").unwrap(), None);
        assert!(saved(&dir).is_empty());
        assert!(dir.join("window.json").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
