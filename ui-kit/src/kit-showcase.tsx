import { useEffect, useState, type ReactNode } from "react";
import { BUTTON_KINDS, Checkbox, ChoiceTile, Pill, Segmented } from "./buttons";
import { CardScreen } from "./card-screen";
import { BarChart, CardRow, ChartCard, ChartLegend, FeedList, HeatMap, ShareBars, SizeTiles } from "./charts";
import { Banner, Button, EmptyState, ErrorBanner, IconButton, KpiCards, SelectBox, Skeleton, TextField } from "./components";
import { ConfirmDialog } from "./confirm";
import { DocHeader, DocSection, DocTotals, DocumentScreen, DoneBanner, ProductCell, ScreenLoading } from "./document";
import { SectionTabs } from "./frame";
import { Icon } from "./icons";
import { ColumnsMenu, DocActions, DocStatus, FoundLine, PlusButton, StatusPill, ToolButton } from "./list";
import { ListScreen } from "./list-screen";
import { FormPanel, PanelRow, PanelSection, PanelTable } from "./panel";
import { PickList } from "./picklist";
import { PinBox, PinEntry } from "./pin";
import {
  CheckReceipt,
  PosAsk,
  PosBack,
  PosBarButton,
  PosBills,
  PosButton,
  PosCard,
  PosChoice,
  PosConfirm,
  PosCrew,
  PosField,
  PosFill,
  PosItem,
  PosKey,
  PosLabel,
  PosLines,
  PosLink,
  PosMeta,
  PosModal,
  PosNote,
  PosNotice,
  PosPay,
  PosPayMethods,
  PosQty,
  PosResult,
  PosResults,
  PosRow,
  PosScan,
  PosScreen,
  PosShiftText,
  PosSize,
  PosStaff,
  PosStat,
  PosToast,
  PosTotal,
  type PosLine,
} from "./pos";
import { EntryScreen, SettingsCard, SettingsFoot, SettingsNote, SettingsRow, SettingsScreen } from "./settings-screen";
import { SizePills } from "./sizes";
import { ThemePicker, themeOf, type ThemeId } from "./theme";
import { NotifyBell, NotifyCenter, NotifyHomeBlock, type NotifyItem, type NotifySection } from "./notify";
import { DataTable, type Column } from "./table";

/**
 * Витрина ui-kit внутри приложения (§8, §12.7 п. 4; замечания 154–162): токены, согласованный набор кнопок (ADR-0036
 * п. 1) и каждый шаблон экрана во всех состояниях §8.6 — в светлой и тёмной теме. Данные выдуманные, запросов нет.
 */

const COLORS: [string, string][] = [
  ["ground", "фон окна"],
  ["surface", "карточки, панели"],
  ["surface-2", "шапка таблицы"],
  ["seg", "подложка сегментов"],
  ["row-hover", "строка под мышью"],
  ["row-selected", "выбранная строка"],
  ["key", "вторичная кнопка"],
  ["ink", "основной текст"],
  ["ink-2", "второстепенный текст"],
  ["muted", "подписи"],
  ["line", "рамки"],
  ["line-strong", "рамки полей"],
  ["accent", "главная кнопка"],
  ["accent-ink", "текстовая кнопка, ссылки"],
  ["accent-soft", "таблетка"],
  ["danger", "ошибки"],
  ["danger-strong", "опасная кнопка"],
  ["danger-soft", "фон ошибки"],
  ["ok", "проведён"],
  ["draft", "черновик"],
  ["warn", "предупреждение"],
  ["offline", "нет связи (точка)"],
  ["warn", "предупреждение"],
  ["warn-soft", "фон предупреждения"],
  ["info", "сведения"],
  ["info-soft", "фон сведений"],
  ["rmk", "кнопка «КАССА»"],
  ["tooltip-bg", "подсказка"],
  ["paper", "лист печати"],
  ["paper-ink", "текст печати"],
];
const TEXTS = ["12", "13", "14", "16", "22", "24", "28", "32"];
const SPACES = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];
const RADII: [string, string][] = [
  ["radius", "8 px — кнопки, поля, таблетки фильтров"],
  ["radius-lg", "12 px — карточки, панели, окна"],
  ["radius-pill", "круглое — таблетки"],
];

const PARTS = [
  ["tokens", "Токены"],
  ["buttons", "Кнопки"],
  ["parts", "Детали"],
  ["list", "Список"],
  ["doc", "Документ"],
  ["card", "Карточка"],
  ["panel", "Панель"],
  ["settings", "Настройки"],
  ["entry", "Вход"],
  ["dialogs", "Окна"],
  ["pos", "Касса"],
  ["notify", "Уведомления"],
  ["charts", "Диаграммы"],
] as const;
type Part = (typeof PARTS)[number][0];

type Row = { id: string; no: number; date: string; who: string; qty: number; sum: string; status: "draft" | "posted" };
const ROWS: Row[] = [
  { id: "1", no: 14, date: "18.12.2026", who: "Обувь Плюс", qty: 12, sum: "264 000 ₸", status: "draft" },
  { id: "2", no: 13, date: "17.12.2026", who: "Степ Трейд", qty: 6, sum: "132 000 ₸", status: "posted" },
  { id: "3", no: 12, date: "15.12.2026", who: "Обувь Плюс", qty: 20, sum: "418 500 ₸", status: "posted" },
];
const LIST_COLUMNS: Column<Row>[] = [
  { key: "no", title: "№", align: "right", render: (r) => r.no, sortValue: (r) => r.no },
  { key: "date", title: "Дата", render: (r) => r.date },
  { key: "who", title: "Поставщик", render: (r) => r.who },
  { key: "qty", title: "Количество", align: "right", render: (r) => `${r.qty} пар` },
  { key: "sum", title: "Сумма закупа", align: "right", render: (r) => r.sum },
  { key: "status", title: "Статус", align: "center", render: (r) => <DocStatus status={r.status} /> },
];

type Line = { id: string; name: string; article: string; size: string; qty: number; cost: string; sum: string };
const LINES: Line[] = [
  { id: "1", name: "Ботильоны замшевые", article: "BT-2041", size: "37", qty: 2, cost: "12 000 ₸", sum: "24 000 ₸" },
  { id: "2", name: "Ботильоны замшевые", article: "BT-2041", size: "38", qty: 3, cost: "12 000 ₸", sum: "36 000 ₸" },
  { id: "3", name: "Туфли лодочки", article: "TF-118", size: "36,5", qty: 1, cost: "15 500 ₸", sum: "15 500 ₸" },
];
type Hist = { id: string; at: string; what: string; who: string };
const HISTORY: Hist[] = [
  { id: "1", at: "18.12.2026, 10:12", what: "Создание", who: "Марина" },
  { id: "2", at: "18.12.2026, 10:40", what: "Изменение", who: "Марина" },
  { id: "3", at: "18.12.2026, 10:42", what: "Проведение", who: "Дарья С." },
];
const HIST_COLUMNS: Column<Hist>[] = [
  { key: "at", title: "Дата и время", render: (h) => h.at },
  { key: "what", title: "Действие", render: (h) => <b>{h.what}</b> },
  { key: "who", title: "Сотрудник", render: (h) => h.who },
];

