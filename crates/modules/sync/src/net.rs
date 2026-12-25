//! Выход ПК в сеть — один на все запросы к серверу учёта (`local::HttpUpstream`). «Имитация отсутствия связи»
//! (задача 442, ADR-0053): выход закрыт — запрос не уходит, вызывающий получает ту же ошибку, что при настоящем
//! обрыве. Закрывается только выход к серверу разработки: он сам называет себя таким в `/core/health`.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use platform::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use tokio::sync::watch;

/// Хранится в файле рядом с базой ПК: только этот компьютер, на сервер не уходит, переживает перезапуск.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Saved {
    /// Адрес сервера, который назвал себя сервером разработки.
    dev_server: Option<String>,
    /// Выход к нему закрыт.
    closed: bool,
    /// «Проверка без PIN-кодов» (ADR-0079).
    #[serde(default)]
    pin_free: bool,
}

/// Последнее состояние, о котором знает отправка в фоне.
pub(crate) struct Seen(watch::Receiver<Saved>);

#[derive(Clone)]
pub struct Net {
    file: Arc<PathBuf>,
    state: watch::Sender<Saved>,
}

impl Net {
    /// Состояние с прошлого запуска; файла нет или он испорчен — выход открыт.
    pub fn open(file: &Path) -> Net {
        let saved = std::fs::read_to_string(file)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        Net {
            file: Arc::new(file.to_owned()),
            state: watch::Sender::new(saved),
        }
    }

    /// Программа связана с сервером разработки — выход можно закрыть.
    pub fn is_dev(&self) -> bool {
        self.state.borrow().dev_server.is_some()
    }

    pub fn is_closed(&self) -> bool {
        self.state.borrow().closed
    }

    /// Закрыт ли выход к серверу `base`.
    pub(crate) fn blocks(&self, base: &str) -> bool {
        let s = self.state.borrow();
        s.closed && s.dev_server.as_deref() == Some(base)
    }

    /// Ждать `pause` или пока выход закроют либо откроют: тогда связь проверяется сразу.
    pub(crate) async fn wait(&self, seen: &mut Seen, pause: Duration) -> bool {
        tokio::select! {
            () = tokio::time::sleep(pause) => false,
            changed = seen.0.changed() => changed.is_ok(),
        }
    }

    pub(crate) fn seen(&self) -> Seen {
        Seen(self.state.subscribe())
    }

    /// Сервер `base` ответил, разработки он или рабочий. С рабочим сервером имитации нет.
    pub(crate) fn learn(&self, base: &str, dev: bool) -> AppResult<()> {
        let mut next = self.state.borrow().clone();
        if !dev {
            next = Saved::default();
        } else if next.dev_server.as_deref() != Some(base) {
            next = Saved {
                dev_server: Some(base.to_owned()),
                ..Saved::default()
            };
        }
        self.save(next)
    }

    /// Компьютер связали с сервером `base`: средства проверки, включённые для другого сервера, выключаются, не дожидаясь
    /// его ответа.
    pub(crate) fn linked(&self, base: &str) -> AppResult<()> {
        if self.state.borrow().dev_server.as_deref() == Some(base) {
            return Ok(());
        }
        self.save(Saved::default())
    }

    /// PIN-код не сверяется (ADR-0079). С рабочим сервером — никогда.
    pub fn is_pin_free(&self) -> bool {
        let s = self.state.borrow();
        s.pin_free && s.dev_server.is_some()
    }

    pub fn set_pin_free(&self, on: bool) -> AppResult<()> {
        if on && !self.is_dev() {
            return Err(AppError::Forbidden);
        }
        let next = Saved {
            pin_free: on,
            ..self.state.borrow().clone()
        };
        self.save(next)
    }

    /// Закрыть или открыть выход. Закрыть можно только выход к серверу разработки.
    pub fn set_closed(&self, closed: bool) -> AppResult<()> {
        if closed && !self.is_dev() {
            return Err(AppError::Forbidden);
        }
        let next = Saved {
            closed,
            ..self.state.borrow().clone()
        };
        self.save(next)
    }

    fn save(&self, next: Saved) -> AppResult<()> {
        if *self.state.borrow() == next {
            return Ok(());
        }
        let text = serde_json::to_string(&next).map_err(|e| AppError::Internal(e.to_string()))?;
        std::fs::write(self.file.as_path(), text).map_err(|e| AppError::Internal(e.to_string()))?;
        self.state.send_replace(next);
        Ok(())
    }
}
