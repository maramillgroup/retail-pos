//! Печать и «Сохранить PDF» средствами системы (ADR-0031 п. 1–2): список настоящих принтеров, печать сразу на
//! выбранный с ответом системы «задание принято», системное окно печати («Другой принтер…») и PDF-файл.
//!
//! macOS: NSPrintOperation у WKWebView — `@page` из CSS система не видит, поэтому лист и поля задаются явно (`Paper`).
//! Windows: WebView2 `PrintAsync` и `PrintToPdf` с размером листа и полями. Окно печати Windows (`window.print()`)
//! о результате не сообщает — тогда итог «неизвестно».

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// Бумага печати, мм (из интерфейса: `PrintPaper`, ui-kit/src/native.ts): размер листа и поля — сверху, справа,
/// снизу, слева.
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(any(target_os = "macos", windows)), allow(dead_code))]
pub struct Paper {
    width_mm: f64,
    height_mm: f64,
    margins_mm: [f64; 4],
}

/// Принтер системы.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterInfo {
    name: String,
    is_default: bool,
}

/// Итог печати: задание принято системой, печать отменили, система не сообщила (окно печати Windows).
#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
// На каждой системе — свой набор ответов: «отменено» знает только macOS, «неизвестно» — только окно печати Windows.
#[allow(dead_code)]
pub enum PrintOutcome {
    Printed,
    Cancelled,
    Unknown,
}

/// Принтеры системы; первым — принтер по умолчанию.
#[tauri::command]
pub fn printers() -> Vec<PrinterInfo> {
    let mut list = platform::printers();
    list.sort_by_key(|p| !p.is_default);
    list
}

/// Печать окна. `printer` — сразу на этот принтер, без окна; `None` — окно печати системы.
/// Самопроверка на машине сборки: при `RETAIL_PRINT_TO_PDF=<папка>` печать на macOS уходит без окна в PDF-файлы
/// `print-1.pdf`, `print-2.pdf`… — тем же путём печати системы, что и на принтер.
#[tauri::command]
pub async fn print_page(
    window: WebviewWindow,
    paper: Option<Paper>,
    printer: Option<String>,
) -> Result<PrintOutcome, String> {
    platform::print(&window, paper, printer).await
}