export function KitShowcase() {
  const [part, setPart] = useState<Part>("tokens");
  const [theme, setTheme] = useState<ThemeId>(() => themeOf(document.documentElement.dataset.theme));
  // Тема витрины — только пока она открыта: при выходе возвращается тема из «Мой профиль».
  useEffect(() => {
    const root = document.documentElement;
    const before = root.dataset.theme;
    return () => {
      if (before) root.dataset.theme = before;
      else delete root.dataset.theme;
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return (
    <div className="uk-kit">
      <div className="uk-kit__bar">
        <h1 className="uk-kit__h1">Витрина ui-kit</h1>
        {/* Разделы витрины — те же «Вкладки», что в приложении: лента со стрелками на узком окне (ADR-0036 п. 8). */}
        <SectionTabs label="Раздел витрины" current={part} tabs={PARTS.map(([key, label]) => ({ key, label }))} onSelect={(k) => setPart(k as Part)} />
        {/* Все девять тем (ADR-0045): та же деталь, что в «Внешний вид». */}
        <ThemePicker value={theme} onChange={setTheme} />
      </div>
      {part === "tokens" && <Tokens />}
      {part === "buttons" && <Buttons />}
      {part === "parts" && <Parts />}
      {part === "list" && <ListDemo />}
      {part === "doc" && <DocDemo />}
      {part === "card" && <CardDemo />}
      {part === "panel" && <PanelDemo />}
      {part === "settings" && <SettingsDemo />}
      {part === "entry" && <EntryDemo />}
      {part === "dialogs" && <DialogDemo />}
      {part === "pos" && <PosDemo />}
      {part === "notify" && <NotifyDemo />}
      {part === "charts" && <ChartsDemo />}
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="uk-kit__block" aria-label={title}>
      <h2 className="uk-kit__h2">{title}</h2>
      {children}
    </section>
  );
}

/** Переключатель состояний — один вид на всех вкладках витрины (замечание 158). */
function States<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[] }) {
  return <Segmented label={label} value={value} onChange={onChange} options={options} />;
}

function Tokens() {
  return (
    <>
      <Block title="Цвета">
        <div className="uk-kit__swatches">
          {COLORS.map(([c, where]) => (
            <div key={c} className="uk-kit__swatch">
              <span className="uk-kit__chip" style={{ background: `var(--${c})` }} />
              <span className="uk-kit__name">
                <code>--{c}</code>
                <span>{where}</span>
              </span>
            </div>
          ))}
        </div>
      </Block>
      <Block title="Текст">
        {TEXTS.map((t) => (
          <p key={t} className="uk-kit__type" style={{ fontSize: `var(--text-${t})` }}>
            {t} px · Приёмка № 14 · 264 000 ₸
          </p>
        ))}
      </Block>
      <Block title="Отступы">
        {SPACES.map((s) => (
          <div key={s} className="uk-kit__space">
            <code>--space-{s}</code>
            <span className="uk-kit__px">{Number(s) * 4} px</span>
            <span className="uk-kit__bar-fill" style={{ width: `var(--space-${s})` }} />
          </div>
        ))}
      </Block>
      <Block title="Скругления">
        <div className="uk-kit__swatches">
          {RADII.map(([r, what]) => (
            <div key={r} className="uk-kit__swatch">
              <span className="uk-kit__chip uk-kit__chip--line" style={{ borderRadius: `var(--${r})` }} />
              <span className="uk-kit__name">
                <code>--{r}</code>
                <span>{what}</span>
              </span>
            </div>
          ))}
        </div>
      </Block>
      <Block title="Высота кнопок и полей">
        <div className="uk-kit__row">
          <Button variant="secondary">40 px — обычная</Button>
          <Button variant="secondary" size="lg">
            48 px — внизу панелей и окон
          </Button>
        </div>
      </Block>
    </>
  );
}

function Kind({ name, where, children }: { name: string; where: string; children: ReactNode }) {
  return (
    <div className="uk-kit__kind" role="group" aria-label={name}>
      <div className="uk-kit__kind-head">
        <b>{name}</b>
        <span>{where}</span>
      </div>
      <div className="uk-kit__row">{children}</div>
    </div>
  );
}

function Buttons() {
  const [seg, setSeg] = useState<"full" | "icons" | "hidden">("full");
  const [size, setSize] = useState("37");
  const [tile, setTile] = useState("classic");
  const where = (k: string) => BUTTON_KINDS.find((b) => b[1] === k)?.[2] ?? "";
  return (
    <Block title="Кнопки — согласованный набор (ADR-0036)">
      <p className="uk-kit__note">Семь видов по §8.3 и плитка выбора. Других видов в программе нет; новый — только после согласования.</p>
      <Kind name="Главная" where={where("primary")}>
        <Button variant="primary">Провести</Button>
        <Button variant="primary" disabled>
          Недоступна
        </Button>
        <ToolButton icon="checkCircle" kind="primary" label="Провести" text="Провести" />
      </Kind>
      <Kind name="Вторичная" where={where("secondary")}>
        <Button variant="secondary">Изменить</Button>
        <Button variant="secondary" disabled>
          Недоступна
        </Button>
        <ToolButton icon="pencil" label="Изменить" text="Изменить" />
      </Kind>
      <Kind name="Опасная" where={where("danger")}>
        <Button variant="danger">Удалить</Button>
        <Button variant="danger" disabled>
          Недоступна
        </Button>
      </Kind>
      <Kind name="Текстовая" where={where("text")}>
        <Button variant="text">Сбросить фильтры</Button>
        <Button variant="text">+ Добавить характеристику</Button>
        <Button variant="text" disabled>
          Недоступна
        </Button>
      </Kind>
      <Kind name="Значок" where={where("icon")}>
        <IconButton label="Закрыть">
          <Icon name="close" size={18} />
        </IconButton>
        <ToolButton icon="gear" label="Столбцы" />
        <ToolButton icon="share" label="Поделиться" />
        <ToolButton icon="more" label="Ещё" />
        <ToolButton icon="filter" label="Фильтры" badge={2} />
      </Kind>
      <Kind name="Сегменты" where={where("segmented")}>
        <Segmented
          label="Меню слева (пример)"
          value={seg}
          onChange={setSeg}
          options={[
            ["full", "Полное"],
            ["icons", "Значки"],
            ["hidden", "Скрытое"],
          ] as const}
        />
      </Kind>
      <Kind name="Таблетка" where={where("pill")}>
        {["36", "37", "38", "39"].map((z) => (
          <Pill key={z} selected={size === z} onClick={() => setSize(z)}>
            {z}
          </Pill>
        ))}
        <Pill radio selected>
          Брак
        </Pill>
        <Pill radio selected={false}>
          Утеря или кража
        </Pill>
      </Kind>
      <Kind name="Плитка выбора" where={where("tile")}>
        <ChoiceTile title="Классика" meta="58 × 40 мм" desc="Название, размер, цена, штрихкод" selected={tile === "classic"} onClick={() => setTile("classic")} />
        <ChoiceTile title="Мини" meta="30 × 20 мм" desc="Цена и штрихкод" selected={tile === "mini"} onClick={() => setTile("mini")} />
      </Kind>
    </Block>
  );
}

function Parts() {
  const [part, setPart] = useState(true);
  return (
    <>
      <Block title="Статусы и размеры">
        <div className="uk-kit__row">
          <StatusPill kind="ok">Проведён</StatusPill>
          <StatusPill kind="warn">Черновик</StatusPill>
          <StatusPill kind="info">Новый</StatusPill>
          <StatusPill kind="mute">Нет в наличии</StatusPill>
          <SizePills sizes={[{ label: "36" }, { label: "37" }, { label: "38", off: true }, { label: "39" }]} />
        </div>
      </Block>
      <Block title="Сообщения">
        <Banner kind="info">Есть несохранённый черновик приёмки № 15</Banner>
        <Banner kind="warn">Нет связи с сервером — данные на 10:16</Banner>
        <Banner kind="error">Документ изменён на другом компьютере</Banner>
        <DoneBanner strong="Проведён">18.12.2026 в 10:42, Дарья С.</DoneBanner>
        <ErrorBanner message="Не удалось загрузить список" onRetry={() => undefined} />
        <EmptyState text="Приёмок пока нет" />
        <Skeleton />
      </Block>
      <Block title="Поля">
        <div className="uk-kit__fields">
          <TextField label="Название" defaultValue="Ботильоны замшевые" />
          <TextField label="Цена продажи" defaultValue="0" error="Укажите цену больше нуля" />
          <TextField label="Штрихкод" hint="13 цифр, создастся сам" />
          <PickList
            label="Поставщик"
            value="1"
            options={[
              ["1", "Обувь Плюс"],
              ["2", "Степ Трейд"],
              ["3", "Старый поставщик"],
            ]}
            off={{ "3": "не используется" }}
            onChange={() => undefined}
          />
          <label className="uk-kit__check">
            <Checkbox label="Весь раздел «Склад»" checked={!part} mixed={part} onChange={() => setPart(!part)} />
            Флажок — «частично»
          </label>
        </div>
      </Block>
    </>
  );
}

function ListDemo() {
  type St = "data" | "loading" | "empty" | "none" | "error" | "offline" | "denied";
  const [state, setState] = useState<St>("data");
  const [narrow, setNarrow] = useState<"wide" | "narrow">("wide");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set(["2"]));
  const [view, setView] = useState({ order: LIST_COLUMNS.map((c) => c.key), hidden: [] as string[] });
  const rows = state === "data" ? ROWS : [];
  return (
    <Block title="Шаблон «Список»">
      <div className="uk-kit__row">
        <States
          label="Состояние списка"
          value={state}
          onChange={setState}
          options={[
            ["data", "С данными"],
            ["loading", "Загрузка"],
            ["empty", "Пусто"],
            ["none", "Ничего не найдено"],
            ["error", "Ошибка"],
            ["offline", "Нет связи"],
            ["denied", "Нет прав"],
          ] as const}
        />
        <States
          label="Ширина"
          value={narrow}
          onChange={setNarrow}
          options={[
            ["wide", "Широкое окно"],
            ["narrow", "Узкое окно — «⋯»"],
          ] as const}
        />
      </div>
      <div className="uk-kit__frame">
        <SectionTabs
          label="Разделы (пример)"
          current="receipts"
          tabs={[
            { key: "products", label: "Товары", href: "#/kit" },
            { key: "receipts", label: "Приёмка", href: "#/kit" },
            { key: "writeoffs", label: "Списание", href: "#/kit" },
            { key: "count", label: "Инвентаризация" },
          ]}
        />
        <ListScreen
          lead="Приёмки товара от поставщиков: черновики и проведённые."
          toolbar={{
            search,
            onSearch: setSearch,
            placeholder: "Поиск по номеру, поставщику, товару",
            filterCount: state === "none" ? 1 : 0,
            filtersOpen: open,
            onToggleFilters: () => setOpen(!open),
            narrow: narrow === "narrow",
            columns: (
              <ColumnsMenu
                columns={LIST_COLUMNS.map((c) => ({ key: c.key, title: c.title, locked: c.key === "no" }))}
                order={view.order}
                hidden={view.hidden}
                onChange={(n) => setView({ order: n.order, hidden: n.hidden })}
                onReset={() => setView({ order: LIST_COLUMNS.map((c) => c.key), hidden: [] })}
              />
            ),
            onShare: () => undefined,
            plus: (
              <PlusButton
                label="Новая приёмка"
                items={[
                  { label: "Новая приёмка", onClick: () => undefined },
                  { label: "Новая приёмка из Excel", onClick: () => undefined },
                ]}
              />
            ),
          }}
          chips={state === "none" ? [{ key: "s", label: "Поставщик: Обувь Плюс", onRemove: () => setState("data") }] : []}
          found={
            rows.length > 0 && (
              <FoundLine
                count={`${rows.length} приёмки`}
                rest={["38 пар", "814 500 ₸"]}
                filtered={false}
                selected={selected.size ? [`${selected.size} приёмка`, "6 пар"] : null}
                actions={
                  <Button variant="text" onClick={() => setSelected(new Set())}>
                    Снять выбор
                  </Button>
                }
              />
            )
          }
          error={state === "error" ? "Не удалось загрузить приёмки. Проверьте связь" : null}
          onRetry={() => setState("data")}
          offline={state === "offline"}
          denied={state === "denied"}
          loading={state === "loading" || state === "offline"}
          loadingLabel="Загрузка приёмок"
          empty={rows.length === 0}
          filtered={state === "none"}
          emptyText="Приёмок пока нет"
          onClear={() => setState("data")}
        >
          <DataTable caption="Приёмки" columns={LIST_COLUMNS} rows={rows} rowKey={(r) => r.id} selected={selected} onSelect={setSelected} order={view.order} hidden={view.hidden} rowHref={() => "#/kit"} rowLabel={(r) => `Приёмка № ${r.no}`} />
        </ListScreen>
      </div>
    </Block>
  );
}

