import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName, type MoreItem, type PhoneKit } from "@retail/ui-kit";
import { useEnv } from "../app/env";
import { tr } from "../i18n";
import { IconBtn } from "./parts";

/** Место внизу экрана для действий документа, карточки и выбранных строк: пока оно занято, меню программы не показано. */
export const FootSlot = createContext<HTMLElement | null>(null);

/** Место в шапке экрана справа: в документах и формах — для галочки (ADR-0149). */
export const HeadSlot = createContext<HTMLElement | null>(null);

/** Подпись под значком: при крупном шрифте телефона уменьшается до ширины кнопки, а не обрезается. */
function Label({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const button = el?.parentElement;
    if (!el || !button) return;
    const fit = () => {
      const k = (button.clientWidth - 2) / el.offsetWidth;
      el.style.transform = k < 1 && k > 0 ? `scale(${k})` : "";
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(fit);
    sizes.observe(el);
    sizes.observe(button);
    return () => sizes.disconnect();
  }, [text]);
  return <span ref={ref}>{text}</span>;
}

export function BarButton({ icon, name, label, badge, current, onClick, ...rest }: { icon: IconName; name: string; label?: string; badge?: number; current?: boolean; onClick: () => void; off?: boolean; bad?: boolean; till?: boolean }) {
  return (
    <button type="button" aria-label={label ?? name} aria-current={current ? "page" : undefined} aria-disabled={rest.off || undefined} data-bad={rest.bad || undefined} data-till={rest.till || undefined} onClick={onClick}>
      <i>
        <Icon name={icon} size={24} />
        {badge ? <span className="m-badge">{badge > 99 ? "99+" : badge}</span> : null}
      </i>
      <Label text={name} />
    </button>
  );
}

/** Одно действие — одна подпись во всех разделах. */
const NAMES: Partial<Record<IconName, string>> = {
  search: tr("m.find"),
  barcode: tr("m.scanner"),
  plusBold: tr("m.add"),
  photo: tr("m.photo"),
  share: tr("kit.share"),
  call: tr("m.call"),
  pencil: tr("kit.edit"),
  trash: tr("common.delete"),
  xCircle: tr("common.revert"),
  whatsapp: "WhatsApp",
  key: tr("m.bar_pin"),
  lock: tr("m.bar_access"),
  money: tr("orders.payment"),
};

/** Своё место у действия на всех экранах: 1 найти, 2 сканер, 3 добавить, предпоследнее поделиться, последнее красное (ADR-0149). */
const SPOTS: Partial<Record<IconName, number>> = { search: 1, call: 1, barcode: 2, whatsapp: 2, plusBold: 3, photo: 3, pencil: 3, percent: 3 };

/** Занятое или не заданное место — первое свободное слева; действия нет — его место пустое. */
function place(items: MoreItem[]): { it: MoreItem; at: number }[] {
  const wide = Math.max(5, items.length);
  const spots = new Map<number, MoreItem>();
  const rest: MoreItem[] = [];
  for (const it of items) {
    const at = it.danger ? wide : it.icon === "share" ? wide - 1 : SPOTS[it.icon];
    if (at === undefined || spots.has(at)) rest.push(it);
    else spots.set(at, it);
  }
  for (const it of rest) for (let at = 1; at <= wide; at++) if (!spots.has(at)) { spots.set(at, it); break; }
  return [...spots].map(([at, it]) => ({ at, it })).sort((a, b) => a.at - b.at);
}

/** Завершает экран или ведёт дальше — круглой галочкой в шапке: «Провести», «Сохранить», «К данным». */
const finishes = (i: MoreItem) => Boolean(i.main);

/**
 * Действия внизу: значки с подписями; недоступное — бледное, причина — по нажатию. В документе (`doc`) у действия своё
 * место, а завершающее стоит галочкой в шапке; в карточках и списках — все подряд, одной ширины.
 */
export const Bar: PhoneKit["Bar"] = ({ items, doc, inline, form, head }) => {
  const { toast } = useEnv();
  const slot = useContext(FootSlot);
  const screenHead = useContext(HeadSlot);
  const top = inline ? head : screenHead;
  const run = (it: MoreItem) => {
    if (it.disabled) return it.title && toast(it.title);
    if (it.href?.includes("#")) window.location.hash = it.href.replace(/^.*#/, "");
    else if (it.href) window.open(it.href);
    else it.onClick?.();
  };
  const done = doc ? items.find(finishes) : undefined;
  const rest = doc ? place(items.filter((i) => i !== done)) : items.map((it, i) => ({ it, at: i + 1 }));
  const wide = doc ? Math.max(5, rest.length) : rest.length;
  const bar = rest.length > 0 && (
    <div className="m-bar" data-dock={doc ? "" : undefined} data-inline={inline || !slot || undefined} data-form={form || undefined} role="group" aria-label={tr("m.actions")} style={doc ? { gridTemplateColumns: `repeat(${wide}, minmax(0, 1fr))` } : undefined}>
      {rest.map(({ it, at }) => (
        <button key={it.label} type="button" aria-label={it.icon === "share" ? tr("kit.share") : it.label} aria-disabled={it.disabled || undefined} aria-pressed={it.on} data-bad={it.danger || undefined} data-add={(doc && it.icon === "plusBold") || undefined} style={doc ? { gridColumn: at } : undefined} onClick={() => run(it)}>
          <i>
            <Icon name={it.icon} size={24} />
            {it.badge ? <span className="m-badge">{it.badge}</span> : null}
          </i>
          <Label text={it.short ?? NAMES[it.icon] ?? it.text ?? it.label} />
        </button>
      ))}
    </div>
  );
  return (
    <>
      {done &&
        top &&
        createPortal(
          <span className="m-finish" data-form={form || undefined}>
            <IconBtn icon="check" label={done.label} ok badge={done.badge} off={done.disabled} onClick={() => run(done)} />
          </span>,
          top,
        )}
      {bar && (inline || !slot ? bar : createPortal(bar, slot))}
    </>
  );
};

export function Foot({ children }: { children: ReactNode }) {
  const slot = useContext(FootSlot);
  return slot && createPortal(children, slot);
}
