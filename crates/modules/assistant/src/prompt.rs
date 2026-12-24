//! Встроенные инструкции ИИ. Сервер учёта подставляет их сам; свой текст задаётся в `ai_server_config`.

use crate::config::RECEIPT;

pub fn builtin(task: &str) -> &'static str {
    if task == RECEIPT { RECEIPT_TEXT } else { CHAT_TEXT }
}

const CHAT_TEXT: &str = include_str!("../prompts/chat.md");
const RECEIPT_TEXT: &str = concat!(
    include_str!("../prompts/chat.md"),
    "\n",
    include_str!("../prompts/receipt.md")
);
