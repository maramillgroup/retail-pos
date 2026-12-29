import { useCallback, useContext, useEffect, useState } from "react";
import { Button, ErrorBanner, SettingOrder, SettingsGroup, SettingsPages } from "@retail/ui-kit";
import { api, type HomeBlock } from "../../api/client";
import { prefs } from "../../app/prefs";
import { tr } from "../../i18n";

/** Блоки «Главной» (ТЗ 5.3): код на сервере → подпись. */
export const HOME_BLOCKS: [string, string][] = [
  ["store_kpi", tr("settings.block_kpi")],
  ["profit", tr("settings.block_profit")],
  ["my_sales", tr("settings.block_my_sales")],
  ["attention", tr("kit.notifications")],
  ["revenue_chart", tr("settings.block_revenue")],
  ["now_in_store", tr("settings.block_now")],
  ["top_products", tr("settings.block_top")],
  ["recent_events", tr("settings.block_events")],
];
const TITLES = new Map(HOME_BLOCKS);

/**
 * «Внешний вид › Блоки на Главной» (ТЗ 2.13, ADR-0132): сотрудник сам выбирает блоки и их порядок, на всех своих устройствах
 * сразу. Какие блоки ему доступны — решает сервер по роли и правам.
 */
export function HomeBlocksCard({ session }: { session: string }) {
  // На телефоне уведомления — внизу экрана, блока на «Главной» нет.
  const phone = useContext(SettingsPages) !== null;
  const [blocks, setBlocks] = useState<HomeBlock[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    setFailed(false);
    prefs
      .saved()
      .then(() => api.homeBlocks(session))
      .then(setBlocks, () => setFailed(true));
  }, [session]);
  useEffect(load, [load]);

  const shown = (blocks ?? []).filter((b) => !(phone && b.code === "attention"));
  if (blocks && shown.length === 0) return null;
  const save = (next: HomeBlock[]) => {
    setBlocks(next);
    prefs.saveHomeBlocks({ order: next.map((b) => b.code), hidden: next.filter((b) => !b.on).map((b) => b.code) });
  };
  /** Блок встаёт на место соседнего по списку. */
  const move = (code: string, by: -1 | 1) => {
    const near = shown[shown.findIndex((b) => b.code === code) + by];
    const one = blocks?.find((b) => b.code === code);
    if (!blocks || !near || !one) return;
    const next = blocks.filter((b) => b !== one);
    next.splice(next.indexOf(near) + (by > 0 ? 1 : 0), 0, one);
    save(next);
  };
  return (
    <SettingsGroup
      title={tr("settings.home_blocks")}
      hint={tr("settings.only_for_you")}
      foot={
        blocks && prefs.homeBlocks() ? (
          <Button
            variant="secondary"
            data-no-dirty
            onClick={() => {
              prefs.saveHomeBlocks(null);
              load();
            }}
          >
            {tr("kit.reset_view")}
          </Button>
        ) : undefined
      }
    >
      {failed && <ErrorBanner message={tr("home.load_failed")} onRetry={load} />}
      <SettingOrder
        items={shown.map((b) => ({ key: b.code, title: TITLES.get(b.code) ?? b.code, on: b.on }))}
        onSwitch={(code) => blocks && save(blocks.map((b) => (b.code === code ? { ...b, on: !b.on } : b)))}
        onMove={move}
      />
    </SettingsGroup>
  );
}