function DocDemo() {
  type St = "draft" | "posted" | "conflict" | "loading";
  const [state, setState] = useState<St>("draft");
  const draft = state === "draft" || state === "conflict";
  const lineColumns: Column<Line>[] = [
    { key: "name", title: "Товар", wrap: true, render: (l) => <ProductCell name={l.name} article={l.article} /> },
    { key: "size", title: "Размер", render: (l) => <SizePills sizes={[{ label: l.size }]} /> },
    { key: "qty", title: "Количество", align: "right", render: (l) => l.qty },
    { key: "cost", title: "Закупка", align: "right", render: (l) => l.cost },
    { key: "sum", title: "Сумма", align: "right", render: (l) => <b>{l.sum}</b> },
    ...(draft
      ? [
          {
            key: "x",
            title: "",
            render: (l: Line) => (
              <IconButton label={`Убрать из документа: ${l.name}, размер ${l.size}`}>
                <Icon name="close" size={18} strokeWidth={2} />
              </IconButton>
            ),
          },
        ]
      : []),
  ];
  return (
    <Block title="Шаблон «Документ»">
      <States
        label="Состояние документа"
        value={state}
        onChange={setState}
        options={[
          ["draft", "Черновик"],
          ["posted", "Проведён"],
          ["conflict", "Конфликт версий"],
          ["loading", "Загрузка"],
        ] as const}
      />
      <p className="uk-kit__note">После отмены проведения документ снова черновик (ADR-0036 п. 6) — отдельного статуса нет.</p>
      <div className="uk-kit__frame">
        {state === "loading" ? (
          <ScreenLoading label="Загрузка приёмки" />
        ) : (
          <DocumentScreen
            header={
              <DocHeader
                title="Приёмка № 14"
                status={<DocStatus status={draft ? "draft" : "posted"} />}
                meta="18.12.2026 · Обувь Плюс · 6 пар"
                saved={draft ? "Сохранено · 10:42" : undefined}
                actions={
                  <DocActions
                    primary={draft ? <ToolButton icon="checkCircle" kind="primary" label="Провести" text="Провести" /> : <ToolButton icon="tag" label="Этикетки" text="Этикетки" />}
                    items={
                      draft
                        ? [
                            { icon: "share", label: "Поделиться: печать, PDF, Excel" },
                            { icon: "trash", label: "Удалить черновик", danger: true },
                          ]
                        : [
                            { icon: "share", label: "Поделиться: печать, PDF, Excel" },
                            { icon: "xCircle", label: "Отменить проведение", danger: true },
                          ]
                    }
                  />
                }
              />
            }
            banners={
              state === "posted" ? (
                <DoneBanner strong="Проведён">18.12.2026 в 10:42, Дарья С. Остатки увеличены</DoneBanner>
              ) : state === "conflict" ? (
                <Banner kind="error" action={<Button variant="secondary">Загрузить заново</Button>}>
                  Приёмка изменена на другом компьютере — загрузите её заново, ваши изменения не сохранены
                </Banner>
              ) : undefined
            }
            lines={
              <DocSection title={`Позиции · ${LINES.length}`} label="Позиции" tools={<ToolButton icon="gear" label="Столбцы" />}>
                <DataTable caption="Позиции документа" columns={lineColumns} rows={LINES} rowKey={(l) => l.id} />
              </DocSection>
            }
            totals={
              <DocTotals
                items={[
                  { label: "Количество", value: "6" },
                  { label: "Сумма закупа", value: "75 500 ₸" },
                  { label: "В ценах продажи", value: "132 000 ₸" },
                ]}
              />
            }
            history={
              <DocSection title="История" label="История">
                <DataTable caption="История документа" columns={HIST_COLUMNS} rows={draft ? HISTORY.slice(0, 2) : HISTORY} rowKey={(h) => h.id} />
              </DocSection>
            }
          />
        )}
      </div>
    </Block>
  );
}

