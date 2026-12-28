//! Сервер на ПК (ADR-0044 п. 1): программа запускает рядом с собой `retail-server local` со встроенной базой и
//! обращается только к нему. Сервер лежит рядом с исполняемым файлом программы (Tauri `externalBin`); его нет —
//! программа работает напрямую с сервером учёта, как раньше.
//!
//! Остановка: программа держит вход (stdin) сервера; программа закрылась или упала — вход закрылся, сервер
//! останавливает базу и выходит.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager};

/// Строка вывода сервера с портом (`apps/server/src/local.rs`).
const LISTEN_MARK: &str = "RETAIL_LOCAL_LISTEN";
/// Сколько вывода не запустившегося сервера попадает в журнал программы.
const TAIL_LINES: usize = 40;
const TAIL_CHARS: usize = 800;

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

/// Последние строки вывода сервера: из них — причина, если он не запустился.
type Tail = Arc<Mutex<VecDeque<String>>>;

/// Вывод сервера — в `local-server.log` рядом с журналом программы, до самого закрытия; порт — в канал.
fn follow(out: impl Read + Send + 'static, log: Option<PathBuf>, tail: Tail, port: Sender<String>) {
    std::thread::spawn(move || {
        let mut out = BufReader::new(out);
        let mut raw = Vec::new();
        while matches!(out.read_until(b'\n', &mut raw), Ok(n) if n > 0) {
            // Сообщения самой Windows бывают не в UTF-8 — чтение из-за них не прерывается.
            let line = String::from_utf8_lossy(&raw).trim_end().to_owned();
            raw.clear();
            if let Some(p) = line.strip_prefix(LISTEN_MARK) {
                let _ = port.send(p.trim().to_owned());
                continue;
            }
            if line.is_empty() {
                continue;
            }
            if let Some(log) = &log {
                let _ = crate::journal::append(log, &line);
            }
            if let Ok(mut t) = tail.lock() {
                t.push_back(line);
                if t.len() > TAIL_LINES {
                    t.pop_front();
                }
            }
        }
    });
}

/// Причина для журнала программы: код выхода и конец вывода сервера.
fn reason(code: Option<i32>, tail: &Tail) -> String {
    let text = tail
        .lock()
        .map(|t| t.iter().cloned().collect::<Vec<_>>().join(" "))
        .unwrap_or_default();
    let skip = text.chars().count().saturating_sub(TAIL_CHARS);
    let text: String = text.chars().skip(skip).collect();
    let code = code.map_or_else(|| "?".to_owned(), |c| c.to_string());
    i18n::t!("pc-server-stopped", code = code, text = text)
}

/// Запустить сервер и дождаться порта. Ждём именно выхода процесса, а не конца вывода: вывод может держать открытым
/// оставшийся процесс базы.
fn launch(app: &AppHandle, exe: PathBuf, data: PathBuf) -> Result<String, String> {
    let st = app.state::<LocalServer>();
    let mut cmd = Command::new(exe);
    cmd.arg("local")
        .arg("--data")
        .arg(&data)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Без окна консоли.
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().map_err(|e| i18n::t!("pc-server-start-failed", e = e))?;
    let log = crate::journal::log_file(app, "local-server.log").ok();
    let tail = Tail::default();
    let (port, ready) = channel();
    if let Some(out) = child.stdout.take() {
        follow(out, log.clone(), tail.clone(), port.clone());
    }
    if let Some(err) = child.stderr.take() {
        follow(err, log, tail.clone(), port);
    }
    *st.child.lock().map_err(|e| e.to_string())? = Some(child);
    loop {
        match ready.recv_timeout(Duration::from_millis(200)) {
            Ok(port) => return Ok(format!("http://127.0.0.1:{port}")),
            // Вывод закрыт, а процесс ещё не вышел.
            Err(RecvTimeoutError::Disconnected) => std::thread::sleep(Duration::from_millis(200)),
            Err(RecvTimeoutError::Timeout) => {}
        }
        let exited = match st.child.lock().map_err(|e| e.to_string())?.as_mut() {
            // Программа закрывается.
            None => return Err(i18n::tr("pc-server-no-output").to_owned()),
            Some(c) => c.try_wait().map_err(|e| e.to_string())?,
        };
        if let Some(status) = exited {
            // Последние строки вывода ещё дочитываются.
            std::thread::sleep(Duration::from_millis(300));
            return Err(reason(status.code(), &tail));
        }
    }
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
        let result = launch(&handle, exe, data);
        if result.is_ok() {
            // Какая версия программы работает — для поддержки и проверки обновления (ADR-0105).
            let version = option_env!("RETAIL_BUILD_LABEL").unwrap_or(env!("CARGO_PKG_VERSION"));
            let _ = crate::journal::log_write(handle.clone(), format!("app {version}: pc server ready"));
        }
        if let Ok(mut s) = handle.state::<LocalServer>().state.lock() {
            *s = Some(result);
        }
    });
}

/// «Попробовать снова» (ADR-0074): не запустившийся сервер запускается ещё раз; дальше окно загружается заново и ждёт
/// его в `local_api`, как при старте программы.
#[tauri::command]
pub fn local_retry(app: AppHandle) -> Result<(), String> {
    {
        let st = app.state::<LocalServer>();
        let mut s = st.state.lock().map_err(|e| e.to_string())?;
        // Запустился позже, чем окно перестало ждать, или ещё запускается.
        if !matches!(*s, Some(Err(_))) {
            return Ok(());
        }
        *s = None;
    }
    start(&app);
    Ok(())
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

/// Сервер остановили ради обновления, а оно не началось — запустить снова. Работающий не трогается.
pub fn revive(app: &AppHandle) {
    let st = app.state::<LocalServer>();
    if !st.child.lock().is_ok_and(|c| c.is_none()) {
        return;
    }
    if let Ok(mut s) = st.state.lock() {
        *s = None;
    }
    start(app);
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
            None if Instant::now() > until => return Err(i18n::tr("pc-server-timeout").into()),
            None => tokio::time::sleep(Duration::from_millis(200)).await,
        }
    }
}
