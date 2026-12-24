use platform::AppResult;
use sqlx::PgConnection;
use uuid::Uuid;

pub async fn setup_defaults(conn: &mut PgConnection, tenant_id: Uuid) -> AppResult<()> {
    sqlx::query!("SELECT catalog_setup_defaults($1)", tenant_id)
        .execute(&mut *conn)
        .await?;
    // «Другое» в причинах списания (ADR-0019 п. 2), возврата, расхождения, внесения и изъятия (замечание 286) —
    // добавлено после первой версии справочников.
    sqlx::query!(
        "INSERT INTO reasons (id, tenant_id, operation, name, is_system)
         SELECT gen_random_uuid(), $1, op, 'другое', true
         FROM unnest(ARRAY['writeoff', 'return', 'cash_diff', 'cash_in', 'cash_out']) AS op
         ON CONFLICT (tenant_id, operation, name) DO NOTHING",
        tenant_id
    )
    .execute(&mut *conn)
    .await?;
    // Причины отмены заказа (ADR-0072).
    sqlx::query("SELECT catalog_order_reasons($1)")
        .bind(tenant_id)
        .execute(conn)
        .await?;
    Ok(())
}

pub struct UnitRow {
    pub code: String,
    pub name_short: String,
    pub plural_forms: Vec<String>,
}

pub async fn units(conn: &mut PgConnection) -> AppResult<Vec<UnitRow>> {
    Ok(sqlx::query_as!(
        UnitRow,
        "SELECT code, name_short, plural_forms FROM units ORDER BY code"
    )
    .fetch_all(conn)
    .await?)
}

pub struct CategoryRow {
    pub id: Uuid,
    pub name: String,
    pub unit_code: String,
    pub size_scale_id: Option<Uuid>,
    pub marking_required: bool,
}

pub async fn categories(conn: &mut PgConnection) -> AppResult<Vec<CategoryRow>> {
    Ok(sqlx::query_as!(
        CategoryRow,
        r#"SELECT id, name, unit_code, size_scale_id, marking_required
           FROM categories WHERE archived_at IS NULL ORDER BY sort_order, name"#
    )
    .fetch_all(conn)
    .await?)
}

pub struct TypeRow {
    pub id: Uuid,
    pub category_id: Uuid,
    pub name: String,
    pub unit_code: Option<String>,
}

pub async fn product_types(conn: &mut PgConnection) -> AppResult<Vec<TypeRow>> {
    Ok(sqlx::query_as!(
        TypeRow,
        "SELECT id, category_id, name, unit_code FROM product_types WHERE archived_at IS NULL ORDER BY name"
    )
    .fetch_all(conn)
    .await?)
}

pub struct ScaleRow {
    pub id: Uuid,
    pub name: String,
    pub kind: String,
}

pub async fn size_scales(conn: &mut PgConnection) -> AppResult<Vec<ScaleRow>> {
    Ok(
        sqlx::query_as!(ScaleRow, "SELECT id, name, kind FROM size_scales ORDER BY name")
            .fetch_all(conn)
            .await?,
    )
}

pub struct SizeValueRow {
    pub id: Uuid,
    pub scale_id: Uuid,
    pub label: String,
}

pub async fn size_values(conn: &mut PgConnection) -> AppResult<Vec<SizeValueRow>> {
    Ok(sqlx::query_as!(
        SizeValueRow,
        "SELECT id, scale_id, label FROM size_values ORDER BY scale_id, sort_order"
    )
    .fetch_all(conn)
    .await?)
}

pub struct ReasonRow {
    pub id: Uuid,
    pub operation: String,
    pub name: String,
    pub is_system: bool,
}

pub async fn reasons(conn: &mut PgConnection) -> AppResult<Vec<ReasonRow>> {
    Ok(sqlx::query_as!(
        ReasonRow,
        "SELECT id, operation, name, is_system FROM reasons ORDER BY operation, use_count DESC, name"
    )
    .fetch_all(conn)
    .await?)
}

pub struct ExpenseCategoryRow {
    pub id: Uuid,
    pub name: String,
    pub pnl_group: String,
    pub is_system: bool,
}

pub async fn expense_categories(conn: &mut PgConnection) -> AppResult<Vec<ExpenseCategoryRow>> {
    Ok(sqlx::query_as!(
        ExpenseCategoryRow,
        "SELECT id, name, pnl_group, is_system FROM expense_categories WHERE archived_at IS NULL ORDER BY name"
    )
    .fetch_all(conn)
    .await?)
}
