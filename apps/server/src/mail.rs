//! Письма владельцам магазинов (ADR-0110): любой почтовый ящик или служба по SMTP. Адрес, вход и пароль — в переменных
//! сервера; без них писем нет, и программа об этом знает.

use lettre::message::Mailbox;
use lettre::message::header::ContentType;
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use platform::http::BoxFuture;
use std::time::Duration;

/// Дольше сотрудник письма не ждёт: ответ «не отправлено».
const TIMEOUT: Duration = Duration::from_secs(15);

/// Отправка письма. В ошибке нет ни адреса, ни текста письма: она идёт в журнал сервера.
pub trait Mailer: Send + Sync {
    fn send<'a>(&'a self, to: &'a str, subject: &'a str, text: &'a str) -> BoxFuture<'a, Result<(), String>>;
}

pub struct Smtp {
    from: Mailbox,
    transport: AsyncSmtpTransport<Tokio1Executor>,
}

impl Smtp {
    /// `RETAIL_SMTP_HOST`, `RETAIL_SMTP_USER`, `RETAIL_SMTP_PASSWORD`, `RETAIL_MAIL_FROM`; порт — 465 (TLS сразу), другой —
    /// `RETAIL_SMTP_PORT` (587 — STARTTLS). `None` — не заданы.
    pub fn from_env() -> Result<Option<Smtp>, String> {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.trim().is_empty());
        let Some(host) = var("RETAIL_SMTP_HOST") else {
            return Ok(None);
        };
        let need = |name: &str| var(name).ok_or(format!("нет переменной {name}"));
        let user = need("RETAIL_SMTP_USER")?;
        let password = need("RETAIL_SMTP_PASSWORD")?;
        let from = var("RETAIL_MAIL_FROM").unwrap_or_else(|| user.clone());
        let port: u16 = match var("RETAIL_SMTP_PORT") {
            Some(p) => p.trim().parse().map_err(|_| "RETAIL_SMTP_PORT — не число")?,
            None => 465,
        };
        let builder = if port == 465 {
            AsyncSmtpTransport::<Tokio1Executor>::relay(host.trim())
        } else {
            AsyncSmtpTransport::<Tokio1Executor>::starttls_relay(host.trim())
        };
        Ok(Some(Smtp {
            from: from.parse().map_err(|_| "RETAIL_MAIL_FROM — не адрес почты")?,
            transport: builder
                .map_err(|_| "RETAIL_SMTP_HOST — неверный адрес")?
                .port(port)
                .timeout(Some(TIMEOUT))
                .credentials(Credentials::new(user, password))
                .build(),
        }))
    }
}

impl Mailer for Smtp {
    fn send<'a>(&'a self, to: &'a str, subject: &'a str, text: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let message = Message::builder()
                .from(self.from.clone())
                .to(to.parse().map_err(|_| "неверный адрес получателя")?)
                .subject(subject)
                .header(ContentType::TEXT_PLAIN)
                .body(text.to_owned())
                .map_err(|_| "письмо не составлено")?;
            match tokio::time::timeout(TIMEOUT, self.transport.send(message)).await {
                Ok(Ok(_)) => Ok(()),
                // Ответ почтового сервера повторяет адрес получателя — в журнал идёт только его код.
                Ok(Err(e)) => Err(match e.status() {
                    Some(code) => format!("почтовый сервер ответил {code}"),
                    None if e.is_timeout() => "почтовый сервер не ответил".into(),
                    None => "нет соединения с почтовым сервером".into(),
                }),
                Err(_) => Err("почтовый сервер не ответил".into()),
            }
        })
    }
}
