//! ПК: документ проводят, отменяют и удаляют один раз (ADR-0137). Перед этим компьютер передаёт своё, отмечает документ
//! на сервере учёта и забирает последние правки других устройств. Без связи всё решает сам компьютер: провести можно
//! документ, который последним меняли на нём.
//!
//! Так же — общая смена (ADR-0141): открыть, закрыть, продолжить отложенный чек.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::{Request, State};
use axum::http::Method;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use contracts::sync::ClaimInput;
use platform::{AppError, AppResult};
use sqlx::PgPool;
use uuid::Uuid;

use crate::local::{self, LocalState, ONLINE_WINDOW_SECS, Upstream, upstream_of};

/// Сколько ждать последних правок компьютера, который на связи: обмен идёт раз в несколько секунд.
const WAITS: usize = 10;
const WAIT: Duration = Duration::from_millis(500);
/// Связь только что пропала, а компьютер этого ещё не заметил: дольше сотрудник не ждёт.
const LIMIT: Duration = Duration::from_secs(20);

/// Документ, который запрос проводит, отменяет или удаляет; `path` — после `/api/v1/`.
fn document_of(path: &str) -> Option<Uuid> {
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    match parts.as_slice() {
        [
            "stock",
            "receipts" | "writeoffs" | "revaluations",
            id,
            "post" | "delete",
        ]
        | ["stock", "documents", id, "unpost"]
        | [
            "stock",
            "inventories",
            id,
            "start" | "cancel" | "finish" | "recount" | "post" | "delete",
        ] => id.parse().ok(),
        _ => None,
    }
}

/// Действие с общей сменой, перед которым нужно знать о других устройствах.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Till {
    Open,
    Close,
    /// Продолжить или удалить отложенный чек.
    Held,
}

fn till_of(path: &str) -> Option<Till> {
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    match parts.as_slice() {
        ["pos", "shifts", "open"] => Some(Till::Open),
        ["pos", "shifts", "current", "close"] => Some(Till::Close),
        ["pos", "checks", _, "resume" | "delete-held"] => Some(Till::Held),
        _ => None,
    }
}

/// Дольше у кассы не ждут: дальше решает сам компьютер, а чеки, пришедшие позже, войдут в ту же смену.
const TILL_LIMIT: Duration = Duration::from_secs(8);

/// Своё передано, чужое получено. Перед закрытием — и последние чеки компьютеров, которые продавали в эту смену и
/// сейчас на связи.
pub async fn before_till(owner: &PgPool, up: &dyn Upstream, closing: bool) -> AppResult<()> {
    local::push_all(owner, up).await?;
    let since = std::time::Instant::now();
    for _ in 0..if closing { WAITS } else { 0 } {
        let late = |o: &contracts::sync::Presence| {
            o.shift_open
                && o.silent_secs < module_core::links::SILENT_SECS
                && (o.pending > 0 || o.silent_secs > since.elapsed().as_secs_f64())
        };
        if !local::presence_once(owner, up).await?.iter().any(late) {
            break;
        }
        tokio::time::sleep(WAIT).await;
    }
    crate::pull::pull_all(owner, up).await?;
    Ok(())
}

/// Подготовить действие с общей сменой; `false` — касса здесь отдельная, других устройств или связи нет.
async fn prepare_till(st: &LocalState, till: Till) -> AppResult<bool> {
    let own: bool = sqlx::query_scalar("SELECT d.own_till FROM sync_state s JOIN devices d ON d.id = s.device_id")
        .fetch_optional(&st.owner)
        .await?
        .unwrap_or(true);
    let (others, online) = others_and_online(&st.owner).await?;
    if own || !others || !online {
        return Ok(false);
    }
    let Some(up) = upstream_of(&st.owner, &st.net).await? else {
        return Ok(false);
    };
    let ready = tokio::time::timeout(TILL_LIMIT, before_till(&st.owner, &up, till == Till::Close)).await;
    if let Err(e) = ready.unwrap_or_else(|e| Err(AppError::Internal(e.to_string()))) {
        tracing::info!(error = %e, "sync: смена меняется без сервера учёта");
    }
    Ok(true)
}

/// Есть ли в магазине другие действующие устройства и есть ли связь.
async fn others_and_online(owner: &PgPool) -> AppResult<(bool, bool)> {
    Ok(sqlx::query_as(
        "SELECT EXISTS (SELECT FROM devices d JOIN devices me ON me.store_id = d.store_id
                        WHERE me.id = s.device_id AND d.id <> me.id AND d.revoked_at IS NULL),
                s.offline_since IS NULL AND coalesce(s.last_ok_at > now() - make_interval(secs => $1), false)
         FROM sync_state s WHERE s.id = 1",
    )
    .bind(ONLINE_WINDOW_SECS as f64)
    .fetch_optional(owner)
    .await?
    .unwrap_or((false, false)))
}

