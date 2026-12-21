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
} from "@retail/ui-kit";
import { api, type DocumentView, type ImportCheck, type ImportFile, type ImportRowInput, type ImportRowView, type References } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { useDropEmptyDraft } from "../drafts";
import { errorText, type StockEnv } from "../env";
import { GENDERS, KINDS, SEASONS, docTitle, numSuffix, stockHref } from "../kinds";
import { useStoredView } from "./ReceiptDoc";

/**
 * «Из Excel в приход № N» (макет ImportExcel, ТЗ 9.4 и 10.5, ADR-0028): шаг 1 — шаблон, шаг 2 — файл (.xlsx, .csv),
 * шаг 3 — проверка строк. Столбцы узнаются по заголовкам; не узнан какой-то — окно «ваш столбец → поле программы».
 * Разбор, проверка и добавление — на сервере; здесь — только показ, правка значения в строке и объединение дублей.
 */

const FIELDS: ColumnMapField[] = [
  { key: "article", title: "Артикул", required: true },
  { key: "name", title: "Название", required: true },
  { key: "category", title: "Категория", required: true },
  { key: "type", title: "Тип" },
  { key: "gender", title: "Пол" },
  { key: "season", title: "Сезон" },
  { key: "color", title: "Цвет" },
  { key: "brand", title: "Бренд" },
  { key: "material", title: "Материал" },
  { key: "country", title: "Страна" },
  { key: "sizes", title: "Размеры", required: true },
  { key: "cost", title: "Закупочная цена" },
  { key: "price", title: "Цена продажи", required: true },
  { key: "barcode", title: "Штрихкод" },
];
/** Своя характеристика: заголовок столбца — название, ячейка — значение (ADR-0028 п. 10). */
const ATTR: ColumnMapField = { key: "attr", title: "Своя характеристика" };
/** Поле программы → поле строки запроса. */
const ROW_KEY: Record<string, keyof ImportRowInput> = {
  article: "article",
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
const TEMPLATE = "шаблон_прихода.xlsx";
const LINES: [string, string, string] = ["строка", "строки", "строк"];
/** «Добавить 1 строку в приход» — винительный падеж. */
const LINES_ACC: [string, string, string] = ["строку", "строки", "строк"];

function rowsOf(file: ImportFile, map: (string | null)[]): ImportRowInput[] {
  return file.rows.map((cells, i) => {
    const r: ImportRowInput = { line: file.first_line + i, article: "", name: "", category: "", product_type: "", gender: "", season: "", color: "", brand: "", material: "", country: "", attributes: [], sizes: "", cost: "", price: "", barcode: "" };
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
  const head = ["Артикул", "Название", "Категория", "Тип", "Пол", "Сезон", "Цвет", "Бренд", "Материал", "Страна", "Размеры", "Закупочная цена", "Цена продажи", "Штрихкод"];
  const rows = [
    ["А-101", "Ботильоны замша", shoes?.name ?? "Обувь", "Ботильоны", "Женское", "Осень-весна", "чёрный", "", "замша", "Турция", "36, 36,5, 37×2, 38", 12500, 24000, ""],
    ["А-102", "Кеды текстиль", shoes?.name ?? "Обувь", "", "", "", "", "", "", "", "37; 38; 38; 39", "", 15000, ""],
  ];
  const hints = [
    ["Артикул", "обязательно", "как у поставщика; уже есть в каталоге — товар берётся оттуда"],
    ["Название", "обязательно", "модель и цвет: «Ботильоны замша, чёрные»"],
    ["Категория", "обязательно", refs.categories.map((c) => c.name).join(", ")],
    ["Тип", "можно пусто", "новый тип заведётся сам"],
    ["Пол", "можно пусто", GENDERS.map(([, t]) => t).join(", ")],
    ["Сезон", "можно пусто", SEASONS.map(([, t]) => t).join(", ")],
    ["Цвет, Бренд, Материал, Страна", "можно пусто", "дописываются потом в карточке товара"],
    ["Размеры", "обязательно", "через запятую с пробелом или «;»: «36, 36,5, 37×2» — 36, 36,5 и две пары 37; половинный — «36,5» или «36.5»; ряд — «36-38» = 36, 37, 38"],
    ["", "", `размеры «${scale?.name ?? ""}»: ${scale?.values.map((v) => v.label).join(", ") ?? ""}`],
    ["Закупочная цена", "можно пусто", "в тенге за пару; пусто — «закупка не указана»"],
    ["Цена продажи", "обязательно", "в тенге"],
    ["Штрихкод", "можно пусто", "заводской, только если размер один; иначе программа выдаст свои"],
    ["Свои столбцы", "можно добавить", "«Подошва», «Подкладка», «Каблук»…: при загрузке выберите «Своя характеристика» — заголовок станет названием, ячейка значением; пустая ячейка — без характеристики"],
  ];
  return buildXlsxBook([
    { name: "Приход", header: head, rows },
    { name: "Подсказки", header: ["Столбец", "Заполнять", "Как"], rows: hints },
  ]);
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
  const [tab, setTab] = useState<"errors" | "all">("errors");
  const [askCancel, setAskCancel] = useState(false);
  const [page, setPage] = useState(0);
  const [downloaded, setDownloaded] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Пустой черновик, созданный «Новым приходом из Excel», удаляется, если уйти не загрузив («Назад», «Отмена»,
  // переход в меню) — как пустые черновики везде (замечание 67 к b1.6, ADR-0031 п. 6).
  const imported = useRef(false);
  const fresh = doc !== null && doc.lines.length === 0;
  useDropEmptyDraft(session, "receipts", id, () => fresh && !imported.current);

  useCrumbs([
    { label: "Склад", href: "#/stock" },
    { label: "Приход", href: stockHref("receipts") },
    { label: doc ? docTitle(KINDS.receipts, doc.number) : "Приход", href: stockHref("receipts", id) },
    { label: "Из Excel" },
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
        const t = errorText(envRef.current, e, "Не удалось открыть приход");
        if (t && live) setError(t);
      });
    return () => {
      live = false;
    };
  }, [session, id]);

  const runCheck = useCallback(
    async (list: ImportRowInput[]) => {
      setBusy("Проверяем строки…");
      setError(null);
      try {
        const c = await api.importCheck(session, id, list);
        setCheck(c);
        setTab((t) => (c.errors === 0 ? "all" : t));
      } catch (e) {
        const t = errorText(envRef.current, e, "Не удалось проверить строки");
        if (t) setError(t);
      } finally {
        setBusy(null);
      }
    },
    [session, id],
  );

  const pick = async (f: File) => {
    setBusy("Читаем файл…");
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
      const t = errorText(env, e, "Не удалось прочитать файл");
      if (t) setError(`Файл «${f.name}» не читается: ${t}`);
      setBusy(null);
    }
  };

  const setCell = (line: number, field: keyof ImportRowInput, value: string) => {
    const next = rows.map((r) => (r.line === line ? { ...r, [field]: value } : r));
    setRows(next);
    void runCheck(next);
  };
  // «Дубль строки 201 — объединить?»: размеры дубля — в первую строку, дубль убирается.
  const merge = (line: number, into: number) => {
    const dup = rows.find((r) => r.line === line);
    if (!dup) return;
    const next = rows.filter((r) => r.line !== line).map((r) => (r.line === into ? { ...r, sizes: [r.sizes, dup.sizes].filter((x) => x.trim()).join(", ") } : r));
    setRows(next);
    void runCheck(next);
  };

  const apply = async () => {
    if (!doc || !file) return;
    setBusy("Добавляем строки в приход…");
    setError(null);
    try {
      // Выбор в окне сопоставления запоминается для магазина (ADR-0028 п. 11).
      const columns = file.headers.flatMap((h, i) => (map[i] ? [{ header: h, field: map[i] as string }] : []));
      await api.importApply(session, id, { version: doc.version, file_name: file.file_name, rows, columns });
      imported.current = true;
      window.location.hash = stockHref("receipts", id);
    } catch (e) {
      const t = errorText(env, e, "Не удалось добавить строки");
      if (t) setError(t);
      setBusy(null);
    }
  };

  const fix = (r: ImportRowView, field: string, label: string, value: string) => (
    <input
      key={`${r.line}-${field}-${value}`}
      className="uk-imp-input"
      aria-label={`${label}, строка ${r.line}`}
      // Что вводить — по столбцу (замечание 218).
      placeholder={`введите ${label.toLowerCase()}`}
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
      { key: "line", title: "Строка", width: 80, render: (r) => r.line },
      {
        key: "name",
        title: "Товар",
        wrap: true,
        minWidth: 200,
        render: (r) =>
          r.error_field === "name" ? (
            fix(r, "name", "Название", raw(r.line)?.name ?? "")
          ) : r.error_field === "article" && !r.duplicate_of ? (
            fix(r, "article", "Артикул", raw(r.line)?.article ?? "")
          ) : (
            <strong>{r.name || "—"}</strong>
          ),
      },
      {
        key: "error",
        // Новый товар, найден по артикулу или ошибки — «Что будет» со строкой (замечание 220); сразу после товара —
        // видно и на узком окне, без прокрутки вбок (замечание 301).
        title: "Что будет",
        wrap: true,
        clamp: false,
        minWidth: 220,
        render: (r) =>
          r.duplicate_of ? (
            <Button variant="text" onClick={() => merge(r.line, r.duplicate_of ?? 0)}>
              {r.error}
            </Button>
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
          ) : r.warning ? (
            <span className="uk-imp-warn">{r.warning}</span>
          ) : (
            <span className="uk-imp-muted">{r.status === "found" ? "найден по артикулу" : "новый товар"}</span>
          ),
      },
      { key: "sizes", title: "Размер", wrap: true, minWidth: 140, render: (r) => (r.error_field === "sizes" ? fix(r, "sizes", "Размер", raw(r.line)?.sizes ?? "") : r.sizes_text || "—") },
      { key: "qty", title: "Количество", render: (r) => (r.qty || "—") },
      { key: "cost", title: "Закупочная цена", render: (r) => (r.error_field === "cost" ? fix(r, "cost", "Закупочная цена", raw(r.line)?.cost ?? "") : r.cost === null ? <span className="uk-imp-muted">не указана</span> : formatMoney(r.cost).replace(/\s₸$/, "")) },
      { key: "price", title: "Цена продажи", render: (r) => (r.error_field === "price" ? fix(r, "price", "Цена", raw(r.line)?.price ?? "") : r.price === null ? "—" : formatMoney(r.price).replace(/\s₸$/, "")) },
    ],
    // Строки и исправления меняются вместе с проверкой.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows],
  );
  const [view, saveView] = useStoredView("import.rows", columns);

  if (error && !doc) return <ErrorBanner message={error} />;
  if (!doc || !refs) {
    return (
      <div className="uk-table-wrap uk-list-skeleton" aria-busy="true" aria-label="Загрузка">
        <Skeleton />
        <Skeleton />
      </div>
    );
  }
  if (doc.status !== "draft") {
    return <ErrorBanner message={`Приход${numSuffix(doc.number)} уже проведён — загрузить строки можно только в черновик`} />;
  }

  const shown = check ? (tab === "errors" ? check.rows.filter((r) => r.status === "error") : check.rows) : [];
  const perPage = view.perPage;
  const pageRows = shown.slice(page * perPage, (page + 1) * perPage);
  const ready = check?.ready ?? 0;

  return (
    <>
      {/* Номер прихода и выход: новый пустой приход — «Отмена» (черновик удаляется), открытый — «Назад к приходу»
          (замечания 67, 68 к b1.6). */}
      <div className="uk-imp-head">
        <h1 className="uk-imp-title">{doc.number === null ? "Новый приход из Excel" : `Из Excel в приход${numSuffix(doc.number)}`}</h1>
        {fresh ? (
          // Загруженные строки не выбрасываются молча (замечание 219).
          <Button variant="secondary" onClick={() => (file ? setAskCancel(true) : location.replace(stockHref("receipts")))}>
            Отмена
          </Button>
        ) : (
          <a className="uk-btn uk-btn--secondary" href={stockHref("receipts", id)}>
            Назад к приходу
          </a>
        )}
      </div>
      <div className="uk-imp-steps">
        {/* Шаг — блок, действие — кнопка внутри (ADR-0036 п. 1; замечание 213). */}
        {/* ✓ у шага 1 — только когда образец скачали; свой файл без образца ✓ не ставит (замечание 302). */}
        <div className="uk-imp-step" data-done={downloaded ? "true" : undefined}>
          <span className="uk-imp-step__no">Шаг 1{downloaded ? " ✓" : ""}</span>
          <b>Скачайте шаблон</b>
          <span>{TEMPLATE}</span>
          <Button
            variant="secondary"
            onClick={() => {
              // ✓ — только когда файл сохранили, а не когда окно сохранения закрыли (замечание 57 к b1.2).
              void saveFile(TEMPLATE, template(refs), XLSX_MIME).then((saved) => saved && setDownloaded(true));
            }}
          >
            Скачать шаблон
          </Button>
        </div>
        <div className="uk-imp-step" data-done={file ? "true" : undefined}>
          <span className="uk-imp-step__no">Шаг 2{file ? " ✓" : ""}</span>
          <b>Загрузите файл</b>
          <span>{file ? `${file.file_name} · ${file.rows.length} ${plural(file.rows.length, LINES)}` : ".xlsx или .csv, до 5 000 строк"}</span>
          <Button variant="secondary" disabled={Boolean(busy)} onClick={() => input.current?.click()}>
            {file ? "Выбрать другой файл" : "Выбрать файл"}
          </Button>
        </div>
        <div className="uk-imp-step" data-active={check ? "true" : undefined} aria-disabled={check ? undefined : "true"}>
          <span className="uk-imp-step__no">Шаг 3</span>
          <b>Проверьте и добавьте</b>
          <span>
            {check
              ? `${check.ready} ${plural(check.ready, ["готова", "готовы", "готовы"])} · ${check.errors} с ${check.errors === 1 ? "ошибкой" : "ошибками"}`
              : "после загрузки файла"}
          </span>
        </div>
        <input
          ref={input}
          type="file"
          hidden
          aria-label="Файл прихода"
          accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void pick(f);
            e.target.value = "";
          }}
        />
      </div>
      {error && <ErrorBanner message={error} />}
      {busy && (
        <div className="uk-imp-busy" role="status">
          {busy}
        </div>
      )}
      {!check ? (
        <div className="uk-table-wrap">
          <EmptyState text={file ? "Сопоставьте столбцы — и здесь появятся строки" : "Загрузите файл — здесь появятся строки"} />
        </div>
      ) : (
        <>
          <div className="uk-imp-tabs">
            <Segmented
              label="Строки"
              value={tab}
              options={[
                ["errors", `С ошибками · ${check.errors}`],
                ["all", `Все · ${check.rows.length}`],
              ] as const}
              onChange={(t) => {
                setTab(t);
                setPage(0);
              }}
            />
            <div className="uk-imp-tabs__tools">
              <Button variant="text" disabled={Boolean(busy)} onClick={() => setMapOpen(true)}>
                Сопоставление столбцов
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
              <EmptyState text="Ошибок нет — все строки готовы" />
            </div>
          ) : (
            <DataTable
              caption="Строки файла"
              columns={columns}
              rows={pageRows}
              rowKey={(r) => String(r.line)}
              rowTone={(r) => (r.status === "error" ? "error" : undefined)}
              order={view.order}
              hidden={view.hidden}
              minWidth={980}
              footer={<Pager page={page} pageSize={perPage} total={shown.length} unit={plural(shown.length, LINES)} onPage={setPage} />}
            />
          )}
          <div className="uk-imp-foot">
            <span>{check.errors ? "Строки с ошибками можно исправить здесь или пропустить" : `Готово: ${check.qty} ${plural(check.qty, ["пара", "пары", "пар"])}`}</span>
            <Button variant="primary" size="lg" disabled={!ready || Boolean(busy)} onClick={() => void apply()}>
              Добавить {ready} {plural(ready, LINES_ACC)} в приход
            </Button>
          </div>
        </>
      )}
      {askCancel && file && (
        <ConfirmDialog
          title="Отменить загрузку?"
          text={`Строки из файла «${file.file_name}» (${file.rows.length} ${plural(file.rows.length, LINES)}) не попадут в приход.`}
          okLabel="Отменить загрузку"
          pin={false}
          onConfirm={async () => location.replace(stockHref("receipts"))}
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