/// «Поделиться» → «Сохранить PDF»: окно «Сохранить как», затем PDF-файл с этим листом. `false` — сохранение отменили.
#[tauri::command]
pub async fn save_pdf(
    app: AppHandle,
    window: WebviewWindow,
    name: String,
    paper: Option<Paper>,
) -> Result<bool, String> {
    let Some(path) = app
        .dialog()
        .file()
        .set_file_name(&name)
        .add_filter("PDF", &["pdf"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    platform::pdf(&window, paper, path.to_string_lossy().into_owned()).await
}

/// PDF листа в файл `path` без окна — для «Поделиться» (src/share.rs).
pub async fn pdf_file(window: &WebviewWindow, paper: Option<Paper>, path: String) -> Result<bool, String> {
    platform::pdf(window, paper, path).await
}

#[cfg(target_os = "macos")]
mod platform {
    use std::cell::RefCell;
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool, NSObject, ProtocolObject};
    use objc2::{AnyThread, DefinedClass, define_class, msg_send, sel};
    use objc2_app_kit::{
        NSPaperOrientation, NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob, NSPrinter,
    };
    use objc2_foundation::{NSSize, NSString, NSURL};
    use objc2_web_kit::WKWebView;
    use tauri::WebviewWindow;
    use tokio::sync::oneshot;

    use super::{Paper, PrintOutcome, PrinterInfo};

    type Done = oneshot::Sender<Result<bool, String>>;

    define_class!(
        // SAFETY: NSObject без требований к наследникам; Drop не реализован.
        #[unsafe(super(NSObject))]
        #[name = "RetailPrintDelegate"]
        #[ivars = RefCell<Option<Done>>]
        struct PrintDelegate;

        impl PrintDelegate {
            /// Ответ NSPrintOperation: `success` — задание принято (или файл записан), `false` — отменили.
            #[unsafe(method(printOperationDidRun:success:contextInfo:))]
            fn did_run(&self, _op: *mut AnyObject, success: Bool, _ctx: *mut c_void) {
                if let Some(tx) = self.ivars().borrow_mut().take() {
                    let _ = tx.send(Ok(success.as_bool()));
                }
            }
        }
    );

    thread_local! {
        /// Делегаты до ответа печати: NSPrintOperation их не удерживает. Ответившие убираются при следующей печати.
        static KEEP: RefCell<Vec<Retained<PrintDelegate>>> = const { RefCell::new(Vec::new()) };
    }

    static PRINTED: AtomicUsize = AtomicUsize::new(0);

    pub fn printers() -> Vec<PrinterInfo> {
        let names = NSPrinter::printerNames();
        let default = NSPrintInfo::defaultPrinter().map(|p| p.name().to_string());
        (0..names.count())
            .map(|i| {
                let name = names.objectAtIndex(i).to_string();
                PrinterInfo {
                    is_default: default.as_deref() == Some(name.as_str()),
                    name,
                }
            })
            .collect()
    }

    pub async fn print(
        window: &WebviewWindow,
        paper: Option<Paper>,
        printer: Option<String>,
    ) -> Result<PrintOutcome, String> {
        let file = std::env::var("RETAIL_PRINT_TO_PDF")
            .ok()
            .map(|dir| format!("{dir}/print-{}.pdf", PRINTED.fetch_add(1, Ordering::SeqCst) + 1));
        let printed = run(window, paper, printer, file).await?;
        Ok(if printed {
            PrintOutcome::Printed
        } else {
            PrintOutcome::Cancelled
        })
    }

    pub async fn pdf(window: &WebviewWindow, paper: Option<Paper>, path: String) -> Result<bool, String> {
        run(window, paper, None, Some(path)).await
    }

    /// NSPrintOperation по WKWebView окна. `file` — без окна, в PDF-файл; `printer` — без окна, на этот принтер;
    /// иначе — окно печати системы.
    async fn run(
        window: &WebviewWindow,
        paper: Option<Paper>,
        printer: Option<String>,
        file: Option<String>,
    ) -> Result<bool, String> {
        let (tx, rx) = oneshot::channel::<Result<bool, String>>();
        window
            .with_webview(move |wv| {
                // SAFETY: на macOS `inner()` — указатель на WKWebView окна; замыкание выполняется в главном потоке.
                unsafe { start(wv.inner() as *const WKWebView, paper, printer, file, tx) }
            })
            .map_err(|e| e.to_string())?;
        rx.await
            .map_err(|_| "Печать не ответила — попробуйте ещё раз".to_string())?
    }

    unsafe fn start(
        view: *const WKWebView,
        paper: Option<Paper>,
        printer: Option<String>,
        file: Option<String>,
        tx: Done,
    ) {
        // SAFETY: указатель от WebView окна (см. `run`), вызов в главном потоке.
        let view = unsafe { &*view };
        let info = NSPrintInfo::sharedPrintInfo();
        let pt = |mm: f64| mm * 72.0 / 25.4;
        let [top, right, bottom, left] = paper.map_or([0.0; 4], |p| p.margins_mm);
        if let Some(p) = paper {
            info.setPaperSize(NSSize::new(pt(p.width_mm), pt(p.height_mm)));
            info.setOrientation(if p.width_mm > p.height_mm {
                NSPaperOrientation::Landscape
            } else {
                NSPaperOrientation::Portrait
            });
        }
        info.setTopMargin(pt(top));
        info.setRightMargin(pt(right));
        info.setBottomMargin(pt(bottom));
        info.setLeftMargin(pt(left));
        info.setHorizontallyCentered(false);
        info.setVerticallyCentered(false);
        if let Some(name) = &printer {
            match NSPrinter::printerWithName(&NSString::from_str(name)) {
                Some(p) => info.setPrinter(&p),
                None => {
                    let _ = tx.send(Err(format!("Принтер «{name}» не найден — выберите другой")));
                    return;
                }
            }
        }
        if let Some(path) = &file {
            // SAFETY: NSPrintSaveJob — системная константа; словарь настроек печати принимает NSURL.
            unsafe {
                info.setJobDisposition(NSPrintSaveJob);
                let url = NSURL::fileURLWithPath(&NSString::from_str(path));
                info.dictionary()
                    .setObject_forKey(&url, ProtocolObject::from_ref(NSPrintJobSavingURL));
            }
        }
        // SAFETY: WKWebView печатает своё содержимое; операция и делегат живут до ответа (KEEP).
        unsafe {
            let op: Retained<NSPrintOperation> = view.printOperationWithPrintInfo(&info);
            let dialog = printer.is_none() && file.is_none();
            op.setShowsPrintPanel(dialog);
            op.setShowsProgressPanel(dialog);
            op.setCanSpawnSeparateThread(true);
            let Some(w) = view.window() else {
                let _ = tx.send(Err("Окно программы не найдено".into()));
                return;
            };
            KEEP.with(|k| k.borrow_mut().retain(|d| d.ivars().borrow().is_some()));
            let delegate = PrintDelegate::alloc().set_ivars(RefCell::new(Some(tx)));
            let delegate: Retained<PrintDelegate> = msg_send![super(delegate), init];
            let any: &AnyObject = &delegate;
            op.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
                &w,
                Some(any),
                Some(sel!(printOperationDidRun:success:contextInfo:)),
                std::ptr::null_mut(),
            );
            KEEP.with(|k| k.borrow_mut().push(delegate));
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::sync::{Arc, Mutex};

    use tauri::WebviewWindow;
    use tokio::sync::oneshot;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PRINT_STATUS, COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE, COREWEBVIEW2_PRINT_STATUS_SUCCEEDED,
        ICoreWebView2_7, ICoreWebView2_16, ICoreWebView2Environment, ICoreWebView2Environment6,
        ICoreWebView2PrintSettings, ICoreWebView2PrintSettings2,
    };
    use webview2_com::{PrintCompletedHandler, PrintToPdfCompletedHandler};
    use windows::core::{HSTRING, Interface};

    use super::{Paper, PrintOutcome, PrinterInfo};

    type Done<T> = Arc<Mutex<Option<oneshot::Sender<Result<T, String>>>>>;

    fn send<T>(done: &Done<T>, v: Result<T, String>) {
        if let Some(tx) = done.lock().ok().and_then(|mut d| d.take()) {
            let _ = tx.send(v);
        }
    }

    pub fn printers() -> Vec<PrinterInfo> {
        use windows_sys::Win32::Graphics::Printing::{
            EnumPrintersW, GetDefaultPrinterW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_4W,
        };
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let (mut needed, mut count) = (0u32, 0u32);
        // SAFETY: первый вызов узнаёт размер буфера, второй заполняет выровненный буфер этого размера.
        unsafe {
            EnumPrintersW(
                flags,
                std::ptr::null(),
                4,
                std::ptr::null_mut(),
                0,
                &mut needed,
                &mut count,
            );
            if needed == 0 {
                return Vec::new();
            }
            let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
            if EnumPrintersW(
                flags,
                std::ptr::null(),
                4,
                buf.as_mut_ptr().cast(),
                needed,
                &mut needed,
                &mut count,
            ) == 0
            {
                return Vec::new();
            }
            let mut len = 0u32;
            GetDefaultPrinterW(std::ptr::null_mut(), &mut len);
            let mut def = vec![0u16; len as usize];
            let default = if len > 0 && GetDefaultPrinterW(def.as_mut_ptr(), &mut len) != 0 {
                Some(wide(def.as_ptr()))
            } else {
                None
            };
            std::slice::from_raw_parts(buf.as_ptr().cast::<PRINTER_INFO_4W>(), count as usize)
                .iter()
                .map(|p| {
                    let name = wide(p.pPrinterName);
                    PrinterInfo {
                        is_default: default.as_deref() == Some(name.as_str()),
                        name,
                    }
                })
                .collect()
        }
    }

    /// Строка Windows (UTF-16, до нуля).
    unsafe fn wide(p: *const u16) -> String {
        if p.is_null() {
            return String::new();
        }
        // SAFETY: строка системы оканчивается нулём.
        unsafe {
            let mut n = 0;
            while *p.add(n) != 0 {
                n += 1;
            }
            String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
        }
    }

    fn settings(
        env: &ICoreWebView2Environment,
        paper: Option<Paper>,
        printer: Option<&str>,
    ) -> windows::core::Result<ICoreWebView2PrintSettings> {
        let inch = |mm: f64| mm / 25.4;
        // SAFETY: COM-вызовы WebView2 в главном потоке окна.
        unsafe {
            let s = env.cast::<ICoreWebView2Environment6>()?.CreatePrintSettings()?;
            if let Some(p) = paper {
                s.SetPageWidth(inch(p.width_mm))?;
                s.SetPageHeight(inch(p.height_mm))?;
                s.SetMarginTop(inch(p.margins_mm[0]))?;
                s.SetMarginRight(inch(p.margins_mm[1]))?;
                s.SetMarginBottom(inch(p.margins_mm[2]))?;
                s.SetMarginLeft(inch(p.margins_mm[3]))?;
            }
            s.SetShouldPrintHeaderAndFooter(false)?;
            s.SetShouldPrintBackgrounds(true)?;
            if let Some(name) = printer {
                s.cast::<ICoreWebView2PrintSettings2>()?
                    .SetPrinterName(&HSTRING::from(name))?;
            }
            Ok(s)
        }
    }

    pub async fn print(
        window: &WebviewWindow,
        paper: Option<Paper>,
        printer: Option<String>,
    ) -> Result<PrintOutcome, String> {
        let Some(name) = printer else {
            // Окно печати Windows о результате не сообщает.
            window.print().map_err(|e| e.to_string())?;
            return Ok(PrintOutcome::Unknown);
        };
        let (tx, rx) = oneshot::channel::<Result<PrintOutcome, String>>();
        let done: Done<PrintOutcome> = Arc::new(Mutex::new(Some(tx)));
        let fail = done.clone();
        window
            .with_webview(move |wv| {
                let r = (|| -> windows::core::Result<()> {
                    // SAFETY: COM-вызовы WebView2 в главном потоке окна.
                    unsafe {
                        let core = wv.controller().CoreWebView2()?.cast::<ICoreWebView2_16>()?;
                        let s = settings(&wv.environment(), paper, Some(&name))?;
                        let cb = done.clone();
                        let handler = PrintCompletedHandler::create(Box::new(
                            move |hr: windows::core::Result<()>, status: COREWEBVIEW2_PRINT_STATUS| {
                                send(
                                    &cb,
                                    match (hr, status) {
                                        (Ok(()), COREWEBVIEW2_PRINT_STATUS_SUCCEEDED) => Ok(PrintOutcome::Printed),
                                        (Ok(()), COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE) => {
                                            Err("Принтер недоступен — проверьте, что он включён и подключён".into())
                                        }
                                        (Ok(()), _) => Err("Принтер не принял задание".into()),
                                        (Err(e), _) => Err(format!("Печать не удалась: {e}")),
                                    },
                                );
                                Ok(())
                            },
                        ));
                        core.Print(&s, &handler)
                    }
                })();
                if let Err(e) = r {
                    send(&fail, Err(format!("Печать не удалась: {e}")));
                }
            })
            .map_err(|e| e.to_string())?;
        rx.await
            .map_err(|_| "Печать не ответила — попробуйте ещё раз".to_string())?
    }

    pub async fn pdf(window: &WebviewWindow, paper: Option<Paper>, path: String) -> Result<bool, String> {
        let (tx, rx) = oneshot::channel::<Result<bool, String>>();
        let done: Done<bool> = Arc::new(Mutex::new(Some(tx)));
        let fail = done.clone();
        window
            .with_webview(move |wv| {
                let r = (|| -> windows::core::Result<()> {
                    // SAFETY: COM-вызовы WebView2 в главном потоке окна.
                    unsafe {
                        let core = wv.controller().CoreWebView2()?.cast::<ICoreWebView2_7>()?;
                        let s = settings(&wv.environment(), paper, None)?;
                        let cb = done.clone();
                        let handler = PrintToPdfCompletedHandler::create(Box::new(
                            move |hr: windows::core::Result<()>, ok: bool| {
                                send(
                                    &cb,
                                    if hr.is_ok() && ok {
                                        Ok(true)
                                    } else {
                                        Err("PDF не сохранился — попробуйте ещё раз".into())
                                    },
                                );
                                Ok(())
                            },
                        ));
                        core.PrintToPdf(&HSTRING::from(path.as_str()), &s, &handler)
                    }
                })();
                if let Err(e) = r {
                    send(&fail, Err(format!("PDF не сохранился: {e}")));
                }
            })
            .map_err(|e| e.to_string())?;
        rx.await
            .map_err(|_| "PDF не сохранился — попробуйте ещё раз".to_string())?
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
mod platform {
    use tauri::WebviewWindow;

    use super::{Paper, PrintOutcome, PrinterInfo};

    pub fn printers() -> Vec<PrinterInfo> {
        Vec::new()
    }

    pub async fn print(
        window: &WebviewWindow,
        _paper: Option<Paper>,
        _printer: Option<String>,
    ) -> Result<PrintOutcome, String> {
        window.print().map_err(|e| e.to_string())?;
        Ok(PrintOutcome::Unknown)
    }

    pub async fn pdf(_window: &WebviewWindow, _paper: Option<Paper>, _path: String) -> Result<bool, String> {
        Err("Сохранение PDF в этой системе не поддерживается".into())
    }
}
