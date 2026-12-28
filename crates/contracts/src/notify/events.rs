//! Реестр событий (ADR-0046, ADR-0084): раздел, тип, порог и настройки ролей по умолчанию. Перечень согласован
//! владельцем 25.12.2026.

use super::{Audience, EventDef, Freq, Level, OFF, Places, Rule, Section};

const fn at(app: bool, till: bool, desktop: bool) -> Places {
    Places {
        app,
        till,
        desktop,
        telegram: false,
    }
}

const fn rule(freq: Freq, places: Places) -> Rule {
    Rule { freq, places }
}

/// Сразу, в программе.
const APP: Rule = rule(Freq::Now, at(true, false, false));
/// Сразу, в программе и в кассе.
const TILL: Rule = rule(Freq::Now, at(true, true, false));
/// Сразу, в программе и системным уведомлением компьютера.
const PC: Rule = rule(Freq::Now, at(true, false, true));
/// Сразу, в программе, в кассе и системным уведомлением.
const FULL: Rule = rule(Freq::Now, at(true, true, true));
/// Раз в день, в программе.
const DAILY: Rule = rule(Freq::Day, at(true, false, false));
/// За 3 дня и в сам день, в программе.
const AHEAD: Rule = rule(Freq::Lead, at(true, false, false));

/// `rules` — владелец, управляющий, продавец; роли, созданные магазином, начинают с настроек продавца.
const fn ev(code: &'static str, section: Section, level: Level, rules: [Rule; 3]) -> EventDef {
    EventDef {
        code,
        section,
        level,
        threshold: None,
        threshold_unit: "",
        audience: Audience::Roles,
        till: false,
        rules,
    }
}

const fn limit(e: EventDef, threshold: i64, unit: &'static str) -> EventDef {
    EventDef {
        threshold: Some(threshold),
        threshold_unit: unit,
        ..e
    }
}

/// Событие может показываться в кассе: оно о текущей работе.
const fn till(e: EventDef) -> EventDef {
    EventDef { till: true, ..e }
}

const fn requester(e: EventDef) -> EventDef {
    EventDef {
        audience: Audience::Requester,
        ..e
    }
}

/// «Подтверждения»: сотруднику о проведённой им операции.
const fn own(code: &'static str, section: Section, rules: [Rule; 3]) -> EventDef {
    requester(ev(code, section, Level::Confirm, rules))
}

use Level::{Control, Error, Info, Warning};
use Section::{Orders, Pos, Staff, Stock, System};

pub const EVENTS: &[EventDef] = &[
    limit(ev("pos.shift_diff", Pos, Error, [PC, PC, OFF]), 100, "tiyn"),
    till(limit(
        ev("pos.shift_open", Pos, Warning, [TILL, FULL, TILL]),
        21 * 60 + 30,
        "minute_of_day",
    )),
    ev("pos.return_twice", Pos, Warning, [APP, APP, OFF]),
    limit(ev("pos.return", Pos, Control, [APP, APP, OFF]), 2_000_000, "tiyn"),
    limit(
        ev("pos.manual_discount", Pos, Control, [APP, APP, OFF]),
        500_000,
        "tiyn",
    ),
    ev("pos.below_cost", Pos, Control, [APP, OFF, OFF]),
    limit(ev("pos.cash", Pos, Control, [APP, OFF, OFF]), 2_000_000, "tiyn"),
    ev("promos.new", Pos, Control, [APP, OFF, OFF]),
    ev("pos.shift_moved", Pos, Control, [APP, APP, OFF]),
    ev("pos.shift_late", Pos, Control, [APP, APP, OFF]),
    ev("pos.shift_start", Pos, Info, [APP, OFF, OFF]),
    ev("pos.shift_total", Pos, Info, [OFF, OFF, OFF]),
    till(own("my.sale", Pos, [TILL, TILL, TILL])),
    till(own("my.return", Pos, [TILL, TILL, TILL])),
    till(ev("orders.short", Orders, Warning, [TILL, TILL, TILL])),
    till(limit(
        ev("orders.waiting", Orders, Warning, [APP, APP, TILL]),
        3,
        "days",
    )),
    till(ev("orders.new", Orders, Info, [FULL, FULL, FULL])),
    till(ev("orders.cancel", Orders, Info, [TILL, TILL, TILL])),
    own("my.order", Orders, [APP, APP, APP]),
    ev("stock.negative", Stock, Warning, [APP, APP, OFF]),
    ev("stock.price_conflict", Stock, Warning, [APP, APP, OFF]),
    ev("stock.draft_waiting", Stock, Warning, [APP, APP, OFF]),
    limit(ev("stock.writeoff", Stock, Control, [APP, OFF, OFF]), 2_000_000, "tiyn"),
    ev("stock.shortage", Stock, Control, [APP, APP, OFF]),
    ev("stock.price", Stock, Control, [DAILY, OFF, OFF]),
    limit(ev("stock.low", Stock, Info, [DAILY, DAILY, OFF]), 2, "qty"),
    own("my.receipt", Stock, [APP, APP, APP]),
    own("my.writeoff", Stock, [APP, APP, APP]),
    own("my.revalue", Stock, [APP, APP, OFF]),
    own("my.inventory", Stock, [APP, APP, APP]),
    limit(ev("staff.wrong_pin", Staff, Warning, [PC, APP, OFF]), 5, "times"),
    ev("money.expense_due", Staff, Warning, [APP, OFF, OFF]),
    ev("staff.rights", Staff, Control, [APP, OFF, OFF]),
    ev("staff.birthday", Staff, Info, [AHEAD, AHEAD, APP]),
    own("my.expense", Staff, [APP, APP, OFF]),
    own("my.salary", Staff, [APP, APP, OFF]),
    till(limit(
        ev("system.offline", System, Error, [PC, FULL, TILL]),
        60,
        "minutes",
    )),
    ev("system.backup_failed", System, Error, [APP, APP, OFF]),
    ev("system.sync_held", System, Error, [PC, OFF, OFF]),
    // Сервер на ПК не запустился (ADR-0074): сообщает программа на компьютере.
    ev("system.pc_server", System, Error, [PC, PC, OFF]),
    till(ev("system.printer", System, Warning, [TILL, TILL, FULL])),
    ev("assistant.budget", System, Warning, [APP, OFF, OFF]),
    // Вышла новая версия программы (ADR-0105): сообщает сервер учёта.
    ev("system.update", System, Info, [APP, APP, OFF]),
    // Просят разрешение (ADR-0121): каждому, кому это разрешено; ждать до утра и до сводки нельзя.
    requester(ev(ASKED, Pos, Error, [PC, PC, PC])),
    ev("system.device", System, Control, [APP, OFF, OFF]),
    ev("assistant.asks_limit", System, Info, [DAILY, OFF, OFF]),
    requester(ev("assistant.ticket_reply", System, Info, [PC, PC, PC])),
    requester(ev(EXPORT_READY, System, Info, [PC, PC, PC])),
];

/// Просят разрешение: получателей называет сам запрос, поэтому настроек у события нет.
pub(super) const ASKED: &str = "auth.ask";

/// Долгих выгрузок пока нет: в настройках события нет, чтобы не настраивать то, что не приходит.
pub(super) const EXPORT_READY: &str = "system.export_ready";
