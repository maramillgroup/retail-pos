import { useState, type ReactNode } from "react";
import {
  PhotoPicker,
  AppFrame,
  ColumnMapDialog,
  ColumnsMenu,
  ConfirmDialog,
  DataTable,
  DocHeader,
  DocSection,
  DocTotals,
  DoneBanner,
  FilterChips,
  FilterField,
  FilterPanel,
  FoundLine,
  ListToolbar,
  PageLead,
  PanelRow,
  PanelSection,
  PlusButton,
  ProductCell,
  SectionTabs,
  ExcelSheet,
  PrintExportDialog,
  ShareSheet,
  Sidebar,
  SidePanel,
  StatusPill,
  ToolButton,
  TopBar,
  TopBarSearch,
  type Column,
  type PrintFormOption,
  type PrintPartOption,
  type SheetSettings,
  type SidebarItem,
  sheetOrientation,
  tableSheet,
} from "@retail/ui-kit";
import {
  RECEIPTS,
  RECEIPT12_HISTORY,
  RECEIPT12_LINES,
  RECEIPT_HISTORY,
  RECEIPT_LINES,
  WRITEOFF_HISTORY,
  WRITEOFF_LINES,
  type DocLine,
  type HistRow,
  type ListRow,
  type WriteoffLine,
} from "./data";

/**
 * Витрина ui-kit (ТЗ 12.7, шаг 4): компоненты, собранные в экраны склада на данных макетов. Экран
 * выбирается параметром `?s=`: TopBar, Sidebar, ReceiptList, Receipt, ReceiptDone, WriteoffDoc, ColumnMap.
 * Состояния открываются нажатием — так же, как на холсте; автотест снимает их и кладёт рядом с макетом.
 */
export function Showcase() {
  const scene = new URLSearchParams(window.location.search).get("s") ?? "index";
  switch (scene) {
    case "TopBar":
      return (
        <div style={{ height: "100vh", background: "#FFFFFF" }}>
          <Top crumbs={[{ label: "Склад", href: "#" }, { label: "Приёмка", href: "#" }, { label: "Приёмка № 13" }]} />
        </div>
      );
    case "Sidebar":
      // Артборд Sidebar на холсте — режим «иконки», открыт раздел «Главная».
      return (
        <div style={{ height: "100vh", width: 240, background: "#FFFFFF" }}>
          <Sidebar mode="icons" peek={false} onPeek={noop} rmkHref="#" items={NAV} active="home" />
        </div>
      );
    case "ReceiptList":
      return <ReceiptList />;
    case "Receipt":
      return <ReceiptDoc />;
    case "ReceiptDone":
      return <ReceiptDone />;
    case "WriteoffDoc":
      return <WriteoffDoc />;
    case "ColumnMap":
      return <ColumnMap />;
    case "Drag":
      return <Drag />;
    default:
      return <Index />;
  }
}

function Index() {
  return (
    <main style={{ padding: 32, display: "flex", flexDirection: "column", gap: 8 }}>
      <h1>Витрина ui-kit</h1>
      {["TopBar", "Sidebar", "ReceiptList", "Receipt", "ReceiptDone", "WriteoffDoc", "ColumnMap", "Drag"].map((s) => (
        <a key={s} href={`?s=${s}`}>
          {s}
        </a>
      ))}
    </main>
  );
}

const NAV: SidebarItem[] = [
  { key: "home", label: "Главная", href: "#", icon: "home" },
  { key: "sales", label: "Продажи", href: "#", icon: "sales" },
  { key: "stock", label: "Склад", href: "#", icon: "stock" },
  { key: "money", label: "Деньги", href: "#", icon: "money" },
  { key: "analytics", label: "Аналитика", href: "#", icon: "analytics" },
  { key: "staff", label: "Персонал", href: "#", icon: "staff" },
  { key: "assistant", label: "Помощник", href: "#", icon: "assistant" },
  { key: "settings", label: "Настройки", href: "#", icon: "settings" },
];

const STORE = "[НАЗВАНИЕ МАГАЗИНА]";
const noop = () => undefined;

