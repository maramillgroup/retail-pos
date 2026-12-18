import { useEffect, useState, type ReactNode } from "react";
import { CardScreen } from "./card-screen";
import { Banner, Button, EmptyState, ErrorBanner, IconButton, Select, Skeleton, TextField } from "./components";
import { ConfirmDialog } from "./confirm";
import { DocHeader, DocSection, DocTotals, DocumentScreen, DoneBanner, ScreenLoading } from "./document";
import { Icon } from "./icons";
import { ListScreen } from "./list-screen";
import { DocActions, FoundLine, StatusPill, ToolButton } from "./list";
import { FormPanel, PanelRow, PanelSection, PanelTable } from "./panel";
import { PRESS_LOOKS, Press } from "./press";
import { EntryScreen, SettingsCard, SettingsFoot, SettingsNote, SettingsRow, SettingsScreen } from "./settings-screen";
import { SizePills } from "./sizes";
import { DataTable, type Column } from "./table";

/**
 * Витрина ui-kit внутри приложения (§8; решение заказчика к b1.7): токены, все детали и каждый шаблон экрана
 * во всех состояниях §8.6 — в светлой и тёмной теме. Данные выдуманные; запросов к серверу нет.
 */

const COLORS = [
  "ground", "surface", "surface-2", "soft", "seg", "row-hover", "row-selected", "key", "hover",
  "ink", "ink-2", "muted", "faint", "line", "line-soft", "line-strong",
  "accent", "accent-hover", "on-accent", "accent-ink", "accent-soft", "accent-soft-ink",
  "danger", "danger-strong", "on-danger", "danger-soft", "row-error", "warn", "warn-soft", "info", "info-soft", "neutral-soft",
  "rmk", "rmk-strong", "on-rmk", "tooltip-bg", "tooltip-ink", "scrim",
  "paper", "paper-ink", "paper-muted", "paper-line", "paper-head",
];
const TEXTS = ["12", "13", "14", "16", "22", "24", "28", "32"];
const SPACES = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"];
const RADII = ["sm", "md", "lg", "xl", "pill"];

const PARTS = [
  ["tokens", "Токены"],
  ["parts", "Детали"],
  ["list", "Список"],
  ["doc", "Документ"],
  ["card", "Карточка"],
  ["panel", "Панель"],
  ["settings", "Настройки"],
  ["entry", "Вход"],
  ["dialogs", "Окна"],
] as const;
type Part = (typeof PARTS)[number][0];

type Row = { id: string; no: number; date: string; who: string; qty: number; sum: string };
const ROWS: Row[] = [
  { id: "1", no: 14, date: "18.12.2026", who: "Обувь Плюс", qty: 12, sum: "264 000 ₸" },
  { id: "2", no: 13, date: "17.12.2026", who: "Степ Трейд", qty: 6, sum: "132 000 ₸" },
  { id: "3", no: 12, date: "15.12.2026", who: "Обувь Плюс", qty: 20, sum: "418 500 ₸" },
];
const COLUMNS: Column<Row>[] = [
  { key: "no", title: "№", align: "right", render: (r) => r.no, sortValue: (r) => r.no },
  { key: "date", title: "Дата", render: (r) => r.date },
  { key: "who", title: "Поставщик", render: (r) => r.who },
  { key: "qty", title: "Кол-во", align: "right", render: (r) => `${r.qty} пар` },
  { key: "sum", title: "Сумма", align: "right", render: (r) => r.sum },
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
        <Seg label="Раздел витрины" value={part} onChange={setPart} options={PARTS} />
        <Seg label="Тема" value={theme} onChange={setTheme} options={[["light", "Светлая"], ["dark", "Тёмная"]] as const} />
      </div>
      {part === "tokens" && <Tokens />}
      {part === "parts" && <Parts />}
      {part === "list" && <ListDemo />}
      {part === "doc" && <DocDemo />}
      {part === "card" && <CardDemo />}
      {part === "panel" && <PanelDemo />}
      {part === "settings" && <SettingsDemo />}
      {part === "entry" && <EntryDemo />}
      {part === "dialogs" && <DialogDemo />}
    </div>
  );
}