const SIZE_COLUMNS: Column<Line>[] = [
  { key: "size", title: "Размер", render: (l) => <SizePills sizes={[{ label: l.size }]} /> },
  { key: "qty", title: "Остаток", align: "right", render: (l) => `${l.qty} пар` },
];

function CardDemo() {
  type St = "photo" | "nophoto" | "loading";
  const [state, setState] = useState<St>("photo");
  const [photo, setPhoto] = useState(0);
  return (
    <Block title="Шаблон «Карточка»">
      <States
        label="Состояние карточки"
        value={state}
        onChange={setState}
        options={[
          ["photo", "С фото"],
          ["nophoto", "Без фото"],
          ["loading", "Загрузка"],
        ] as const}
      />
      <div className="uk-kit__frame">
        {state === "loading" ? (
          <ScreenLoading label="Загрузка товара" />
        ) : (
          <CardScreen
            header={
              <DocHeader
                title="Ботильоны замшевые"
                status={<StatusPill kind="ok">В продаже</StatusPill>}
                meta="арт. BT-2041 · Ботильоны · Осень"
                actions={<DocActions primary={<ToolButton icon="pencil" label="Изменить" text="Изменить" />} items={[{ icon: "percent", label: "Переоценить", text: "Переоценить" }, { icon: "share", label: "Поделиться" }]} />}
              />
            }
            photos={state === "photo" ? { urls: [null, null], alt: "Ботильоны замшевые", current: photo, onPick: setPhoto, onAdd: () => undefined } : undefined}
            fields={[
              ["Цена", "22 000 ₸"],
              ["Остаток", "6 пар"],
              ["Поставщик", "Обувь Плюс"],
              ["Категория", "Ботильоны"],
              ["Сезон", "Осень"],
              ["Пол", "Женский"],
            ]}
            description="Натуральная замша, каблук 6 см."
          >
            <DocSection title="Размеры" label="Размеры">
              <DataTable caption="Размеры" columns={SIZE_COLUMNS} rows={LINES} rowKey={(l) => l.id} />
            </DocSection>
            <DocSection title="История" label="История">
              <DataTable caption="История товара" columns={HIST_COLUMNS} rows={HISTORY} rowKey={(h) => h.id} />
            </DocSection>
          </CardScreen>
        )}
      </div>
    </Block>
  );
}

function PanelDemo() {
  type St = "edit" | "error" | "view";
  const [state, setState] = useState<St>("edit");
  const [open, setOpen] = useState(false);
  return (
    <Block title="Шаблон «Панель»">
      <div className="uk-kit__row">
        <States
          label="Состояние панели"
          value={state}
          onChange={setState}
          options={[
            ["edit", "Изменение"],
            ["error", "С ошибкой"],
            ["view", "Только просмотр"],
          ] as const}
        />
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Открыть панель
        </Button>
      </div>
      {open && (
        <FormPanel
          title={state === "view" ? "Товар" : "Изменить товар"}
          subtitle="Ботильоны замшевые · арт. BT-2041"
          onClose={() => setOpen(false)}
          readOnly={state === "view"}
          primary={{ label: "Сохранить", onClick: () => setOpen(false) }}
          total={state === "view" ? undefined : "5 пар"}
        >
          <PanelSection title="Основное">
            <PanelRow label="Название" required error={state === "error" ? "Введите название" : null}>
              {(id) => <input id={id} defaultValue={state === "error" ? "" : "Ботильоны замшевые"} readOnly={state === "view"} aria-invalid={state === "error" || undefined} />}
            </PanelRow>
            <PanelRow label="Цена продажи" required>
              {(id) => <input id={id} defaultValue="22 000" readOnly={state === "view"} />}
            </PanelRow>
          </PanelSection>
          <PanelSection title="Размеры">
            <PanelTable
              caption="Размеры товара"
              columns={[{ title: "Размер", kind: "pill" }, { title: "Штрихкод", kind: "code" }, { title: "На складе" }]}
              rows={[
                { key: "37", cells: [<SizePills key="p" sizes={[{ label: "37" }]} />, "2000000000015", "2 пары"] },
                { key: "38", cells: [<SizePills key="p" sizes={[{ label: "38" }]} />, "2000000000022", "3 пары"] },
              ]}
            />
          </PanelSection>
        </FormPanel>
      )}
    </Block>
  );
}