function Top({ crumbs }: { crumbs: { label: string; href?: string }[] }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <TopBar
      crumbs={crumbs}
      onToggleMenu={noop}
      onBack={noop}
      onForward={noop}
      search={<TopBarSearch value={q} onChange={setQ} open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} sections={[]} ready />}
      storeName={STORE}
      userName="Михаил"
      userLine={`Владелец · ${STORE}, Степногорск`}
      menu={[
        { label: "Сменить пользователя", icon: "lock" },
        { label: "Сменить свой PIN-код", icon: "key" },
        { label: "Настройки", icon: "settings" },
        { label: "Другие магазины — позже", later: true },
      ]}
    />
  );
}

function Side() {
  return <Sidebar mode="full" peek={false} onPeek={noop} rmkHref="#" items={NAV} active="stock" />;
}

function Frame({ crumbs, children }: { crumbs: { label: string; href?: string }[]; children: ReactNode }) {
  return (
    <div style={{ height: "100vh" }}>
      <AppFrame topbar={<Top crumbs={crumbs} />} sidebar={<Side />}>
        {children}
      </AppFrame>
    </div>
  );
}

const STOCK_TABS = [
  { key: "products", label: "Товары", href: "#" },
  { key: "receipt", label: "Приёмка", href: "#" },
  { key: "writeoff", label: "Списание", href: "#" },
  { key: "inventory", label: "Инвентаризация", href: "#" },
  { key: "places", label: "Места хранения", href: "#" },
  { key: "revalue", label: "Переоценка", href: "#" },
  { key: "suppliers", label: "Поставщики", href: "#" },
];

const LIST_COLUMNS: Column<ListRow>[] = [
  { key: "no", title: "№", render: (r) => r.no },
  { key: "d", title: "Дата", render: (r) => r.d },
  { key: "types", title: "Типы товаров", wrap: true, minWidth: 160, render: (r) => r.types },
  { key: "qty", title: "Кол-во", wrap: true, render: (r) => r.qty },
  { key: "cost", title: "Сумма закупа", render: (r) => <span style={{ fontWeight: 600 }}>{r.cost}</span> },
  { key: "price", title: "В ценах продажи", render: (r) => r.price },
  { key: "lbl", title: "Этикетки", render: (r) => r.lbl },
  { key: "st", title: "Статус", render: (r) => (r.draft ? <StatusPill kind="warn">Черновик</StatusPill> : <StatusPill kind="ok">Проведён</StatusPill>) },
];
const LIST_ORDER = LIST_COLUMNS.map((c) => c.key);

