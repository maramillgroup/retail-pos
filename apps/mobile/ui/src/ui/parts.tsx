import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, type InputHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, NoBreak, PhotoViewer, type IconName } from "@retail/ui-kit";
import { usePhotos } from "@desktop/modules/stock/receipt/photos";
import { useBackLayer } from "../app/nav";
import { useEnv } from "../app/env";
import { tr } from "../i18n";

export type Tone = "ok" | "warn" | "bad" | "info" | "mute";

export function IconBtn({ icon, label, onClick, accent, ok, badge, disabled, off }: { icon: IconName; label: string; onClick: () => void; accent?: boolean; /** Завершает работу с экраном: «Провести», «Сохранить» — в цвет темы. */ ok?: boolean; badge?: number; disabled?: boolean; /** Недоступна, но нажатие объясняет почему. */ off?: boolean }) {
  return (
    <button type="button" className="m-ib" data-accent={accent || undefined} data-ok={ok || undefined} aria-label={label} aria-disabled={off || undefined} disabled={disabled} onClick={onClick}>
      <Icon name={icon} size={24} />
      {badge ? <span className="m-badge">{badge > 99 ? "99+" : badge}</span> : null}
    </button>
  );
}

/** Шапка экрана: «Назад», название, значки действий. */
export function Header({ title, sub, onBack, close, children }: { title: string; sub?: string; onBack?: () => void; /** Вместо стрелки — крестик: идёт выбор строк, открыт черновик или форма; `close` — его название (ADR-0149). */ close?: string; children?: ReactNode }) {
  // Самое длинное слово помещается целиком: сколько бы значков ни стояло справа и какой бы крупный шрифт ни был в телефоне.
  const text = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = text.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const fit = () => {
      el.style.fontSize = "";
      // Ширина самих букв: `scrollWidth` прежний Safari округляет и отдаёт меньше. Второй проход — на остаток.
      const word = document.createRange();
      word.selectNodeContents(el);
      for (let pass = 0; pass < 2; pass++) {
        const need = Math.max(el.scrollWidth, word.getBoundingClientRect().width);
        if (need <= el.clientWidth) return;
        const size = parseFloat(getComputedStyle(el).fontSize);
        el.style.fontSize = `${Math.max(9, Math.floor((size * el.clientWidth * 10) / need) / 10)}px`;
      }
    };
    fit();
    const seen = new ResizeObserver(fit);
    seen.observe(box);
    // Шрифт программы пришёл позже первого показа: слово стало шире, а полоса — нет (замечание 961).
    let live = true;
    void document.fonts.ready.then(() => live && fit());
    return () => {
      live = false;
      seen.disconnect();
    };
  }, [title]);
  return (
    <header className="m-head">
      {onBack ? <IconBtn icon={close ? "close" : "back"} label={close ?? tr("kit.back")} onClick={onBack} /> : null}
      <h1 data-long={title.length > 18 || undefined}>
        <span ref={text}>{title}</span>
        {sub && <small>{sub}</small>}
      </h1>
      <div className="m-head__tools">{children}</div>
    </header>
  );
}

/** Лента переключателей: текущий — в цвет темы и всегда виден. */
export function Chips({ label, items, current, onPick }: { label: string; items: { key: string; label: string; icon?: IconName }[]; current: string; onPick: (key: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = ref.current?.querySelector<HTMLElement>("[aria-current]");
    if (on && ref.current) ref.current.scrollLeft = on.offsetLeft - (ref.current.clientWidth - on.clientWidth) / 2;
  }, [current]);
  return (
    <nav ref={ref} className="m-chips" aria-label={label}>
      {items.map((t) => (
        <button key={t.key} type="button" aria-current={t.key === current ? "page" : undefined} onClick={() => onPick(t.key)}>
          {t.icon && <Icon name={t.icon} size={18} />}
          {t.label}
        </button>
      ))}
    </nav>
  );
}

export function Btn({ kind = "plain", icon, children, ...rest }: { kind?: "main" | "soft" | "plain" | "danger" | "till"; icon?: IconName; children: ReactNode; disabled?: boolean; onClick?: () => void; type?: "submit" | "button" }) {
  return (
    <button type="button" className="m-btn" data-kind={kind} {...rest}>
      {icon && <Icon name={icon} size={22} />}
      {children}
    </button>
  );
}

export function Tag({ tone = "mute", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className="m-tag" data-tone={tone}>
      {children}
    </span>
  );
}

