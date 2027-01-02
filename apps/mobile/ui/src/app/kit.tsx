import type { ReactNode } from "react";
import { Icon, type PhoneGoods, type PhoneKit } from "@retail/ui-kit";
import { tr } from "../i18n";
import { Bar } from "../ui/Bar";
import { FilterChoice, FilterGroups, FilterPeriod, FiltersPage } from "../ui/Filters";
import { RowBody, Swipe } from "../ui/Row";
import { ActionSheet, IconBtn, Sheet } from "../ui/parts";

const Panel = ({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) => (
  <Sheet title={title} hold onClose={onClose}>
    <div className="m-panel">{children}</div>
  </Sheet>
);

const Menu: PhoneKit["Menu"] = ({ title, items, onClose }) => (
  <ActionSheet
    title={title}
    actions={items.filter((i) => !i.disabled).map((i) => ({ key: i.label, label: i.label, icon: i.icon, danger: i.danger, run: () => (i.href ? (window.location.hash = i.href.replace(/^.*#/, "")) : i.onClick?.()) }))}
    onClose={onClose}
  />
);

const Goods: PhoneKit["Goods"] = ({ rows, label }) => (
  <div className="m-rows" data-wrap role={label ? "group" : undefined} aria-label={label}>
    {rows.map(({ key, ...r }) => (
      <GoodsRow key={key} {...r} />
    ))}
  </div>
);

/** Строка товара: одна в документах, выборе товара, местах инвентаризации (ADR-0149). */
export function GoodsRow(r: Omit<PhoneGoods, "key">) {
  const label = [r.title, r.sub, r.value, r.tag].filter(Boolean).join(", ");
  const idle = r.picked !== undefined && !r.onCheck;
  const row = (
    <Swipe label={label} selected={r.picked} left={idle ? [] : r.left} right={idle ? [] : r.right} onHold={idle ? undefined : r.onHold} onTap={r.off ? undefined : r.onClick}>
      <RowBody select={r.onCheck ? undefined : r.picked} both row={{ title: r.title, sub: r.sub, value: r.value, photo: r.icon ? undefined : r.photo, icon: r.icon, tag: r.tag ? { text: r.tag, tone: r.tone ?? "mute" } : undefined }} />
      {r.control}
    </Swipe>
  );
  if (!r.onCheck) return r.fresh ? <div data-fresh="">{row}</div> : row;
  return (
    <div className="m-ckrow" data-on={r.picked || undefined} data-fresh={r.fresh || undefined}>
      <button type="button" className="m-ck" aria-label={tr("m.pick_named", { name: r.title })} aria-pressed={Boolean(r.picked)} disabled={r.off} onClick={r.onCheck}>
        <span className="m-check" data-on={r.picked || undefined}>
          {r.picked && <Icon name="readAll" size={16} />}
        </span>
      </button>
      {row}
    </div>
  );
}

/** Детали экранов компьютера в телефонном виде: значки — в шапке телефона, фильтры — отдельной страницей, меню — листом снизу, действия — внизу экрана. */
export const phoneKit = (slot: HTMLElement | null, act?: PhoneKit["act"], scan?: () => void, sub?: PhoneKit["sub"]): PhoneKit => ({ slot, Tool: IconBtn, Sheet: Panel, Filters: FiltersPage, Choice: FilterChoice, Groups: FilterGroups, Period: FilterPeriod, Menu, Bar, act, scan, sub, Goods });