/// Подготовить документ: своё передано, документ за этим компьютером, чужие правки получены. Связь пропала — решает
/// сам компьютер (`drafts::here`). Отказ — документ сейчас проводят на другом устройстве; вопрос — последние правки
/// могли остаться на пропавшем компьютере, `anyway` — продолжить без них.
pub async fn before(owner: &PgPool, up: &dyn Upstream, document: Uuid, anyway: bool) -> AppResult<()> {
    let ready = async {
        local::push_all(owner, up).await?;
        let mut input = ClaimInput {
            document_id: document,
            anyway,
        };
        for n in 1.. {
            if !up.claim(&input).await?.wait {
                break;
            }
            // Компьютер на связи, но так и не прислал своё: ждать дольше нельзя.
            input.anyway = n >= WAITS;
            tokio::time::sleep(WAIT).await;
        }
        crate::pull::pull_all(owner, up).await
    };
    let ready = tokio::time::timeout(LIMIT, ready);
    match ready.await.unwrap_or_else(|e| Err(AppError::Internal(e.to_string()))) {
        Err(e @ (AppError::Conflict(_) | AppError::Unsent(_))) => Err(e),
        Err(e) => {
            tracing::info!(error = %e, "sync: документ проводится без сервера учёта");
            Ok(())
        }
        Ok(_) => Ok(()),
    }
}

/// Слой над маршрутами сервера ПК.
pub(crate) async fn layer(State(st): State<Arc<LocalState>>, req: Request, next: Next) -> Response {
    let path = req.uri().path().strip_prefix("/api/v1/").unwrap_or_default();
    let post = req.method() == Method::POST;
    let (document, till) = (document_of(path).filter(|_| post), till_of(path).filter(|_| post));
    let ready = match (document, till) {
        (Some(document), _) => {
            let query = req.uri().query().unwrap_or_default().to_owned();
            let asks = |k: &str| query.split('&').any(|p| p == k);
            // Пустой черновик, с которого ушли, удаляется без ожидания.
            if asks("empty=true") {
                return next.run(req).await;
            }
            prepare(&st, document, asks("anyway=true")).await
        }
        (None, Some(till)) => prepare_till(&st, till).await,
        (None, None) => return next.run(req).await,
    };
    match ready {
        Err(e) => return e.into_response(),
        Ok(false) => return next.run(req).await,
        Ok(true) => {}
    }
    let r = next.run(req).await;
    if r.status().is_success() {
        tokio::spawn(async move {
            if let Ok(Some(up)) = upstream_of(&st.owner, &st.net).await
                && let Err(e) = local::push_all(&st.owner, &up).await
            {
                tracing::info!(error = %e, "sync: проведённое уйдёт следующим обменом");
            }
        });
    }
    r
}

async fn prepare(st: &LocalState, document: Uuid, anyway: bool) -> AppResult<bool> {
    let (others, online) = others_and_online(&st.owner).await?;
    if !others || !online {
        return Ok(false);
    }
    let Some(up) = upstream_of(&st.owner, &st.net).await? else {
        return Ok(false);
    };
    before(&st.owner, &up, document, anyway).await?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Маршруты кассы, о которых знает слой, действительно есть.
    #[test]
    fn till_routes_exist() {
        let routes = module_pos::routes();
        let known = |r: &str| till_of(&format!("pos{}", r.replace("{id}", "x")));
        let found: Vec<_> = routes
            .specs()
            .iter()
            .filter(|r| r.method == "POST")
            .filter_map(|r| known(&r.path))
            .collect();
        assert_eq!(found.len(), 4, "{found:?}");
    }

    /// Новый маршрут складских документов, который проводит, отменяет или удаляет, должен попасть в `document_of`.
    #[test]
    fn every_closing_route_is_listed() {
        const ID: &str = "00000000-0000-0000-0000-000000000001";
        let routes = module_stock::routes();
        let ends = [
            "/post", "/delete", "/unpost", "/start", "/cancel", "/finish", "/recount",
        ];
        for r in routes.specs().iter().filter(|r| r.method == "POST") {
            let of_document = [
                "/receipts/",
                "/writeoffs/",
                "/revaluations/",
                "/documents/",
                "/inventories/",
            ]
            .iter()
            .any(|p| r.path.starts_with(p));
            let one = r.path.matches('{').count() == 1;
            if of_document && one && ends.iter().any(|e| r.path.ends_with(e)) {
                let path = format!("stock{}", r.path.replace("{id}", ID));
                assert!(document_of(&path).is_some(), "{}", r.path);
            }
        }
        assert!(document_of(&format!("stock/receipts/{ID}")).is_none());
    }
}