function SettingsDemo() {
  type St = "data" | "error" | "loading";
  const [state, setState] = useState<St>("data");
  const [pad, setPad] = useState(false);
  return (
    <Block title="Шаблон «Настройки»">
      <States
        label="Состояние настроек"
        value={state}
        onChange={setState}
        options={[
          ["data", "С данными"],
          ["error", "Ошибка в поле"],
          ["loading", "Загрузка"],
        ] as const}
      />
      <div className="uk-kit__frame">
        <SettingsScreen lead="Настройки магазина, общие для всех сотрудников и компьютеров">
          <SettingsCard title="Магазин и регион">
            {state === "loading" ? (
              <Skeleton />
            ) : (
              <>
                <SettingsRow label="Название магазина" htmlFor="kit-name" error={state === "error" ? "Введите название магазина" : null} reserve>
                  <input id="kit-name" className="uk-fp__input" defaultValue={state === "error" ? "" : "Обувь у дома"} aria-invalid={state === "error" || undefined} />
                </SettingsRow>
                <SettingsRow label="Язык программы и чека" hint="Язык по умолчанию для магазина">
                  <PickList
                    label="Язык программы и чека"
                    value="ru"
                    options={[
                      ["ru", "Русский"],
                      ["kk", "Казахский"],
                      ["en", "Английский"],
                    ]}
                    off={{ kk: "скоро", en: "скоро" }}
                    onChange={() => undefined}
                  />
                </SettingsRow>
                <SettingsFoot>
                  <Button variant="primary">Сохранить</Button>
                </SettingsFoot>
              </>
            )}
          </SettingsCard>
          <SettingsCard title="Этот компьютер">
            <SettingsNote>Компьютер подключён к магазину «Обувь у дома».</SettingsNote>
            <SettingsRow label="Цифры в окне PIN-кода" htmlFor="kit-pad" hint="Для сенсорного экрана. Только на этом компьютере">
              <Checkbox id="kit-pad" label="Показывать цифры в окне PIN-кода" checked={pad} onChange={() => setPad(!pad)} />
            </SettingsRow>
            <SettingsFoot>
              <Button variant="danger">Отвязать этот компьютер</Button>
            </SettingsFoot>
          </SettingsCard>
        </SettingsScreen>
      </div>
    </Block>
  );
}

function EntryDemo() {
  type St = "lock" | "error" | "register" | "change";
  const [state, setState] = useState<St>("lock");
  const [pin, setPin] = useState("");
  const [who, setWho] = useState("d");
  return (
    <Block title="Шаблон «Вход»">
      <States
        label="Экран входа"
        value={state}
        onChange={(v) => {
          setState(v);
          setPin("");
        }}
        options={[
          ["lock", "Вход"],
          ["error", "Неверный PIN"],
          ["register", "Регистрация компьютера"],
          ["change", "Смена PIN-кода"],
        ] as const}
      />
      <div className="uk-kit__frame">
        {state === "register" ? (
          <EntryScreen title="Регистрация компьютера" lead="Один раз на этом компьютере. Войдите как владелец магазина.">
            <div className="uk-card uk-form-card">
              <TextField label="E-mail владельца" type="email" />
              <TextField label="Пароль" type="password" />
              <Button variant="primary" block>
                Зарегистрировать компьютер
              </Button>
            </div>
          </EntryScreen>
        ) : state === "change" ? (
          <EntryScreen title="Задайте свой PIN-код" lead="Вы вошли по временному PIN-коду. Придумайте свой — его будете знать только вы.">
            <div className="uk-card uk-form-card">
              <div className="uk-field uk-pin-field">
                <span className="uk-field__label">Новый PIN-код</span>
                <PinEntry place="dialog" label="Новый PIN-код" value={pin} onChange={setPin} />
              </div>
              <Button variant="primary" block>
                Сохранить
              </Button>
            </div>
          </EntryScreen>
        ) : (
          <EntryScreen store={{ name: "Обувь у дома" }} title="Обувь у дома" lead="Вход в систему">
            <section className="uk-card uk-lock-card" aria-label="Вход">
              <span className="uk-lock-card__title">Отсканируйте свой бейдж</span>
              <span className="uk-lock-card__sub">или выберите себя и введите PIN-код</span>
              <div className="uk-lock-card__user">
                <PickList
                  label="Сотрудник"
                  value={who}
                  options={[
                    ["d", "Дарья С. — Владелец"],
                    ["m", "Марина — Управляющий"],
                  ]}
                  onChange={setWho}
                />
              </div>
              {state === "error" && <Banner kind="error">Неверный PIN-код</Banner>}
              <PinEntry place="entry" invalid={state === "error"} value={pin} onChange={setPin} onSubmit={() => setPin("")} />
              <Button variant="primary" size="lg" block disabled={pin.length !== 4} onClick={() => setPin("")}>
                Войти
              </Button>
            </section>
          </EntryScreen>
        )}
      </div>
    </Block>
  );
}

/** Бейдж или PIN-код в окнах смены — тот же блок, что в окнах подтверждения (замечание 447). */
function PinBoxDemo() {
  const [who, setWho] = useState("");
  const [pin, setPin] = useState("");
  return (
    <>
      <PinBox>
        <SelectBox aria-label="Сотрудник" value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">Выберите сотрудника</option>
          <option value="m">Марина — Управляющий</option>
          <option value="t">Татьяна — Продавец</option>
        </SelectBox>
        <PinEntry place="dialog" value={pin} onChange={setPin} onSubmit={() => setPin("")} />
      </PinBox>
      <PosButton kind="plain" onClick={() => setPin("")}>
        Начать работу
      </PosButton>
    </>
  );
}

function DialogDemo() {
  type St = "text" | "pin" | "blocked";
  const [state, setState] = useState<St>("text");
  const [open, setOpen] = useState(false);
  return (
    <Block title="Окна подтверждения">
      <div className="uk-kit__row">
        <States
          label="Вид окна"
          value={state}
          onChange={setState}
          options={[
            ["text", "Подтверждение"],
            ["pin", "С PIN-кодом"],
            ["blocked", "Нельзя выполнить"],
          ] as const}
        />
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Открыть окно
        </Button>
      </div>
      {open && (
        <ConfirmDialog
          variant={state === "pin" ? "pin" : "text"}
          title={state === "pin" ? "Провести приёмку № 14?" : "Удалить черновик?"}
          text="Действие запишется в историю."
          okLabel={state === "pin" ? "Провести" : "Удалить"}
          danger={state !== "pin"}
          pin={state === "pin"}
          blocked={state === "blocked" ? "Нельзя: по товарам уже были продажи" : undefined}
          onConfirm={async () => setOpen(false)}
          onClose={() => setOpen(false)}
        />
      )}
    </Block>
  );
}

/**
 * Касса — кассовый размер (ADR-0041; макет RMK): экран кассы и каждое окно макета, а также окна, которых в макете нет, —
 * оплата со сдачей, «Чек проведён», подтверждение PIN, скидка, возврат, поиск чека; товарный чек 80 мм.
 */
const DEMO_LINES: PosLine[] = [
  { key: "1", n: 1, name: "Ботильоны замша, чёрные · 38", code: "2000000000381", stock: "2", stockText: "в магазине 2", qty: 1, price: "22 000 ₸", disc: "", sum: "22 000 ₸" },
  { key: "2", n: 2, name: "Туфли лодочки кожа, беж. · 37", code: "2000000000374", stock: "последняя штука", stockText: "последняя штука", qty: 1, price: "19 000 ₸", disc: "−1 900 ₸", sum: "17 100 ₸" },
];

type PosWin = "" | "open" | "held" | "history" | "check" | "crew" | "cash" | "close" | "pay" | "done" | "pin" | "disc" | "return" | "find";

