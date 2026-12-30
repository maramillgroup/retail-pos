import { useCallback, useContext, useEffect, useState } from "react";
import {
  Button,
  CheckReceipt,
  ErrorBanner,
  listPrinters,
  SectionTabs,
  SettingChips,
  SettingField,
  SettingHint,
  SettingLine,
  SettingPick,
  SettingsColumns,
  SettingsGroup,
  SettingsPages,
  SettingsScreen,
  SettingSwitch,
  Skeleton,
  type SettingOption,
  type SystemPrinter,
} from "@retail/ui-kit";
import { api, type LabelItem, type PrintSettings, type ReceiptSettings } from "../../api/client";
import { prefs, type AfterPay } from "../../app/prefs";
import { PrintArea } from "../../app/PrintArea";
import { tr } from "../../i18n";
import { sizeOf, useReceiptLook } from "../pos/receiptLook";
import { printReceipt } from "../pos/receiptPrint";
import { LabelView } from "../stock/labels/LabelView";
import { fieldsOf, fitsKind, fitsPaper, kindOf, LABEL_FIELDS, LABEL_KINDS, LABEL_PAPERS, LABEL_SHIFTS, PLACE_KINDS, onlyBarcode, paperTitle, priceMode, printedOn, REQUIRED_FIELD, shiftTitle, type LabelKindKey, type LabelPaperKey, type LabelShift } from "../stock/labels/kinds";
import { capital } from "./Roles";
import { note } from "./saveNote";
import { printParts, SettingsTabs, type PrintPart } from "./tabs";
import { changed, useSetting } from "./useSetting";

const kindTitle = (k: { title: string; w: number; h: number }) => `${k.title}, ${tr("labels.w_h_mm", { w: k.w, h: k.h })}`;
const KINDS = LABEL_KINDS.map((k): SettingOption => [k.key, kindTitle(k)]);
const MARKS = PLACE_KINDS.map((k): SettingOption => [k.key, kindTitle(k)]);
const PAPERS = LABEL_PAPERS.map((p): SettingOption => [p, capital(paperTitle(p))]);

const SHIFTS = LABEL_SHIFTS.map((v): SettingOption => [String(v), shiftTitle(v)]);
const isSheet = (p: LabelPaperKey) => p.startsWith("a4");

const TAPES: SettingOption[] = [
  ["80", tr("settings.mm_80")],
  ["58", tr("settings.mm_58")],
];
const AFTER_PAY: SettingOption[] = [
  ["print", tr("common.do_print")],
  ["none", tr("settings.do_not_print")],
  ["ask", tr("settings.ask")],
];
const SIZES: SettingOption[] = [
  ["s", tr("settings.size_small")],
  ["m", tr("settings.size_normal")],
  ["l", tr("settings.size_large")],
];
const AFTER_RECEIPT: SettingOption[] = [
  ["ask", tr("settings.ask")],
  ["print", tr("settings.print_at_once")],
  ["skip", tr("settings.do_not_print")],
];
const LABEL_PRICE: SettingOption[] = [
  ["sale", tr("settings.price_with_promo")],
  ["normal", tr("settings.price_normal")],
];
const MARGINS: SettingOption[] = [
  ["normal", tr("settings.margins_normal")],
  ["narrow", tr("settings.margins_narrow")],
  ["binding", tr("settings.margins_binding")],
];

