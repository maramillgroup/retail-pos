import { useEffect, useState, type ReactNode } from "react";
import { BUTTON_KINDS, Checkbox, ChoiceTile, Pill, Segmented } from "./buttons";
import { CardScreen } from "./card-screen";
import { Banner, Button, EmptyState, ErrorBanner, IconButton, Skeleton, TextField } from "./components";
import { ConfirmDialog } from "./confirm";
import { DocHeader, DocSection, DocTotals, DocumentScreen, DoneBanner, ProductCell, ScreenLoading } from "./document";
import { SectionTabs } from "./frame";
import { Icon } from "./icons";
import { ColumnsMenu, DocActions, DocStatus, FoundLine, PlusButton, StatusPill, ToolButton } from "./list";
import { ListScreen } from "./list-screen";
import { FormPanel, PanelRow, PanelSection, PanelTable } from "./panel";
import { PickList } from "./picklist";
import { PinEntry } from "./pin";
import { CheckReceipt, PosCard, PosRow, PosScreen, PosTotal } from "./pos";
import { EntryScreen, SettingsCard, SettingsFoot, SettingsNote, SettingsRow, SettingsScreen } from "./settings-screen";
import { SizePills } from "./sizes";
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
  ["warn", "предупреждение"],
  ["warn-soft", "фон предупреждения"],
  ["info", "сведения"],
  ["info-soft", "фон сведений"],
  ["rmk", "кнопка РМК"],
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
  const [theme, setTheme] = useState<"light" | "dark">(() => (document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches) ? "dark" : "light"));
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
        <Segmented
          label="Тема"
          value={theme}
          onChange={setTheme}
          options={[
            ["light", "Светлая"],
            ["dark", "Тёмная"],
          ] as const}
        />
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
            {t} px · Приход № 14 · 264 000 ₸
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
  const [seg, setSeg] = useState<"light" | "dark" | "system">("light");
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
          label="Тема (пример)"
          value={seg}
          onChange={setSeg}
          options={[
            ["light", "Светлая"],
            ["dark", "Тёмная"],
            ["system", "Как в системе"],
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
        <Banner kind="info">Есть несохранённый черновик прихода № 15</Banner>
        <Banner kind="warn">Нет связи с сервером — данные на 10:16</Banner>
        <Banner kind="error">Документ изменён на другом компьютере</Banner>
        <DoneBanner strong="Проведён">18.12.2026 в 10:42, Дарья С.</DoneBanner>
        <ErrorBanner message="Не удалось загрузить список" onRetry={() => undefined} />
        <EmptyState text="Приходов пока нет" />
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
            { key: "receipts", label: "Приход", href: "#/kit" },
            { key: "writeoffs", label: "Списание", href: "#/kit" },
            { key: "count", label: "Инвентаризация" },
          ]}
        />
        <ListScreen
          lead="Приходы товара от поставщиков: черновики и проведённые."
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
                label="Новый приход"
                items={[
                  { label: "Новый приход", onClick: () => undefined },
                  { label: "Новый приход из Excel", onClick: () => undefined },
                ]}
              />
            ),
          }}
          chips={state === "none" ? [{ key: "s", label: "Поставщик: Обувь Плюс", onRemove: () => setState("data") }] : []}
          found={
            rows.length > 0 && (
              <FoundLine
                count={`${rows.length} прихода`}
                rest={["38 пар", "814 500 ₸"]}
                filtered={false}
                selected={selected.size ? [`${selected.size} приход`, "6 пар"] : null}
                actions={
                  <Button variant="text" onClick={() => setSelected(new Set())}>
                    Снять выбор
                  </Button>
                }
              />
            )
          }
          error={state === "error" ? "Не удалось загрузить приходы. Проверьте связь" : null}
          onRetry={() => setState("data")}
          offline={state === "offline"}
          denied={state === "denied"}
          loading={state === "loading" || state === "offline"}
          loadingLabel="Загрузка приходов"
          empty={rows.length === 0}
          filtered={state === "none"}
          emptyText="Приходов пока нет"
          onClear={() => setState("data")}
        >
          <DataTable caption="Приходы" columns={LIST_COLUMNS} rows={rows} rowKey={(r) => r.id} selected={selected} onSelect={setSelected} order={view.order} hidden={view.hidden} rowHref={() => "#/kit"} rowLabel={(r) => `Приход № ${r.no}`} />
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
          <ScreenLoading label="Загрузка прихода" />
        ) : (
          <DocumentScreen
            header={
              <DocHeader
                title="Приход № 14"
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
                  Приход изменён на другом компьютере — загрузите его заново, ваши изменения не сохранены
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
          <EntryScreen brand={false} title="Задайте свой PIN-код" lead="Вы вошли по временному PIN-коду. Придумайте свой — его будете знать только вы.">
            <div className="uk-card uk-form-card">
              <div className="uk-field">
                <span className="uk-field__label">Новый PIN-код</span>
                <PinEntry place="dialog" label="Новый PIN-код" value={pin} onChange={setPin} />
              </div>
              <Button variant="primary" block>
                Сохранить
              </Button>
            </div>
          </EntryScreen>
        ) : (
          <EntryScreen title="Вход в систему" lead="Обувь у дома">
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
              <PinEntry place="entry" value={pin} onChange={setPin} onSubmit={() => setPin("")} />
            </section>
          </EntryScreen>
        )}
      </div>
    </Block>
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
          title={state === "pin" ? "Провести приход № 14?" : "Удалить черновик?"}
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
 * Касса (ADR-0038 п. 3): экран РМК по макету RMK из деталей набора и то, чего в макете нет, — окно оплаты, «Чек
 * проведён», ввод Z-отчёта; товарный чек 80 мм.
 */