function PosDemo() {
  const [mode, setMode] = useState<"sale" | "return">("sale");
  const [pay, setPay] = useState<"cash" | "card" | "mixed">("cash");
  const [filled, setFilled] = useState<"empty" | "lines" | "found">("lines");
  const [win, setWin] = useState<PosWin>("");
  const [cash, setCash] = useState<"in" | "out">("in");
  const [toast, setToast] = useState<string | null>(null);
  const close = () => setWin("");
  const wins: [PosWin, string][] = [
    ["open", "Открытие смены"],
    ["held", "Отложенные"],
    ["history", "История смены"],
    ["check", "Чек"],
    ["crew", "Состав смены"],
    ["cash", "Внесение / изъятие"],
    ["close", "Закрытие смены"],
    ["pay", "Оплата наличными"],
    ["done", "Чек проведён"],
    ["pin", "Подтверждение PIN"],
    ["disc", "Ручная скидка"],
    ["return", "Возврат по чеку"],
    ["find", "Возврат: найти чек"],
  ];
  return (
    <Block title="Касса">
      <div className="uk-kit__row">
        <Segmented
          label="Режим"
          value={mode}
          onChange={setMode}
          options={[
            ["sale", "Продажа"],
            ["return", "Возврат"],
          ] as const}
        />
        <Segmented
          label="Чек"
          value={filled}
          onChange={setFilled}
          options={[
            ["empty", "Пустой"],
            ["lines", "С товарами"],
            ["found", "Найдены товары"],
          ] as const}
        />
      </div>
      <div className="uk-kit__row">
        {wins.map(([w, t]) => (
          <Button key={w} variant="secondary" onClick={() => setWin(w)}>
            {t}
          </Button>
        ))}
        <Button variant="secondary" onClick={() => setToast("Чек отложен. Продолжить — кнопка «Отложенные»")}>
          Уведомление
        </Button>
      </div>
      <PosScreen
        embedded
        mode={mode}
        bar={
          <>
            <PosBack label="На главную" onClick={() => undefined} />
            <h1>{mode === "return" ? "Касса · Возврат" : "Касса · Продажа"}</h1>
            <PosShiftText>Смена № 12 с 10:00 · в кассе 65 000 ₸</PosShiftText>
            <PosCrew names="Айгерим С., Дана К.">
              <PosBarButton kind="soft" label="Добавить на смену" text="Добавить" onClick={() => setWin("crew")} />
            </PosCrew>
            <PosFill />
            <PosLink online />
            <PosBarButton kind="outline" label="Закрыть смену" text="Закрыть смену" onClick={() => setWin("close")} />
          </>
        }
        main={
          <>
            <PosScan
              value={filled === "found" ? "ботильоны" : ""}
              onChange={() => undefined}
              results={
                filled === "found" ? (
                  <PosResults>
                    <PosResult
                      name="Ботильоны замша, чёрные"
                      meta="22 000 ₸ · арт. BT-2041"
                      sizes={
                        <>
                          <PosSize label="37 · 2" none={false} ariaLabel="Размер 37" onClick={() => undefined} />
                          <PosSize label="38 · 1" none={false} ariaLabel="Размер 38" onClick={() => undefined} />
                          <PosSize label="39" none ariaLabel="Размер 39, нет в магазине" onClick={() => undefined} />
                        </>
                      }
                    />
                  </PosResults>
                ) : undefined
              }
            />
            {filled === "lines" && <PosNotice>Добавлено: Туфли лодочки кожа, беж. · 37</PosNotice>}
            <PosLines lines={filled === "empty" ? [] : DEMO_LINES} onDec={() => undefined} onInc={() => undefined} onRemove={() => undefined} onDisc={() => setWin("disc")} />
          </>
        }
        side={
          <>
            <PosCard>
              <PosLabel>Продавец</PosLabel>
              <PickList label="Продавец" value="a" options={[["a", "Айгерим С."], ["d", "Дана К."]]} onChange={() => undefined} />
            </PosCard>
            <PosCard>
              <PosRow label="Позиций" value={filled === "empty" ? "0" : "2"} />
              <PosRow label="Скидка" value={filled === "empty" ? "0 ₸" : "−1 900 ₸"} />
              <PosTotal label={mode === "return" ? "К возврату" : "Итого"} value={filled === "empty" ? "0 ₸" : "39 100 ₸"} />
            </PosCard>
            <PosPayMethods
              value={pay}
              onChange={setPay}
              options={[
                ["cash", "Наличные", "F9"],
                ["card", "Карта", "F10"],
                ["mixed", "Смешанная", "F11"],
              ] as const}
            />
            {pay === "mixed" && (
              <div className="uk-rmk__mixed">
                <PosField label="Наличными" size={44} defaultValue="20 000" />
                <PosField label="Картой" size={44} value="19 100" readOnly />
              </div>
            )}
            <PosPay label={mode === "return" ? "Вернуть 39 100 ₸" : "Оплатить 39 100 ₸"} disabled={filled === "empty"} onClick={() => setWin("pay")} />
          </>
        }
        keys={
          <>
            <PosKey label="Возврат" keyName="F3" tone="return" onClick={() => setWin("find")} />
            <PosKey label="Отложенные · 1" keyName="F4" onClick={() => setWin("held")} />
            <PosKey label="История" keyName="F7" onClick={() => setWin("history")} />
            <PosKey label="Внесение / изъятие" keyName="F8" onClick={() => setWin("cash")} />
          </>
        }
      />
      <CheckReceipt
        store="Демо-магазин обуви"
        title="Товарный чек № 418"
        barcode="990000000418"
        meta={["20.12.2026, 12:40", "Кассир: Айгерим С."]}
        lines={[
          { name: "Ботильоны замша, чёрные · 38", qty: 1, price: "22 000 ₸", amount: "22 000 ₸" },
          { name: "Туфли лодочки кожа, беж. · 37", qty: 1, price: "19 000 ₸", discount: "1 900 ₸", amount: "17 100 ₸" },
        ]}
        totals={[
          ["Итого", "39 100 ₸"],
          ["Наличными", "39 100 ₸"],
          ["Получено", "40 000 ₸"],
          ["Сдача", "900 ₸"],
        ]}
        footer="Спасибо за покупку!"
      />
      {toast && <PosToast message={toast} onDone={() => setToast(null)} />}
      {win === "open" && (
        <PosModal title="Открытие смены" center aside={<PosButton kind="link" onClick={close}>‹ На главную</PosButton>}>
          <PosNote>Понедельник, 21 декабря</PosNote>
          <PosLabel>Состав смены</PosLabel>
          <PosNote>Каждый сотрудник регистрирует начало работы: сканирует бейдж или вводит PIN-код. Первый открывает смену. Табель заполняется автоматически.</PosNote>
          <PinBoxDemo />
          <PosStaff name="Айгерим С." note="откроет смену" />
          <PosStaff name="Дана К." note="бейдж" />
          <PosField label="Наличные в кассе на начало (размен)" strong defaultValue="20 000" />
          <PosNote small>Вчера смену закрыли с остатком 20 000 ₸ — подставлено автоматически</PosNote>
          <PosButton kind="open" onClick={close}>
            Открыть смену
          </PosButton>
        </PosModal>
      )}
      {win === "held" && (
        <PosModal title="Отложенные чеки" width={640} onClose={close}>
          <PosNote>Отложите чек, чтобы обслужить следующего покупателя, и продолжите его позже.</PosNote>
          <PosButton kind="go" onClick={close}>
            Отложить текущий чек (39 100 ₸)
          </PosButton>
          <PosItem
            title="Отложен в 12:20 · 24 000 ₸"
            sub="Сапоги кожаные, чёрные · 39"
            action={
              <PosButton kind="soft" onClick={close}>
                Продолжить
              </PosButton>
            }
          />
        </PosModal>
      )}
      {win === "history" && (
        <PosModal title="История чеков смены" width={900} onClose={close}>
          <PosField label="Найти чек" hideLabel size={48} type="search" placeholder="Номер чека или скан штрихкода чека" />
          <div className="uk-rmk__stats">
            <PosStat tone="sale" label="Продажи · 9 чеков" value="184 500 ₸" />
            <PosStat tone="return" label="Возвраты · 1 чек" value="−19 000 ₸" />
            <PosStat label="Итог смены" value="165 500 ₸" />
          </div>
          <DataTable
            caption="Чеки смены"
            columns={[
              { key: "t", title: "Время", render: (r: { t: string }) => r.t },
              { key: "n", title: "Чек", render: () => "№ 418" },
              { key: "k", title: "Тип", render: () => <StatusPill kind="ok">Продажа</StatusPill> },
              { key: "i", title: "Позиций", align: "right", render: () => "2" },
              { key: "p", title: "Оплата", render: () => "Наличные" },
              { key: "s", title: "Сумма", align: "right", render: () => <b>39 100 ₸</b> },
            ]}
            rows={[{ t: "12:40" }]}
            rowKey={(r) => r.t}
            onRowClick={() => setWin("check")}
            rowLabel={() => "Чек № 418"}
          />
        </PosModal>
      )}
      {win === "check" && (
        <PosModal
          title="Чек № 418"
          width={640}
          onClose={close}
          head={
            <PosButton kind="plain" small onClick={() => setWin("history")}>
              ‹ История
            </PosButton>
          }
        >
          <PosMeta items={["Продажа", "20.12.2026, 12:40", "Продавец: Айгерим С.", "Кассир: Айгерим С."]} />
          <PosRow label="Ботильоны замша, чёрные · 38 × 1" value="22 000 ₸" />
          <PosRow label="Туфли лодочки кожа, беж. · 37 × 1 (скидка 1 900 ₸)" value="17 100 ₸" />
          <PosRow label="Наличными (получено 40 000 ₸, сдача 900 ₸)" value="39 100 ₸" />
          <PosTotal small label="Итого" value="39 100 ₸" />
          <PosNote small>Фискальный чек: 000123456</PosNote>
          <PosItem title="Возврат № 3‑В · 20.12.2026, 15:10" sub="−19 000 ₸" />
          <div className="uk-rmk__actions">
            <PosButton kind="plain" onClick={close}>
              Печать копии
            </PosButton>
            <PosButton kind="return" onClick={() => setWin("return")}>
              Оформить возврат
            </PosButton>
          </div>
        </PosModal>
      )}
      {win === "crew" && (
        <PosModal title="Состав смены" width={520} onClose={close}>
          <PosStaff name="Айгерим С." note="с 10:00" action={<PosButton kind="plain" small onClick={() => undefined}>Окончание работы</PosButton>} />
          <PosStaff name="Дана К." note="с 11:30" action={<PosButton kind="plain" small onClick={() => undefined}>Окончание работы</PosButton>} />
          <PosAsk text="Дана К. заканчивает работу?" onYes={close} onNo={close} />
          <PosNote>Для регистрации начала работы сотрудник сканирует свой бейдж или вводит PIN-код</PosNote>
          <PinBoxDemo />
          <PosNote small>Начало и окончание работы сразу попадают в табель. При закрытии смены окончание работы регистрируется автоматически у всех, кто на смене.</PosNote>
        </PosModal>
      )}
      {win === "cash" && (
        <PosModal title="Внесение / изъятие" width={520} onClose={close}>
          <PosChoice
            label="Операция"
            value={cash}
            onChange={setCash}
            options={[
              ["in", "Внесение — положить в кассу"],
              ["out", "Изъятие — забрать из кассы"],
            ] as const}
          />
          <PosField label="Сумма" defaultValue="10 000" />
          <PosLabel>Причина</PosLabel>
          <PickList label="Причина" value="r" options={[["r", "Размен"]]} onChange={() => undefined} />
          <PosField label="Примечание" size={44} placeholder="необязательно" />
          <PosNote small>Изъятие на зарплату, оплату поставщику или доставку записывается в Финансы › Расходы.</PosNote>
          <PosButton kind="go" onClick={close}>
            Провести
          </PosButton>
        </PosModal>
      )}
      {win === "close" && (
        <PosModal title="Закрытие смены" width={560} onClose={close}>
          <PosRow label="Продажи" value="9 чеков · 184 500 ₸" strong />
          <PosRow label="картой" value="129 500 ₸" />
          <PosRow label="наличными" value="55 000 ₸" />
          <PosRow label="возвраты" value="0 ₸" />
          <PosRow label="Должно быть в кассе" value="75 000 ₸" strong />
          <PosField label="Посчитайте наличные в кассе" strong placeholder="фактическая сумма" />
          <PosRow label="Расхождение" value="−500 ₸ недостача" strong />
          <PosField label="Оставить на размен на завтра" strong size={48} defaultValue="20 000" />
          <PosField label="Z-отчёт внешней кассы: сумма" strong size={48} />
          <PosAsk text="Z-отчёт внешней кассы не введён. Закрыть смену без него? Его можно дописать в «Финансы › Смены»." okLabel="Закрыть без Z-отчёта" onYes={close} onNo={close} />
          <PosButton kind="close" onClick={close}>
            Закрыть смену
          </PosButton>
        </PosModal>
      )}
      {win === "pay" && (
        <PosModal title="Оплата наличными · 39 100 ₸" width={480} onClose={close}>
          <PosField label="Получено от покупателя" defaultValue="40 000" />
          <PosBills
            options={[
              ["", "Без сдачи"],
              ["40000", "40 000 ₸"],
              ["50000", "50 000 ₸"],
            ]}
            onPick={() => undefined}
          />
          <PosTotal small label="Сдача" value="900 ₸" />
          <div className="uk-rmk__actions">
            <PosButton kind="plain" onClick={close}>
              Отмена
            </PosButton>
            <PosButton kind="go" onClick={() => setWin("done")}>
              Провести оплату
            </PosButton>
          </div>
        </PosModal>
      )}
      {win === "done" && (
        <PosModal title="Чек № 418 проведён" width={520} onClose={close}>
          <PosRow label="Итого" value="39 100 ₸" strong />
          <PosRow label="Получено" value="40 000 ₸" />
          <PosTotal small label="Сдача" value="900 ₸" />
          <PosField label="№ фискального чека (внешняя касса), необязательно" size={48} inputMode="numeric" />
          <div className="uk-rmk__actions">
            <PosButton kind="plain" onClick={close}>
              Печать
            </PosButton>
            <PosButton kind="plain" onClick={close}>
              Отправить в WhatsApp
            </PosButton>
            <PosButton kind="go" onClick={close}>
              Готово
            </PosButton>
          </div>
        </PosModal>
      )}
      {win === "pin" && (
        <PosConfirm
          title="Нет на складе"
          text="Ботильоны замша, чёрные · 39: на складе 0, в чеке 1. Продать всё равно? Подтверждает сотрудник с правом «Продажа без остатка»."
          okLabel="Продать"
          onConfirm={async () => close()}
          onClose={close}
        />
      )}
      {win === "disc" && (
        <PosModal title="Скидка · Туфли лодочки кожа, беж." width={480} onClose={close}>
          <PosChoice
            label="Скидка"
            value="pct"
            onChange={() => undefined}
            options={[
              ["sum", "Суммой, ₸"],
              ["pct", "Процентом, %"],
            ] as const}
          />
          <PosField label="Скидка, %" defaultValue="10" />
          <PosRow label="Скидка на строку" value="1 900 ₸" strong />
          <PosButton kind="go" onClick={() => setWin("pin")}>
            Дальше — PIN-код
          </PosButton>
        </PosModal>
      )}
      {win === "return" && (
        <PosModal title="Возврат по чеку № 418" width={640} onClose={close}>
          <PosItem title="Ботильоны замша, чёрные · 38" sub="продано 1, можно вернуть 1" action={<PosQty label="Ботильоны · 38" value={1} max={1} onChange={() => undefined} />} />
          <PosLabel>Причина возврата</PosLabel>
          <PickList label="Причина возврата" value="o" options={[["o", "Другое"]]} onChange={() => undefined} />
          <PosField label="Причина своими словами" size={44} defaultValue="не подошёл подъём" />
          <PosButton kind="return" onClick={close}>
            Вернуть 22 000 ₸ наличными
          </PosButton>
        </PosModal>
      )}
      {win === "find" && (
        <PosModal title="Возврат: найти чек" width={520} onClose={close}>
          <PosNote>Отсканируйте штрихкод с чека или найдите чек по номеру или дате.</PosNote>
          <PosField label="Номер чека" size={48} inputMode="numeric" />
          <PosField label="Дата покупки" size={48} placeholder="дд.мм.гггг" />
          <PosButton kind="go" onClick={() => setWin("check")}>
            Найти
          </PosButton>
          <PosItem title="Чек № 418 · 20.12.2026, 12:40" sub="2 позиции · 39 100 ₸" action={<PosButton kind="soft" onClick={() => setWin("check")}>Открыть</PosButton>} />
        </PosModal>
      )}
    </Block>
  );
}