function Seg<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[] }) {
  return (
    <div className="uk-seg2" role="radiogroup" aria-label={label}>
      {options.map(([v, t]) => (
        <Press key={v} look="seg" role="radio" aria-checked={value === v} onClick={() => onChange(v)}>
          {t}
        </Press>
      ))}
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

function Tokens() {
  return (
    <>
      <Block title="Цвета">
        <div className="uk-kit__swatches">
          {COLORS.map((c) => (
            <div key={c} className="uk-kit__swatch">
              <span className="uk-kit__chip" style={{ background: `var(--${c})` }} />
              <code>--{c}</code>
            </div>
          ))}
        </div>
      </Block>
      <Block title="Текст">
        {TEXTS.map((t) => (
          <p key={t} className="uk-kit__type" style={{ fontSize: `var(--text-${t})` }}>
            --text-{t} · Приход № 14 · 264 000 ₸
          </p>
        ))}
      </Block>
      <Block title="Отступы">
        {SPACES.map((s) => (
          <div key={s} className="uk-kit__space">
            <code>--space-{s}</code>
            <span style={{ width: `var(--space-${s})` }} />
          </div>
        ))}
      </Block>
      <Block title="Скругления">
        <div className="uk-kit__swatches">
          {RADII.map((r) => (
            <div key={r} className="uk-kit__swatch">
              <span className="uk-kit__chip uk-kit__chip--line" style={{ borderRadius: `var(--radius-${r})` }} />
              <code>--radius-{r}</code>
            </div>
          ))}
        </div>
      </Block>
    </>
  );
}

function Parts() {
  return (
    <>
      <Block title="Кнопки">
        <div className="uk-kit__row">
          <Button variant="primary">Провести</Button>
          <Button>Отмена</Button>
          <Button variant="danger">Удалить</Button>
          <Button variant="ghost">Подробнее</Button>
          <Button variant="primary" disabled>
            Недоступно
          </Button>
          <IconButton label="Закрыть">
            <Icon name="close" size={18} />
          </IconButton>
        </div>
        <div className="uk-kit__row">
          <ToolButton icon="pencil" label="Изменить" text="Изменить" />
          <ToolButton icon="checkCircle" kind="primary" label="Провести" text="Провести" />
          <ToolButton icon="trash" kind="danger" label="Удалить" />
          <ToolButton icon="filter" label="Фильтры" badge={2} />
          <ToolButton icon="share" label="Поделиться" />
        </div>
      </Block>
      <Block title="Другие виды кнопок">
        <div className="uk-kit__looks">
          {PRESS_LOOKS.map((l) => (
            <div key={l} className="uk-kit__look">
              <code>{l}</code>
              <Press look={l} aria-label={l === "tri-check" || l === "row-remove" ? l : undefined} role={l === "seg" || l === "tab" || l === "mode" || l === "reason" ? "radio" : undefined} aria-checked={l === "seg" || l === "tab" || l === "mode" || l === "reason" ? true : undefined}>
                {l === "tri-check" ? null : l === "row-remove" ? "×" : "Пример"}
              </Press>
            </div>
          ))}
        </div>
      </Block>
      <Block title="Статусы и размеры">
        <div className="uk-kit__row">
          <StatusPill kind="ok">Проведён</StatusPill>
          <StatusPill kind="warn">Черновик</StatusPill>
          <StatusPill kind="info">Новый</StatusPill>
          <StatusPill kind="mute">Отменён</StatusPill>
          <SizePills sizes={[{ label: "36" }, { label: "37" }, { label: "38", off: true }, { label: "39" }]} />
        </div>
      </Block>
      <Block title="Сообщения">
        <Banner kind="info">Есть несохранённый черновик прихода № 15</Banner>
        <Banner kind="warn">Нет связи с сервером — показаны последние данные</Banner>
        <Banner kind="error">Документ изменён на другом компьютере</Banner>
        <DoneBanner strong="Проведён">18.12.2026 в 10:42, Айгуль</DoneBanner>
        <DoneBanner strong="Отменён" tone="warn">
          18.12.2026, причина: ошибка в количестве
        </DoneBanner>
        <ErrorBanner message="Не удалось загрузить список" onRetry={() => undefined} />
        <EmptyState text="Приходов пока нет" />
        <Skeleton />
      </Block>
      <Block title="Поля">
        <div className="uk-kit__fields">
          <TextField label="Название" defaultValue="Ботильоны замшевые" />
          <TextField label="Цена продажи" defaultValue="0" error="Укажите цену больше нуля" />
          <TextField label="Штрихкод" hint="13 цифр, создастся сам" />
          <Select label="Поставщик" defaultValue="1">
            <option value="1">Обувь Плюс</option>
            <option value="2">Степ Трейд</option>
          </Select>
        </div>
      </Block>
    </>
  );
}

function ListDemo() {
  const [state, setState] = useState<"data" | "loading" | "empty" | "none" | "error">("data");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const rows = state === "data" ? ROWS : [];
  return (
    <Block title="Шаблон «Список»">
      <Seg
        label="Состояние списка"
        value={state}
        onChange={setState}
        options={[["data", "С данными"], ["loading", "Загрузка"], ["empty", "Пусто"], ["none", "Ничего не найдено"], ["error", "Ошибка"]] as const}
      />
      <div className="uk-kit__frame">
        <ListScreen
          lead="Приходы товара от поставщиков: черновики и проведённые."
          toolbar={{ search, onSearch: setSearch, placeholder: "Поиск по номеру, поставщику, товару", filterCount: state === "none" ? 1 : 0, filtersOpen: open, onToggleFilters: () => setOpen(!open), columns: null, onShare: () => undefined }}
          chips={state === "none" ? [{ key: "s", label: "Поставщик: Обувь Плюс", onRemove: () => setState("data") }] : []}
          found={rows.length > 0 && <FoundLine count={`${rows.length} прихода`} rest={["38 пар", "814 500 ₸"]} filtered={false} selected={selected.size ? [`${selected.size}`] : null} />}
          error={state === "error" ? "Не удалось загрузить приходы. Проверьте связь" : null}
          onRetry={() => setState("data")}
          loading={state === "loading"}
          loadingLabel="Загрузка приходов"
          empty={rows.length === 0}
          filtered={state === "none"}
          emptyText="Приходов пока нет"
          onClear={() => setState("data")}
        >
          <DataTable caption="Приходы" columns={COLUMNS} rows={rows} rowKey={(r) => r.id} selected={selected} onSelect={setSelected} />
        </ListScreen>
      </div>
    </Block>
  );
}

function DocDemo() {
  const [state, setState] = useState<"draft" | "done" | "cancelled" | "loading">("draft");
  const lines = (
    <DocSection title="Товары" label="Товары">
      <DataTable caption="Товары документа" columns={COLUMNS} rows={ROWS} rowKey={(r) => r.id} />
    </DocSection>
  );
  return (
    <Block title="Шаблон «Документ»">
      <Seg label="Состояние документа" value={state} onChange={setState} options={[["draft", "Черновик"], ["done", "Проведён"], ["cancelled", "Отменён"], ["loading", "Загрузка"]] as const} />
      <div className="uk-kit__frame">
        {state === "loading" ? (
          <ScreenLoading label="Загрузка прихода" />
        ) : (
          <DocumentScreen
            header={
              <DocHeader
                title="Приход № 14"
                status={state === "draft" ? <StatusPill kind="warn">Черновик</StatusPill> : state === "done" ? <StatusPill kind="ok">Проведён</StatusPill> : <StatusPill kind="mute">Отменён</StatusPill>}
                meta="18.12.2026 · Обувь Плюс · 38 пар"
                saved={state === "draft" ? "Сохранено · 10:42" : undefined}
                actions={
                  <DocActions
                    primary={state === "draft" ? <ToolButton icon="checkCircle" kind="primary" label="Провести" text="Провести" /> : <ToolButton icon="tag" label="Этикетки" text="Этикетки" />}
                    items={[{ icon: "share", label: "Поделиться: печать, PDF, Excel" }, { icon: "trash", label: "Удалить черновик", danger: true }]}
                  />
                }
              />
            }
            banners={state === "done" ? <DoneBanner strong="Проведён">18.12.2026 в 10:42</DoneBanner> : state === "cancelled" ? <DoneBanner strong="Отменён" tone="warn">причина: ошибка в количестве</DoneBanner> : undefined}
            lines={lines}
            totals={<DocTotals items={[{ label: "Пар", value: "38" }, { label: "Закупка", value: "506 000 ₸" }, { label: "Продажа", value: "814 500 ₸" }]} />}
          />
        )}
      </div>
    </Block>
  );
}

function CardDemo() {
  const [state, setState] = useState<"photo" | "nophoto" | "loading">("photo");
  const [photo, setPhoto] = useState(0);
  return (
    <Block title="Шаблон «Карточка»">
      <Seg label="Состояние карточки" value={state} onChange={setState} options={[["photo", "С фото"], ["nophoto", "Без фото"], ["loading", "Загрузка"]] as const} />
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
              <DataTable caption="Размеры" columns={COLUMNS} rows={ROWS} rowKey={(r) => r.id} />
            </DocSection>
          </CardScreen>
        )}
      </div>
    </Block>
  );
}

