import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName, type MoreItem, type PhoneKit } from "@retail/ui-kit";
import { useEnv } from "../app/env";
import { tr } from "../i18n";
import { IconBtn } from "./parts";

/** Место внизу экрана для действий документа, карточки и выбранных строк: пока оно занято, меню программы не показано. */
export const FootSlot = createContext<HTMLElement | null>(null);

/** Место в шапке экрана для лупы и «Поделиться»: всегда вверху справа (ADR-0149). */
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

/** Пять постоянных мест: найти, сканер, добавить (фото, изменить), красное, дальше или готово (ADR-0149). */
const spot = (i: MoreItem) => (i.main ? 5 : i.danger ? 4 : i.icon === "search" ? 1 : i.icon === "barcode" ? 2 : ["plusBold", "photo", "pencil"].includes(i.icon) ? 3 : 0);

/** У карточки действий больше, чем мест, — тогда подряд: слева обычные, справа красное и главное. */
const place = (items: MoreItem[]): { items: MoreItem[]; spots: number[] | null } => {
  const spots = items.map(spot);
  if (!spots.includes(0) && new Set(spots).size === spots.length) return { items, spots };
  return { items: [...items.filter((i) => !i.main && !i.danger), ...items.filter((i) => i.danger && !i.main), ...items.filter((i) => i.main)], spots: null };
};

/** Действия внизу: круглые значки без подписей, все сразу; недоступное — бледное, причина — по нажатию. */
export const Bar: PhoneKit["Bar"] = ({ items, inline, form }) => {
  const { toast } = useEnv();
  const slot = useContext(FootSlot);
  const head = useContext(HeadSlot);
  const run = (it: MoreItem) => {
    if (it.disabled) return it.title && toast(it.title);
    if (it.href?.includes("#")) window.location.hash = it.href.replace(/^.*#/, "");
    else if (it.href) window.open(it.href);
    else it.onClick?.();
  };
  // Лупа и «Поделиться» — вверху справа, в этом порядке, как в списках.
  const top = head && !inline ? ["search", "share"].flatMap((icon) => items.filter((i) => i.icon === icon)) : [];
  const { items: all, spots } = place(items.filter((i) => !top.includes(i)));
  const side = all.findIndex((i) => i.danger || i.main);
  const bar = (
    <div className="m-bar" data-dock="" data-inline={inline || !slot || undefined} data-form={form || undefined} data-spots={spots ? "" : undefined} role="group" aria-label={tr("m.actions")}>
      {all.map((it, i) => (
        <button
          key={it.label}
          type="button"
          aria-label={it.label}
          aria-disabled={it.disabled || undefined}
          aria-pressed={it.on}
          data-bad={it.danger || undefined}
          data-main={it.main}
          data-add={it.icon === "plusBold" || undefined}
          data-side={(!spots && i === side) || undefined}
          style={spots ? { gridColumn: spots[i] } : undefined}
          onClick={() => run(it)}
        >
          <i>
            <Icon name={it.icon} size={it.main ? 26 : 25} />
            {it.badge ? <span className="m-badge">{it.badge}</span> : null}
          </i>
        </button>
      ))}
    </div>
  );
  return (
    <>
      {top.length > 0 &&
        head &&
        createPortal(
          <span data-share>
            {top.map((i) => (
              <IconBtn key={i.icon} icon={i.icon} label={i.icon === "share" ? tr("kit.share") : i.label} onClick={() => run(i)} />
            ))}
          </span>,
          head,
        )}
      {all.length > 0 && (inline || !slot ? bar : createPortal(bar, slot))}
    </>
  );
};

export function Foot({ children }: { children: ReactNode }) {
  const slot = useContext(FootSlot);
  return slot && createPortal(children, slot);
}