const DEMO_NOTES: Omit<NotifyItem, "opens">[] = [
  { id: "1", section: "pos", level: "error", title: "Смена № 4 закрыта с недостачей 12 000 ₸", sub: "Закрыла Айгерим · причина: «пересчитаю завтра»", time: "18:42", group: "Сегодня", unread: true },
  { id: "2", section: "stock", level: "warning", title: "Остаток в минусе: Ботильоны замша, чёрные, 38", sub: "−1 пара после обмена данными двух компьютеров", time: "15:10", group: "Сегодня", unread: true },
  { id: "3", section: "system", level: "error", title: "Нет связи с сервером 1 ч 20 мин", sub: "Компьютер «Касса 1» · операции сохраняются на компьютере", time: "12:05", group: "Сегодня", unread: true },
  { id: "4", section: "stock", level: "info", title: "Заканчиваются размеры: 6 товаров", sub: "Туфли лодочки, бежевые — остался 36", time: "19.12, 19:30", group: "Вчера", unread: false },
  { id: "5", section: "staff", level: "error", title: "5 неверных PIN-кодов подряд: Айгерим", sub: "Вход заблокирован на 5 мин · компьютер «Касса 1»", time: "19.12, 10:14", group: "Вчера", unread: false },
];

/** Уведомления (ADR-0046; макеты TopBar, Notifications): колокольчик, центр уведомлений, пустое состояние. */
function NotifyDemo() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"unread" | "all">("unread");
  const [section, setSection] = useState<NotifySection | null>(null);
  const [read, setRead] = useState<string[]>([]);
  const [empty, setEmpty] = useState(false);
  const all = empty ? [] : DEMO_NOTES.map((n) => ({ ...n, opens: true, unread: n.unread && !read.includes(n.id) }));
  const items = all.filter((n) => (tab === "all" || n.unread) && (!section || n.section === section));
  const unread = all.filter((n) => n.unread).length;
  return (
    <Block title="Уведомления">
      <div className="uk-kit__row">
        <NotifyBell count={unread} open={open} onClick={() => setOpen((o) => !o)} />
        <Button variant="secondary" onClick={() => setEmpty((e) => !e)}>
          {empty ? "С уведомлениями" : "Непрочитанных нет"}
        </Button>
      </div>
      {open && (
        <NotifyCenter
          items={items}
          unread={unread}
          tab={tab}
          onTab={setTab}
          section={section}
          onSection={setSection}
          onOpen={(n) => setRead((r) => [...r, n.id])}
          onReadAll={() => setRead(DEMO_NOTES.map((n) => n.id))}
          settingsHref="#"
          logHref="#"
          onClose={() => setOpen(false)}
        />
      )}
      <NotifyHomeBlock items={all.filter((n) => n.unread)} unread={unread} loading={false} logHref="#" onOpen={(n) => setRead((r) => [...r, n.id])} />
    </Block>
  );
}

