import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { PhoneContext, type IconName } from "@retail/ui-kit";
import { CrumbsProvider } from "@desktop/app/crumbs";
import { ShiftScreen } from "@desktop/modules/money/ShiftScreen";
import { CustomerScreen } from "@desktop/modules/sales/CustomerScreen";
import { OrderScreen } from "@desktop/modules/sales/orders/OrderScreen";
import { PromoScreen } from "@desktop/modules/sales/promos/PromoScreen";
import { SettingsAccess } from "@desktop/modules/settings/tabs";
import { EmployeeScreen } from "@desktop/modules/staff/EmployeeScreen";
import { InventoryDoc } from "@desktop/modules/stock/inventory/InventoryDoc";
import { ProductCard } from "@desktop/modules/stock/products/ProductCard";
import { ReceiptDoc } from "@desktop/modules/stock/receipt/ReceiptDoc";
import { RevalueDoc } from "@desktop/modules/stock/revalue/RevalueDoc";
import { WriteoffDoc } from "@desktop/modules/stock/writeoff/WriteoffDoc";
import { tr } from "../i18n";
import { useEnv, type Env } from "./env";
import { phoneKit } from "./kit";

/** Чьё действие выполнить: ключ — раздел списка, как в `LISTS`. */
export type ActScreen = "stock/products" | "stock/receipts" | "stock/writeoffs" | "stock/revaluations" | "stock/inventory" | "sales/promos" | "sales/customers" | "sales/orders" | "money/cash" | "staff/employees";

/** Действие записи прямо из списка или карточки: окно, проверки и PIN-код — с её экрана из программы для компьютера. */
export const act = (env: Env, screen: ActScreen, id: string, icon: IconName, onDone?: () => void) =>
  env.show((close) => (
    <Act
      key={`${screen}/${id}/${icon}`}
      screen={screen}
      id={id}
      icon={icon}
      onDone={() => {
        close();
        onDone?.();
      }}
    />
  ));

const WINDOW = ".uk-scrim, .uk-sp-bg, .uk-cf-bg, .uk-sh-bg, .uk-pv-bg, .uk-rmk__scrim, .uk-print-area, .m-veil";
/** Действие без своего окна («Переоценить») уходит на другой экран; не ушло и окна нет — что-то не так. */
const WAIT_MS = 12_000;

function Act({ screen, id, icon, onDone }: { screen: ActScreen; id: string; icon: IconName; onDone: () => void }) {
  const env = useEnv();
  const box = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const { toast } = env;
  const act = useMemo(
    () => ({
      icon,
      started: false,
      onMissing: (why?: string) => {
        // Документ с другого устройства: сначала окно «Продолжить здесь» (`Elsewhere`).
        if (document.querySelector("[data-elsewhere]")) return;
        toast(why ?? tr("m.act_missing"));
        done.current();
      },
    }),
    [icon, toast],
  );
  const kit = useMemo(() => phoneKit(null, act), [act]);
  useEffect(() => {
    let from = Date.now();
    let seen = false;
    const shown = () => {
      if (!act.started || !document.querySelector(WINDOW)) return false;
      return (seen = true);
    };
    // Окно могли закрыть сразу, между двумя опросами.
    const watch = new MutationObserver(shown);
    watch.observe(document.body, { childList: true, subtree: true });
    const t = window.setInterval(() => {
      if (shown()) return;
      // «Продолжить здесь»: документ забран, начатое действие открывается заново.
      if (seen && !act.started) {
        seen = false;
        from = Date.now();
      }
      const wrong = box.current?.querySelector('[role="alert"]')?.textContent;
      if (!seen && !wrong && Date.now() - from < WAIT_MS) return;
      window.clearInterval(t);
      if (wrong) toast(wrong);
      else if (!seen) toast(tr("m.load_failed"));
      done.current();
    }, 150);
    const left = () => done.current();
    window.addEventListener("hashchange", left);
    return () => {
      window.clearInterval(t);
      watch.disconnect();
      window.removeEventListener("hashchange", left);
    };
  }, [act, toast]);
  return (
    <div ref={box} className="m-act">
      <CrumbsProvider set={() => undefined}>
        <SettingsAccess.Provider value={env.me.permissions}>
          <PhoneContext.Provider value={kit}>{screenOf(env, screen, id)}</PhoneContext.Provider>
        </SettingsAccess.Provider>
      </CrumbsProvider>
    </div>
  );
}

function screenOf({ session, me, onLock }: Env, screen: ActScreen, id: string): ReactNode {
  const env = { session, me, onLock };
  const own = { session, storeName: me.store_name, id, permissions: me.permissions, onLock };
  switch (screen) {
    case "stock/products":
      return <ProductCard env={env} id={id} />;
    case "stock/receipts":
      return <ReceiptDoc env={env} id={id} />;
    case "stock/writeoffs":
      return <WriteoffDoc env={env} id={id} />;
    case "stock/revaluations":
      return <RevalueDoc env={env} id={id} />;
    case "stock/inventory":
      return <InventoryDoc env={env} id={id} />;
    case "sales/promos":
      return <PromoScreen env={env} id={id} />;
    case "sales/customers":
      return <CustomerScreen {...own} />;
    case "sales/orders":
      return <OrderScreen {...own} />;
    case "money/cash":
      return <ShiftScreen session={session} storeName={me.store_name} id={id} checks={me.permissions.includes("sales.receipts.view")} onLock={onLock} />;
    case "staff/employees":
      return <EmployeeScreen session={session} me={me} id={id} onLock={onLock} />;
  }
}
