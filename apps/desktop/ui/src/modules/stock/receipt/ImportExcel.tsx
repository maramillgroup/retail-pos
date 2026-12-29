import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  COLUMN_SKIP,
  ColumnMapDialog,
  ColumnsMenu,
  DataTable,
  EmptyState,
  ErrorBanner,
  Pager,
  Skeleton,
  XLSX_MIME,
  buildXlsxBook,
  saveFile,
  formatMoney,
  plural,
  type Column,
  type ColumnMapField,
  Button,
  Segmented,
  ConfirmDialog,
  useLeaveGuard,
  usePhone,
} from "@retail/ui-kit";
import { api, RequestError, type DocumentView, type ImportCheck, type ImportFile, type ImportRowInput, type ImportRowView, type References } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { replaceHash } from "../../../app/nav";
import { useDropEmptyDraft } from "../drafts";
import { errorText, type StockEnv } from "../env";
import { GENDERS, KINDS, SEASONS, docTitle, numSuffix, stockHref } from "../kinds";
import { useStoredView } from "./ReceiptDoc";
import { SimilarGoods } from "./Similar";
import { tr, trForms } from "../../../i18n";

/**
 * «Из Excel в приход № N» (макет ImportExcel, ТЗ 9.4 и 10.5, ADR-0028): шаг 1 — шаблон, шаг 2 — файл (.xlsx, .csv),
 * шаг 3 — проверка строк. Столбцы узнаются по заголовкам; не узнан какой-то — окно «ваш столбец → поле программы».
 * Разбор, проверка и добавление — на сервере; здесь — только показ, правка значения в строке и объединение дублей.
 */

const FIELDS: ColumnMapField[] = [
  { key: "article", title: tr("common.article") },
  { key: "factory", title: tr("common.factory_article") },
  { key: "name", title: tr("common.name"), required: true },
  { key: "category", title: tr("common.category"), required: true },
  { key: "type", title: tr("common.type") },
  { key: "gender", title: tr("common.gender") },
  { key: "season", title: tr("common.season") },
  { key: "color", title: tr("common.color") },
  { key: "brand", title: tr("common.brand") },
  { key: "material", title: tr("common.material") },
  { key: "country", title: tr("common.country") },
  { key: "sizes", title: tr("common.sizes"), required: true },
  { key: "cost", title: tr("receipt.cost_price") },
  { key: "price", title: tr("common.sale_price"), required: true },
  { key: "barcode", title: tr("kit.barcode") },
];
/** Своя характеристика: заголовок столбца — название, ячейка — значение (ADR-0028 п. 10). */
const ATTR: ColumnMapField = { key: "attr", title: tr("receipt.own_attribute") };
/** Поле программы → поле строки запроса. */
const ROW_KEY: Record<string, keyof ImportRowInput> = {
  article: "article",
  factory: "factory_article",
  name: "name",
  category: "category",
  type: "product_type",
  gender: "gender",
  season: "season",
  color: "color",
  brand: "brand",
  material: "material",
  country: "country",
  sizes: "sizes",
  cost: "cost",
  price: "price",
  barcode: "barcode",
};
const TEMPLATE = tr("receipt.template_file");
const LINES: [string, string, string] = trForms("receipt.line_forms");
/** «Добавить 1 строку в приход» — винительный падеж. */
const LINES_ACC: [string, string, string] = trForms("receipt.line_acc_forms");

function rowsOf(file: ImportFile, map: (string | null)[]): ImportRowInput[] {
  return file.rows.map((cells, i) => {
    const r: ImportRowInput = { line: file.first_line + i, article: "", factory_article: "", choice: "", name: "", category: "", product_type: "", gender: "", season: "", color: "", brand: "", material: "", country: "", attributes: [], sizes: "", cost: "", price: "", barcode: "" };
    map.forEach((f, c) => {
      if (f === ATTR.key && file.headers[c]?.trim() && cells[c]?.trim()) r.attributes.push({ name: file.headers[c].trim(), value: cells[c] });
      else if (f && ROW_KEY[f]) (r as unknown as Record<string, string | number>)[ROW_KEY[f]] = cells[c] ?? "";
    });
    return r;
  });
}

