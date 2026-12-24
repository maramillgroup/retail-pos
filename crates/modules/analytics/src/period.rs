//! Период и то, с чем он сравнивается (ТЗ §7.4; ADR-0071): день — с тем же днём недели, неделя — с прошлой, месяц — с
//! тем же числом дней прошлого месяца. Пока период идёт, прошлый берётся до этого же часа и минуты.

use chrono::{Datelike, Days, Months, NaiveDate, NaiveDateTime, NaiveTime};
use contracts::analytics::Span;
use platform::{AppError, AppResult};

/// Отрезок по часам магазина: `from` входит, `to` — нет.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Slice {
    pub from: NaiveDateTime,
    pub to: NaiveDateTime,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Step {
    Hour,
    Day,
    Month,
}

impl Step {
    pub fn code(self) -> &'static str {
        match self {
            Step::Hour => "hour",
            Step::Day => "day",
            Step::Month => "month",
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Window {
    pub now: Slice,
    pub before: Option<Slice>,
    pub step: Step,
    /// Период ещё идёт — вот сколько сейчас времени.
    pub live: Option<NaiveDateTime>,
}

fn bad() -> AppError {
    AppError::Validation(i18n::tr("bad-period").into())
}

fn midnight(d: NaiveDate) -> NaiveDateTime {
    d.and_time(NaiveTime::MIN)
}

fn next_day(d: NaiveDate) -> AppResult<NaiveDate> {
    d.succ_opt().ok_or_else(bad)
}

/// Сдвиг назад: на дни или месяцы. Числа нет в месяце — конец этого месяца.
#[derive(Clone, Copy)]
enum Back {
    Days(u64),
    Months(u32),
}

impl Back {
    fn apply(self, t: NaiveDateTime) -> AppResult<NaiveDateTime> {
        match self {
            Back::Days(n) => t.checked_sub_days(Days::new(n)).ok_or_else(bad),
            Back::Months(n) => {
                let back = t.checked_sub_months(Months::new(n)).ok_or_else(bad)?;
                if back.day() == t.day() {
                    Ok(back)
                } else {
                    Ok(midnight(next_day(back.date())?))
                }
            }
        }
    }
}

/// «ГГГГ-ММ-ДД».
fn date(text: Option<&str>) -> AppResult<NaiveDate> {
    NaiveDate::parse_from_str(text.unwrap_or_default(), "%Y-%m-%d").map_err(|_| bad())
}

pub fn resolve(
    period: Option<&str>,
    from: Option<&str>,
    to: Option<&str>,
    compare: Option<&str>,
    now: NaiveDateTime,
) -> AppResult<Window> {
    let today = now.date();
    let month = today.with_day(1).ok_or_else(bad)?;
    // Первый день, последний день, прошлый такой же период.
    let (first, last, prev) = match period.unwrap_or_default() {
        "today" => (today, today, Back::Days(7)),
        "week" => (today.week(chrono::Weekday::Mon).first_day(), today, Back::Days(7)),
        "quarter" => {
            let since = month
                .checked_sub_months(Months::new(month.month0() % 3))
                .ok_or_else(bad)?;
            (since, today, Back::Months(3))
        }
        "year" => (today.with_ordinal(1).ok_or_else(bad)?, today, Back::Months(12)),
        "custom" => {
            let (a, b) = (date(from)?, date(to)?);
            // Больше пяти лет разом не нужно никому, а отчёт обязан открываться за 3 секунды (ТЗ §9.6).
            if a > b || (b - a).num_days() > 1_830 {
                return Err(bad());
            }
            let days = u64::try_from((b - a).num_days() + 1).map_err(|_| bad())?;
            (a, b, Back::Days(days))
        }
        m => {
            let first = if m.is_empty() {
                month
            } else {
                date(Some(&format!("{m}-01")))?
            };
            let end = first
                .checked_add_months(Months::new(1))
                .and_then(|d| d.pred_opt())
                .ok_or_else(bad)?;
            (first, if first == month { today } else { end }, Back::Months(1))
        }
    };
    let slice = Slice {
        from: midnight(first),
        to: midnight(next_day(last)?),
    };
    let live = (slice.from <= now && now < slice.to).then_some(now);
    let back = match compare.unwrap_or("prev") {
        "none" => None,
        "year_ago" => Some(Back::Months(12)),
        "prev" => Some(prev),
        _ => return Err(bad()),
    };
    let before = match back {
        Some(b) => Some(Slice {
            from: b.apply(slice.from)?,
            // Длиннее прошлого месяца (31 марта к февралю) — до конца прошлого, но не дальше начала показанного.
            to: b.apply(live.unwrap_or(slice.to))?.min(slice.from),
        }),
        None => None,
    };
    Ok(Window {
        now: slice,
        before,
        step: match (last - first).num_days() {
            0 => Step::Hour,
            1..=62 => Step::Day,
            _ => Step::Month,
        },
        live,
    })
}

/// Последний день отрезка, конец которого не входит.
fn last_day(to: NaiveDateTime) -> NaiveDate {
    if to.time() == NaiveTime::MIN {
        to.date().pred_opt().unwrap_or(to.date())
    } else {
        to.date()
    }
}

impl Window {
    pub fn span(&self) -> Span {
        Span {
            from: self.now.from.date().to_string(),
            to: last_day(self.now.to).to_string(),
            before_from: self.before.map(|b| b.from.date().to_string()),
            before_to: self.before.map(|b| last_day(b.to).to_string()),
            until: self.live.map(|t| t.format("%H:%M").to_string()),
        }
    }

    /// Сколько дней в отрезке, неполный — целиком.
    pub fn days(&self) -> i64 {
        (last_day(self.now.to) - self.now.from.date()).num_days() + 1
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used)]
    use super::*;

    fn t(s: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M").unwrap()
    }

    fn at(period: &str, compare: &str, now: &str) -> (Slice, Option<Slice>, Step) {
        let w = resolve(Some(period), None, None, Some(compare), t(now)).unwrap();
        (w.now, w.before, w.step)
    }

    fn slice(a: &str, b: &str) -> Slice {
        Slice { from: t(a), to: t(b) }
    }

    /// Макет Main: пятница 20 ноября сравнивается с прошлой пятницей — до этого же часа.
    #[test]
    fn day_to_same_weekday() {
        let (now, before, step) = at("today", "prev", "2026-11-20 15:30");
        assert_eq!(now, slice("2026-11-20 00:00", "2026-11-21 00:00"));
        assert_eq!(before, Some(slice("2026-11-13 00:00", "2026-11-13 15:30")));
        assert_eq!(step, Step::Hour);
    }

    #[test]
    fn week_from_monday() {
        let (now, before, step) = at("week", "prev", "2026-11-20 15:30");
        assert_eq!(now, slice("2026-11-16 00:00", "2026-11-21 00:00"));
        assert_eq!(before, Some(slice("2026-11-09 00:00", "2026-11-13 15:30")));
        assert_eq!(step, Step::Day);
    }

    #[test]
    fn month_to_same_days() {
        let (now, before, _) = at("", "prev", "2026-11-20 15:30");
        assert_eq!(now, slice("2026-11-01 00:00", "2026-11-21 00:00"));
        assert_eq!(before, Some(slice("2026-10-01 00:00", "2026-10-20 15:30")));
        // Прошедший — целиком, 31 день к 30.
        assert_eq!(
            at("2026-10", "prev", "2026-11-20 15:30").1,
            Some(slice("2026-09-01 00:00", "2026-10-01 00:00"))
        );
        // 31 марта в феврале нет — февраль целиком.
        assert_eq!(
            at("2026-03", "prev", "2026-03-31 12:00").1,
            Some(slice("2026-02-01 00:00", "2026-03-01 00:00"))
        );
        assert_eq!(
            at("2026-10", "year_ago", "2026-11-20 15:30").1,
            Some(slice("2025-10-01 00:00", "2025-11-01 00:00"))
        );
        assert_eq!(at("2026-10", "none", "2026-11-20 15:30").1, None);
    }

    #[test]
    fn quarter_year_and_custom() {
        let (now, before, step) = at("quarter", "prev", "2026-11-20 15:30");
        assert_eq!(now.from, t("2026-10-01 00:00"));
        assert_eq!(before, Some(slice("2026-07-01 00:00", "2026-08-20 15:30")));
        assert_eq!(step, Step::Day);
        let (now, before, step) = at("year", "prev", "2026-11-20 15:30");
        assert_eq!(now.from, t("2026-01-01 00:00"));
        assert_eq!(before, Some(slice("2025-01-01 00:00", "2025-11-20 15:30")));
        assert_eq!(step, Step::Month);
        let w = resolve(
            Some("custom"),
            Some("2026-11-10"),
            Some("2026-11-12"),
            None,
            t("2026-11-20 15:30"),
        )
        .unwrap();
        assert_eq!(w.before, Some(slice("2026-11-07 00:00", "2026-11-10 00:00")));
        assert_eq!((w.days(), w.live), (3, None));
        assert_eq!(w.span().before_to.unwrap(), "2026-11-09");
    }

    #[test]
    fn wrong_input_is_refused() {
        let now = t("2026-11-20 15:30");
        for (p, a, b, c) in [
            ("2026-13", None, None, None),
            ("custom", Some("2026-11-12"), Some("2026-11-10"), None),
            ("custom", Some("2000-01-01"), Some("2026-11-10"), None),
            ("custom", None, None, None),
            ("week", None, None, Some("x")),
        ] {
            assert!(resolve(Some(p), a, b, c, now).is_err(), "{p}");
        }
    }
}