function PanelDemo() {
  const [open, setOpen] = useState<"edit" | "error" | "view" | null>(null);
  return (
    <Block title="Шаблон «Панель»">
      <div className="uk-kit__row">
        <Button onClick={() => setOpen("edit")}>Изменение</Button>
        <Button onClick={() => setOpen("error")}>С ошибкой</Button>
        <Button onClick={() => setOpen("view")}>Только просмотр</Button>
      </div>
      {open && (
        <FormPanel
          title={open === "view" ? "Поставщик" : "Изменить поставщика"}
          subtitle="Обувь Плюс"
          onClose={() => setOpen(null)}
          readOnly={open === "view"}
          primary={{ label: "Сохранить", onClick: () => setOpen(null) }}
          remove={open === "view" ? undefined : { label: "Не использовать", onClick: () => setOpen(null), tip: "Поставщик скроется из выбора" }}
          total={open === "view" ? undefined : "264 000 ₸"}
          note={open === "view" ? undefined : "Изменения увидят все сотрудники"}
        >
          <PanelSection title="Основное">
            <PanelRow label="Название" required error={open === "error" ? "Укажите название" : null}>
              {(id) => <input id={id} defaultValue={open === "error" ? "" : "Обувь Плюс"} readOnly={open === "view"} />}
            </PanelRow>
            <PanelRow label="Телефон" hint="+7 777 000 00 00">
              {(id) => <input id={id} readOnly={open === "view"} />}
            </PanelRow>
          </PanelSection>
          <PanelSection title="Размеры">
            <PanelTable caption="Размеры" columns={[{ title: "Размер", kind: "pill" }, { title: "Штрихкод", kind: "code" }, { title: "На складе" }]} rows={[{ key: "36", cells: [<SizePills key="p" sizes={[{ label: "36" }]} />, "2000000000015", "2 пары"] }]} />
          </PanelSection>
        </FormPanel>
      )}
    </Block>
  );
}