function PosDemo() {
  const [mode, setMode] = useState<"sale" | "return">("sale");
  const [pay, setPay] = useState<"cash" | "card" | "mixed">("cash");
  const [win, setWin] = useState<"" | "pay" | "done" | "z">("");
  return (
    <Block title="Касса">
      <Segmented
        label="Режим"
        value={mode}
        onChange={setMode}
        options={[
          ["sale", "Продажа"],
          ["return", "Возврат"],
        ] as const}
      />
      <PosScreen
        embedded
        mode={mode}
        bar={
          <>
            <h1>{mode === "return" ? "РМК · Возврат" : "РМК · Продажа"}</h1>
            <span>Смена № 12 с 10:00 · в кассе 65 000 ₸</span>
            <span>
              На смене: <b>Айгерим</b>
            </span>
            <Button variant="secondary">+ Добавить</Button>
            <span className="uk-rmk__bar-fill" />
            <Button variant="secondary">Закрыть смену</Button>
          </>
        }
        main={
          <PosCard label="Чек">
            <PosRow label="Ботильоны замша, чёрные · 38 × 1" value="22 000 ₸" />
            <PosRow label="Туфли лодочки кожа, беж. · 37 × 1" value="19 000 ₸" />
          </PosCard>
        }
        side={
          <>
            <PosCard label="Итоги">
              <PosRow label="Позиций" value="2" />
              <PosRow label="Скидка" value="0 ₸" />
              <PosTotal label={mode === "return" ? "К возврату" : "Итого"} value="41 000 ₸" />
            </PosCard>
            <Segmented
              label="Способ оплаты"
              value={pay}
              onChange={setPay}
              options={[
                ["cash", "Наличные"],
                ["card", "Карта"],
                ["mixed", "Смешанная"],
              ] as const}
            />
            <Button variant="primary" size="lg" onClick={() => setWin("pay")}>
              {mode === "return" ? "Вернуть 41 000 ₸" : "Оплатить 41 000 ₸"}
            </Button>
          </>
        }
        tiles={
          <>
            <Button variant="secondary" size="lg">
              Возврат
            </Button>
            <Button variant="secondary" size="lg">
              Отложенные · 1
            </Button>
            <Button variant="secondary" size="lg" onClick={() => setWin("done")}>
              История
            </Button>
            <Button variant="secondary" size="lg" onClick={() => setWin("z")}>
              Внесение / изъятие
            </Button>
          </>
        }
      />
      <Segmented
        label="Окно кассы"
        value={win || "pay"}
        onChange={setWin}
        options={[
          ["pay", "Оплата"],
          ["done", "Чек проведён"],
          ["z", "Z-отчёт"],
        ] as const}
      />
      <div className="uk-kit__row">
        {win === "done" ? (
          <PosCard label="Чек проведён">
            <b>Чек № 418 проведён</b>
            <PosRow label="Итого" value="41 000 ₸" strong />
            <PosRow label="Сдача" value="9 000 ₸" strong />
            <TextField label="№ фискального чека (внешняя касса), необязательно" value="" onChange={() => undefined} />
            <span className="uk-rmk__sizes">
              <Button variant="primary">Печать</Button>
              <Button variant="secondary">Отправить в WhatsApp</Button>
              <Button variant="secondary">Готово</Button>
            </span>
          </PosCard>
        ) : win === "z" ? (
          <PosCard label="Закрытие смены">
            <PosRow label="Продажи" value="9 чеков · 184 500 ₸" strong />
            <PosTotal label="Должно быть в кассе" value="75 000 ₸" />
            <TextField label="Посчитайте наличные в кассе" value="75 000" onChange={() => undefined} />
            <TextField label="Z-отчёт внешней кассы: сумма" value="184 500" onChange={() => undefined} />
            <TextField label="Z-отчёт: номер" value="Z-17" onChange={() => undefined} />
            <Button variant="danger" size="lg">
              Закрыть смену
            </Button>
          </PosCard>
        ) : (
          <PosCard label="Оплата">
            <b>Оплата · 41 000 ₸</b>
            <TextField label="Получено от покупателя" value="50 000" onChange={() => undefined} />
            <span className="uk-rmk__sizes">
              <Pill>Без сдачи</Pill>
              <Pill>50 000 ₸</Pill>
            </span>
            <PosRow label="Сдача" value="9 000 ₸" strong />
            <Button variant="primary" size="lg">
              Провести оплату
            </Button>
          </PosCard>
        )}
        <CheckReceipt
          store="Демо-магазин обуви"
          title="Товарный чек № 418"
          meta={["20.12.2026, 12:40", "Кассир: Айгерим"]}
          lines={[
            { name: "Ботильоны замша, чёрные · 38", qty: 1, price: "22 000 ₸", amount: "22 000 ₸" },
            { name: "Туфли лодочки кожа, беж. · 37", qty: 1, price: "19 000 ₸", amount: "19 000 ₸" },
          ]}
          totals={[
            ["Итого", "41 000 ₸"],
            ["Наличными", "41 000 ₸"],
            ["Сдача", "9 000 ₸"],
          ]}
          footer="Спасибо за покупку!"
        />
      </div>
    </Block>
  );
}
