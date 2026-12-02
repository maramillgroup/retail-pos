//! Модуль `marking` — этап 2 (ТЗ 3.7, 11). В этапе 1 — заглушка без маршрутов, меню и прав (ADR-0007).
//! Миграции таблиц §6.11 появятся в вехе В2 (вместе с документами и чеками): таблицы ссылаются на данные, которых ещё нет.

use platform::module::Manifest;

pub const MANIFEST: Manifest = Manifest {
    code: "marking",
    depends_on: &["stock", "pos", "nkt"],
    stage: 2,
    permissions: &[],
};