function DialogDemo() {
  const [open, setOpen] = useState<"text" | "pin" | "blocked" | null>(null);
  return (
    <Block title="Окна подтверждения">
      <div className="uk-kit__row">
        <Button onClick={() => setOpen("text")}>Подтверждение</Button>
        <Button onClick={() => setOpen("pin")}>С PIN-кодом</Button>
        <Button onClick={() => setOpen("blocked")}>Нельзя выполнить</Button>
      </div>
      {open && (
        <ConfirmDialog
          variant={open === "pin" ? "pin" : "text"}
          title={open === "pin" ? "Провести приход № 14?" : "Удалить черновик?"}
          text="Действие запишется в историю."
          okLabel={open === "pin" ? "Провести" : "Удалить"}
          danger={open !== "pin"}
          pin={open === "pin"}
          blocked={open === "blocked" ? "Нельзя: по товарам уже были продажи" : undefined}
          onConfirm={async () => setOpen(null)}
          onClose={() => setOpen(null)}
        />
      )}
    </Block>
  );
}

function SettingsDemo() {
  const [state, setState] = useState<"data" | "error" | "loading">("data");
  return (
    <Block title="Шаблон «Настройки»">
      <Seg label="Состояние настроек" value={state} onChange={setState} options={[["data", "С данными"], ["error", "Ошибка в поле"], ["loading", "Загрузка"]] as const} />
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
                <SettingsRow label="Страна и валюта" hint="Несколько валют — во втором этапе">
                  <span>Казахстан, тенге (KZT)</span>
                </SettingsRow>
                <SettingsFoot>
                  <Button variant="primary">Сохранить</Button>
                </SettingsFoot>
              </>
            )}
          </SettingsCard>
          <SettingsCard title="Этот компьютер">
            <SettingsNote>Компьютер подключён к магазину «Обувь у дома».</SettingsNote>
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
  return (
    <Block title="Шаблон «Вход»">
      <div className="uk-kit__frame">
        <EntryScreen title="Вход в систему" lead="Обувь у дома">
          <div className="uk-card uk-form-card">
            <TextField label="PIN-код" type="password" inputMode="numeric" />
            <Button variant="primary" block>
              Войти
            </Button>
          </div>
        </EntryScreen>
      </div>
    </Block>
  );
}