/** Документы с несколькими печатными формами: первая в списке — по умолчанию. */
const DOC_FORMS: { doc: string; title: string; forms: SettingOption[] }[] = [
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

/** Товар на образце этикетки. */
const SAMPLE_LABEL: LabelItem & { promo_price: number } = {
  sku_id: "",
  product_id: "",
  name: tr("settings.sample_label_name"),
  article: "D-101",
  factory_article: "TM-4471",
  color: tr("settings.sample_label_color"),
  season: "demi",
  material: tr("settings.sample_label_material"),
  brand: "Vera Moda",
  size_label: "38",
  sizes: ["36", "37", "38", "39"].map((label) => ({ label, in_stock: true })),
  barcode: "4870001234560",
  location_code: "A-01-02",
  price: 2_400_000,
  old_price: null,
  promo_price: 1_990_000,
  qty: 1,
};

type Printers = SystemPrinter[] | null | undefined;

/** Настройка этого компьютера: хранится в нём, сохранить её всегда удаётся. */
const local = (act: () => void) => {
  act();
  note(tr("settings.saved"));
  return Promise.resolve(null);
};

/** Принтер из списка компьютера; в браузере списка нет — остаётся «Не выбран». */
function PrinterPick({ name, value, printers, hint, onSave, children }: { name: string; value: string; printers: Printers; hint: string; onSave: (v: string) => void; children?: React.ReactNode }) {
  const options: SettingOption[] = [["", tr("settings.printer_none")], ...(printers ?? []).map((p): SettingOption => [p.name, p.isDefault ? tr("settings.default_suffix", { p: p.name }) : p.name])];
  return (
    <SettingPick name={name} value={value} options={options} summary={value || (printers === undefined ? tr("settings.loading_dots") : tr("settings.printer_none"))} hint={printers === null ? tr("settings.printer_list_in_app") : hint} onSave={(v) => local(() => onSave(v))}>
      {children}
    </SettingPick>
  );
}

/** «Чековый принтер»: принтер, лента и что делать после оплаты — на этом компьютере (ADR-0038 п. 7). */
function CheckPrinter({ printers, tape, onTape }: { printers: Printers; tape: 80 | 58; onTape: (t: 80 | 58) => void }) {
  const [printer, setPrinter] = useState(() => prefs.receiptPrinter() ?? "");
  const [after, setAfter] = useState<AfterPay>(() => prefs.afterPay());
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const tryPrint = async () => {
    setTest(null);
    const err = await printReceipt(() => undefined);
    setTest(err ? { ok: false, text: err } : { ok: true, text: tr("settings.test_check_sent") });
  };
  return (
    <SettingsGroup title={tr("settings.check_printer")} hint={tr("settings.only_this_computer")}>
      <PrinterPick
        name={tr("common.printer")}
        value={printer}
        printers={printers}
        hint={tr("settings.check_printer_hint")}
        onSave={(v) => {
          setPrinter(v);
          prefs.saveReceiptPrinter(v || null);
          setTest(null);
        }}
      />
      <SettingPick
        name={tr("settings.tape")}
        value={String(tape)}
        options={TAPES}
        onSave={(v) =>
          local(() => {
            const mm = v === "58" ? 58 : 80;
            onTape(mm);
            prefs.saveReceiptTape(mm);
          })
        }
      />
      <SettingPick
        name={tr("settings.after_payment")}
        value={after}
        options={AFTER_PAY}
        hint={tr("settings.after_payment_hint")}
        onSave={(v) =>
          local(() => {
            setAfter(v as AfterPay);
            prefs.saveAfterPay(v as AfterPay);
          })
        }
      />
      <SettingLine name={tr("settings.test_print")} summary={tr("settings.test_print_text")}>
        <span className="uk-set-acts">
          <Button variant="secondary" onClick={() => void tryPrint()}>
            {tr("settings.print_test_check")}
          </Button>
        </span>
        {test && (
          <p role={test.ok ? "status" : "alert"} className={test.ok ? "uk-set-hint" : "uk-set-err"}>
            {test.text}
          </p>
        )}
      </SettingLine>
      <PrintArea className="uk-print-area--receipt">
        <CheckReceipt tape={tape} store={tr("settings.test_print")} title={tr("settings.test_check")} meta={[new Date().toLocaleString("ru-RU")]} lines={[]} totals={[[tr("kit.total"), "0 ₸"]]} footer={tr("settings.printer_works")} />
      </PrintArea>
    </SettingsGroup>
  );
}

/** «Чек» (ТЗ §10.3; замечание 376): текст внизу, размер текста, логотип, копия при возврате; образец — тут же. */
function CheckLook({ session, tape, storeName }: { session: string; tape: 80 | 58; storeName: string }) {
  const [look, setLook] = useReceiptLook(session);
  const [footer, setFooter] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [profileLogo, setProfileLogo] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void api
      .companyLogo(session)
      .then((l) => live && setProfileLogo(l.logo_file_id))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session]);
  if (!look)
    return (
      <SettingsGroup title={tr("kit.check")} hint={tr("settings.for_all_computers")}>
        <Skeleton />
      </SettingsGroup>
    );
  const s = look.settings;
  const put = async (p: Partial<ReceiptSettings>): Promise<string | null> => {
    try {
      setLook(await api.saveReceiptSettings(session, p));
      note(tr("settings.saved"));
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : tr("common.save_failed");
    }
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return setLogoError(tr("settings.logo_type"));
    setLogoError(null);
    try {
      setLogoError(await put({ logo_file_id: (await api.uploadFile(session, f)).id }));
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : tr("settings.logo_failed"));
    }
  };
  return (
    <SettingsGroup
      title={tr("kit.check")}
      hint={tr("settings.for_all_computers")}
      foot={
        <div className="uk-set-rcpt__sample" aria-label={tr("settings.check_sample")}>
          <CheckReceipt
            tape={tape}
            store={storeName}
            head={look.head}
            title={tr("settings.sample_check_no")}
            meta={["21.12.2026, 14:05", tr("settings.sample_cashier")]}
            lines={[{ name: tr("settings.sample_product"), qty: 1, price: "24 000 ₸", amount: "24 000 ₸" }]}
            totals={[[tr("kit.total"), "24 000 ₸"], [tr("common.in_cash"), "24 000 ₸"]]}
            footer={(footer ?? s.footer).trim() || undefined}
            logo={s.logo_file_id ? look.logo : null}
            size={sizeOf(s.text_size)}
          />
        </div>
      }
    >
      <SettingLine name={tr("settings.check_footer")} summary={s.footer || tr("kit.not_filled")}>
        <SettingField
          label={tr("settings.check_footer")}
          value={s.footer}
          maxLength={240}
          hint={tr("settings.check_footer_hint")}
          check={(v) => (v.trim().length > 200 ? tr("settings.check_footer_max") : null)}
          onDraft={setFooter}
          onSave={async (v) => {
            const failed = await put({ footer: v });
            if (failed === null) setFooter(null);
            return failed;
          }}
        />
      </SettingLine>
      <SettingPick name={tr("settings.check_text_size")} value={s.text_size} options={SIZES} onSave={(text_size) => put({ text_size })} />
      <SettingLine name={tr("settings.logo")} summary={s.logo_file_id ? tr("settings.logo_loaded") : tr("settings.no_logo")} error={logoError}>
        <span className="uk-set-acts">
          <label className="uk-btn uk-btn--secondary">
            {s.logo_file_id ? tr("settings.replace_logo") : tr("settings.upload_logo")}
            <input
              type="file"
              accept="image/png,image/jpeg"
              className="uk-visually-hidden"
              onChange={(e) => {
                void upload(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          {profileLogo && s.logo_file_id !== profileLogo && <Button onClick={() => void put({ logo_file_id: profileLogo }).then(setLogoError)}>{tr("settings.logo_from_profile")}</Button>}
          {s.logo_file_id && (
            <Button variant="text" onClick={() => void put({ logo_file_id: null }).then(setLogoError)}>
              {tr("kit.remove")}
            </Button>
          )}
        </span>
        <p className="uk-set-hint">{tr("settings.logo_hint")}</p>
      </SettingLine>
      <SettingSwitch name={tr("settings.return_copy")} hint={tr("settings.return_copy_hint")} on={s.return_copy} onSave={(return_copy) => put({ return_copy })} />
    </SettingsGroup>
  );
}

/** Принтер этикеток этого компьютера и бумага в нём: размер этикетки задаёт бумага (ADR-0049). */
function LabelPrinter({ printers, paper, onPaper }: { printers: Printers; paper: LabelPaperKey; onPaper: (p: LabelPaperKey) => void }) {
  const [printer, setPrinter] = useState(() => prefs.labelPrinter() ?? "");
  const [shift, setShift] = useState<LabelShift>(() => prefs.labelShift());
  return (
    <SettingsGroup title={tr("settings.label_printer")} hint={tr("settings.only_this_computer")}>
      <PrinterPick
        name={tr("common.printer")}
        value={printer}
        printers={printers}
        hint={tr("settings.label_printer_hint")}
        onSave={(v) => {
          setPrinter(v);
          prefs.saveLabelPrinter(v);
        }}
      />
      <SettingPick
        name={tr("settings.label_paper")}
        value={paper}
        options={PAPERS}
        onSave={(v) =>
          local(() => {
            onPaper(v as LabelPaperKey);
            prefs.saveLabelPaper(v as LabelPaperKey);
          })
        }
      />
      {!isSheet(paper) && (
        <SettingPick
          name={tr("settings.label_shift")}
          value={String(shift)}
          options={SHIFTS}
          hint={tr("settings.label_shift_hint")}
          onSave={(v) =>
            local(() => {
              const mm = Number(v) as LabelShift;
              setShift(mm);
              prefs.saveLabelShift(mm);
            })
          }
        />
      )}
    </SettingsGroup>
  );
}

interface Labels {
  print: PrintSettings;
  fields: Partial<Record<string, string[]>>;
}

/**
 * «Настройки › Печать» (ТЗ 9.9; ADR-0038, 0049, 0086): принтеры, лента, бумага и печать после оплаты — этого
 * компьютера; чек, этикетки, метки и документы A4 — общие для магазина. «Чеки», «Этикетки», «Документы» — второй ряд
 * вкладок (ADR-0112 п. 10); на телефоне части не разделены: его список карточек уже открывает каждую своей страницей.
 */
export function PrintPage({ session, roles, company, storeName, hash }: { session: string; roles: boolean; company: boolean; storeName: string; hash: string }) {
  const phone = useContext(SettingsPages) !== null;
  const parts = printParts();
  const part = parts.find((p) => p.key !== "checks" && hash.startsWith(p.href))?.key ?? "checks";
  const open = (key: PrintPart) => phone || part === key;
  const [printers, setPrinters] = useState<Printers>(undefined);
  const [tape, setTape] = useState<80 | 58>(() => prefs.receiptTape());
  const [paper, setPaper] = useState<LabelPaperKey>(() => prefs.labelPaper());
  const [kindKey, setKind] = useState<LabelKindKey | null>(null);
  useEffect(() => {
    void listPrinters()
      .then(setPrinters)
      .catch(() => setPrinters(null));
  }, []);
  const load = useCallback(async (): Promise<Labels> => {
    const [print, l] = await Promise.all([api.printSettings(session), api.labelFields(session)]);
    return { print, fields: Object.fromEntries(l.map((x) => [x.kind, x.fields])) };
  }, [session]);
  const save = useCallback(async (v: Labels, was: Labels): Promise<Labels> => ({ ...v, print: await api.savePrintSettings(session, changed(was.print, v.print)) }), [session]);
  const { value, error, reload, run } = useSetting(load, save);
  const s = value?.print;
  // Меняется только своё поле: остальное — как на сервере после прошлой правки.
  const put = (p: Partial<PrintSettings>) => run((cur) => save({ ...cur, print: { ...cur.print, ...p } }, cur));
  const kind = kindOf(kindKey ?? ((s?.label_kind ?? LABEL_KINDS[0].key) as LabelKindKey));
  // «Название магазина» для всех видов — отдельным переключателем; здесь только поля самого вида.
  const fields = fieldsOf(kind, value?.fields ?? {}, false);
  const putFields = (list: string[]) =>
    run(async (cur) => {
      const all = await api.saveLabelFields(session, { kind: kind.key, fields: list });
      return { ...cur, fields: Object.fromEntries(all.map((x) => [x.kind, x.fields])) };
    });
  // Вид — общий для магазина, бумага — своя у компьютера: не подошли — видно здесь, а не по напечатанному (замечание 584).
  const mismatch = <K extends { title: string; w: number; h: number }>(wanted: K, kinds: K[]): string | null => {
    const printed = printedOn(wanted, kinds, paper);
    return printed === wanted ? (fitsPaper(wanted, paper) ? null : tr("settings.kind_no_fit", { paper: paperTitle(paper) })) : tr("print.kind_swapped", { wanted: wanted.title, kind: printed.title, paper: paperTitle(paper) });
  };
  const labelKind = kindOf((s?.label_kind ?? LABEL_KINDS[0].key) as LabelKindKey);
  const markKind = PLACE_KINDS.find((k) => k.key === s?.place_kind) ?? PLACE_KINDS[0];
  const shown = fieldsOf(kind, value?.fields ?? {}, s?.label_shop ?? false);
  const place = s ? ["code", ...(s.place_desc ? ["desc"] : []), ...(s.place_barcode ? ["barcode"] : [])] : [];
  return (
    <SettingsScreen
      tabs={
        <>
          <SettingsTabs current="print" company={company} roles={roles} />
          {!phone && <SectionTabs sub label={tr("settings.print_parts")} current={part} tabs={parts} />}
        </>
      }
    >
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      {open("checks") && <SettingsColumns left={<CheckPrinter printers={printers} tape={tape} onTape={setTape} />} right={<CheckLook session={session} tape={tape} storeName={storeName} />} />}
      {open("labels") && (
        <SettingsColumns
          left={
            <>
              <LabelPrinter printers={printers} paper={paper} onPaper={setPaper} />
              <SettingsGroup title={tr("settings.place_marks")} hint={tr("settings.for_all_computers")}>
                {!s ? (
                  <Skeleton />
                ) : (
                  <>
                    <SettingPick name={tr("settings.default_mark")} value={s.place_kind} options={MARKS} warning={mismatch(markKind, PLACE_KINDS)} onSave={(place_kind) => put({ place_kind })} />
                    <SettingLine
                      name={tr("settings.mark_fields")}
                      summary={[tr("settings.place_code"), ...(s.place_desc ? [tr("settings.place_desc").toLowerCase()] : []), ...(s.place_barcode ? [tr("kit.barcode").toLowerCase()] : [])].join(", ")}
                    >
                      <SettingChips
                        label={tr("settings.mark_fields_hint")}
                        options={[
                          ["code", tr("settings.place_code"), true],
                          ["desc", tr("settings.place_desc")],
                          ["barcode", tr("kit.barcode")],
                        ]}
                        selected={place}
                        onSave={(list) => put({ place_desc: list.includes("desc"), place_barcode: list.includes("barcode") })}
                      />
                    </SettingLine>
                  </>
                )}
              </SettingsGroup>
            </>
          }
          right={
            <SettingsGroup
              title={tr("settings.product_labels")}
              hint={tr("settings.for_all_computers")}
              foot={
                s && (
                  <div className="uk-set-rcpt__sample" role="img" aria-label={tr("settings.label_sample", { kind: kind.title })}>
                    <LabelView item={SAMPLE_LABEL} kind={kind} fields={shown} mode={priceMode(kind, shown, s.label_price)} storeName={storeName} frame />
                  </div>
                )
              }
            >
              {!s ? (
                <Skeleton />
              ) : (
                <>
                  <SettingPick name={tr("settings.default_kind")} value={s.label_kind} options={KINDS} warning={mismatch(labelKind, LABEL_KINDS)} onSave={(label_kind) => put({ label_kind })} />
                  <SettingPick name={tr("settings.after_receipt")} value={s.after_receipt} options={AFTER_RECEIPT} onSave={(after_receipt) => put({ after_receipt })} />
                  <SettingPick name={tr("settings.label_price")} value={s.label_price} options={LABEL_PRICE} hint={tr("settings.label_price_hint")} onSave={(label_price) => put({ label_price })} />
                  <SettingSwitch name={tr("settings.label_shop")} hint={tr("settings.label_shop_hint")} on={s.label_shop} onSave={(label_shop) => put({ label_shop })} />
                  <SettingPick
                    name={tr("settings.label_fields")}
                    value={kind.key}
                    options={LABEL_KINDS.map((k): SettingOption => [k.key, k.title])}
                    summary={`${kind.title}: ${LABEL_FIELDS.filter(([f]) => fields.includes(f))
                      .map(([, t]) => t.toLowerCase())
                      .join(", ")}`}
                    warning={onlyBarcode(shown) ? tr("settings.label_only_barcode") : null}
                    onSave={(v) => {
                      setKind(v as LabelKindKey);
                      return Promise.resolve(null);
                    }}
                  >
                    <SettingChips
                      label={tr("settings.fields_for_kind", { kind: kind.title })}
                      options={LABEL_FIELDS.filter(([f]) => f !== "shop" || !s.label_shop).map(([f, t]) => [f, t, f === REQUIRED_FIELD || !fitsKind(kind, f)] as const)}
                      selected={fields}
                      onSave={putFields}
                    />
                    <p className="uk-set-hint">{tr("settings.label_fields_hint")}</p>
                  </SettingPick>
                </>
              )}
            </SettingsGroup>
          }
        />
      )}
      {open("docs") && (
        <SettingsColumns
          left={
            <SettingsGroup title={tr("settings.a4_docs")} hint={tr("settings.for_all_computers")}>
              {!s ? (
                <Skeleton />
              ) : (
                <>
                  <SettingSwitch name={tr("settings.doc_logo")} on={s.logo} onSave={(logo) => put({ logo })} />
                  <SettingSwitch name={tr("settings.doc_signature_lines")} hint={tr("settings.doc_signatures_hint")} on={s.signatures} onSave={(signatures) => put({ signatures })} />
                  <SettingHint>{tr("settings.official_forms_note")}</SettingHint>
                  <SettingPick name={tr("settings.margins")} value={s.margins} options={MARGINS} onSave={(margins) => put({ margins })} />
                </>
              )}
            </SettingsGroup>
          }
          right={
            <SettingsGroup title={tr("settings.default_form")} hint={tr("settings.default_forms_hint")}>
              {!s ? (
                <Skeleton />
              ) : (
                DOC_FORMS.map(({ doc, title, forms }) => (
                  <SettingPick key={doc} name={title} value={s.a4_forms[doc] ?? forms[0][0]} options={forms} onSave={(v) => run((cur) => save({ ...cur, print: { ...cur.print, a4_forms: { ...cur.print.a4_forms, [doc]: v } } }, cur))} />
                ))
              )}
            </SettingsGroup>
          }
        />
      )}
    </SettingsScreen>
  );
}
