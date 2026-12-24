//! Расчёт месяца: табель, начисления, выплаты и «К выплате» по каждому сотруднику. Формулы — `domain::payroll`.
//! Начисления закрытого месяца берутся записанными, а не считаются заново.

use std::collections::{BTreeMap, HashMap};

use chrono::{Days, Months, NaiveDate, Timelike};
use domain::payroll::{Part, Plan, Terms, accrue};
use domain::{Currency, Money};
use platform::{AppError, AppResult};
use serde_json::{Value, json};
use sqlx::PgConnection;
use uuid::Uuid;

use super::repo::{self as r, EntryFilter, EntryRow, Person, SaleRow, SchemeRow};

/// Начисления, которые считает программа; остальные виды записей вносит человек.
const COUNTED: [&str; 7] = [
    "shifts",
    "hours",
    "salary",
    "sales_percent",
    "plan_percent",
    "plan_bonus",
    "goods_percent",
];

pub fn is_counted(kind: &str) -> bool {
    COUNTED.contains(&kind)
}

pub fn is_payment(kind: &str) -> bool {
    matches!(kind, "advance" | "payout")
}

pub fn next_month(m: NaiveDate) -> NaiveDate {
    m.checked_add_months(Months::new(1)).unwrap_or(m)
}

pub fn last_day(m: NaiveDate) -> NaiveDate {
    before(next_month(m))
}

fn before(d: NaiveDate) -> NaiveDate {
    d.checked_sub_days(Days::new(1)).unwrap_or(d)
}

/// Дольше 16 часов подряд не работают: вероятно, смену забыли закрыть (замечание 497).
const LONG_DAY_MINUTES: i32 = 16 * 60;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Day {
    pub kind: String,
    pub minutes: i32,
    pub open: bool,
    pub corrected: bool,
}

impl Day {
    /// Часы нужно проверить до начисления. Исправленный день проверен.
    pub fn check(&self) -> bool {
        self.kind == "work" && !self.corrected && self.minutes > LONG_DAY_MINUTES
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Counted {
    pub kind: String,
    pub rate: i64,
    pub base: i64,
    pub amount: i64,
}

impl Counted {
    pub fn json(&self) -> Value {
        json!({ "rate": self.rate, "base": self.base })
    }
}

/// Месяц сотрудника.
#[derive(Clone, Default)]
pub struct Month {
    pub days: BTreeMap<NaiveDate, Day>,
    pub lines: Vec<Counted>,
    /// Премии, удержания и выплаты.
    pub entries: Vec<EntryRow>,
}

impl Month {
    fn worked(&self) -> impl Iterator<Item = &Day> {
        self.days.values().filter(|d| d.kind == "work")
    }
    pub fn shifts(&self) -> i32 {
        i32::try_from(self.worked().count()).unwrap_or(i32::MAX)
    }
    pub fn minutes(&self) -> i32 {
        self.worked().map(|d| d.minutes).sum()
    }
    pub fn accrued(&self) -> i64 {
        let manual = self.entries.iter().filter(|e| !is_payment(&e.kind)).map(|e| e.amount);
        self.lines.iter().map(|l| l.amount).chain(manual).sum()
    }
    pub fn paid(&self) -> i64 {
        -self
            .entries
            .iter()
            .filter(|e| is_payment(&e.kind))
            .map(|e| e.amount)
            .sum::<i64>()
    }
    pub fn is_empty(&self) -> bool {
        self.days.is_empty() && self.lines.is_empty() && self.entries.is_empty()
    }
}

fn terms(s: &SchemeRow) -> Terms {
    let bp = |v: Option<i32>| v.map(i64::from);
    Terms {
        shift_rate: s.shift_rate,
        hour_rate: s.hour_rate,
        monthly_salary: s.monthly_salary,
        percent_bp: bp(s.percent_bp),
        plan_amount: s.plan_amount,
        plan_bonus: s.plan_bonus,
        plan_percent_bp: bp(s.plan_percent_bp),
        goods_percent_bp: bp(s.goods_percent_bp),
    }
}

/// Действующая в этот день схема (`schemes` — одного сотрудника, по дате начала).
pub fn scheme_on<'a>(schemes: &[&'a SchemeRow], day: NaiveDate) -> Option<&'a SchemeRow> {
    schemes.iter().rev().find(|s| s.valid_from <= day).copied()
}

/// Продажи за дни `from..=to`: на которые идёт обычный процент, и личные продажи сопутствующих товаров.
fn split_sales(sales: &[SaleRow], user: Uuid, s: &SchemeRow, from: NaiveDate, to: NaiveDate) -> (i64, i64) {
    let (mut regular, mut goods) = (0, 0);
    for x in sales.iter().filter(|x| (from..=to).contains(&x.day)) {
        let own = x.seller_id == Some(user);
        if own && s.goods_percent_bp.is_some() && s.goods_categories.contains(&x.category_id) {
            goods += x.amount;
        } else if own || s.percent_base == "store" {
            regular += x.amount;
        }
    }
    (regular, goods)
}

