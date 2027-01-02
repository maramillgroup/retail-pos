import { useEffect, useMemo, useState, type ReactNode } from "react";
import { PhoneContext, setPageHost, usePageForm } from "@retail/ui-kit";
import { api, type EmployeeList, type ExpenseDue, type ExpenseList, type ZoneView } from "@desktop/api/client";
import { SettingsAccess } from "@desktop/modules/settings/tabs";
import { ExpensePanel } from "@desktop/modules/money/ExpensePanel";
import { InviteDialog } from "@desktop/modules/sales/SignupInvite";
import { OrderPanel } from "@desktop/modules/sales/orders/OrderPanel";
import { PromoPanel } from "@desktop/modules/sales/promos/PromoPanel";
import { EmployeePanel } from "@desktop/modules/staff/EmployeePanel";
import { TempPin } from "@desktop/modules/staff/TempPin";
import { NewInventory } from "@desktop/modules/stock/inventory/NewInventory";
import { PlacePanel, RackPanel } from "@desktop/modules/stock/places/PlacePanels";
import { SupplierPanel } from "@desktop/modules/stock/suppliers/SupplierPanel";
import { tr } from "../i18n";
import { useScanTool } from "../scan/ScanTool";
import { Failed, Header, IconBtn, Loading } from "../ui/parts";
import { useEnv, useLoad } from "./env";
import { phoneKit } from "./kit";
import { goBack } from "./nav";

export const dueKey = (d: Pick<ExpenseDue, "plan_id" | "month">) => `${d.plan_id}:${d.month}`;

const FORMS = ["stock/inventory:1", "partners/suppliers:1", "stock/places:1", "stock/places:place", "stock/places:rack", "sales/promos:1", "sales/orders:1", "partners/customers:1", "money/expenses:1", "staff/employees:1"];
/** Есть ли у телефона форма по этому адресу; нет — ссылка открывает список. */
export const hasForm = (what: string) => FORMS.includes(what);

/** «+» в списке: форма новой записи — та же, что в программе для компьютера, со всеми полями и проверками. */
export function NewForm({ what, parent, title, query }: { what: string; parent: string; title: string; query: URLSearchParams }) {
  const page = usePageForm();
  const close = () => goBack(parent);
  const scan = useScanTool(page?.title ?? title);
  const { toast } = useEnv();
  const unsaved = what === "sales/orders:1" ? tr("m.share_order_first") : what === "sales/promos:1" ? tr("m.share_promo_first") : what === "money/expenses:1" ? tr("m.share_expense_first") : null;
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const kit = useMemo(() => phoneKit(slot, undefined, scan.open), [slot, scan.open]);
  return (
    <>
      <Header title={page?.title ?? title} sub={page?.sub} onBack={page ? page.exit : close}>
        <div ref={setSlot} className="m-head__slot" />
        {page?.find && <IconBtn icon="search" label={page.find.label} onClick={page.find.onClick} />}
        {!page && scan.button}
        {unsaved && (page?.title ?? title) === title && <IconBtn icon="share" label={tr("kit.share")} onClick={() => toast(unsaved)} />}
      </Header>
      <div ref={setPageHost} className="m-desk uk-frame__main" data-covered={page ? "" : undefined}>
        <PhoneContext.Provider value={kit}>
          <Form what={what} close={close} query={query} />
        </PhoneContext.Provider>
      </div>
      {scan.view}
    </>
  );
}

function Form({ what, close, query }: { what: string; close: () => void; query: URLSearchParams }): ReactNode {
  const { session, me, onLock, toast } = useEnv();
  const env = { session, me, onLock };
  const saved = (text: string) => () => {
    toast(text);
    close();
  };
  const open = (href: string) => window.location.replace(href);
  switch (what) {
    case "stock/inventory:1":
      return <NewInventory env={env} onClose={close} />;
    case "partners/suppliers:1":
      return <SupplierPanel session={session} supplier={null} canEdit onSaved={saved(tr("m.supplier_added"))} onClose={close} />;
    case "stock/places:1":
    case "stock/places:place":
    case "stock/places:rack":
      return <PlaceForm rack={what.endsWith("rack")} close={close} saved={saved(tr(what.endsWith("rack") ? "m.rack_added" : "m.place_added"))} />;
    case "sales/promos:1":
      return <PromoPanel env={env} promo={null} onClose={close} onSaved={(p) => open(`#/sales/promos/${p.promo.id}`)} />;
    case "sales/orders:1":
      return <OrderPanel session={session} view={null} onLock={onLock} onSaved={(v) => open(`#/sales/orders/${v.order.id}`)} onClose={close} />;
    case "partners/customers:1":
      return (
        <SettingsAccess.Provider value={me.permissions}>
          <InviteDialog session={session} storeName={me.store_name} by="qr" canSettings={me.permissions.includes("settings.company")} onClose={close} />
        </SettingsAccess.Provider>
      );
    case "money/expenses:1":
      return <ExpenseForm due={query.get("due")} close={close} saved={saved(tr("m.expense_added"))} />;
    case "staff/employees:1":
      return <EmployeeForm close={close} />;
    default:
      return null;
  }
}

function PlaceForm({ rack, close, saved }: { rack: boolean; close: () => void; saved: () => void }) {
  const { session, me } = useEnv();
  const { data: zones, error, reload } = useLoad<ZoneView[]>("zones", () => api.locations(session));
  if (!zones) return error ? <Failed text={error} onRetry={reload} /> : <Loading />;
  return rack ? <RackPanel session={session} zones={zones} onSaved={saved} onClose={close} /> : <PlacePanel session={session} permissions={me.permissions} zones={zones} row={null} onPrint={() => undefined} onSaved={saved} onClose={close} />;
}

/** `due` — из напоминания о ежемесячном расходе: «план:месяц», статья и сумма уже заполнены. */
function ExpenseForm({ due, close, saved }: { due: string | null; close: () => void; saved: () => void }) {
  const { session, onLock } = useEnv();
  const { data, error, reload } = useLoad<ExpenseList>("expenses", () => api.expenses(session));
  const [categories, setCategories] = useState<ExpenseList["categories"] | null>(null);
  useEffect(() => {
    if (data) setCategories((c) => c ?? data.categories);
  }, [data]);
  if (!data || !categories) return error ? <Failed text={error} onRetry={reload} /> : <Loading />;
  return <ExpensePanel session={session} id={null} due={data.due.find((d) => dueKey(d) === due) ?? null} categories={categories} onCategories={setCategories} onLock={onLock} onClose={close} onSaved={saved} />;
}

function EmployeeForm({ close }: { close: () => void }) {
  const { session, me } = useEnv();
  const { data, error, reload } = useLoad<EmployeeList>("employees", () => api.employees(session));
  const [made, setMade] = useState<string | null>(null);
  if (!data) return error ? <Failed text={error} onRetry={reload} /> : <Loading />;
  if (made) return <TempPin pin={made} onDone={close} />;
  return <EmployeePanel session={session} me={me} view={null} roles={data.roles} onCreated={(m) => setMade(m.temporary_pin)} onClose={close} />;
}
