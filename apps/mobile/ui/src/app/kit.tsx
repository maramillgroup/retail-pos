import type { ReactNode } from "react";
import type { PhoneKit } from "@retail/ui-kit";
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

const Goods: PhoneKit["Goods"] = ({ rows }) => (
  <div className="m-rows" data-wrap>
    {rows.map((r) => (
      <Swipe key={r.key} label={[r.title, r.sub, r.value, r.tag].filter(Boolean).join(", ")} selected={r.picked} onTap={r.off ? undefined : r.onClick}>
        <RowBody select={r.picked} both row={{ title: r.title, sub: r.sub, value: r.value, photo: r.photo, tag: r.tag ? { text: r.tag, tone: "mute" } : undefined }} />
      </Swipe>
    ))}
  </div>
);

/** Детали экранов компьютера в телефонном виде: значки — в шапке телефона, фильтры — отдельной страницей, меню — листом снизу, действия — внизу экрана. */
export const phoneKit = (slot: HTMLElement | null, act?: PhoneKit["act"], scan?: () => void, sub?: PhoneKit["sub"]): PhoneKit => ({ slot, Tool: IconBtn, Sheet: Panel, Filters: FiltersPage, Choice: FilterChoice, Groups: FilterGroups, Period: FilterPeriod, Menu, Bar, act, scan, sub, Goods });
