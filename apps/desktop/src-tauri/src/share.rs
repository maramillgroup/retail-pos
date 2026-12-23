//! «Поделиться» (ADR-0044 п. 3): файл PDF или Excel уходит через системное меню — на Mac `NSSharingServicePicker`,
//! на Windows окно «Поделиться» (`IDataTransferManagerInterop::ShowShareUIForWindow`). Файл пишется во временную
//! папку программы; сервер и связь не нужны, ссылок не делается.

use std::path::PathBuf;

use tauri::WebviewWindow;

use crate::printing::{Paper, pdf_file};

/// Временный файл для «Поделиться»: имя — как задано в окне, без недопустимых знаков.
fn share_path(name: &str) -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("uchet-magazina-share");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let clean: String = name
        .chars()
        .map(|c| if r#"/\:*?"<>|"#.contains(c) { '_' } else { c })
        .collect();
    Ok(dir.join(clean))
}

/// «Поделиться» листом PDF: сначала файл без окна, затем меню системы. `false` — файл не записан.
#[tauri::command]
pub async fn share_pdf(window: WebviewWindow, name: String, paper: Option<Paper>, at: Option<[f64; 4]>) -> Result<bool, String> {
    let path = share_path(&name)?;
    if !pdf_file(&window, paper, path.to_string_lossy().into_owned()).await? {
        return Ok(false);
    }
    platform::share(&window, path, at).await.map(|()| true)
}

/// «Поделиться» готовым файлом (Excel).
#[tauri::command]
pub async fn share_file(window: WebviewWindow, name: String, data: Vec<u8>, at: Option<[f64; 4]>) -> Result<bool, String> {
    let path = share_path(&name)?;
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    platform::share(&window, path, at).await.map(|()| true)
}

#[cfg(target_os = "macos")]
mod platform {
    use std::cell::RefCell;
    use std::path::PathBuf;

    use objc2::MainThreadMarker;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSSharingServicePicker, NSView};
    use objc2_foundation::{NSArray, NSPoint, NSRect, NSRectEdge, NSSize, NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use tauri::WebviewWindow;

    thread_local! {
        /// Меню «Поделиться» живёт, пока открыто: AppKit его не удерживает.
        static PICKER: RefCell<Option<Retained<NSSharingServicePicker>>> = const { RefCell::new(None) };
    }

    /// `at` — кнопка «Поделиться» в CSS px окна (левый верхний угол, ширина, высота): меню — у неё (замечание 373).
    pub async fn share(window: &WebviewWindow, path: PathBuf, at: Option<[f64; 4]>) -> Result<(), String> {
        let path = path.to_string_lossy().into_owned();
        window
            .with_webview(move |wv| {
                let Some(mtm) = MainThreadMarker::new() else { return };
                // SAFETY: в главном потоке; `inner()` — WKWebView окна, он же NSView.
                unsafe {
                    let web = &*(wv.inner() as *const WKWebView);
                    let view: &NSView = web;
                    let url = NSURL::fileURLWithPath(&NSString::from_str(&path));
                    let item: Retained<AnyObject> = Retained::into_super(Retained::into_super(url));
                    let items = NSArray::from_retained_slice(&[item]);
                    let picker = NSSharingServicePicker::initWithItems(mtm.alloc(), &items);
                    // Меню — у нажатой кнопки; без неё — у правого верхнего угла окна. Координаты страницы идут
                    // сверху вниз, у неперевёрнутого вида AppKit — снизу вверх.
                    let b = view.bounds();
                    let [x, y, w, h] = at.unwrap_or([b.size.width - 64.0, 16.0, 1.0, 1.0]);
                    let top = if view.isFlipped() { y } else { b.size.height - y - h };
                    let at = NSRect::new(NSPoint::new(x, top), NSSize::new(w.max(1.0), h.max(1.0)));
                    picker.showRelativeToRect_ofView_preferredEdge(at, view, NSRectEdge::MinY);
                    PICKER.with(|p| *p.borrow_mut() = Some(picker));
                }
            })
            .map_err(|e| e.to_string())
    }
}

#[cfg(windows)]
mod platform {
    use std::path::PathBuf;
    use std::sync::Mutex;

    use tauri::WebviewWindow;
    use windows::ApplicationModel::DataTransfer::{DataRequestedEventArgs, DataTransferManager};
    use windows::Foundation::TypedEventHandler;
    use windows::Storage::{IStorageItem, StorageFile};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Shell::IDataTransferManagerInterop;
    use windows::core::{AgileReference, HSTRING, Interface, factory};
    use windows_collections::IIterable;

    /// Подписка на «данные для меню» прошлого «Поделиться» — снимается перед новым.
    static LAST: Mutex<Option<i64>> = Mutex::new(None);

    pub async fn share(window: &WebviewWindow, path: PathBuf, _at: Option<[f64; 4]>) -> Result<(), String> {
        // Файл — заранее, вне главного потока: ожидание асинхронной операции там запрещено.
        let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path.as_os_str()))
            .and_then(|op| op.get())
            .and_then(|f| AgileReference::new(&f))
            .map_err(|e| e.message())?;
        let title = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as isize;
        let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
        window
            .run_on_main_thread(move || {
                let r = (|| -> windows::core::Result<()> {
                    let hwnd = HWND(hwnd as *mut core::ffi::c_void);
                    let interop = factory::<DataTransferManager, IDataTransferManagerInterop>()?;
                    // SAFETY: окно программы, главный поток.
                    let manager: DataTransferManager = unsafe { interop.GetForWindow(hwnd)? };
                    if let Some(token) = LAST.lock().ok().and_then(|mut t| t.take()) {
                        let _ = manager.RemoveDataRequested(token);
                    }
                    let token = manager.DataRequested(&TypedEventHandler::new(
                        move |_, args: windows::core::Ref<'_, DataRequestedEventArgs>| {
                            if let Some(args) = args.as_ref() {
                                let data = args.Request()?.Data()?;
                                data.Properties()?.SetTitle(&HSTRING::from(title.as_str()))?;
                                let item: IStorageItem = file.resolve()?.cast()?;
                                let items: IIterable<IStorageItem> = vec![Some(item)].into();
                                data.SetStorageItemsReadOnly(&items)?;
                            }
                            Ok(())
                        },
                    ))?;
                    if let Ok(mut t) = LAST.lock() {
                        *t = Some(token);
                    }
                    // SAFETY: окно программы, главный поток.
                    unsafe { interop.ShowShareUIForWindow(hwnd) }
                })();
                let _ = tx.send(r.map_err(|e| e.message()));
            })
            .map_err(|e| e.to_string())?;
        rx.await.map_err(|e| e.to_string())?
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod platform {
    use std::path::PathBuf;

    use tauri::WebviewWindow;

    pub async fn share(_window: &WebviewWindow, _path: PathBuf, _at: Option<[f64; 4]>) -> Result<(), String> {
        Err("«Поделиться» есть в программе для Mac и Windows".into())
    }
}
