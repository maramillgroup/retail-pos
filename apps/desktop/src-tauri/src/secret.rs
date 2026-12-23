//! Токен компьютера — в хранилище ОС: Связка ключей macOS, Диспетчер учётных данных Windows (замечания 7 и 38
//! к b1.3). В хранилище окна (localStorage) его больше нет; окно читает токен при запуске и держит в памяти.

/// Прочитать токен компьютера; `None` — компьютер ещё не зарегистрирован.
#[tauri::command]
pub fn device_token_get() -> Result<Option<String>, String> {
    imp::get()
}

/// Записать токен (`None` — удалить: «Отвязать этот компьютер», «Подключить другой магазин»).
#[tauri::command]
pub fn device_token_set(token: Option<String>) -> Result<(), String> {
    imp::set(token)
}

#[cfg(any(target_os = "macos", windows))]
mod imp {
    use keyring::{Entry, Error};

    const SERVICE: &str = "kz.maramill.retail";
    const ACCOUNT: &str = "device_token";

    fn entry() -> Result<Entry, String> {
        Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
    }

    pub fn get() -> Result<Option<String>, String> {
        match entry()?.get_password() {
            Ok(t) => Ok(Some(t)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn set(token: Option<String>) -> Result<(), String> {
        let e = entry()?;
        match token {
            Some(t) => e.set_password(&t).map_err(|x| x.to_string()),
            None => match e.delete_credential() {
                Ok(()) | Err(Error::NoEntry) => Ok(()),
                Err(x) => Err(x.to_string()),
            },
        }
    }
}

/// Другие системы (сборка для проверок): хранилища ОС нет — окно оставляет токен у себя.
#[cfg(not(any(target_os = "macos", windows)))]
mod imp {
    pub fn get() -> Result<Option<String>, String> {
        Err(i18n::tr("secret-no-store").into())
    }

    pub fn set(_: Option<String>) -> Result<(), String> {
        Err(i18n::tr("secret-no-store").into())
    }
}