/// Начисления сотрудника за месяц. Оклад — за календарные дни с приёма до закрытия доступа, в текущем месяце — по сегодня.
fn lines(
    p: &Person,
    schemes: &[&SchemeRow],
    days: &BTreeMap<NaiveDate, Day>,
    sales: &[SaleRow],
    month: NaiveDate,
    today: NaiveDate,
    cur: Currency,
) -> AppResult<Vec<Counted>> {
    let end = last_day(month);
    let mut active: Vec<&SchemeRow> = Vec::new();
    for s in schemes {
        if s.valid_from <= month {
            active.clear();
        }
        if s.valid_from <= end {
            // Две схемы с одной датой — действует последняя.
            active.retain(|a| a.valid_from != s.valid_from);
            active.push(s);
        }
    }
    let money = |v| Money::new(v, cur);
    let mut parts = Vec::new();
    for (i, s) in active.iter().enumerate() {
        let from = s.valid_from.max(month);
        let to = active.get(i + 1).map_or(end, |n| before(n.valid_from));
        let paid_from = p.hired_at.map_or(from, |h| h.max(from));
        let paid_to = p.closed_on.map_or(to, |c| c.min(to)).min(today);
        let worked = || days.range(from..=to).map(|(_, d)| d).filter(|d| d.kind == "work");
        let (regular, goods) = split_sales(sales, p.user_id, s, from, to);
        parts.push(Part {
            terms: terms(s),
            days: ((paid_to - paid_from).num_days() + 1).max(0),
            shifts: i64::try_from(worked().count()).unwrap_or(i64::MAX),
            minutes: worked().map(|d| i64::from(d.minutes)).sum(),
            sales: money(regular),
            goods: money(goods),
        });
    }
    let plan = active.last().map(|s| {
        let (regular, goods) = split_sales(sales, p.user_id, s, month, end);
        Plan {
            terms: terms(s),
            total: money(regular + goods),
            regular: money(regular),
        }
    });
    let length = (end - month).num_days() + 1;
    Ok(accrue(&parts, plan.as_ref(), length)
        .map_err(|e| AppError::Validation(e.to_string()))?
        .into_iter()
        .map(|l| Counted {
            kind: l.kind.as_str().to_owned(),
            rate: l.rate,
            base: l.base,
            amount: l.amount.amount(),
        })
        .collect())
}

/// Всё, что не зависит от месяца.
pub struct Book {
    pub people: Vec<Person>,
    pub schemes: Vec<SchemeRow>,
    pub closings: Vec<r::Closing>,
    pub today: NaiveDate,
    cur: Currency,
}

impl Book {
    pub async fn load(conn: &mut PgConnection, tenant: Uuid) -> AppResult<Book> {
        let cur = module_core::tenants::currency(&mut *conn, tenant).await?;
        Ok(Book {
            people: r::people(&mut *conn).await?,
            schemes: r::schemes(&mut *conn, None).await?,
            closings: r::closings(&mut *conn).await?,
            today: r::today(conn).await?,
            cur: Currency::new(&cur).map_err(|e| AppError::Internal(e.to_string()))?,
        })
    }

    pub fn closed(&self, m: NaiveDate) -> Option<&r::Closing> {
        self.closings.iter().find(|c| c.month == m)
    }

    pub fn schemes_of(&self, user: Uuid) -> Vec<&SchemeRow> {
        self.schemes.iter().filter(|s| s.user_id == user).collect()
    }

    /// Первый незакрытый месяц, в котором могли быть начисления.
    pub fn first_open(&self) -> Option<NaiveDate> {
        match self.closings.last() {
            Some(c) => Some(next_month(c.month)),
            None => self.schemes.iter().map(|s| super::first_day(s.valid_from)).min(),
        }
    }