/** «Главная» и «Аналитика» (ADR-0071; макеты Main, Analytics): показатели, столбики, полосы, тепловая карта, плитки. */
function ChartsDemo() {
  const days = [42, 0, 103, 57, 0, 190, 76];
  return (
    <Block title="Показатели и диаграммы">
      <KpiCards
        dense
        label="Показатели"
        items={[
          { label: "Выручка", value: "184 500 ₸", change: { text: "▲ 12 %", tone: "good" } },
          { label: "Возвраты", value: "3 %", change: { text: "▲ 0,8 п. п.", tone: "bad" } },
        ]}
      />
      <CardRow kind="wide">
        <ChartCard title="Выручка по часам" aside={<ChartLegend now="Сегодня" before="Прошлая пятница" />}>
          <BarChart soft label="Выручка по часам" bars={days.map((v, i) => ({ key: String(i), label: String(i + 11), value: v, before: 60, strong: i === 6, text: `${i + 11}:00 — ${v} 000 ₸` }))} />
        </ChartCard>
        <ChartCard title="Последние события">
          <FeedList label="Последние события" items={[{ key: "1", time: "17:40", title: "Продажа · чек № 418", sub: "Айгерим · 3 товара", value: "54 800 ₸" }, { key: "2", time: "16:15", title: "Возврат · чек № 415", sub: "Дана", value: "−19 000 ₸", negative: true }]} />
        </ChartCard>
      </CardRow>
      <CardRow kind="equal">
        <ChartCard title="По категориям">
          <ShareBars label="По категориям" items={[{ key: "1", label: "Ботильоны", value: "890 000 ₸", percent: 100 }, { key: "2", label: "Сайт", value: "7 %", percent: 7, alt: true }]} />
        </ChartCard>
        <ChartCard title="Продажи по дням и часам">
          <HeatMap caption="Продажи по дням и часам" head={["10", "11", "12", "13", "14"]} rows={[{ key: "1", label: "Пн", cells: [0, 1, 2, 3, 4].map((level) => ({ level, text: `насыщенность ${level}` })) }]} />
        </ChartCard>
        <ChartCard title="Размеры">
          <SizeTiles label="Размеры" items={[1, 2, 3, 4].map((level) => ({ key: String(level), title: String(35 + level), lines: [`продано ${level * 10}`, "осталось 4"], level }))} />
        </ChartCard>
      </CardRow>
    </Block>
  );
}
