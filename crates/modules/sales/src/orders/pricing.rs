use domain::Currency;
use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

#[derive(Default)]
pub(super) struct Found {
    pub discount: i64,
    pub promo_id: Option<Uuid>,
    pub promo_name: Option<String>,
}

pub(super) async fn for_goods(_: &mut PgConnection, _: Currency, goods: &[(Uuid, i64, i64)]) -> AppResult<Vec<Found>> {
    Ok(goods.iter().map(|_| Found::default()).collect())
}
