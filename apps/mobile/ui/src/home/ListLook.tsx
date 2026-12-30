import { useState } from "react";
import type { Section } from "@desktop/api/generated/Section";
import { useEnv } from "../app/env";
import { photosOn, setPhotos, type PhotoList } from "../app/photos";
import { tabsOf } from "../app/sections";
import { tr } from "../i18n";
import { LISTS } from "../lists/defs";
import { allowedFields, fieldOn, resetFields, setField } from "../lists/fields";
import { Block, Btn, Line, Page, Switch } from "../ui/parts";

const SECTIONS: Section[] = ["stock", "sales", "partners", "money", "staff"];
/** «Фото товара» внутри документа, места и чека: у этих списков в строках фото нет, а у их товаров — есть. */
const INSIDE: Record<string, PhotoList> = { "stock/products": "products", "stock/receipts": "receipts", "stock/writeoffs": "writeoffs", "stock/revaluations": "revaluations", "stock/places": "place", "sales/checks": "check" };

/** «Вид списков»: какие сведения стоят в строке каждого списка — те же, что столбцы таблиц на компьютере (ADR-0127). */
export function ListLook({ onClose }: { onClose: () => void }) {
  const env = useEnv();
  const [open, setOpen] = useState<string | null>(null);
  const [, redraw] = useState(0);
  const lists = SECTIONS.filter((s) => env.me.menu.some((m) => m.section === s)).flatMap((s) => tabsOf(env.me, s).flatMap((t) => (LISTS[`${s}/${t.key}`]?.fields ? [{ id: `${s}/${t.key}`, label: t.key === "history" ? tr("history.title", { part: env.me.menu.find((m) => m.section === s)?.title ?? "" }) : t.label }] : [])));
  const list = lists.find((l) => l.id === open);
  const def = list && LISTS[list.id];
  const change = (run: () => void) => {
    run();
    redraw((n) => n + 1);
  };
  if (list && def) {
    const photo = INSIDE[list.id];
    return (
      <Page key={list.id} title={list.label} sub={tr("m.list_fields")} onBack={() => setOpen(null)}>
        <Block label={list.label}>
          {photo && <Switch label={tr("m.goods_photo")} sub={photo === "products" ? undefined : tr("m.photo_inside")} on={photosOn(photo)} onChange={(on) => change(() => setPhotos(photo, on))} />}
          {allowedFields(def, env).map((f) => (
            <Switch key={f.key} label={f.label} on={fieldOn(def.key, f)} onChange={(on) => change(() => setField(def.key, f.key, on))} />
          ))}
        </Block>
        <Block>
          <Btn
            onClick={() =>
              change(() => {
                resetFields(def.key);
                if (photo) setPhotos(photo, true);
              })
            }
          >
            {tr("m.look_reset")}
          </Btn>
        </Block>
      </Page>
    );
  }
  return (
    <Page key="all" title={tr("m.list_fields")} onBack={onClose}>
      <Block label={tr("m.list_fields")}>
        {lists.map((l) => (
          <Line key={l.id} title={l.label} onClick={() => setOpen(l.id)} />
        ))}
      </Block>
    </Page>
  );
}
