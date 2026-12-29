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

/** Одно действие — одна подпись во всех разделах. */
const NAMES: Partial<Record<IconName, string>> = {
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

/** Действия внизу: все сразу, одной ширины; недоступное — бледное, причина — по нажатию. */
export const Bar: PhoneKit["Bar"] = ({ items }) => {
  const { toast } = useEnv();
  const run = (it: MoreItem) => {
    if (it.disabled) return it.title && toast(it.title);
    if (it.href?.includes("#")) window.location.hash = it.href.replace(/^.*#/, "");
    else if (it.href) window.open(it.href);
    else it.onClick?.();
  };
  return (
    <Foot>
      <div className="m-bar" role="group" aria-label={tr("m.actions")}>
        {items.map((it) => (
          <BarButton key={it.label} icon={it.icon} name={it.short ?? NAMES[it.icon] ?? it.text ?? it.label} label={it.label} off={it.disabled} bad={it.danger} onClick={() => run(it)} />
        ))}
      </div>
    </Foot>
  );
};

export function Foot({ children }: { children: ReactNode }) {
  const slot = useContext(FootSlot);
  return slot && createPortal(children, slot);
}
