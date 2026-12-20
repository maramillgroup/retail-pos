//! Сервер на ПК (ADR-0044 п. 1): программа запускает рядом с собой `retail-server local` со встроенной базой и
//! обращается только к нему. Сервер лежит рядом с исполняемым файлом программы (Tauri `externalBin`); его нет —
//! программа работает напрямую с сервером учёта, как раньше.
//!
//! Остановка: программа держит вход (stdin) сервера; программа закрылась или упала — вход закрылся, сервер
//! останавливает базу и выходит.

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

/// Строка вывода сервера с портом (`apps/server/src/local.rs`).
const LISTEN_MARK: &str = "RETAIL_LOCAL_LISTEN";

#[derive(Default)]
pub struct LocalServer {
    child: Mutex<Option<Child>>,
    /// Адрес сервера ПК, когда он готов; ошибка запуска — текстом.
    state: Mutex<Option<Result<String, String>>>,
}

fn sidecar() -> Option<PathBuf> {
    let dir = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let exe = dir.join(if cfg!(windows) {
        "retail-server.exe"
    } else {
        "retail-server"
    });
    exe.exists().then_some(exe)
}

/// Запуск в фоне при старте программы.
pub fn start(app: &AppHandle) {
    let Some(exe) = sidecar() else {
        return;
    };
    let Ok(data) = app.path().app_data_dir() else {
        return;
    };
    let data = data.join("local");
    let handle = app.clone();
    std::thread::spawn(move || {
        let st = handle.state::<LocalServer>();
        let mut cmd = Command::new(exe);
        cmd.arg("local")
            .arg("--data")
            .arg(&data)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // Без окна консоли.
            cmd.creation_flags(0x0800_0000);
        }
        let result = match cmd.spawn() {
            Err(e) => Err(format!("сервер ПК не запустился: {e}")),
            Ok(mut child) => {
                let out = child.stdout.take();
                if let Ok(mut c) = st.child.lock() {
                    *c = Some(child);
                }
                match out {
                    None => Err("нет вывода сервера ПК".to_owned()),
                    Some(out) => BufReader::new(out)
                        .lines()
                        .map_while(Result::ok)
                        .find_map(|l| l.strip_prefix(LISTEN_MARK).map(|p| p.trim().to_owned()))
                        .map(|port| format!("http://127.0.0.1:{port}"))
                        .ok_or_else(|| "сервер ПК остановился при запуске".to_owned()),
                }
            }
        };
        if let Ok(mut s) = st.state.lock() {
            *s = Some(result);
        }
    });
}

/// Остановка при выходе: закрыть вход сервера и дождаться его выхода (база останавливается сама).
pub fn stop(app: &AppHandle) {
    let st = app.state::<LocalServer>();
    let Ok(mut c) = st.child.lock() else {
        return;
    };
    if let Some(mut child) = c.take() {
        drop(child.stdin.take());
        let until = Instant::now() + Duration::from_secs(20);
        while Instant::now() < until {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let _ = child.kill();
    }
}

/// Адрес сервера ПК: `null` — сервера ПК нет в этой сборке; ждёт запуска до 120 с (первый запуск создаёт базу).
#[tauri::command]
pub async fn local_api(app: AppHandle) -> Result<Option<String>, String> {
    if sidecar().is_none() {
        return Ok(None);
    }
    let until = Instant::now() + Duration::from_secs(120);
    loop {
        let ready = app
            .state::<LocalServer>()
            .state
            .lock()
            .map_err(|e| e.to_string())?
            .clone();
        match ready {
            Some(Ok(url)) => return Ok(Some(url)),
            Some(Err(e)) => return Err(e),
            None if Instant::now() > until => return Err("сервер ПК не ответил за 2 минуты".into()),
            None => tokio::time::sleep(Duration::from_millis(200)).await,
        }
    }
}
