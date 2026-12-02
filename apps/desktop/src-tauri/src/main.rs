// Окно приложения ПК. Интерфейс — apps/desktop/ui (TypeScript + React, ADR-0003);
// логика учёта в окне не выполняется: всё через API сервера (В0), офлайн-касса — с вехи В2.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Err(e) = tauri::Builder::default().run(tauri::generate_context!()) {
        eprintln!("не удалось запустить приложение: {e}");
        std::process::exit(1);
    }
}
