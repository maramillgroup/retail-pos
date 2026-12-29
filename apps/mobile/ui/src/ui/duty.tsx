import type { ReactNode } from "react";
import { tr } from "../i18n";
import { IconBtn, Sheet } from "./parts";

/** «На смене» на телефоне (ADR-0128): значок в шапке и лист снизу; правила и список — общие с компьютером. */
export const dutyIcon = (p: { count: number; onClick: () => void }) => <IconBtn icon="user" label={tr("kit.on_duty_named", { count: p.count })} badge={p.count} onClick={p.onClick} />;

export const dutySheet = (p: { title: string; onClose: () => void; children: ReactNode }) => (
  <Sheet title={p.title} onClose={p.onClose}>
    {p.children}
  </Sheet>
);