    pub async fn month(&self, conn: &mut PgConnection, m: NaiveDate) -> AppResult<HashMap<Uuid, Month>> {
        let end = last_day(m);
        let mut out: HashMap<Uuid, Month> = HashMap::new();
        for w in r::work(&mut *conn, m, end).await? {
            let day = Day {
                kind: "work".into(),
                minutes: w.minutes,
                open: w.open,
                corrected: false,
            };
            out.entry(w.user_id).or_default().days.insert(w.day, day);
        }
        for f in r::fixes(&mut *conn, None, m, end).await? {
            let minute = |t: chrono::NaiveTime| (t.hour() * 60 + t.minute()) as i32;
            let day = Day {
                minutes: f.ended_at.map_or(0, minute) - f.started_at.map_or(0, minute),
                kind: f.kind,
                open: false,
                corrected: true,
            };
            out.entry(f.user_id).or_default().days.insert(f.day, day);
        }
        let filter = EntryFilter {
            from: Some(m),
            to: Some(m),
            ..EntryFilter::default()
        };
        for e in r::entries(&mut *conn, &filter).await? {
            let month = out.entry(e.user_id).or_default();
            if is_counted(&e.kind) {
                let n = |k: &str| e.base.as_ref().and_then(|b| b.get(k)?.as_i64()).unwrap_or(0);
                month.lines.push(Counted {
                    rate: n("rate"),
                    base: n("base"),
                    amount: e.amount,
                    kind: e.kind,
                });
            } else {
                month.entries.push(e);
            }
        }
        if self.closed(m).is_none() && m <= self.today {
            let sales = r::sales(conn, m, end).await?;
            for p in &self.people {
                let schemes = self.schemes_of(p.user_id);
                if schemes.is_empty() {
                    continue;
                }
                let month = out.entry(p.user_id).or_default();
                month.lines = lines(p, &schemes, &month.days, &sales, m, self.today, self.cur)?;
            }
        } else {
            for month in out.values_mut() {
                month.lines.sort_by_key(|l| COUNTED.iter().position(|k| *k == l.kind));
            }
        }
        Ok(out)
    }

    /// Долг перед сотрудниками на начало месяца: начислено минус выплачено за все прошлые месяцы; минус — переплата.
    pub async fn carry(&self, conn: &mut PgConnection, m: NaiveDate) -> AppResult<HashMap<Uuid, i64>> {
        let filter = EntryFilter {
            to: Some(before(m)),
            ..EntryFilter::default()
        };
        let mut out: HashMap<Uuid, i64> = HashMap::new();
        for e in r::entries(&mut *conn, &filter).await? {
            *out.entry(e.user_id).or_default() += e.amount;
        }
        let mut open = self.first_open();
        while let Some(x) = open.filter(|x| *x < m && *x <= self.today) {
            for (user, month) in self.month(&mut *conn, x).await? {
                *out.entry(user).or_default() += month.lines.iter().map(|l| l.amount).sum::<i64>();
            }
            open = Some(next_month(x));
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    fn scheme(from: &str) -> SchemeRow {
        SchemeRow {
            id: Uuid::nil(),
            user_id: Uuid::nil(),
            valid_from: d(from),
            shift_rate: None,
            hour_rate: None,
            monthly_salary: Some(9_000_000),
            percent_bp: None,
            percent_base: "own".into(),
            plan_amount: None,
            plan_bonus: None,
            plan_percent_bp: None,
            goods_percent_bp: None,
            goods_categories: vec![],
        }
    }

    fn salary(hired: Option<&str>, closed: Option<&str>, from: &[&str], today: &str) -> Vec<i64> {
        let p = Person {
            user_id: Uuid::nil(),
            first_name: String::new(),
            last_name: None,
            role_id: Uuid::nil(),
            role_name: String::new(),
            is_owner: false,
            position: None,
            hired_at: hired.map(d),
            closed_on: closed.map(d),
        };
        let schemes: Vec<SchemeRow> = from.iter().map(|f| scheme(f)).collect();
        lines(
            &p,
            &schemes.iter().collect::<Vec<_>>(),
            &BTreeMap::new(),
            &[],
            d("2026-11-01"),
            d(today),
            Currency::KZT,
        )
        .unwrap()
        .iter()
        .map(|l| l.amount)
        .collect()
    }

    /// Оклад 90 000, ноябрь — 30 дней, 3 000 в день.
    #[test]
    fn salary_days_between_hiring_leaving_and_today() {
        let end = "2026-12-24";
        assert_eq!(salary(None, None, &["2026-01-01"], end), [9_000_000]);
        assert_eq!(salary(Some("2026-11-16"), None, &["2026-01-01"], end), [4_500_000]);
        assert_eq!(salary(None, Some("2026-11-10"), &["2026-01-01"], end), [3_000_000]);
        // Текущий месяц — по сегодня; ушёл или принят в другом месяце — ничего.
        assert_eq!(salary(None, None, &["2026-01-01"], "2026-11-20"), [6_000_000]);
        assert!(salary(None, Some("2026-10-31"), &["2026-01-01"], end).is_empty());
        assert!(salary(Some("2026-12-01"), None, &["2026-01-01"], end).is_empty());
        // Схемы: прежние вытесняет последняя до начала месяца; из двух с одной датой действует вторая.
        assert_eq!(
            salary(None, None, &["2026-01-01", "2026-05-01", "2026-11-21"], end),
            [6_000_000, 3_000_000]
        );
        assert_eq!(salary(None, None, &["2026-11-21", "2026-11-21"], end), [3_000_000]);
        assert!(salary(None, None, &["2026-12-01"], end).is_empty());
    }
}