function ReceiptList() {
  const [filters, setFilters] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [share, setShare] = useState(false);
  const [cols, setCols] = useState({ order: LIST_ORDER, hidden: [] as string[], perPage: 50 });
  const chosen = RECEIPTS.filter((r) => sel.has(r.no));
  const listRows = (sel.size ? chosen : RECEIPTS).map((r) => [r.no, r.d, r.types, r.qty, r.cost, r.price, r.lbl, r.draft ? "Черновик" : "Проведён"]);
  return (
    <Frame crumbs={[{ label: "Склад", href: "#" }, { label: "Приёмка" }]}>
      <SectionTabs label="Склад" tabs={STOCK_TABS} current="receipt" />
      <PageLead>Поступление товара от поставщиков. Проведённая приёмка увеличивает остатки и формирует себестоимость товара</PageLead>
      <ListToolbar
        search=""
        onSearch={noop}
        placeholder="Поиск: номер, поставщик, товар, артикул"
        filterCount={1}
        filtersOpen={filters}
        onToggleFilters={() => setFilters(!filters)}
        columns={
          <ColumnsMenu
            columns={LIST_COLUMNS.map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
            order={cols.order}
            hidden={cols.hidden}
            perPage={cols.perPage}
            onChange={(n) => setCols({ order: n.order, hidden: n.hidden, perPage: n.perPage ?? 50 })}
            onReset={() => setCols({ order: LIST_ORDER, hidden: [], perPage: 50 })}
          />
        }
        onShare={() => setShare(true)}
        shareCount={sel.size || undefined}
        plus={
          <PlusButton
            label="Новая приёмка"
            items={[
              { label: "Новая приёмка", onClick: noop },
              { label: "Из Excel", onClick: noop },
              { label: "По фото накладной", onClick: noop },
            ]}
          />
        }
      />
      {filters && (
        <FilterPanel onReset={noop} onShow={() => setFilters(false)} showLabel="Показать 6 приёмок">
          <FilterField label="Период">
            {(id) => (
              <div className="uk-fp__pair">
                <input id={id} className="uk-fp__input" defaultValue="01.11.2026" aria-label="С" />
                <input className="uk-fp__input" defaultValue="24.11.2026" aria-label="По" />
              </div>
            )}
          </FilterField>
          <Choice label="Поставщик" options={["Все", "[ПОСТАВЩИК 1]", "[ПОСТАВЩИК 2]"]} />
          <Choice label="Статус" options={["Все", "Черновик", "Проведён"]} />
          <Choice label="Этикетки" options={["Не важно", "Напечатаны", "Не напечатаны"]} />
          <Choice label="Как внесён" options={["Все", "Вручную", "Из Excel", "По фото (ИИ)"]} />
          <Choice label="Автор" options={["Все", "Айгерим", "Дана", "Михаил"]} />
        </FilterPanel>
      )}
      <FilterChips chips={[{ key: "period", label: "Ноябрь 2026", onRemove: noop }]} />
      <FoundLine
        count="6 приёмок"
        rest={["64 пары", "сумма закупа 1 051 000 ₸"]}
        selected={chosen.length ? [String(chosen.length), `${chosen.reduce((a, r) => a + r.pairs, 0)} пар`, `сумма закупа ${chosen.map((r) => r.cost).join(" + ")}`] : null}
      />
      <DataTable
        caption="Приёмки"
        columns={LIST_COLUMNS}
        rows={RECEIPTS}
        rowKey={(r) => r.no}
        rowHref={() => "#"}
        rowLabel={(r) => `Приёмка ${r.no}`}
        selected={sel}
        onSelect={setSel}
        order={cols.order}
        hidden={cols.hidden}
        minWidth={1100}
      />
      {share && (
        <PrintExportDialog
          title="Приёмки"
          subtitle={sel.size ? `Выбрано: ${sel.size} · Ноябрь 2026` : "Весь список · 6 приёмок · Ноябрь 2026"}
          forms={[{ key: "table", title: sel.size ? "Таблица — выбранные строки" : "Таблица как на экране", kind: "sheet" }]}
          preview={(c) =>
            c.file === "xlsx" ? (
              <ExcelSheet sheets={[tableSheet({ name: "Приёмки", title: "Приёмки · Ноябрь 2026", header: LIST_HEAD, rows: listRows })]} />
            ) : (
              <ShareSheet
                settings={sheetSettings(LIST_HEAD.length)}
                storeName={STORE}
                storeLine="ИИН/БИН ____________ · г. [ГОРОД]"
                title="Приёмки"
                subtitle="Весь список · 6 приёмок · Ноябрь 2026"
                head={LIST_HEAD}
                rows={listRows}
                date="24.11.2026"
              />
            )
          }
          onDone={() => setShare(false)}
          onClose={() => setShare(false)}
        />
      )}
    </Frame>
  );
}

function Choice({ label, options }: { label: string; options: string[] }) {
  return (
    <FilterField label={label}>
      {(id) => (
        <select id={id} className="uk-fp__input">
          {options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      )}
    </FilterField>
  );
}

const LIST_HEAD = ["№", "Дата", "Типы товаров", "Кол-во", "Сумма закупа", "В ценах продажи", "Этикетки", "Статус"];
const sheetSettings = (columns: number): SheetSettings => ({ orientation: sheetOrientation(columns), margins: "normal", logo: true, signatures: false });

const HIST_COLUMNS: Column<HistRow>[] = [
  { key: "when", title: "Дата и время", width: 160, render: (h) => h.when },
  { key: "what", title: "Действие", render: (h) => <span style={{ fontWeight: 600 }}>{h.what}</span> },
  { key: "who", title: "Сотрудник", render: (h) => h.who },
  { key: "conf", title: "Подтверждение", render: (h) => h.conf },
  { key: "note", title: "Комментарий", render: (h) => <span style={{ color: "var(--ink-2)" }}>{h.note}</span> },
];

function History({ rows }: { rows: HistRow[] }) {
  const order = HIST_COLUMNS.map((c) => c.key);
  return (
    <DocSection title="История" label="История" tools={<GearOnly columns={HIST_COLUMNS} order={order} />}>
      <DataTable caption="История документа" columns={HIST_COLUMNS} rows={rows} rowKey={(h) => h.when + h.what} minWidth={720} />
    </DocSection>
  );
}

function GearOnly<T>({ columns, order }: { columns: Column<T>[]; order: string[] }) {
  const [state, setState] = useState({ order, hidden: [] as string[] });
  return (
    <ColumnsMenu
      columns={columns.filter((c) => c.title).map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
      order={state.order}
      hidden={state.hidden}
      onChange={(n) => setState({ order: n.order, hidden: n.hidden })}
      onReset={() => setState({ order, hidden: [] })}
    />
  );
}

function lineColumns(edit: boolean): Column<DocLine>[] {
  const cols: Column<DocLine>[] = [
    { key: "product", title: "Товар", render: (l) => <ProductCell name={l.name} article={l.sku} /> },
    { key: "size", title: "Размер", render: (l) => <b>{l.size}</b> },
    { key: "qty", title: "Кол-во", render: (l) => <b>{l.qty}</b> },
    { key: "place", title: "Место", render: (l) => l.place },
    { key: "cost", title: "Закупочная цена", render: (l) => l.cost },
    { key: "price", title: "Цена продажи", render: (l) => l.price },
    { key: "sum", title: "Сумма закупа", align: "right", render: (l) => <b>{l.sum}</b> },
  ];
  cols.push({
    key: "x",
    title: "",
    width: 52,
    render: () =>
      edit ? (
        <button type="button" className="uk-rowx" aria-label="Убрать из документа">
          ×
        </button>
      ) : null,
  });
  return cols;
}

const RECEIPT_FORMS: PrintFormOption[] = [
  { key: "form", title: "Приёмка", desc: "наш вид, с ценами продажи", kind: "sheet" },
  { key: "z1", title: "Приходный ордер (З-1)", desc: "официальная форма для бухгалтерии", kind: "sheet" },
];
const RECEIPT_PARTS: PrintPartOption[] = [
  { key: "hist", label: "История изменений" },
  { key: "photos", label: "Фото товаров" },
];
const LINE_HEAD = ["Товар", "Размер", "Кол-во", "Место", "Закупочная цена", "Цена продажи", "Сумма закупа"];

function DocShare({ title, subtitle, lines, onClose }: { title: string; subtitle: string; lines: DocLine[]; onClose: () => void }) {
  const rows = lines.map((l) => [`${l.name} · арт. ${l.sku}`, l.size, l.qty, l.place, l.cost, l.price, l.sum]);
  return (
    <PrintExportDialog
      title={title}
      subtitle={subtitle}
      forms={RECEIPT_FORMS}
      parts={RECEIPT_PARTS}
      preview={(c) =>
        c.file === "xlsx" ? (
          <ExcelSheet sheets={[tableSheet({ name: "Приёмка", title, header: LINE_HEAD, rows })]} />
        ) : (
          <ShareSheet
            settings={{ ...sheetSettings(LINE_HEAD.length), signatures: true }}
            storeName={STORE}
            storeLine="ИИН/БИН ____________ · г. [ГОРОД]"
            title={title}
            subtitle={subtitle}
            head={LINE_HEAD}
            rows={rows}
            date="24.11.2026"
          />
        )
      }
      onDone={onClose}
      onClose={onClose}
    />
  );
}

function ReceiptDoc() {
  const [share, setShare] = useState(false);
  const [row, setRow] = useState<DocLine | null>(null);
  const [posted, setPosted] = useState(false);
  const cols = lineColumns(!posted);
  const order = cols.map((c) => c.key);
  return (
    <Frame crumbs={[{ label: "Склад", href: "#" }, { label: "Приёмка", href: "#" }, { label: "Приёмка № 13" }]}>
      <DocHeader
        title="Приёмка № 13"
        status={posted ? <StatusPill kind="ok">Проведён</StatusPill> : <StatusPill kind="warn">Черновик</StatusPill>}
        meta={posted ? "20.11.2026 · [ПОСТАВЩИК] · 10 пар · только просмотр" : "20.11.2026 · [ПОСТАВЩИК] · 10 пар"}
        saved={posted ? undefined : "Сохранено · 17:52"}
        actions={
          posted ? (
            <>
              <ToolButton icon="share" label="Печать и экспорт" popup="dialog" onClick={() => setShare(true)} />
              <ToolButton icon="xCircle" kind="danger" label="Отменить проведение" />
            </>
          ) : (
            <>
              <ToolButton icon="checkCircle" kind="primary" label="Провести" onClick={() => setPosted(true)} />
              <ToolButton icon="share" label="Печать и экспорт" popup="dialog" onClick={() => setShare(true)} />
              <ToolButton icon="trash" kind="danger" label="Удалить черновик" href="#" />
            </>
          )
        }
      />
      {posted && <DoneBanner strong="Проведён 24.11 в 16:10.">Остатки увеличены, товары в продаже.</DoneBanner>}
      <DocSection
        title="Позиции · 4"
        label="Позиции"
        tools={
          <>
            {!posted && <ToolButton icon="plusBold" kind="primary" label="Добавить товар" />}
            <GearOnly columns={cols} order={order} />
          </>
        }
      >
        <DataTable caption="Позиции документа" columns={cols} rows={RECEIPT_LINES} rowKey={(l) => l.key} onRowClick={setRow} rowLabel={(l) => `${l.name}, размер ${l.size}`} minWidth={960} />
      </DocSection>
      <DocTotals
        items={[
          { label: "Количество", value: "10" },
          { label: "Сумма закупа", value: "152 000 ₸" },
          { label: "В ценах продажи", value: "266 000 ₸" },
          { label: "Наценка", value: "75 %" },
        ]}
      />
      <History rows={posted ? [...RECEIPT_HISTORY, { when: "24.11, 16:10", what: "Проведение", who: "Дана", conf: "—", note: "—" }] : RECEIPT_HISTORY} />
      {share && <DocShare title="Приёмка № 13" subtitle="20.11.2026 · [ПОСТАВЩИК] · 10 пар" lines={RECEIPT_LINES} onClose={() => setShare(false)} />}
      {row && <ProductPanel line={row} onClose={() => setRow(null)} />}
    </Frame>
  );
}

function ProductPanel({ line, onClose }: { line: DocLine; onClose: () => void }) {
  const field = (label: string, value: string, required?: boolean) => (
    <PanelRow label={label} required={required}>
      {(id) => <input id={id} defaultValue={value} />}
    </PanelRow>
  );
  const choice = (label: string, value: string) => (
    <PanelRow label={label} required>
      {(id) => (
        <select id={id} defaultValue={value}>
          <option>{value}</option>
        </select>
      )}
    </PanelRow>
  );
  return (
    <SidePanel
      title="Изменить товар"
      subtitle={`${line.name} · в этой приёмке`}
      onClose={onClose}
      footerStart={
        <button type="button" className="uk-btn48 uk-btn48--warn">
          Убрать из документа
        </button>
      }
      footer={
        <button type="button" className="uk-btn48 uk-btn48--primary">
          Сохранить · 4 пары
        </button>
      }
    >
      <PanelSection title="Фото">
        <div style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
          <span role="img" aria-label="Фото товара" style={{ flex: "0 0 140px", width: 140, height: 140, borderRadius: 12, background: "#E2E2DB" }} />
          <button type="button" aria-label="Добавить фото" style={{ width: 64, height: 64, borderRadius: 10, border: "2px dashed #C9C9C2", background: "#FFFFFF", color: "#5E5E58", font: "inherit", fontSize: 22 }}>
            +
          </button>
        </div>
      </PanelSection>
      <PanelSection title="Товар">
        {field("Название", line.name, true)}
        {field("Артикул", line.sku, true)}
        {choice("Категория", "Обувь")}
        {field("Тип", "Сапоги", true)}
        {choice("Пол", "Женское")}
        {choice("Сезон", "Зима")}
      </PanelSection>
      <PanelSection title="Характеристики">
        {field("Цвет", "чёрный")}
        {field("Материал", "кожа, натуральный мех")}
        {field("Бренд", "[ПРОИЗВОДИТЕЛЬ 3]")}
        {field("Страна", "Россия")}
      </PanelSection>
      <PanelSection title="Цена и место">
        {field("Закупочная цена, за ед.", line.cost)}
        {field("Цена продажи", line.price)}
        {field("Место", line.place)}
      </PanelSection>
    </SidePanel>
  );
}

function ReceiptDone() {
  const [share, setShare] = useState(false);
  const [unpost, setUnpost] = useState(false);
  const cols = lineColumns(false);
  return (
    <Frame crumbs={[{ label: "Склад", href: "#" }, { label: "Приёмка", href: "#" }, { label: "Приёмка № 12" }]}>
      <DocHeader
        title="Приёмка № 12"
        status={<StatusPill kind="ok">Проведён</StatusPill>}
        meta="18.11.2026 · [ПОСТАВЩИК 1] · 12 пар · только просмотр"
        actions={
          <>
            <ToolButton icon="share" label="Печать и экспорт" popup="dialog" onClick={() => setShare(true)} />
            <ToolButton icon="xCircle" kind="danger" label="Отменить проведение" onClick={() => setUnpost(true)} />
          </>
        }
      />
      <DoneBanner strong="Проведён 18.11 в 14:20.">Остатки увеличены, товары в продаже.</DoneBanner>
      <DocSection title="Позиции · 6" label="Позиции" tools={<GearOnly columns={cols} order={cols.map((c) => c.key)} />}>
        <DataTable caption="Позиции документа" columns={cols} rows={RECEIPT12_LINES} rowKey={(l) => l.key} onRowClick={noop} rowLabel={(l) => `${l.name}, размер ${l.size}`} minWidth={960} />
      </DocSection>
      <DocTotals
        items={[
          { label: "Количество", value: "12" },
          { label: "Сумма закупа", value: "173 000 ₸" },
          { label: "В ценах продажи", value: "309 500 ₸" },
          { label: "Наценка", value: "79 %" },
        ]}
      />
      <History rows={RECEIPT12_HISTORY} />
      {share && <DocShare title="Приёмка № 12" subtitle="18.11.2026 · [ПОСТАВЩИК 1] · 12 пар" lines={RECEIPT12_LINES} onClose={() => setShare(false)} />}
      {unpost && (
        <ConfirmDialog
          title="Отменить проведение приёмки?"
          text="Остатки уменьшатся обратно, документ станет черновиком. Если товар уже продан — отменить нельзя."
          okLabel="Отменить проведение"
          onConfirm={async () => setUnpost(false)}
          onClose={() => setUnpost(false)}
        />
      )}
    </Frame>
  );
}

const WRITEOFF_COLUMNS: Column<WriteoffLine>[] = [
  { key: "product", title: "Товар", render: (l) => <ProductCell name={l.name} article={l.sku} /> },
  { key: "size", title: "Размер", render: (l) => <b>{l.size}</b> },
  { key: "qty", title: "Кол-во", render: (l) => <b>{l.qty}</b> },
  { key: "place", title: "Место", render: (l) => l.place },
  { key: "supplier", title: "Поставщик", render: (l) => l.supplier },
  { key: "reason", title: "Причина", render: (l) => <StatusPill kind={l.reason === "Брак" ? "warn" : "mute"}>{l.reason}</StatusPill> },
  { key: "photo", title: "Фото", render: (l) => l.photo },
  { key: "cost", title: "Себестоимость", align: "right", render: (l) => <b>{l.cost}</b> },
  {
    key: "x",
    title: "",
    width: 52,
    render: () => (
      <button type="button" className="uk-rowx" aria-label="Убрать из документа">
        ×
      </button>
    ),
  },
];

function WriteoffDoc() {
  const [post, setPost] = useState(false);
  return (
    <Frame crumbs={[{ label: "Склад", href: "#" }, { label: "Списание", href: "#" }, { label: "Списание № 7" }]}>
      <DocHeader
        title="Списание № 7"
        status={<StatusPill kind="warn">Черновик</StatusPill>}
        meta="24.11.2026 · 2 пары"
        saved="Сохранено · 17:52"
        actions={
          <>
            <ToolButton icon="checkCircle" kind="primary" label="Провести" onClick={() => setPost(true)} />
            <ToolButton icon="share" label="Печать и экспорт" popup="dialog" />
            <ToolButton icon="trash" kind="danger" label="Удалить черновик" href="#" />
          </>
        }
      />
      <DocSection
        title="Позиции · 2"
        label="Позиции"
        tools={
          <>
            <ToolButton icon="plusBold" kind="primary" label="Добавить товар" />
            <GearOnly columns={WRITEOFF_COLUMNS} order={WRITEOFF_COLUMNS.map((c) => c.key)} />
          </>
        }
      >
        <DataTable caption="Позиции документа" columns={WRITEOFF_COLUMNS} rows={WRITEOFF_LINES} rowKey={(l) => l.key} onRowClick={noop} rowLabel={(l) => `${l.name}, размер ${l.size}`} minWidth={960} />
      </DocSection>
      <DocTotals
        items={[
          { label: "Количество", value: "2" },
          { label: "По себестоимости", value: "−20 500 ₸" },
        ]}
      />
      <History rows={WRITEOFF_HISTORY} />
      {post && <ConfirmDialog variant="pin" title="Провести списание" okLabel="Подтвердить" danger={false} onConfirm={async () => setPost(false)} onClose={() => setPost(false)} />}
    </Frame>
  );
}

/**
 * Окно «ваш столбец → поле программы» (ADR-0028 п. 6): в макете ImportExcel его нет — сначала показывается здесь.
 * Файл с непривычными заголовками: «Кат.», «Опт», «Розница», «Примечание» программа не узнала.
 */
const MAP_FIELDS = [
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

function ColumnMap() {
  const headers = ["Артикул", "Название", "Кат.", "Тип", "Цвет", "Материал", "Размеры", "Опт", "Розница", "Подошва", "Подкладка", "Примечание"];
  const samples = ["4102", "Ботильоны лак, бордо", "Обувь", "Ботильоны", "бордо", "лак", "36, 36,5, 37×2", "11 500", "23 000", "резина", "байка", "новая коллекция"];
  const initial: (string | null)[] = ["article", "name", null, "type", "color", "material", "sizes", null, null, null, null, null];
  const [value, setValue] = useState(initial);
  const [open, setOpen] = useState(true);
  return (
    <div style={{ height: "100vh", background: "#F6F6F3" }}>
      {open && <ColumnMapDialog fileName="ИТ_1-20.xlsx" headers={headers} samples={samples} fields={MAP_FIELDS} value={value} unknown={initial.filter((v) => v === null).length} custom={{ key: "attr", title: "Своя характеристика" }} customFor={initial.map((v) => v === null)} onChange={setValue} onApply={() => setOpen(false)} onClose={() => setOpen(false)} />}
    </div>
  );
}

/**
 * Перетаскивание (проверка на macOS, workflow «Приложение на macOS»): ⚙ «Столбцы» над таблицей и фото товара.
 * Сервер не нужен — проверяется сам компонент ui-kit в WebKit (как Safari и окно программы на Mac) и Chromium.
 */
function Drag() {
  const cols = [
    { key: "no", title: "№", locked: true },
    { key: "date", title: "Дата" },
    { key: "qty", title: "Кол-во" },
    { key: "sum", title: "Сумма закупа" },
  ];
  const [order, setOrder] = useState(cols.map((c) => c.key));
  const [hidden, setHidden] = useState<string[]>([]);
  const dot = (c: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="${c}"/></svg>`)}`;
  const [photos, setPhotos] = useState([dot("#c0392b"), dot("#27ae60"), dot("#2980b9")]);
  const columns: Column<{ id: string }>[] = cols.map((c) => ({ key: c.key, title: c.title, render: () => c.title }));
  return (
    <main style={{ padding: 32, background: "#F6F6F3", minHeight: "100vh", display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <ColumnsMenu
          columns={cols}
          order={order}
          hidden={hidden}
          onChange={(n) => {
            setOrder(n.order);
            setHidden(n.hidden);
          }}
          onReset={() => {
            setOrder(cols.map((c) => c.key));
            setHidden([]);
          }}
        />
      </div>
      <DataTable caption="Порядок столбцов" columns={columns} rows={[{ id: "1" }]} rowKey={(r) => r.id} order={order} hidden={hidden} />
      <div style={{ width: 420 }}>
        <PhotoPicker
          urls={photos}
          onMove={(from, to) =>
            setPhotos((p) => {
              const next = [...p];
              const [x] = next.splice(from, 1);
              next.splice(to, 0, x);
              return next;
            })
          }
        />
      </div>
    </main>
  );
}
