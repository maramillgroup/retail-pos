import { useEffect, useState, type ReactNode } from "react";
import { Button, Checkbox, PickList, Segmented, SettingsCard, SettingsFoot, SettingsNote, SettingsRow, Skeleton, type SystemPrinter } from "@retail/ui-kit";
import { api, type PrintSettings } from "../../api/client";
import { prefs } from "../../app/prefs";
import { tr } from "../../i18n";
import { LABEL_FIELDS, LABEL_KINDS, LABEL_PAPERS, PLACE_KINDS, REQUIRED_FIELD, fieldsOf, fitsKind, kindOf, paperTitle, type LabelField, type LabelKindKey, type LabelPaperKey } from "../stock/labels/kinds";

const kindTitle = (k: { title: string; w: number; h: number }) => `${k.title} · ${tr("labels.w_h_mm", { w: k.w, h: k.h })}`;

/** Список принтеров компьютера для выбора: в браузере списка нет — остаётся «Не выбран». */
export function printerOptions(printers: SystemPrinter[] | null | undefined): [string, string][] {
  return [["", tr("common.not_selected")], ...(printers ?? []).map((p): [string, string] => [p.name, p.isDefault ? tr("settings.default_suffix", { p: p.name }) : p.name])];
}

/** Принтер этикеток этого компьютера и бумага в нём: размер этикетки задаёт бумага (ADR-0049). */
export function LabelPrinterCard({ printers }: { printers: SystemPrinter[] | null | undefined }) {
  const [printer, setPrinter] = useState(() => prefs.labelPrinter() ?? "");
  const [paper, setPaper] = useState<LabelPaperKey>(() => prefs.labelPaper());
  return (
    <SettingsCard title={tr("settings.label_printer")}>
      <SettingsNote>{tr("settings.label_printer_hint")}</SettingsNote>
      <SettingsRow label={tr("common.printer")} hint={printers === null ? tr("settings.printer_list_in_app") : undefined}>
        <PickList
          label={tr("settings.label_printer")}
          value={printer}
          placeholder={printers === undefined ? tr("settings.loading_dots") : tr("common.not_selected")}
          options={printerOptions(printers)}
          onChange={(v) => {
            setPrinter(v);
            prefs.saveLabelPrinter(v);
          }}
        />
      </SettingsRow>
      <SettingsRow label={tr("settings.label_paper")}>
        <PickList
          label={tr("settings.label_paper")}
          value={paper}
          options={LABEL_PAPERS.map((p): [string, string] => [p, paperTitle(p)])}
          onChange={(v) => {
            const p = v as LabelPaperKey;
            setPaper(p);
            prefs.saveLabelPaper(p);
          }}
        />
      </SettingsRow>
    </SettingsCard>
  );
}

/** Низ карточки: ошибка, «Сохранено» и «Сохранить» — только с правом «Компания». */
function SaveFoot({ canEdit, changed, onSave }: { canEdit: boolean; changed: boolean; onSave: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canEdit) return null;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave();
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("common.save_failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {error && <span className="uk-sp__err" role="alert">{error}</span>}
      <SettingsFoot>
        {done && !changed && <span aria-live="polite">{tr("settings.saved")}</span>}
        <Button variant="primary" disabled={!changed || busy} onClick={() => void save()}>
          {tr("kit.save")}
        </Button>
      </SettingsFoot>
    </>
  );
}

const Checks = ({ children }: { children: ReactNode }) => <span className="uk-set-units">{children}</span>;

/** Флажок с подписью справа. */
function Check(p: { label: string; checked: boolean; disabled?: boolean; onChange: () => void }) {
  return (
    <label className="uk-set-chk">
      <Checkbox {...p} />
      {p.label}
    </label>
  );
}

type Fields = Partial<Record<string, string[]>>;

/**
 * «Этикетки и метки» и «Документы на А4» (макет «Настройки › Печать», ADR-0049): общие для магазина, меняет право
 * «Компания». Каждая карточка сохраняет только своё.
 */
