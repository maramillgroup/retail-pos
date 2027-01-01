import { numberText } from "./number";
import { useBackdropClose } from "./backdrop";
import { Icon, type IconName } from "./icons";
import { Skeleton } from "./components";
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { Code128 } from "./barcode";
import { ConfirmDialog, type ConfirmBy } from "./confirm";
import { DateField } from "./period";
import { useScanner } from "./scanner";
import { tr } from "./i18n";

/**
 * Касса — кассовый размер (ADR-0041; макет RMK, `project/RMK.dc.html`): касса — особый экран для быстрой работы и
 * сенсора, поэтому детали крупнее набора склада: поля 44–56 px, текст 15–20 px, «Оплатить» 76 px / 22 px на красном,
 * «Открыть смену» 60 px. Размеры — из разметки макета, цвета — токены.
 */

const ROOM_W = [1250, 1050, 700];
const ROOM_H = [900, 800, 680, 640];

/**
 * Сколько места в окне кассы: `data-room="w1250 h800"` у `<html>` — ширина не больше 1250, высота не больше 800 px. Размер
 * текста 90 и 115 % — это `zoom` у `body`, и @media о нём не знает (замечания 605, 606).
 */
function useRoom() {
  useLayoutEffect(() => {
    const measure = () => {
      const zoom = Number(getComputedStyle(document.body).getPropertyValue("zoom")) || 1;
      const [w, h] = [window.innerWidth / zoom, window.innerHeight / zoom];
      document.documentElement.dataset.room = [...ROOM_W.filter((x) => w <= x).map((x) => `w${x}`), ...ROOM_H.filter((x) => h <= x).map((x) => `h${x}`)].join(" ");
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
}

/** Экран кассы: полоса (продажа — красная, возврат — коричневая), чек слева, итог и оплата справа (360 px), плитки снизу. */
export function PosScreen({
  mode,
  bar,
  main,
  side,
  keys,
  embedded,
  covered = false,
}: {
  mode: "sale" | "return";
  bar: ReactNode;
  main: ReactNode;
  side: ReactNode;
  keys: ReactNode;
  /** На витрине — в рамке, а не во всё окно. */
  embedded?: boolean;
  /** Поверх открыто окно: касса под ним не принимает ни курсор, ни набор (замечание 523). */
  covered?: boolean;
}) {
  useRoom();
  useEffect(() => {
    if (embedded) return;
    // «Назад» кассы стоит над значком меню: после выхода курсор уже на нём — подсказка и раскрытие меню ждут, пока мышь
    // сдвинется (замечание 292).
    return () => {
      const root = document.documentElement;
      root.dataset.nohover = "true";
      let from: [number, number] | null = null;
      const move = (e: MouseEvent) => {
        if (!from) from = [e.clientX, e.clientY];
        else if (Math.abs(e.clientX - from[0]) + Math.abs(e.clientY - from[1]) > 6) {
          delete root.dataset.nohover;
          window.removeEventListener("mousemove", move);
        }
      };
      window.addEventListener("mousemove", move);
    };
  }, [embedded]);
  return (
    <div className="uk-rmk" data-mode={mode} data-embedded={embedded ? "true" : undefined} {...(covered ? { inert: "" } : {})}>
      <header className="uk-rmk__bar">{bar}</header>
      <div className="uk-rmk__grid">
        <section className="uk-rmk__check" aria-label={tr("kit.check")}>
          {main}
        </section>
        <aside className="uk-rmk__side" aria-label={tr("kit.total_and_payment")}>
          {side}
        </aside>
      </div>
      <nav className="uk-rmk__keys" aria-label={tr("kit.operations")}>
        {keys}
      </nav>
    </div>
  );
}

/** «Назад» на полосе — 40 px, полупрозрачная белая. Стрелка — значок, а не знак «←»: его нет в шрифте программы, и Windows рисовала свой. */
export function PosBack({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="uk-rmk__back" aria-label={label} data-tip={label} onClick={onClick}>
      <Icon name="back" size={22} strokeWidth={2} />
    </button>
  );
}

/** Кнопка полосы: «+ Добавить» (36 px, полупрозрачная) или «Закрыть смену» (40 px, белый контур); текст прячется на узком окне. */
export function PosBarButton({ kind, label, text, onClick }: { kind: "soft" | "outline"; label: string; text: string; onClick: () => void }) {
  return (
    <button type="button" className={`uk-rmk__barbtn uk-rmk__barbtn--${kind}`} aria-label={label} data-tip={label} onClick={onClick}>
      <span aria-hidden="true">{kind === "soft" ? "+" : "⏻"}</span>
      <span className="uk-rmk__barbtn-text">{text}</span>
    </button>
  );
}

/** Точка связи на полосе (ТЗ ревизии 255): зелёная мигает — «На связи», красная — «Нет связи»; текст — подсказкой.
 * `onlineOnly` — работа без связи на этом компьютере не запустилась (ADR-0074), точка жёлтая. */
export function PosLink({ online, onlineOnly = false }: { online: boolean; onlineOnly?: boolean }) {
  const text = online ? tr(onlineOnly ? "kit.online_only" : "kit.online") : tr("kit.offline");
  return (
    <span className="uk-rmk__net" data-online={online ? "true" : "false"} data-online-only={onlineOnly ? "true" : undefined} role="img" aria-label={text} data-tip={onlineOnly ? tr("kit.online_only_hint") : text}>
      <span className="uk-rmk__dot" aria-hidden="true" />
      {/* Подпись — как у точки связи в верхней полосе (замечание 313); на узком окне — только точка. */}
      <span className="uk-rmk__net-text" aria-hidden="true">
        {text}
      </span>
    </span>
  );
}

/** Значок полосы кассы с подсказкой при наведении: «Отчёт о смене», «Заблокировать кассу», «Закрыть смену». */
export function PosBarIcon({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <button type="button" className="uk-rmk__icon" aria-label={label} data-tip={label} onClick={onClick}>
      <Icon name={icon} size={22} strokeWidth={2} />
    </button>
  );
}

export interface PosMenuItem {
  text: string;
  /** Разделитель перед пунктом («Закрыть смену» — последним, после черты). */
  separated?: boolean;
  /** Строка-сведение без действия: «Смена № 12 с 10:00 · в кассе 65 000 ₸». */
  info?: boolean;
  danger?: boolean;
  onClick?: () => void;
}

/**
 * Меню кассы ☰ на узком окне (≤ 760 px; ТЗ ревизии 255): те же пункты, что значки полосы; «Закрыть смену» — последним,
 * красным, после разделителя. Закрывается щелчком вне меню и Esc.
 */
export function PosMenu({ items }: { items: PosMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  return (
    <span className="uk-rmk__menu uk-rmk__narrow-only" ref={box}>
      <button type="button" className="uk-rmk__back" aria-label={tr("kit.till_menu")} aria-haspopup="menu" aria-expanded={open} data-tip={tr("kit.till_menu")} onClick={() => setOpen((o) => !o)}>
        ☰
      </button>
      {open && (
        <span className="uk-rmk__menu-pop" role="menu" aria-label={tr("kit.till_menu")}>
          {items.map((it) =>
            it.info ? (
              <span key={it.text} className="uk-rmk__menu-info">
                {it.text}
              </span>
            ) : (
              <button
                key={it.text}
                type="button"
                role="menuitem"
                data-separated={it.separated ? "true" : undefined}
                data-danger={it.danger ? "true" : undefined}
                onClick={() => {
                  setOpen(false);
                  it.onClick?.();
                }}
              >
                {it.text}
              </button>
            ),
          )}
        </span>
      )}
    </span>
  );
}

/** Поле скана 60 px со значком штрихкода (поле 56 px, текст 17 px); `results` — список под полем. */
export function PosScan({
  value,
  onChange,
  onKeyDown,
  inputRef,
  results,
  activeId,
}: {
  value: string;
  onChange: (v: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** Размер, выбранный стрелками в списке под полем. */
  activeId?: string;
  inputRef?: Ref<HTMLInputElement>;
  results?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="uk-rmk__scanwrap">
      <div className="uk-rmk__scan">
        <span className="uk-rmk__scanicon" aria-hidden="true">
          <Icon name="barcode" size={24} strokeWidth={2} />
        </span>
        <label htmlFor={id} className="uk-visually-hidden">
          {tr("kit.scan_or_search_product")}
        </label>
        <input
          id={id}
          ref={inputRef}
          type="text"
          autoComplete="off"
          aria-activedescendant={activeId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={tr("kit.scan_or_type")}
        />
      </div>
      {results}
    </div>
  );
}

/**
 * Касса загружается (замечание 296): кассовый экран полосками-скелетом — поле скана, строки чека, правая колонка;
 * до ответа сервера не видно ни «Открыть смену», ни пустого чека.
 */
export function PosLoading() {
  return (
    <PosScreen
      mode="sale"
      bar={<Skeleton width="30%" />}
      main={
        <div className="uk-rmk__loading" aria-busy="true" aria-label={tr("kit.till_loading")}>
          <Skeleton />
          <Skeleton width="80%" />
          <Skeleton width="80%" />
          <Skeleton width="60%" />
        </div>
      }
      side={
        <div className="uk-rmk__loading" aria-hidden="true">
          <Skeleton />
          <Skeleton width="70%" />
          <Skeleton />
        </div>
      }
      keys={null}
    />
  );
}

/**
 * Поиск ещё идёт или ничего не нашёл — та же выпадающая область под полем скана (замечание 322): при загрузке —
 * полоски-скелет и «Ищем…», без найденного — «Ничего не найдено».
 */
export function PosSearchState({ busy, text }: { busy: boolean; text: string }) {
  return (
    <div className="uk-rmk__results" role="status" aria-busy={busy || undefined} aria-label={text}>
      <div className="uk-rmk__searching">
        {busy && <Skeleton width="60%" />}
        <span>{text}</span>
      </div>
    </div>
  );
}

/** Найденные товары под полем скана; внизу — подсказка про остаток. */
export function PosResults({ children }: { children: ReactNode }) {
  return (
    <div className="uk-rmk__results" role="listbox" aria-label={tr("kit.found_goods")}>
      {children}
      <div className="uk-rmk__hint">{tr("kit.found_goods_hint")}</div>
    </div>
  );
}

export function PosResult({ name, meta, sizes }: { name: string; meta: string; sizes: ReactNode }) {
  return (
    <div className="uk-rmk__result">
      <span className="uk-rmk__result-text">
        <b>{name}</b>
        <small>{meta}</small>
      </span>
      <span className="uk-rmk__sizes">{sizes}</span>
    </div>
  );
}

/** Размер в результатах — 52×42 px; без остатка — серый зачёркнутый; `active` — выбран стрелками (замечание 386). */
export function PosSize({ id, label, none, active, onClick, ariaLabel }: { id?: string; label: string; none: boolean; active?: boolean; onClick: () => void; ariaLabel: string }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <button ref={ref} id={id} type="button" className="uk-rmk__size" data-none={none ? "true" : undefined} data-active={active ? "true" : undefined} aria-label={ariaLabel} onClick={onClick}>
      {label}
    </button>
  );
}

export interface PosLine {
  key: string;
  n: number;
  name: string;
  code: string;
  /** Столбец «В магазине»: число или «последняя штука». */
  stock: ReactNode;
  /** То же под названием на узком окне — со словами. */
  stockText: ReactNode;
  /** Не хватает: «В чеке 3, в наличии 2» — под названием, цветом (замечание 388). */
  short?: string;
  qty: number;
  price: string;
  disc: string;
  /** Откуда скидка: «акция «Осень»» — под названием. */
  promo?: string;
  /** Скидка поставлена, её подтвердят перед оплатой. */
  waits?: string;
  sum: string;
  /** Скидку на товар дать нельзя — почему (товар оплаченного заказа); кнопка «Скидка» неактивна. */
  noDisc?: string;
}

/**
 * Строки чека (макет RMK): №, товар с кодом размера, «В магазине», «− N +» (34 px), цена, скидка, сумма, ×. Уже 1250 px
 * «№» и «В магазине» — под названием, уже 1050 px — и «Скидка»; «Сумма» и × видны всегда (замечание 266).
 */
export function PosLines({
  lines,
  onDec,
  onInc,
  onRemove,
  onDisc,
}: {
  lines: PosLine[];
  onDec: (key: string) => void;
  onInc: (key: string) => void;
  onRemove: (key: string) => void;
  /** Дать скидку, изменить или убрать применённую (замечание 425). */
  onDisc?: (key: string) => void;
}) {
  const disc = (l: PosLine) =>
    onDisc ? (
      <button type="button" className="uk-rmk__disc" disabled={Boolean(l.noDisc)} title={l.noDisc} data-on={l.disc ? "true" : undefined} aria-label={l.disc ? tr("kit.change_discount", { l: l.name, disc: l.disc }) : undefined} onClick={() => onDisc(l.key)}>
        {l.disc || tr("kit.discount")}
      </button>
    ) : (
      <em>{l.disc}</em>
    );
  if (lines.length === 0)
    return (
      <div className="uk-rmk__lines uk-rmk__lines--empty">
        <b>{tr("kit.check_empty")}</b>
        <span>{tr("kit.scan_first")}</span>
      </div>
    );
  return (
    <div className="uk-rmk__lines">
      <table className="uk-rmk__table" aria-label={tr("kit.check")}>
        <thead>
          <tr>
            <th data-c="n">№</th>
            <th>{tr("kit.product")}</th>
            <th data-c="st">{tr("kit.in_store_col")}</th>
            <th>{tr("kit.qty")}</th>
            <th>{tr("kit.price")}</th>
            <th data-c="ds">{tr("kit.discount")}</th>
            <th>{tr("kit.sum")}</th>
            <th>
              <span className="uk-visually-hidden">{tr("kit.remove")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key}>
              <td data-c="n">{l.n}</td>
              <td>
                <span className="uk-rmk__item">
                  <b>{l.name}</b>
                  <small>{l.code}</small>
                  {l.promo && <span className="uk-rmk__promo">{l.promo}</span>}
                  {l.waits && <span className="uk-rmk__waits">{l.waits}</span>}
                  {l.short && <span className="uk-rmk__short">{l.short}</span>}
                  {!l.short && <span className="uk-rmk__narrow">{l.stockText}</span>}
                  <span className="uk-rmk__disc-n">{disc(l)}</span>
                </span>
              </td>
              <td data-c="st">{l.stock}</td>
              <td>
                <span className="uk-rmk__qty">
                  <button type="button" aria-label={tr("kit.less_of", { l: l.name })} onClick={() => onDec(l.key)}>
                    −
                  </button>
                  <b>{l.qty}</b>
                  <button type="button" aria-label={tr("kit.more_of", { l: l.name })} onClick={() => onInc(l.key)}>
                    +
                  </button>
                </span>
              </td>
              <td>{l.price}</td>
              <td data-c="ds">{disc(l)}</td>
              <td className="uk-rmk__sum">{l.sum}</td>
              <td>
                <button type="button" className="uk-rmk__x" aria-label={tr("kit.remove_from_check", { l: l.name })} onClick={() => onRemove(l.key)}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Белая карточка правой колонки (12 px, отступ 14×16). */
export function PosCard({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="uk-rmk__card" role={label ? "group" : undefined} aria-label={label}>
      {children}
    </div>
  );
}

/** Строка «подпись — значение» (15 px). */
export function PosRow({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className="uk-rmk__row" data-strong={strong ? "true" : undefined}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

/** Акция в чеке: название, сколько дала; применённую вручную убирает «×» (макет RMK). */
export function PosPromo({ name, note, onRemove }: { name: string; note: string; onRemove?: () => void }) {
  return (
    <div className="uk-rmk__promorow">
      <span>{name}</span>
      <span>
        {note}
        {onRemove && (
          <button type="button" className="uk-rmk__x" aria-label={tr("kit.cancel_promo", { name })} onClick={onRemove}>
            ×
          </button>
        )}
      </span>
    </div>
  );
}

/** Проверки персональной скидки галочками: пройдена — «✓», нет — «×» красным (макет RMK, «Акции к чеку»). */
export function PosChecks({ items }: { items: { ok: boolean; text: string }[] }) {
  return (
    <ul className="uk-rmk__checks">
      {items.map((i) => (
        <li key={i.text} data-ok={i.ok ? "true" : "false"}>
          <span aria-hidden="true">{i.ok ? "✓" : "×"}</span> {i.text}
          {!i.ok && <span className="uk-visually-hidden"> — {tr("kit.check_failed")}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Итог чека: подпись 18 px, сумма 38 px; `small` — в окне чека (17 / 26 px). */
export function PosTotal({ label, value, small }: { label: string; value: string; small?: boolean }) {
  return (
    <div className="uk-rmk__total" data-small={small ? "true" : undefined} role="status" aria-label={`${label}: ${value}`}>
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

/** Способы оплаты — три кнопки 52 px с подписью клавиши. */
export function PosPayMethods<T extends string>({
  value,
  onChange,
  options,
  off = [],
}: {
  value: T;
  onChange: (v: T) => void;
  options: readonly (readonly [T, string, string])[];
  /** Способы, которыми этот чек оплатить нельзя. */
  off?: readonly T[];
}) {
  return (
    <div className="uk-rmk__paym" role="radiogroup" aria-label={tr("kit.payment_method")}>
      {options.map(([v, label, key]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} disabled={off.includes(v)} onClick={() => onChange(v)}>
          <span>{label}</span>
          <small>{key}</small>
        </button>
      ))}
    </div>
  );
}

/** «Оплатить 54 800 ₸» — 76 px, 22 px (возврат — на коричневом); клавиша F2. `children` — способы оплаты над кнопкой. */
export function PosPay({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children?: ReactNode }) {
  return (
    // Способы оплаты и кнопка с итогом закреплены внизу: видны при любом содержимом колонки, ширине окна и размере текста
    // (замечания 379 и 506).
    <div className="uk-rmk__paybar">
      {children}
      <button type="button" className="uk-rmk__pay" disabled={disabled} onClick={onClick}>
        <span>{label}</span>
        <small>F2</small>
      </button>
    </div>
  );
}

/** Низ правой колонки: итог, «Применить акцию» и оплата — видны при любой высоте окна (замечание 605). */
export function PosFoot({ children }: { children: ReactNode }) {
  return <div className="uk-rmk__foot">{children}</div>;
}

/** Плитка операции — 60 px, текст 15 px жирный, подпись клавиши; `tone="return"` — «Возврат». */
export function PosKey({ label, keyName, tone, onClick }: { label: string; keyName: string; tone?: "return"; onClick: () => void }) {
  return (
    <button type="button" className="uk-rmk__key" data-tone={tone} onClick={onClick}>
      <span>{label}</span>
      <small>{keyName}</small>
    </button>
  );
}

/**
 * Где показано окно кассы. `null` — окном, как на компьютере; `page` — страницей со стрелкой «Назад»; `inline` — на месте: в `slot`, а без него — там,
 * где стоит (касса телефона, ADR-0145).
 */
export type PosFrame = { kind: "page" } | { kind: "inline"; slot?: HTMLElement | null };
export const PosFrameContext = createContext<PosFrame | null>(null);

/**
 * Окно кассы (макет RMK): затемнение, окно по центру (замечание 390), скругление 16 px, отступ 20×24, заголовок 20 px, «×» 44 px; Esc —
 * закрыть. `width` по макету — 520 / 560 / 640 / 900; `center` — крупнее (открытие смены, 28 px отступ).
 */
export function PosModal({
  title,
  width = 560,
  onClose,
  head,
  aside,
  children,
  center,
  view,
  noScan = true,
  typed,
  alone,
}: {
  title: string;
  width?: 480 | 520 | 560 | 640 | 900;
  onClose?: () => void;
  /** Слева от заголовка («‹ История»). */
  head?: ReactNode;
  /** Справа вместо «×» («‹ На главную»). */
  aside?: ReactNode;
  children: ReactNode;
  center?: boolean;
  /** Окно просмотра, ввода нет: щелчок мимо закрывает его. Остальные закрывают только кнопка и Esc (замечание 444). */
  view?: boolean;
  /**
   * Считанный товар окно не принимает: иначе Enter сканера нажал бы его кнопку (замечание 611) — так у всех окон.
   * `false` — окно ждёт код само (бейдж в «Составе смены»).
   */
  noScan?: boolean;
  /** В первом поле набирают: на телефоне найденное — сразу под ним, над клавиатурой. */
  typed?: boolean;
  /** Всегда окном: его ждут поверх любого экрана («Нужно разрешение»). */
  alone?: boolean;
}) {
  const id = useId();
  useRoom();
  const around = useContext(PosFrameContext);
  const frame = alone ? null : around;
  const kind = frame?.kind;
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    // Первым стоит поле — курсор в нём, иначе — на главной кнопке, а не на «Отмене» (замечание 610); нажимать нечего — на самом окне:
    // считанный товар не уходит в поле под ним (замечание 611).
    const el = box.current;
    const first = el?.querySelector<HTMLElement>("input, [aria-haspopup], .uk-rmk__btn");
    const field = first?.classList.contains("uk-rmk__btn") ? null : first;
    const go = el?.querySelector<HTMLElement>(".uk-rmk__btn--go:not(:disabled)");
    // Фокус окну — только здесь: иначе его забирал бы щелчок по пустому месту.
    if (el && !field && !go) {
      el.tabIndex = -1;
      el.addEventListener("blur", () => el.removeAttribute("tabindex"), { once: true });
    }
    // Страница и раскрытое на месте не открывают клавиатуру телефона сами.
    if (!kind) (field ?? go ?? el)?.focus();
    else if (kind === "page") el?.querySelector<HTMLElement>(".uk-rmk__modal-head button")?.focus({ preventScroll: true });
    // Esc закрывает только верхнее окно (окно PIN поверх окна кассы).
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || !close.current) return;
      const all = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
      if (kind === "inline" ? all.length === 0 : all[all.length - 1] === box.current) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (!kind) prev?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Окно не помещается по высоте — плотный вид (`data-tight`): закреплённые внизу кнопки не закрывают остальное, сколько
  // бы строк в нём ни было и какой бы ни был размер текста (замечание 1051).
  useLayoutEffect(() => {
    const el = box.current;
    const scrim = el?.parentElement;
    if (!center || !el || !scrim || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      delete el.dataset.tight;
      if (el.offsetHeight > scrim.clientHeight) el.dataset.tight = "true";
    };
    const watch = new ResizeObserver(fit);
    for (const x of [el, scrim]) watch.observe(x);
    fit();
    return () => watch.disconnect();
  }, [center]);
  useScanner(() => undefined, noScan);
  const backdrop = useBackdropClose(view && !frame ? onClose : undefined);
  const closeBtn = onClose && !aside && kind !== "page" && (
    <button type="button" className="uk-rmk__close" aria-label={tr("kit.close")} onClick={onClose}>
      <Icon name="close" size={20} strokeWidth={2} />
    </button>
  );
  if (frame?.kind === "inline") {
    const body = (
      <section ref={box} className="uk-rmk__inline" aria-labelledby={id}>
        <div className="uk-rmk__modal-head">
          <h2 id={id}>{title}</h2>
          {closeBtn}
        </div>
        {children}
      </section>
    );
    return frame.slot === undefined ? body : frame.slot && createPortal(body, frame.slot);
  }
  return (
    <div className="uk-rmk__scrim" data-page={kind === "page" || undefined} {...backdrop}>
      <div ref={box} className="uk-rmk__modal" data-w={width} data-center={center ? "true" : undefined} data-typed={typed || undefined} role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="uk-rmk__modal-head">
          {kind === "page" && onClose && (
            <button type="button" className="uk-rmk__close" aria-label={tr("kit.back")} onClick={onClose}>
              <Icon name="back" size={24} strokeWidth={2} />
            </button>
          )}
          {head}
          <h2 id={id}>{title}</h2>
          {aside}
          {closeBtn}
        </div>
        {children}
      </div>
    </div>
  );
}

/**
 * Поле кассы: подпись над полем; `size` — 52 (суммы, 20 px жирный), 48 или
 * 44 px; `strong` — подпись 14 px жирная (окна смены); ошибка — под полем, место под неё есть всегда.
 */
export function PosField({
  label,
  size = 52,
  error,
  hideLabel,
  strong,
  inputRef,
  money,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, "size"> & {
  label: string;
  size?: 44 | 48 | 52;
  error?: string | null;
  hideLabel?: boolean;
  strong?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  /** Сумма или число: разряды пробелами при наборе — «100 000» (замечание 318), как в общем числовом поле. */
  money?: boolean;
}) {
  const id = useId();
  if (money) {
    const change = input.onChange;
    input = {
      ...input,
      inputMode: "decimal",
      autoComplete: "off",
      onChange: (e) => {
        e.target.value = numberText(e.target.value);
        change?.(e);
      },
    };
  }
  return (
    <div className="uk-rmk__field">
      <label htmlFor={id} className={hideLabel ? "uk-visually-hidden" : undefined} data-strong={strong ? "true" : undefined}>
        {label}
      </label>
      <input ref={inputRef} id={id} data-size={size} aria-invalid={error ? true : undefined} {...input} />
      <PosError>{error}</PosError>
    </div>
  );
}

/** Круглые цифры для суммы в окнах кассы — те же, что у PIN-кода; поле можно заполнить и с клавиатуры. */
export function PosPad({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="uk-pinpad uk-rmk__pad" role="group" aria-label={tr("kit.digits")}>
      {["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "erase"].map((d) => (
        <button
          key={d}
          type="button"
          className={d === "erase" ? "uk-pinpad__key uk-pinpad__key--erase" : "uk-pinpad__key"}
          aria-label={d === "erase" ? tr("kit.erase_digit") : undefined}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChange(numberText(d === "erase" ? value.trimEnd().slice(0, -1) : value + d))}
        >
          {d === "erase" ? <Icon name="backspace" size={26} strokeWidth={1.8} /> : d}
        </button>
      ))}
    </div>
  );
}

/** Необязательная часть окна кассы: закрыта строкой, `value` справа («Добавить» или введённое). */
export function PosFold({ label, value, open, onToggle }: { label: string; value: string; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="uk-rmk__fold" aria-expanded={open} onClick={onToggle}>
      <span>{label}</span>
      <span>
        {!open && value}
        <Icon name="chevronDown" size={18} strokeWidth={2.2} />
      </span>
    </button>
  );
}

/** Дата в окне кассы — общее поле даты: маска, ошибка у поля, календарь (ADR-0031, замечание 365). */
export function PosDateField({ label, value, error, max, onChange }: { label: string; value: string; error?: string | null; max?: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="uk-rmk__field">
      <label htmlFor={id}>{label}</label>
      <DateField id={id} label={label} value={value} invalid={Boolean(error)} max={max} onChange={onChange} />
      <PosError>{error}</PosError>
    </div>
  );
}

/** Подпись к списку или блоку (13 px, серая). */
export function PosLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label className="uk-rmk__label" htmlFor={htmlFor}>
      {children}
    </label>
  );
}

/** Текст окна (14 px, второстепенный) и подсказка (13 px). */
export function PosNote({ children, small }: { children: ReactNode; small?: boolean }) {
  return <span className={small ? "uk-rmk__note uk-rmk__note--s" : "uk-rmk__note"}>{children}</span>;
}

/** Ошибка кассового окна — у поля или над кнопкой. Без текста держит место: ошибка не сдвигает кнопки (замечания 366, 406). */
export function PosError({ children }: { children?: ReactNode }) {
  return children ? (
    <span className="uk-rmk__err" role="alert">
      {children}
    </span>
  ) : (
    <span className="uk-rmk__err" aria-hidden="true" />
  );
}

/** Строки, которые появляются по ходу ввода: место под них есть заранее (замечание 406). */
export function PosSlot({ show, children }: { show: boolean; children: ReactNode }) {
  return (
    <div className="uk-rmk__slot" data-off={show ? undefined : "true"}>
      {children}
    </div>
  );
}

/**
 * Кнопки кассы по макету: `go` — зелёная 52 px («Провести», «Отложить текущий чек»), `soft` — 44 px, зелёный контур
 * («Продолжить»), `plain` — серая 48 px («Печать копии», «Нет»), `return` — коричневая 48 px («Оформить возврат»),
 * `close` — тёмная 56 px («Закрыть смену»), `open` — красная 60 px («Открыть смену»), `link` — ссылка («‹ На главную»).
 */
export function PosButton({
  kind,
  children,
  disabled,
  small,
  onClick,
}: {
  kind: "go" | "soft" | "plain" | "return" | "close" | "open" | "link";
  children: ReactNode;
  disabled?: boolean;
  /** 40 px — «‹ История». */
  small?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`uk-rmk__btn uk-rmk__btn--${kind}`} data-small={small ? "true" : undefined} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** Выбор карточками 52 px рядом («Внесение — положить в кассу» / «Изъятие — забрать из кассы»). */
export function PosChoice<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: readonly (readonly [T, string])[];
}) {
  return (
    <div className="uk-rmk__choice" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Сотрудник на смене — зелёная строка 48 px «✓ Имя — примечание»; закончил работу — серая. */
export function PosStaff({ name, note, here = true, action }: { name: string; note: string; here?: boolean; action?: ReactNode }) {
  return (
    <div className="uk-rmk__staff" data-here={here ? "true" : "false"}>
      <span>
        <b>{here ? `✓ ${name}` : name}</b> <small>{note}</small>
      </span>
      {action}
    </div>
  );
}

/** Итоги смены плашками (история): продажи, возвраты, итог. */
export function PosStat({ label, value, tone }: { label: string; value: string; tone?: "sale" | "return" }) {
  return (
    <div className="uk-rmk__stat" data-tone={tone}>
      <small>{label}</small>
      <b>{value}</b>
    </div>
  );
}

/** Отложенный чек, найденный чек, связанный возврат — рамка 10 px: заголовок, подпись, кнопка справа. */
export function PosItem({ title, sub, action, onOpen }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; onOpen?: () => void }) {
  // Строка списка нажимается целиком, справа «›» — как во всех списках (замечание 364).
  if (onOpen)
    return (
      <button type="button" className="uk-rmk__item-box uk-rmk__item-box--open" role="option" aria-selected={false} onClick={onOpen}>
        <span className="uk-rmk__item">
          <b>{title}</b>
          {sub && <small>{sub}</small>}
        </span>
        <span className="uk-rmk__item-go" aria-hidden="true">
          ›
        </span>
      </button>
    );
  return (
    <div className="uk-rmk__item-box">
      <span className="uk-rmk__item">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </span>
      {action}
    </div>
  );
}

/** Количество «− N +» (34 px) с пределами — возврат по чеку. */
export function PosQty({ label, value, min = 0, max, onChange }: { label: string; value: number; min?: number; max: number; onChange: (v: number) => void }) {
  return (
    <span className="uk-rmk__qty" role="group" aria-label={label}>
      <button type="button" aria-label={tr("kit.less_of", { l: label })} disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <b aria-live="polite">{value}</b>
      <button type="button" aria-label={tr("kit.more_of", { l: label })} disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </span>
  );
}

/** Быстрые суммы в окне оплаты (замечание 268): «Без сдачи», ближайшие купюры — кнопки 48 px. */
export function PosBills({ options, onPick }: { options: readonly (readonly [string, string])[]; onPick: (v: string) => void }) {
  return (
    <div className="uk-rmk__bills" role="group" aria-label={tr("kit.quick_sums")}>
      {options.map(([v, text]) => (
        <button key={text} type="button" onClick={() => onPick(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Сколько опасная кнопка не принимает нажатие после появления: второе нажатие двойного щелчка в неё не попадает. */
const DANGER_PAUSE_MS = 700;

/**
 * Вопрос внутри окна (макет RMK): рамка 2 px, текст 17 px, «Нет» / действие 48 px. `danger` —
 * действие удаляет данные (замечание 500): кнопка красная, сразу после появления не нажимается, Enter — «Нет».
 */
export function PosAsk({
  text,
  okLabel = tr("kit.confirm"),
  noLabel = tr("kit.none"),
  danger = false,
  onYes,
  onNo,
}: {
  text: ReactNode;
  okLabel?: string;
  noLabel?: string;
  danger?: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [wait, setWait] = useState(danger);
  useEffect(() => {
    first.current?.focus();
    if (!danger) return;
    const t = window.setTimeout(() => {
      setWait(false);
      // Второе нажатие двойного щелчка снимает фокус — вернуть его на «Нет».
      if (!document.activeElement?.closest(".uk-rmk__ask")) first.current?.focus();
    }, DANGER_PAUSE_MS);
    return () => window.clearTimeout(t);
  }, [danger]);
  // Esc — как «Нет»: закрывает вопрос, а не окно под ним (замечание 1010).
  const no = useRef(onNo);
  no.current = onNo;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const all = document.querySelectorAll('[role="dialog"], [role="alertdialog"]');
      if (all[all.length - 1] !== box.current) return;
      e.stopImmediatePropagation();
      no.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div ref={box} className="uk-rmk__ask" data-danger={danger || undefined} role="alertdialog" aria-label={typeof text === "string" ? text : undefined}>
      <span className="uk-rmk__ask-text">{text}</span>
      <div className="uk-rmk__actions">
        <button ref={danger ? first : undefined} type="button" className="uk-rmk__btn uk-rmk__btn--plain" onClick={onNo}>
          {noLabel}
        </button>
        <button ref={danger ? undefined : first} type="button" className={`uk-rmk__btn uk-rmk__btn--${danger ? "danger" : "go"}`} disabled={wait} onClick={onYes}>
          {okLabel}
        </button>
      </div>
    </div>
  );
}

/**
 * Подтверждение PIN-кодом в кассе — то же окно, что в документах и настройках (`ConfirmDialog`), поверх окон кассы.
 * Скан бейджа подтверждает сразу; ошибка сервера — в окне, окно остаётся. У продавца подтвердить может старший: его
 * выбирают из списка (замечание 470).
 */
export function PosConfirm({
  title,
  text,
  okLabel,
  tone = "go",
  pin,
  right,
  self,
  skip,
  blocked,
  below,
  onConfirm,
  onClose,
}: {
  title: string;
  text?: ReactNode;
  okLabel: string;
  tone?: "go" | "return" | "close";
  /** Право, без которого подтвердить нельзя: в списке только сотрудники с ним (замечание 617). */
  right?: string;
  /** Кого касается действие: он подтверждает и без права (замечание 900). */
  self?: string;
  /** Кого в списке нет: право есть, а предел меньше. */
  skip?: string[];
  /** Почему действие невозможно: окно только сообщает это. */
  blocked?: string;
  /** Магазин выключил подтверждение этого действия — вопрос без PIN-кода. */
  pin?: boolean;
  /** Под полем PIN-кода — запрос разрешения на телефон (ADR-0121). */
  below?: ReactNode;
  onConfirm: (by: ConfirmBy) => Promise<void>;
  onClose: () => void;
}) {
  // PIN-код — одно окно ui-kit везде: касса, документы, цена, настройки (ADR-0036 п. 2, замечание 352).
  return <ConfirmDialog anyone right={right} self={self} skip={skip} blocked={blocked} variant="pin" title={title} text={text} okLabel={okLabel} danger={tone !== "go"} pin={pin} below={below} onConfirm={(by) => onConfirm(by)} onClose={onClose} />;
}

/** Уведомление кассы внизу по центру — над плитками, не перекрывает их (замечание 291); само исчезает. */
export function PosToast({ message, onDone }: { message: string; onDone: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const t = window.setTimeout(() => done.current(), 3500);
    return () => window.clearTimeout(t);
  }, [message]);
  return (
    <div className="uk-rmk__toast" role="status">
      {message}
    </div>
  );
}

/** Строка состояния в области чека: «Добавлено: …» (зелёная), ошибка скана (красная), предупреждение с кнопкой `action`. */
export function PosNotice({ kind = "ok", action, children }: { kind?: "ok" | "error" | "warn"; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="uk-rmk__notice" data-kind={kind} role={kind === "error" ? "alert" : "status"}>
      {action ? <span>{children}</span> : children}
      {action}
    </div>
  );
}

/** Подписи полосы: смена (прячется уже 1250 px) и «На смене: …» (подпись прячется уже 1050 px). */
export function PosShiftText({ children }: { children: ReactNode }) {
  return <span className="uk-rmk__shift">{children}</span>;
}

export function PosCrew({ names, children }: { names: string; children?: ReactNode }) {
  return (
    <span className="uk-rmk__crew">
      <span className="uk-rmk__crew-label">{tr("kit.on_shift_label")}</span>
      <strong title={names}>{names}</strong>
      {children}
    </span>
  );
}

/** Строка сведений чека 14 px: вид, дата, продавец, кассир. */
export function PosMeta({ items }: { items: string[] }) {
  return (
    <div className="uk-rmk__meta">
      {items.map((t) => (
        <span key={t}>{t}</span>
      ))}
    </div>
  );
}

/** Растяжка полосы: дальше — «На связи» и «Закрыть смену» справа. */
export function PosFill({ children }: { children?: ReactNode }) {
  return <span className="uk-rmk__fill">{children}</span>;
}

export interface ReceiptLine {
  name: string;
  qty: number;
  price: string;
  discount?: string;
  /** Акция, по которой дана скидка, — строкой под расчётом. */
  promo?: string;
  amount: string;
}

/**
 * Товарный чек 80 мм (ADR-0038 п. 7): печать через систему на любой чековый принтер 80 мм, проверка — «Сохранить PDF».
 * Чёрным, без серого — термопринтер серое не пропечатывает (замечание 259 к b1.8).
 */
export function CheckReceipt({
  tape = 80,
  store,
  head = [],
  title,
  meta,
  lines,
  totals,
  footer,
  barcode,
  logo,
  size = "m",
}: {
  /** Логотип магазина над названием (настройка «Чек», замечание 376). */
  logo?: string | null;
  /** Размер текста чека: мелкий, обычный, крупный (ТЗ §10.3). */
  size?: "s" | "m" | "l";
  /** Штрихкод номера чека — скан в кассе открывает возврат по чеку (ADR-0040 п. 2). */
  barcode?: string;
  /** Чековая лента: 80 или 58 мм (настройка компьютера, ADR-0044 п. 3). */
  tape?: 80 | 58;
  store: string;
  /** Под названием магазина: организация, адрес, часы работы, контакты (замечание 559). */
  head?: string[];
  title: string;
  meta: string[];
  lines: ReceiptLine[];
  totals: [string, string][];
  footer?: string;
}) {
  return (
    <div className="uk-rcpt" data-tape={tape} data-size={size}>
      {logo && <img className="uk-rcpt__logo" src={logo} alt="" />}
      <div className="uk-rcpt__store">{store}</div>
      {head.map((h) => (
        <div key={h} className="uk-rcpt__meta">
          {h}
        </div>
      ))}
      <div className="uk-rcpt__title">{title}</div>
      {meta.map((m) => (
        <div key={m} className="uk-rcpt__meta">
          {m}
        </div>
      ))}
      <div className="uk-rcpt__rule" />
      {lines.map((l, i) => (
        <div key={i} className="uk-rcpt__line">
          <div className="uk-rcpt__name">{l.name}</div>
          <div className="uk-rcpt__calc">
            <span>
              {l.qty} × {l.price}
              {l.discount ? ` − ${l.discount}` : ""}
            </span>
            <b>{l.amount}</b>
          </div>
          {l.promo && <div className="uk-rcpt__promo">{l.promo}</div>}
        </div>
      ))}
      <div className="uk-rcpt__rule" />
      {totals.map(([k, v], i) => (
        <div key={k} className="uk-rcpt__sum" data-strong={i === 0 ? "true" : undefined}>
          <span>{k}</span>
          <b>{v}</b>
        </div>
      ))}
      {footer && <div className="uk-rcpt__foot">{footer}</div>}
      {barcode && (
        <div className="uk-rcpt__code">
          <Code128 value={barcode} width={200} height={40} />
        </div>
      )}
    </div>
  );
}
