use contracts::catalog::{
    CategoryView, ExpenseCategoryView, ProductTypeView, ReasonView, References, SizeScaleView, SizeValueView, UnitView,
};
use platform::{AppResult, Ctx, Db};

use crate::repo::references as r;

pub async fn load(db: &Db, ctx: &Ctx) -> AppResult<References> {
    let mut tx = db.tenant_tx(ctx.tenant_id).await?;
    let units = r::units(&mut tx).await?;
    let categories = r::categories(&mut tx).await?;
    let types = r::product_types(&mut tx).await?;
    let scales = r::size_scales(&mut tx).await?;
    let values = r::size_values(&mut tx).await?;
    let reasons = r::reasons(&mut tx).await?;
    let expense = r::expense_categories(&mut tx).await?;
    tx.commit().await?;

    Ok(References {
        units: units
            .into_iter()
            .map(|u| UnitView {
                code: u.code,
                name_short: u.name_short,
                plural_forms: u.plural_forms,
            })
            .collect(),
        categories: categories
            .into_iter()
            .map(|c| CategoryView {
                types: types
                    .iter()
                    .filter(|t| t.category_id == c.id)
                    .map(|t| ProductTypeView {
                        id: t.id,
                        name: t.name.clone(),
                        unit_code: t.unit_code.clone(),
                    })
                    .collect(),
                id: c.id,
                name: c.name,
                unit_code: c.unit_code,
                size_scale_id: c.size_scale_id,
                marking_required: c.marking_required,
            })
            .collect(),
        size_scales: scales
            .into_iter()
            .map(|s| SizeScaleView {
                values: values
                    .iter()
                    .filter(|v| v.scale_id == s.id)
                    .map(|v| SizeValueView {
                        id: v.id,
                        label: v.label.clone(),
                    })
                    .collect(),
                id: s.id,
                name: s.name,
                kind: s.kind,
            })
            .collect(),
        reasons: reasons
            .into_iter()
            .map(|x| ReasonView {
                id: x.id,
                operation: x.operation,
                name: x.name,
                is_system: x.is_system,
            })
            .collect(),
        expense_categories: expense
            .into_iter()
            .map(|e| ExpenseCategoryView {
                id: e.id,
                name: e.name,
                pnl_group: e.pnl_group,
                is_system: e.is_system,
            })
            .collect(),
    })
}
