import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName, type MoreItem, type PhoneKit } from "@retail/ui-kit";
import { useEnv } from "../app/env";
import { tr } from "../i18n";

/** Место внизу экрана для действий документа, карточки и выбранных строк: пока оно занято, меню программы не показано. */
export const FootSlot = createContext<HTMLElement | null>(null);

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

/** Слева — чем работают, справа — красное и то, что завершает или ведёт дальше (ADR-0149). */
const place = (items: MoreItem[]) => {
  // «Поделиться» — главное у проведённого: других завершающих действий у него нет.
  const main = items.find((i) => i.main) ?? items.find((i) => i.icon === "share");
  const rest = items.filter((i) => i !== main);
  return [...rest.filter((i) => !i.danger), ...rest.filter((i) => i.danger), ...(main ? [{ ...main, main: main.main ?? ("next" as const) }] : [])];
};

/** Действия внизу: круглые значки без подписей, все сразу; недоступное — бледное, причина — по нажатию. */
export const Bar: PhoneKit["Bar"] = ({ items, inline, form }) => {
  const { toast } = useEnv();
  const slot = useContext(FootSlot);
  const run = (it: MoreItem) => {
    if (it.disabled) return it.title && toast(it.title);
    if (it.href?.includes("#")) window.location.hash = it.href.replace(/^.*#/, "");
    else if (it.href) window.open(it.href);
    else it.onClick?.();
  };
  const all = place(items);
  const side = all.findIndex((i) => i.danger || i.main);
  const bar = (
    <div className="m-bar" data-dock="" data-inline={inline || !slot || undefined} data-form={form || undefined} role="group" aria-label={tr("m.actions")}>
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
          data-side={i === side || undefined}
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
  return inline || !slot ? bar : createPortal(bar, slot);
};

export function Foot({ children }: { children: ReactNode }) {
  const slot = useContext(FootSlot);
  return slot && createPortal(children, slot);
}