/** Шаблон (ADR-0028 п. 1): лист «Приход» — заголовки и два примера, лист «Подсказки» — допустимые значения. */
function template(refs: References): Uint8Array {
  const shoes = refs.categories.find((c) => c.size_scale_id) ?? refs.categories[0];
  const scale = refs.size_scales.find((s) => s.id === shoes?.size_scale_id);
  const head = [tr("common.article"), tr("common.factory_article"), tr("common.name"), tr("common.category"), tr("common.type"), tr("common.gender"), tr("common.season"), tr("common.color"), tr("common.brand"), tr("common.material"), tr("common.country"), tr("common.sizes"), tr("receipt.cost_price"), tr("common.sale_price"), tr("kit.barcode")];
  const rows = [
    ["", tr("receipt.sample_article_1"), tr("receipt.sample_name_1"), shoes?.name ?? tr("receipt.sample_category"), tr("receipt.sample_type"), tr("common.gender_female"), tr("common.season_demi"), tr("common.sample_color"), "", tr("receipt.sample_material"), tr("receipt.sample_country"), "36, 36,5, 37×2, 38", 12500, 24000, ""],
    ["", tr("receipt.sample_article_2"), tr("receipt.sample_name_2"), shoes?.name ?? tr("receipt.sample_category"), "", "", "", "", "", "", "", "37; 38; 38; 39", "", 15000, ""],
  ];
  const hints = [
    [tr("common.article"), tr("receipt.may_be_empty"), tr("receipt.hint_article")],
    [tr("common.factory_article"), tr("receipt.may_be_empty"), tr("receipt.hint_factory")],
    [tr("common.name"), tr("receipt.required"), tr("receipt.hint_name")],
    [tr("common.category"), tr("receipt.required"), refs.categories.map((c) => c.name).join(", ")],
    [tr("common.type"), tr("receipt.may_be_empty"), tr("receipt.hint_type")],
    [tr("common.gender"), tr("receipt.may_be_empty"), GENDERS.map(([, t]) => t).join(", ")],
    [tr("common.season"), tr("receipt.may_be_empty"), SEASONS.map(([, t]) => t).join(", ")],
    [tr("receipt.hint_group"), tr("receipt.may_be_empty"), tr("receipt.hint_group_text")],
    [tr("common.sizes"), tr("receipt.required"), tr("receipt.hint_sizes")],
    ["", "", tr("receipt.hint_scale", { scale: scale?.name ?? "", v: scale?.values.map((v) => v.label).join(", ") ?? "" })],
    [tr("receipt.cost_price"), tr("receipt.may_be_empty"), tr("receipt.hint_cost")],
    [tr("common.sale_price"), tr("receipt.required"), tr("receipt.in_tenge")],
    [tr("kit.barcode"), tr("receipt.may_be_empty"), tr("receipt.hint_barcode")],
    [tr("receipt.own_columns"), tr("receipt.may_add"), tr("receipt.hint_own")],
  ];
  return buildXlsxBook([
    { name: tr("common.receipt"), header: head, rows },
    { name: tr("receipt.hints"), header: [tr("receipt.column"), tr("receipt.fill"), tr("receipt.how")], rows: hints },
  ]);
}

/** Готовая строка: к какой карточке добавится или что заведётся новая. */
function resultText(r: ImportRowView, choice: string): string {
  const card = r.similar.find((p) => (choice ? p.product_id === choice : p.differs.length === 0));
  if (r.status === "found") return card ? tr("receipt.found_by_factory", { article: card.article }) : tr("receipt.found_by_article");
  return tr(choice === "new" ? "receipt.new_card_chosen" : "receipt.new_product");
}

