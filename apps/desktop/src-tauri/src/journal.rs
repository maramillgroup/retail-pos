//! Журнал приложения на компьютере (замечание 74 к b1.2): ошибки и действия без ПДн, PIN-кодов, токенов и паролей
//! (ADR-0002) — строки приходят из окна уже очищенными. macOS — `~/Library/Logs/kz.maramill.retail/app.log`,
//! Windows — `%LOCALAPPDATA%\kz.maramill.retail\logs\app.log`. Не больше двух файлов по 1 МБ: старый удаляется.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

const MAX_FILE: u64 = 1024 * 1024;
/// В поддержку уходит не больше 512 КБ — последние строки.
const MAX_SEND: usize = 512 * 1024;

fn log_path(app: &AppHandle) -> Result<PathBuf, String> {
    log_file(app, "app.log")
}

/// Файл в папке журналов программы.
pub fn log_file(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_log_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(name))
}

/// Строка в журнал.
#[tauri::command]
pub fn log_write(app: AppHandle, line: String) -> Result<(), String> {
    append(&log_path(&app)?, &line)
}

/// Строка в файл; файл больше 1 МБ — становится `<имя>.log.1` (прежний удаляется).
pub fn append(path: &Path, line: &str) -> Result<(), String> {
    if fs::metadata(path).map(|m| m.len()).unwrap_or(0) > MAX_FILE {
        let _ = fs::rename(path, path.with_extension("log.1"));
    }
    let line: String = line
        .chars()
        .map(|c| if c == '\n' || c == '\r' { ' ' } else { c })
        .take(2000)
        .collect();
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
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
        return Err(i18n::tr("support-bad-number").into());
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

/// Чек покупателю в WhatsApp (ADR-0038 п. 7): открывается WhatsApp на компьютере с готовым текстом, без платного API.
#[tauri::command]
pub fn open_whatsapp(phone: String, text: String) -> Result<(), String> {
    if !(7..=15).contains(&phone.len()) || !phone.bytes().all(|b| b.is_ascii_digit()) {
        return Err(i18n::tr("share-bad-phone").into());
    }
    if text.chars().count() > 3000 {
        return Err(i18n::tr("share-receipt-too-long").into());
    }
    let url = format!("https://wa.me/{phone}?text={}", percent_encode(&text));
    #[cfg(target_os = "macos")]
    let mut cmd = std::process::Command::new("open");
    #[cfg(target_os = "windows")]
    let mut cmd = std::process::Command::new("explorer");
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let mut cmd = std::process::Command::new("xdg-open");
    cmd.arg(url).spawn().map(|_| ()).map_err(|e| e.to_string())
}

/// Кодирование для адреса: всё, кроме букв, цифр и `-_.~`, — `%XX` по байтам UTF-8.
fn percent_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod whatsapp_tests {
    #[test]
    fn text_is_percent_encoded() {
        assert_eq!(super::percent_encode("Чек № 1"), "%D0%A7%D0%B5%D0%BA%20%E2%84%96%201");
    }
}