export function Seg<K extends string>({ label, value, options, off = [], onChange }: { label: string; value: K; options: readonly (readonly [K, string])[]; off?: K[]; onChange: (k: K) => void }) {
  return (
    <div className="m-seg" role="radiogroup" aria-label={label}>
      {options.map(([k, text]) => (
        <button key={k} type="button" role="radio" aria-checked={k === value} disabled={off.includes(k)} onClick={() => onChange(k)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, error, big, hint, ...rest }: { label: string; error?: string | null; big?: boolean; hint?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="m-field" data-big={big || undefined} data-bad={error ? true : undefined}>
      <label htmlFor={id}>{label}</label>
      <input id={id} autoComplete="off" aria-invalid={error ? true : undefined} aria-describedby={error || hint ? `${id}-e` : undefined} {...rest} />
      {(error || hint) && (
        <p id={`${id}-e`} role={error ? "alert" : undefined}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

/** Белый блок от края до края. */
export function Block({ title, aside, children, label }: { title?: string; aside?: ReactNode; children: ReactNode; label?: string }) {
  return (
    <section className="m-block" aria-label={label ?? title}>
      {title && (
        <div className="m-block__h">
          <h2>
            <NoBreak text={title} />
          </h2>
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export interface FactItem {
  label: string;
  value: ReactNode;
  tone?: Tone;
  onOpen?: () => void;
}

export function Facts({ items }: { items: FactItem[] }) {
  return (
    <dl className="m-facts">
      {items.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd data-tone={f.tone}>
            {f.onOpen ? (
              <button type="button" className="m-link" onClick={f.onOpen}>
                {f.value}
              </button>
            ) : (
              f.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Строка-переход или строка со значением внутри блока. */
export function Line({ icon, title, sub, value, onClick, tone, disabled, error }: { icon?: IconName; title: string; sub?: string; value?: ReactNode; onClick?: () => void; tone?: Tone; disabled?: boolean; error?: string | null }) {
  const body = (
    <>
      {icon && <Icon name={icon} size={22} />}
      <span className="m-line__t">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
        {error && (
          <small role="alert" data-tone="bad">
            {error}
          </small>
        )}
      </span>
      {value !== undefined && <span className="m-line__v">{value}</span>}
      {onClick && <Icon name="forward" size={18} />}
    </>
  );
  return onClick ? (
    <button type="button" className="m-line" data-tone={tone} disabled={disabled} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className="m-line" data-tone={tone}>
      {body}
    </div>
  );
}

export function Switch({ label, sub, on, onChange }: { label: string; sub?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="m-line" onClick={() => onChange(!on)}>
      <span className="m-line__t">
        <b>{label}</b>
        {sub && <small>{sub}</small>}
      </span>
      <span className="m-switch" />
    </button>
  );
}

export function Empty({ icon = "file", title, text, bad, children }: { icon?: IconName; title: string; text?: string; /** Без этого дальше не пустит. */ bad?: boolean; children?: ReactNode }) {
  return (
    <div className="m-empty" data-bad={bad || undefined} role={bad ? "alert" : undefined}>
      <Icon name={icon} size={34} />
      <b>{title}</b>
      {text && <p>{text}</p>}
      {children}
    </div>
  );
}

export function Failed({ text, onRetry, action = onRetry && { label: tr("kit.retry"), run: onRetry } }: { text: string; onRetry?: () => void; action?: { label: string; run: () => void } }) {
  return (
    <div className="m-failed" role="alert">
      <p>{text}</p>
      {action && (
        <button type="button" className="m-link" onClick={action.run}>
          {action.label}
        </button>
      )}
    </div>
  );
}

export function Loading() {
  return (
    <div className="m-loading" role="status" aria-label={tr("common.loading")}>
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}

/** Экран входа: его листы видны и поверх закрытой программы (ADR-0139). */
export const EntryContext = createContext(false);

/** Лист снизу; закрывается крестиком, нажатием мимо и «Назад» телефона. `hold` — нажатием мимо не закрывается (ввод). */
export function Sheet({ title, sub, onClose, hold, children }: { title: string; sub?: string; onClose: () => void; hold?: boolean; children: ReactNode }) {
  useBackLayer(onClose);
  const entry = useContext(EntryContext);
  const id = useId();
  return createPortal(
    <div className="m-veil" data-entry={entry || undefined} onClick={(e) => e.target === e.currentTarget && !hold && onClose()}>
      <div className="m-sheet" role="dialog" aria-modal="true" aria-labelledby={id}>
        <div className="m-sheet__h">
          <h2 id={id}>
            {title}
            {sub && <small>{sub}</small>}
          </h2>
          <IconBtn icon="close" label={tr("kit.close")} onClick={onClose} />
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Страница поверх экрана: шапка стоит на месте, двигается только содержимое — и при открытой клавиатуре (ADR-0102). */
export function Page({ title, sub, onBack, tools, children }: { title: string; sub?: string; onBack: () => void; tools?: ReactNode; children: ReactNode }) {
  useBackLayer(onBack);
  return createPortal(
    <div className="m-veil" data-page="">
      <div className="m-page" role="dialog" aria-modal="true" aria-label={title}>
        <Header title={title} sub={sub} onBack={onBack}>
          {tools}
        </Header>
        <div className="m-scroll">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export interface PickOption {
  key: string;
  label: string;
  sub?: string;
}

/** Выбор одного из списка. */
export function PickSheet({ title, options, value, onPick, onClose }: { title: string; options: PickOption[]; value?: string; onPick: (key: string) => void; onClose: () => void }) {
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="m-sheet__list" role="radiogroup" aria-label={title}>
        {options.map((o) => (
          <button key={o.key} type="button" role="radio" aria-checked={o.key === value} className="m-line" onClick={() => onPick(o.key)}>
            <span className="m-line__t">
              <b>{o.label}</b>
              {o.sub && <small>{o.sub}</small>}
            </span>
            {o.key === value && <Icon name="checkCircle" size={22} />}
          </button>
        ))}
        {options.length === 0 && <Empty title={tr("kit.nothing_found")} />}
      </div>
    </Sheet>
  );
}

export interface ActionItem {
  key: string;
  label: string;
  icon: IconName;
  run: () => void;
  danger?: boolean;
}

export function ActionSheet({ title, sub, actions, onClose }: { title: string; sub?: string; actions: ActionItem[]; onClose: () => void }) {
  return (
    <Sheet title={title} sub={sub} onClose={onClose}>
      <div className="m-sheet__list">
        {actions.map((a) => (
          <Line
            key={a.key}
            icon={a.icon}
            title={a.label}
            tone={a.danger ? "bad" : undefined}
            onClick={() => {
              onClose();
              a.run();
            }}
          />
        ))}
      </div>
    </Sheet>
  );
}

/** Фото товара или значок вместо него. */
export function Photo({ id, size = "row", icon = "photo" }: { id: string | null; size?: "row" | "large"; icon?: IconName }) {
  const { session } = useEnv();
  const [url] = usePhotos(session, [id]);
  return (
    <span className="m-photo" data-size={size}>
      {url ? <img src={url} alt="" loading="lazy" /> : <Icon name={icon} size={size === "row" ? 22 : 44} />}
    </span>
  );
}

/** Все фото записи: нажатие открывает крупно, следующие — стрелками. */
export function Shots({ ids, title, large }: { ids: string[]; title: string; /** Первое — во всю ширину, остальные — рядом под ним. */ large?: boolean }) {
  const env = useEnv();
  if (!ids.length) return large ? <Photo id={null} size="large" icon="stock" /> : null;
  const open = (start: number) => env.show((close) => <Viewer ids={ids} start={start} title={title} onClose={close} />);
  const shot = (id: string, i: number, size: "row" | "large") => (
    <button key={id} type="button" className="m-shot" aria-label={ids.length > 1 ? `${title}: ${tr("m.photo_n", { n: i + 1, total: ids.length })}` : title} onClick={() => open(i)}>
      <Photo id={id} size={size} />
    </button>
  );
  const small = large ? (ids.length > 1 ? ids : []) : ids;
  return (
    <>
      {large && ids[0] && shot(ids[0], 0, "large")}
      {small.length > 0 && <div className="m-shots">{small.map((id, i) => shot(id, i, "row"))}</div>}
    </>
  );
}

function Viewer({ ids, start, title, onClose }: { ids: string[]; start: number; title: string; onClose: () => void }) {
  const { session } = useEnv();
  const urls = usePhotos(session, ids);
  useBackLayer(onClose);
  return <PhotoViewer urls={urls} start={start} title={title} onClose={onClose} />;
}

/** Показатели над списком — по два в ряд. */
export function Kpis({ items, label }: { items: { label: string; value: string; sub?: string }[]; label?: string }) {
  return (
    <div className="m-kpis" role={label ? "group" : undefined} aria-label={label}>
      {items.map((c) => (
        <div key={c.label} className="m-kpi">
          {c.label}
          <b>{c.value}</b>
          {c.sub && <small>{c.sub}</small>}
        </div>
      ))}
    </div>
  );
}

export const initial = (name: string) => name.trim().charAt(0).toUpperCase();
