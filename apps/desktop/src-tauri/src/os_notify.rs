//! Системное уведомление Windows / macOS (ADR-0046 п. 7): показывается, когда сотрудник не в программе — окно свёрнуто,
//! скрыто или работают в другой программе (замечание 1202). Когда он в программе, есть строка уведомления. Текст приходит с сервера, без персональных данных покупателей.
//!
//! macOS — центр уведомлений `UNUserNotificationCenter`: и разрешение, и показ (замечание 826). Плагин Tauri показывает
//! через прежний `NSUserNotificationCenter`, а их нельзя смешивать: программе, которая хоть раз обратилась к новому,
//! система отказывает в показе через прежний — и после перезапуска, без ошибки («You can't mix modern clients with
//! legacy clients» в журнале usernoted). Поэтому на macOS плагина нет вовсе. Windows — плагин Tauri.

use serde::Serialize;
use tauri::{AppHandle, Manager};

/// Чем кончился показ; отказ системы — ошибкой с причиной.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    /// Система приняла уведомление.
    Shown,
    /// Работают в этой программе: об этом событии сообщает строка в ней.
    WindowOpen,
    /// Уведомления программы запрещены в настройках системы (Windows об этом не сообщает).
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    Denied,
}

#[tauri::command]
pub async fn os_notify(app: AppHandle, title: String, body: String) -> Result<Outcome, String> {
    let hidden = app
        .get_webview_window("main")
        .is_none_or(|w| w.is_minimized().unwrap_or(false) || !w.is_visible().unwrap_or(true));
    if !hidden && in_front(&app) {
        return Ok(Outcome::WindowOpen);
    }
    #[cfg(target_os = "macos")]
    return mac::show(&title, &body).await;
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_notification::NotificationExt;
        app.notification()
            .builder()
            .title(title)
            .body(body)
            .show()
            .map(|()| Outcome::Shown)
            .map_err(|e| e.to_string())
    }
}

/// Работают ли сейчас в этой программе. Спрашивается о программе, а не об окне: её же окна печати и сохранения файла —
/// тоже работа в ней.
#[cfg(target_os = "macos")]
fn in_front(_app: &AppHandle) -> bool {
    objc2_app_kit::NSRunningApplication::currentApplication().isActive()
}

#[cfg(windows)]
fn in_front(_app: &AppHandle) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    let mut process = 0;
    // SAFETY: обе функции принимают любое окно, в том числе null (компьютер заблокирован) — тогда process остаётся 0.
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), &mut process) };
    process == std::process::id()
}

#[cfg(not(any(target_os = "macos", windows)))]
fn in_front(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .is_some_and(|w| w.is_focused().unwrap_or(true))
}

/// Разрешает ли система уведомления программы: `false` — запрещены («Системные уведомления» предупреждают об этом,
/// замечание 640), `None` — ещё не спрашивали или система об этом не сообщает (Windows).
#[tauri::command]
pub async fn os_notify_allowed() -> Option<bool> {
    #[cfg(target_os = "macos")]
    return mac::allowed().await;
    #[cfg(not(target_os = "macos"))]
    None
}

/// Самопроверка на машине сборки (`RETAIL_SELFTEST=notify`): уведомлений программы в Центре уведомлений macOS.
#[tauri::command]
pub async fn os_notify_delivered() -> Option<usize> {
    #[cfg(target_os = "macos")]
    return mac::delivered().await;
    #[cfg(not(target_os = "macos"))]
    None
}

#[cfg(target_os = "macos")]
pub mod mac {
    use std::{
        cell::RefCell,
        ptr::NonNull,
        sync::{
            Mutex,
            atomic::{AtomicU64, Ordering},
        },
        time::{Duration, SystemTime, UNIX_EPOCH},
    };

    use block2::{DynBlock, RcBlock};
    use objc2::{
        AnyThread, DefinedClass, define_class, msg_send,
        rc::Retained,
        runtime::{Bool, ProtocolObject},
    };
    use objc2_foundation::{NSArray, NSBundle, NSError, NSObject, NSObjectProtocol, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
        UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse, UNNotificationSettings,
        UNUserNotificationCenter, UNUserNotificationCenterDelegate,
    };
    use tauri::AppHandle;
    use tokio::sync::oneshot::{Receiver, Sender, channel};

    use super::Outcome;

