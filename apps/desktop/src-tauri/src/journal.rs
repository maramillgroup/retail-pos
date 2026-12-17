//! Журнал приложения на компьютере (замечание 74 к b1.2): ошибки и действия без ПДн, PIN-кодов, токенов и паролей
//! (ADR-0002) — строки приходят из окна уже очищенными. macOS — `~/Library/Logs/kz.maramill.retail/app.log`,
//! Windows — `%LOCALAPPDATA%\kz.maramill.retail\logs\app.log`. Не больше двух файлов по 1 МБ: старый удаляется.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;

use tauri::{AppHandle, Manager};

const MAX_FILE: u64 = 1024 * 1024;
/// В поддержку уходит не больше 512 КБ — последние строки.
const MAX_SEND: usize = 512 * 1024;

fn log_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_log_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("app.log"))
}

/// Строка в журнал; файл больше 1 МБ — становится `app.log.1` (прежний `app.log.1` удаляется).
#[tauri::command]
pub fn log_write(app: AppHandle, line: String) -> Result<(), String> {
    let path = log_path(&app)?;
    if fs::metadata(&path).map(|m| m.len()).unwrap_or(0) > MAX_FILE {
        let _ = fs::rename(&path, path.with_extension("log.1"));
    }
    let line: String = line
        .chars()
        .map(|c| if c == '\n' || c == '\r' { ' ' } else { c })
        .take(2000)
        .collect();
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    writeln!(file, "{line}").map_err(|e| e.to_string())
}

/// Журнал для «Отправить журнал в поддержку»: прежний и текущий файл, последние 512 КБ.
#[tauri::command]
pub fn log_read(app: AppHandle) -> Result<String, String> {
    let path = log_path(&app)?;
    let mut text = fs::read_to_string(path.with_extension("log.1")).unwrap_or_default();
    text.push_str(&fs::read_to_string(&path).unwrap_or_default());
    if text.len() > MAX_SEND {
        let mut start = text.len() - MAX_SEND;
        while !text.is_char_boundary(start) {
            start += 1;
        }
        text = text[start..].to_owned();
    }
    Ok(text)
}

/// «Написать в поддержку»: чат WhatsApp поддержки в браузере системы (замечание 31 к b1.2). Номер — только цифры;
/// открывается только адрес wa.me, другие адреса окно открыть не может.
#[tauri::command]
pub fn open_support_chat(phone: String) -> Result<(), String> {
    if !(7..=15).contains(&phone.len()) || !phone.bytes().all(|b| b.is_ascii_digit()) {
        return Err("неверный номер поддержки".into());
    }
    let url = format!("https://wa.me/{phone}");
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(target_os = "windows")]
    let mut cmd = std::process::Command::new("explorer");
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}