export function PrintCards({ session, canEdit }: { session: string; canEdit: boolean }) {
  const [saved, setSaved] = useState<PrintSettings | null>(null);
  const [fields, setFields] = useState<Fields>({});
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([api.printSettings(session), api.labelFields(session)])
      .then(([s, l]) => {
        setFields(Object.fromEntries(l.map((x) => [x.kind, x.fields])));
        setSaved(s);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : tr("settings.print_load_failed")));
  }, [session]);
  if (!saved)
    return (
      <SettingsCard title={tr("settings.labels_and_marks")}>{error ? <span className="uk-sp__err" role="alert">{error}</span> : <Skeleton />}</SettingsCard>
    );
  const save = async (patch: Partial<PrintSettings>) => setSaved(await api.savePrintSettings(session, { ...saved, ...patch }));
  const saveFields = async (kind: string, list: string[]) => {
    const all = await api.saveLabelFields(session, { kind, fields: list });
    setFields(Object.fromEntries(all.map((x) => [x.kind, x.fields])));
  };
  return (
    <>
      <LabelsCard saved={saved} fields={fields} canEdit={canEdit} onSave={save} onSaveFields={saveFields} />
      <DocsCard saved={saved} canEdit={canEdit} onSave={save} />
    </>
  );
}

function LabelsCard({
  saved,
  fields,
  canEdit,
  onSave,
  onSaveFields,
}: {
  saved: PrintSettings;
  fields: Fields;
  canEdit: boolean;
  onSave: (patch: Partial<PrintSettings>) => Promise<void>;
  onSaveFields: (kind: string, fields: string[]) => Promise<void>;
}) {
  const [patch, setPatch] = useState<Partial<PrintSettings>>({});
  const [own, setOwn] = useState<Fields>({});
  const [kindKey, setKind] = useState(saved.label_kind as LabelKindKey);
  const s = { ...saved, ...patch };
  const kind = kindOf(kindKey);
  // «Название магазина» для всех видов — отдельная галочка; здесь только поля самого вида.
  const list = fieldsOf(kind, { ...fields, ...own }, false);
  const edit = (p: Partial<PrintSettings>) => setPatch({ ...patch, ...p });
  const toggle = (f: LabelField) => setOwn({ ...own, [kind.key]: list.includes(f) ? list.filter((x) => x !== f) : [...list, f] });
  const changed = JSON.stringify(s) !== JSON.stringify(saved) || Object.entries(own).some(([k, v]) => !same(v ?? [], fieldsOf(kindOf(k as LabelKindKey), fields, false)));
  const save = async () => {
    await onSave(patch);
    setPatch({});
    for (const [k, v] of Object.entries(own)) await onSaveFields(k, v ?? []);
    setOwn({});
  };
  return (
    <SettingsCard title={tr("settings.labels_and_marks")}>
      <SettingsNote>{tr("settings.labels_and_marks_hint")}</SettingsNote>
      <SettingsRow label={tr("settings.default_kind")}>
        <PickList label={tr("settings.default_kind")} disabled={!canEdit} value={s.label_kind} options={LABEL_KINDS.map((k): [string, string] => [k.key, kindTitle(k)])} onChange={(v) => edit({ label_kind: v })} />
      </SettingsRow>
      <SettingsRow label={tr("settings.after_receipt")}>
        <Segmented
          label={tr("settings.after_receipt")}
          disabled={!canEdit}
          value={s.after_receipt}
          options={[
            ["ask", tr("settings.ask")],
            ["print", tr("settings.print_at_once")],
            ["skip", tr("settings.do_not_print")],
          ]}
          onChange={(v) => edit({ after_receipt: v })}
        />
      </SettingsRow>
      <SettingsRow label={tr("settings.label_price")} hint={tr("settings.label_price_hint")}>
        <Segmented
          label={tr("settings.label_price")}
          disabled={!canEdit}
          value={s.label_price}
          options={[
            ["sale", tr("settings.price_with_promo")],
            ["normal", tr("settings.price_normal")],
          ]}
          onChange={(v) => edit({ label_price: v })}
        />
      </SettingsRow>
      <SettingsRow label={tr("common.store_name")}>
        <Check label={tr("settings.label_shop")} disabled={!canEdit} checked={s.label_shop} onChange={() => edit({ label_shop: !s.label_shop })} />
      </SettingsRow>
      <SettingsRow label={tr("settings.label_fields")} hint={tr("settings.label_fields_hint")}>
        <PickList label={tr("settings.fields_for_kind")} value={kind.key} options={LABEL_KINDS.map((k): [string, string] => [k.key, tr("settings.for_kind", { kind: kindTitle(k) })])} onChange={(v) => setKind(v as LabelKindKey)} />
        <Checks>
          {LABEL_FIELDS.filter(([f]) => f !== "shop" || !s.label_shop).map(([f, title]) => (
            <Check key={f} label={title} checked={list.includes(f)} disabled={!canEdit || f === REQUIRED_FIELD || !fitsKind(kind, f)} onChange={() => toggle(f)} />
          ))}
        </Checks>
      </SettingsRow>
      <SettingsRow label={tr("settings.default_mark")}>
        <PickList label={tr("settings.default_mark")} disabled={!canEdit} value={s.place_kind} options={PLACE_KINDS.map((k): [string, string] => [k.key, kindTitle(k)])} onChange={(v) => edit({ place_kind: v })} />
      </SettingsRow>
      <SettingsRow label={tr("settings.mark_fields")} hint={tr("settings.mark_fields_hint")}>
        <Checks>
          <Check label={tr("settings.place_code")} checked disabled onChange={() => undefined} />
          <Check label={tr("settings.place_desc")} disabled={!canEdit} checked={s.place_desc} onChange={() => edit({ place_desc: !s.place_desc })} />
          <Check label={tr("kit.barcode")} disabled={!canEdit} checked={s.place_barcode} onChange={() => edit({ place_barcode: !s.place_barcode })} />
        </Checks>
      </SettingsRow>
      <SaveFoot canEdit={canEdit} changed={changed} onSave={save} />
    </SettingsCard>
  );
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Документы с несколькими печатными формами: первая в списке — по умолчанию. */
const DOC_FORMS: { doc: string; title: string; forms: [string, string][] }[] = [
  {
    doc: "receipt",
    title: tr("common.receipt"),
    forms: [
      ["form", tr("common.receipt")],
      ["order", tr("print.receipt_order")],
    ],
  },
  {
    doc: "inventory",
    title: tr("settings.inventory"),
    forms: [
      ["report", tr("inventory.report")],
      ["sheet", tr("inventory.sheet")],
      ["act", tr("inventory.act")],
      ["inv18", tr("inventory.inv18")],
    ],
  },
  {
    doc: "shift",
    title: tr("settings.shift"),
    forms: [
      ["z", tr("money.z_report")],
      ["cash", tr("money.cash_for_shift")],
    ],
  },
];

function DocsCard({ saved, canEdit, onSave }: { saved: PrintSettings; canEdit: boolean; onSave: (patch: Partial<PrintSettings>) => Promise<void> }) {
  const [patch, setPatch] = useState<Partial<PrintSettings>>({});
  const s = { ...saved, ...patch };
  const edit = (p: Partial<PrintSettings>) => setPatch({ ...patch, ...p });
  const save = async () => {
    await onSave(patch);
    setPatch({});
  };
  return (
    <SettingsCard title={tr("settings.a4_docs")}>
      <SettingsNote>{tr("settings.a4_docs_hint")}</SettingsNote>
      <SettingsRow label={tr("settings.doc_header")}>
        <Check label={tr("settings.doc_logo")} disabled={!canEdit} checked={s.logo} onChange={() => edit({ logo: !s.logo })} />
      </SettingsRow>
      <SettingsRow label={tr("settings.doc_signatures")} hint={tr("settings.doc_signatures_hint")}>
        <Check label={tr("settings.doc_signature_lines")} disabled={!canEdit} checked={s.signatures} onChange={() => edit({ signatures: !s.signatures })} />
      </SettingsRow>
      <SettingsRow label={tr("settings.margins")} hint={tr("settings.margins_hint")}>
        <Segmented
          label={tr("settings.margins")}
          disabled={!canEdit}
          value={s.margins}
          options={[
            ["normal", tr("settings.margins_normal")],
            ["narrow", tr("settings.margins_narrow")],
            ["binding", tr("settings.margins_binding")],
          ]}
          onChange={(v) => edit({ margins: v })}
        />
      </SettingsRow>
      <SettingsNote>{tr("settings.default_forms_hint")}</SettingsNote>
      {DOC_FORMS.map(({ doc, title, forms }) => (
        <SettingsRow key={doc} label={title}>
          <PickList
            label={tr("settings.default_form_of", { doc: title })}
            disabled={!canEdit}
            value={s.a4_forms[doc] ?? forms[0][0]}
            options={forms}
            onChange={(v) => edit({ a4_forms: { ...s.a4_forms, [doc]: v } })}
          />
        </SettingsRow>
      ))}
      <SaveFoot canEdit={canEdit} changed={JSON.stringify(s) !== JSON.stringify(saved)} onSave={save} />
    </SettingsCard>
  );
}