    define_class!(
        // SAFETY: у NSObject нет требований к наследникам; Drop не определён.
        #[unsafe(super(NSObject))]
        #[ivars = AppHandle]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl UNUserNotificationCenterDelegate for Delegate {
            /// Окно свёрнуто, но программа для macOS ещё активна: без этого ответа система уведомление не показывает.
            #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
            fn will_present(
                &self,
                _center: &UNUserNotificationCenter,
                _notification: &UNNotification,
                done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
            ) {
                done.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List,));
            }

            /// Нажали на уведомление — свёрнутое окно возвращается.
            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn did_receive(
                &self,
                _center: &UNUserNotificationCenter,
                _response: &UNNotificationResponse,
                done: &DynBlock<dyn Fn()>,
            ) {
                crate::app_window::bring_to_front(self.ivars());
                done.call(());
            }
        }
    );

    thread_local! {
        /// Центр уведомлений своего получателя не удерживает — держит программа (главный поток).
        static DELEGATE: RefCell<Option<Retained<Delegate>>> = const { RefCell::new(None) };
    }

    /// Центр уведомлений; `None` — программа запущена без пакета (из терминала): центр её завершил бы.
    fn center() -> Option<Retained<UNUserNotificationCenter>> {
        NSBundle::mainBundle().bundleIdentifier()?;
        Some(UNUserNotificationCenter::currentNotificationCenter())
    }

    /// При запуске, на главном потоке: кому система сообщает о показе и нажатии.
    pub fn init(app: &AppHandle) {
        let Some(center) = center() else { return };
        let delegate = Delegate::alloc().set_ivars(app.clone());
        // SAFETY: обычный init NSObject.
        let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
        center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        DELEGATE.with(|d| *d.borrow_mut() = Some(delegate));
    }

    /// Ответ системы приходит один раз, а блок по типу можно вызвать и повторно.
    fn once<T>(tx: Sender<T>) -> impl Fn(T) {
        let tx = Mutex::new(Some(tx));
        move |v| {
            if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                let _ = tx.send(v);
            }
        }
    }

    fn reason(error: *mut NSError) -> Option<String> {
        // SAFETY: система передаёт действующую ошибку или null.
        let e = unsafe { error.as_ref() }?;
        Some(format!("{} {}: {}", e.domain(), e.code(), e.localizedDescription()))
    }

    pub async fn show(title: &str, body: &str) -> Result<Outcome, String> {
        if !permitted().await? {
            return Ok(Outcome::Denied);
        }
        let added = add(title, body).ok_or(i18n::tr("os-notify-no-bundle"))?;
        let added = tokio::time::timeout(Duration::from_secs(10), added)
            .await
            .map_err(|_| i18n::tr("os-notify-timeout"))?;
        added.map_err(|e| e.to_string())?.map(|()| Outcome::Shown)
    }

    /// Разрешены ли уведомления; в первый раз система спрашивает сотрудника, и ответа ждём сколько нужно. Вопрос —
    /// один на все пришедшие уведомления: второй запрос, пока на первый не ответили, macOS считает отказом.
    async fn permitted() -> Result<bool, String> {
        static ASKING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        let _one = ASKING.lock().await;
        if let Some(known) = allowed().await {
            return Ok(known);
        }
        let answer = authorize().ok_or(i18n::tr("os-notify-no-bundle"))?;
        match answer.await.map_err(|e| e.to_string())? {
            (true, _) => Ok(true),
            // Запрет сотрудника отличается от сбоя: повторять показ незачем.
            (false, error) => match allowed().await {
                Some(false) => Ok(false),
                _ => Err(error.unwrap_or_else(|| i18n::tr("os-notify-no-answer").to_owned())),
            },
        }
    }

    fn authorize() -> Option<Receiver<(bool, Option<String>)>> {
        let center = center()?;
        let (tx, rx) = channel();
        let send = once(tx);
        let done = RcBlock::new(move |granted: Bool, error: *mut NSError| send((granted.as_bool(), reason(error))));
        center.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert, &done);
        Some(rx)
    }

    fn add(title: &str, body: &str) -> Option<Receiver<Result<(), String>>> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let center = center()?;
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(body));
        // Одинаковый номер заменил бы прежнее уведомление, в том числе от прошлого запуска.
        let at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let id = format!("{at}-{}", NEXT.fetch_add(1, Ordering::Relaxed));
        let request =
            UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&id), &content, None);
        let (tx, rx) = channel();
        let send = once(tx);
        let done = RcBlock::new(move |error: *mut NSError| send(reason(error).map_or(Ok(()), Err)));
        center.addNotificationRequest_withCompletionHandler(&request, Some(&done));
        Some(rx)
    }

    /// Самопроверка: сколько уведомлений программы лежит в Центре уведомлений.
    pub async fn delivered() -> Option<usize> {
        let answer = count()?;
        tokio::time::timeout(Duration::from_secs(3), answer).await.ok()?.ok()
    }

    fn count() -> Option<Receiver<usize>> {
        let center = center()?;
        let (tx, rx) = channel();
        let send = once(tx);
        let done = RcBlock::new(move |list: NonNull<NSArray<UNNotification>>| {
            // SAFETY: система передаёт действующий список на время вызова.
            send(unsafe { list.as_ref() }.count());
        });
        center.getDeliveredNotificationsWithCompletionHandler(&done);
        Some(rx)
    }

    pub async fn allowed() -> Option<bool> {
        let answer = ask()?;
        tokio::time::timeout(Duration::from_secs(3), answer).await.ok()?.ok()?
    }

    fn ask() -> Option<Receiver<Option<bool>>> {
        let center = center()?;
        let (tx, rx) = channel();
        let send = once(tx);
        let done = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: система передаёт действующий объект на время вызова.
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            send(match status {
                UNAuthorizationStatus::NotDetermined => None,
                UNAuthorizationStatus::Denied => Some(false),
                _ => Some(true),
            });
        });
        center.getNotificationSettingsWithCompletionHandler(&done);
        Some(rx)
    }
}