export function ImportExcel({ env, id }: { env: StockEnv; id: string }) {
  const session = env.session;
  const envRef = useRef(env);
  envRef.current = env;
  const [doc, setDoc] = useState<DocumentView | null>(null);
  const [refs, setRefs] = useState<References | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<ImportFile | null>(null);
  const [map, setMap] = useState<(string | null)[]>([]);
  const [mapOpen, setMapOpen] = useState(false);
  const [rows, setRows] = useState<ImportRowInput[]>([]);
  const [check, setCheck] = useState<ImportCheck | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<"errors" | "choice" | "all">("errors");
  const [askCancel, setAskCancel] = useState(false);
  const [page, setPage] = useState(0);
  const [downloaded, setDownloaded] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Пустой черновик, созданный «Новым приходом из Excel», удаляется, если уйти не загрузив («Назад», «Отмена»,
  // переход в меню) — как пустые черновики везде (замечание 67 к b1.6, ADR-0031 п. 6).
  const imported = useRef(false);
  // Ошибка — в поле зрения: таблица длинная, а кнопка внизу (замечание 1149).
  const failed = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) failed.current?.scrollIntoView?.({ block: "center" });
  }, [error]);
  const fresh = doc !== null && doc.lines.length === 0;
  useDropEmptyDraft(session, "receipts", id, () => fresh && !imported.current);
  // Телефон: заголовок и выход — в шапке экрана, вторых нет (замечание 1412); о загруженных строках спросит уход.
  const phone = usePhone() !== null;
  useLeaveGuard(phone && fresh && file !== null && !adding);

  useCrumbs([
    { label: tr("kit.stock"), href: "#/stock" },
    { label: tr("common.receipt"), href: stockHref("receipts") },
    { label: doc ? docTitle(KINDS.receipts, doc.number) : tr("common.receipt"), href: stockHref("receipts", id) },
    { label: tr("common.from_excel") },
  ]);

  useEffect(() => {
    let live = true;
    void Promise.all([api.document(session, id), api.references(session)])
      .then(([d, r]) => {
        if (!live) return;
        setDoc(d);
        setRefs(r);
      })
      .catch((e: unknown) => {
        const t = errorText(envRef.current, e, tr("common.receipt_open_failed"));
        if (t && live) setError(t);
      });
    return () => {
      live = false;
    };
  }, [session, id]);

  const runCheck = useCallback(
    async (list: ImportRowInput[]) => {
      setBusy(tr("receipt.checking_rows"));
      setError(null);
      try {
        const c = await api.importCheck(session, id, list);
        setCheck(c);
        // Вкладка без строк не показывается: сначала ошибки, затем выбор, затем все.
        setTab((t) => (t === "all" ? t : t === "errors" && c.errors > 0 ? t : c.choices > 0 ? "choice" : c.errors > 0 && t === "choice" ? "errors" : "all"));
      } catch (e) {
        const t = errorText(envRef.current, e, tr("receipt.check_rows_failed"));
        if (t) setError(t);
      } finally {
        setBusy(null);
      }
    },
    [session, id],
  );

  const pick = async (f: File) => {
    setBusy(tr("receipt.reading_file"));
    setError(null);
    setCheck(null);
    try {
      const r = await api.importFile(session, id, f);
      setFile(r);
      setMap(r.columns);
      setPage(0);
      // Все заголовки узнаны — сразу проверка (шаг 3), иначе — окно «ваш столбец → поле программы».
      if (r.columns.some((c) => c === null)) {
        setMapOpen(true);
        setBusy(null);
      } else {
        const list = rowsOf(r, r.columns);
        setRows(list);
        setTab("errors");
        await runCheck(list);
      }
    } catch (e) {
      // Испорченный файл: прошлый файл и его строки не остаются «загруженными» (замечание 221).
      setFile(null);
      setRows([]);
      setMapOpen(false);
      const t = errorText(env, e, tr("receipt.read_failed"));
      if (t) setError(tr("receipt.file_unreadable", { f: f.name, t }));
      setBusy(null);
    }
  };

  const setCell = (line: number, field: keyof ImportRowInput, value: string) => {
    const next = rows.map((r) => (r.line === line ? { ...r, ...(field === "factory_article" ? { choice: "" } : {}), [field]: value } : r));
    setRows(next);
    void runCheck(next);
  };
  // «Дубль строки 201 — объединить?»: размеры дубля — в первую строку, дубль убирается. Цены остаются из первой строки
  // (о разных — предупреждение сервера у дубля, замечание 441); пустая берётся из дубля, чтобы не пропала.
  const merge = (line: number, into: number) => {
    const dup = rows.find((r) => r.line === line);
    if (!dup) return;
    const next = rows.filter((r) => r.line !== line).map((r) => (r.line === into ? { ...r, sizes: [r.sizes, dup.sizes].filter((x) => x.trim()).join(", "), cost: r.cost.trim() ? r.cost : dup.cost, price: r.price.trim() ? r.price : dup.price } : r));
    setRows(next);
    void runCheck(next);
  };

  const apply = async () => {
    // Второе нажатие, пока идёт первое, ничего не отправляет (замечание 1149).
    if (!doc || !file || !check || imported.current) return;
    imported.current = true;
    setAdding(true);
    setBusy(tr("receipt.adding_count", { count: check.ready, rows: plural(check.ready, LINES_ACC) }));
    setError(null);
    try {
      // Выбор в окне сопоставления запоминается для магазина (ADR-0028 п. 11).
      const columns = file.headers.flatMap((h, i) => (map[i] ? [{ header: h, field: map[i] as string }] : []));
      await api.importApply(session, id, { version: doc.version, file_name: file.file_name, rows, columns });
      window.location.hash = stockHref("receipts", id);
    } catch (e) {
      // Ответ мог потеряться, а строки — добавиться: сервер добавляет все строки сразу или ни одной.
      const now = await api.document(session, id, true).catch(() => null);
      if (now && now.version !== doc.version && now.total_qty - doc.total_qty === check.qty) {
        window.location.hash = stockHref("receipts", id);
        return;
      }
      imported.current = false;
      // Без связи общая плашка ничего не говорит о строках файла — ошибка нужна и здесь.
      const t = errorText(env, e, tr("receipt.add_rows_failed")) ?? (e instanceof RequestError && e.offline ? tr("receipt.add_rows_failed") : null);
      if (t) setError(`${t.replace(/[.\s]+$/, "")}. ${tr(now ? "receipt.nothing_added" : "receipt.add_again_safe")}`);
      setAdding(false);
      setBusy(null);
    }
  };

  const fix = (r: ImportRowView, field: string, label: string, value: string) => (
    <input
      key={`${r.line}-${field}-${value}`}
      className="uk-imp-input"
      aria-label={tr("receipt.field_line", { label, line: r.line })}
      // Что вводить — по столбцу (замечание 218).
      placeholder={tr("receipt.enter_field_lower", { label: label.toLowerCase() })}
      defaultValue={value}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      onBlur={(e) => {
        const key = ROW_KEY[field];
        if (key && e.target.value !== value) setCell(r.line, key, e.target.value);
      }}
    />
  );
  const raw = (line: number) => rows.find((x) => x.line === line);
  const columns: Column<ImportRowView>[] = useMemo(
    () => [
      // Ширины — чтобы на 1366 × 768 «Цена продажи» была видна без прокрутки (замечание 614).
      { key: "line", title: tr("receipt.row"), width: 72, render: (r) => r.line },
      {
        key: "name",
        title: tr("kit.product"),
        wrap: true,
        minWidth: 170,
        render: (r) =>
          r.error_field === "name" ? (
            fix(r, "name", tr("common.name"), raw(r.line)?.name ?? "")
          ) : r.error_field === "article" && !r.duplicate_of ? (
            fix(r, "article", tr("common.article"), raw(r.line)?.article ?? "")
          ) : r.error_field === "factory" ? (
            fix(r, "factory", tr("common.factory_article"), raw(r.line)?.factory_article ?? "")
          ) : (
            <strong>{r.name || "—"}</strong>
          ),
      },
      {
        key: "error",
        // Новый товар, найден по артикулу или ошибки — «Что будет» со строкой (замечание 220); сразу после товара —
        // видно и на узком окне, без прокрутки вбок (замечание 301).
        title: tr("receipt.what_happens"),
        wrap: true,
        clamp: false,
        minWidth: 190,
        render: (r) =>
          r.duplicate_of ? (
            <span className="uk-imp-cell">
              <Button variant="text" onClick={() => merge(r.line, r.duplicate_of ?? 0)}>
                {r.error}
              </Button>
              {r.warning && <span className="uk-imp-warn">{r.warning}</span>}
            </span>
          ) : r.error ? (
            <span className="uk-imp-cell">
              {/* Все ошибки строки, полностью (замечание 216). */}
              {(r.errors?.length ? r.errors : [r.error]).map((t) => (
                <span key={t} className="uk-imp-error">
                  {t}
                </span>
              ))}
              {r.warning && <span className="uk-imp-warn">{r.warning}</span>}
              {r.error_field && ["category", "gender", "season", "barcode", "material", "country"].includes(r.error_field) && fix(r, r.error_field, FIELDS.find((f) => f.key === r.error_field)?.title ?? "", String(raw(r.line)?.[ROW_KEY[r.error_field]] ?? ""))}
            </span>
          ) : r.status === "choice" ? (
            <span className="uk-imp-cell">
              <span className="uk-imp-warn">{tr("receipt.choose_card", { article: r.factory_article || r.article })}</span>
              <SimilarGoods all session={session} list={r.similar} disabled={Boolean(busy)} onPick={(p) => setCell(r.line, "choice", p.product_id)} onNew={() => setCell(r.line, "choice", "new")} />
            </span>
          ) : (
            <span className="uk-imp-cell">
              <span className="uk-imp-muted">{resultText(r, raw(r.line)?.choice ?? "")}</span>
              {r.warning && <span className="uk-imp-warn">{r.warning}</span>}
              {raw(r.line)?.choice && (
                <Button variant="text" disabled={Boolean(busy)} onClick={() => setCell(r.line, "choice", "")}>
                  {tr("receipt.change_choice")}
                </Button>
              )}
            </span>
          ),
      },
      { key: "sizes", title: tr("kit.size"), wrap: true, minWidth: 120, render: (r) => (r.error_field === "sizes" ? fix(r, "sizes", tr("kit.size"), raw(r.line)?.sizes ?? "") : r.sizes_text || "—") },
      { key: "qty", title: tr("kit.quantity"), render: (r) => (r.qty || "—") },
      { key: "cost", title: tr("receipt.cost_price"), render: (r) => (r.error_field === "cost" ? fix(r, "cost", tr("receipt.cost_price"), raw(r.line)?.cost ?? "") : r.cost === null ? <span className="uk-imp-muted">{tr("common.not_specified_f")}</span> : formatMoney(r.cost).replace(/\s₸$/, "")) },
      { key: "price", title: tr("common.sale_price"), render: (r) => (r.error_field === "price" ? fix(r, "price", tr("kit.price"), raw(r.line)?.price ?? "") : r.price === null ? "—" : formatMoney(r.price).replace(/\s₸$/, "")) },
    ],
    // Строки и исправления меняются вместе с проверкой.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, busy],
  );
  const [view, saveView] = useStoredView("import.rows", columns);

  if (error && !doc) return <ErrorBanner message={error} />;
  if (!doc || !refs) {
    return (
      <div className="uk-table-wrap uk-list-skeleton" aria-busy="true" aria-label={tr("common.loading")}>
        <Skeleton />
        <Skeleton />
      </div>
    );
  }
  if (doc.status !== "draft") {
    return <ErrorBanner message={tr("receipt.already_posted", { doc: numSuffix(doc.number) })} />;
  }

  const shown = check ? check.rows.filter((r) => tab === "all" || r.status === (tab === "errors" ? "error" : "choice")) : [];
  const perPage = view.perPage;
  const pageRows = shown.slice(page * perPage, (page + 1) * perPage);
  const ready = check?.ready ?? 0;

  return (
    <>
      {/* Номер прихода и выход: новый пустой приход — «Отмена» (черновик удаляется), открытый — «Назад к приходу»
          (замечания 67, 68 к b1.6). */}
      {!phone && (
        <div className="uk-imp-head">
          <h1 className="uk-imp-title">{doc.number === null ? tr("common.new_from_excel") : tr("receipt.excel_to_receipt", { doc: numSuffix(doc.number) })}</h1>
          {fresh ? (
            // Загруженные строки не выбрасываются молча (замечание 219).
            <Button variant="secondary" onClick={() => (file ? setAskCancel(true) : replaceHash(stockHref("receipts")))}>
              {tr("kit.cancel")}
            </Button>
          ) : (
            <a className="uk-btn uk-btn--secondary" href={stockHref("receipts", id)}>
              {tr("receipt.back_to_receipt")}
            </a>
          )}
        </div>
      )}
      <div className="uk-imp-steps">
        {/* Шаг — блок, действие — кнопка внутри (ADR-0036 п. 1; замечание 213). */}
        {/* ✓ у шага 1 — только когда образец скачали; свой файл без образца ✓ не ставит (замечание 302). */}
        <div className="uk-imp-step" data-done={downloaded ? "true" : undefined}>
          <span className="uk-imp-step__no">{tr("receipt.step_1")}{downloaded ? " ✓" : ""}</span>
          <b>{tr("receipt.download_template_step")}</b>
          <span>{TEMPLATE}</span>
          <Button
            variant="secondary"
            onClick={() => {
              // ✓ — только когда файл сохранили, а не когда окно сохранения закрыли (замечание 57 к b1.2).
              void saveFile(TEMPLATE, template(refs), XLSX_MIME).then((saved) => saved && setDownloaded(true));
            }}
          >
            {tr("receipt.download_template")}
          </Button>
        </div>
        <div className="uk-imp-step" data-done={file ? "true" : undefined}>
          <span className="uk-imp-step__no">{tr("receipt.step_2")}{file ? " ✓" : ""}</span>
          <b>{tr("receipt.upload_file")}</b>
          <span>{file ? `${file.file_name} · ${file.rows.length} ${plural(file.rows.length, LINES)}` : tr("receipt.file_limits")}</span>
          <Button variant="secondary" disabled={Boolean(busy)} onClick={() => input.current?.click()}>
            {busy && !check && !adding ? tr("receipt.loading_wait") : file ? tr("receipt.choose_other_file") : tr("receipt.choose_file")}
          </Button>
        </div>
        <div className="uk-imp-step" data-active={check ? "true" : undefined} aria-disabled={check ? undefined : "true"}>
          <span className="uk-imp-step__no">{tr("receipt.step_3")}</span>
          <b>{tr("receipt.check_and_add")}</b>
          <span>
            {check
              ? tr("receipt.ready_and_errors", { ready: check.ready, ready2: plural(check.ready, trForms("receipt.ready_forms")), errors: check.errors, errors2: check.errors === 1 ? tr("receipt.with_error") : tr("receipt.with_errors") }) + (check.choices ? ` · ${tr("receipt.and_choices", { count: check.choices })}` : "")
              : tr("receipt.after_upload")}
          </span>
        </div>
        <input
          ref={input}
          type="file"
          hidden
          aria-label={tr("receipt.receipt_file")}
          accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void pick(f);
            e.target.value = "";
          }}
        />
      </div>
      {error && !check && (
        <div ref={failed}>
          <ErrorBanner message={error} />
        </div>
      )}
      {busy && !adding && (
        <div className="uk-imp-busy" role="status">
          {busy}
        </div>
      )}
      {!check ? (
        <div className="uk-table-wrap">
          <EmptyState text={file ? tr("receipt.match_columns_hint") : tr("receipt.upload_hint")} />
        </div>
      ) : (
        <>
          <div className="uk-imp-tabs">
            <Segmented
              label={tr("receipt.rows")}
              value={tab}
              options={[
                ["errors", tr("receipt.rows_with_errors", { errors: check.errors })],
                ...(check.choices ? [["choice", tr("receipt.rows_choice", { count: check.choices })] as const] : []),
                ["all", tr("receipt.rows_all", { rows: check.rows.length })],
              ]}
              onChange={(t) => {
                setTab(t);
                setPage(0);
              }}
            />
            <div className="uk-imp-tabs__tools">
              <Button variant="text" disabled={Boolean(busy)} onClick={() => setMapOpen(true)}>
                {tr("receipt.column_matching")}
              </Button>
              <ColumnsMenu
                columns={view.order.map((k) => ({ key: k, title: columns.find((c) => c.key === k)?.title ?? k, locked: k === "line" }))}
                order={view.order}
                hidden={view.hidden}
                perPage={view.perPage}
                onChange={(n) => saveView({ order: n.order, hidden: n.hidden, perPage: n.perPage ?? view.perPage })}
                onReset={() => saveView(null)}
              />
            </div>
          </div>
          {shown.length === 0 ? (
            <div className="uk-table-wrap">
              <EmptyState text={tr("receipt.no_errors")} />
            </div>
          ) : (
            <DataTable
              caption={tr("receipt.file_rows")}
              columns={columns}
              rows={pageRows}
              rowKey={(r) => String(r.line)}
              rowTone={(r) => (r.status === "error" ? "error" : undefined)}
              order={view.order}
              hidden={view.hidden}
              minWidth={920}
              footer={<Pager page={page} pageSize={perPage} total={shown.length} unit={plural(shown.length, LINES)} onPage={setPage} />}
            />
          )}
          {error && (
            <div ref={failed}>
              <ErrorBanner message={error} />
            </div>
          )}
          <div className="uk-imp-foot">
            <span className={adding ? "uk-imp-busy" : undefined} role={adding ? "status" : undefined}>{adding ? busy : check.choices ? tr("receipt.choices_hint") : check.errors ? tr("receipt.errors_hint") : tr("receipt.ready_qty", { qty: check.qty, qty2: plural(check.qty, trForms("common.pair_forms")) })}</span>
            <Button variant="primary" size="lg" disabled={!ready || Boolean(busy)} onClick={() => void apply()}>
              {adding ? tr("receipt.loading_wait") : `${tr("receipt.add")} ${ready} ${plural(ready, LINES_ACC)} ${tr("receipt.to_receipt")}`}
            </Button>
          </div>
        </>
      )}
      {askCancel && file && (
        <ConfirmDialog
          title={tr("receipt.cancel_import_question")}
          text={tr("receipt.cancel_import_text", { fileName: file.file_name, rows: file.rows.length, LINES: plural(file.rows.length, LINES) })}
          okLabel={tr("receipt.cancel_import")}
          noLabel={tr("pos.continue")}
          pin={false}
          onConfirm={async () => replaceHash(stockHref("receipts"))}
          onClose={() => setAskCancel(false)}
        />
      )}
      {mapOpen && file && (
        <ColumnMapDialog
          fileName={file.file_name}
          headers={file.headers}
          samples={file.rows[0] ?? []}
          fields={FIELDS}
          value={map}
          unknown={file.columns.filter((c) => c === null).length}
          custom={ATTR}
          customFor={file.columns.map((c) => c === null || c === ATTR.key || c === COLUMN_SKIP)}
          onChange={setMap}
          onApply={() => {
            setMapOpen(false);
            const list = rowsOf(file, map);
            setRows(list);
            setTab("errors");
            void runCheck(list);
          }}
          onClose={() => setMapOpen(false)}
        />
      )}
    </>
  );
}
