import { useCallback, useContext, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Icon, type IconName } from "@retail/ui-kit";
import { buzz } from "../app/phone";
import { PhotosShown } from "../app/photos";
import { Photo, Tag, initial, type Tone } from "./parts";

/** Строка списка: у всех списков одна — значок или фото, название, сведения, сумма и отметка. */
export interface RowView {
  title: string;
  sub?: string;
  value?: string;
  tag?: { text: string; tone: Tone };
  photo?: string | null;
  icon?: IconName;
  iconTone?: Tone;
  person?: boolean;
  unread?: boolean;
}

export interface SwipeAction {
  key: string;
  label: string;
  icon: IconName;
  tone?: "main" | "bad";
  run: () => void;
}

const WIDTH = 96;
/** Сдвинута только одна строка: как закрыть её, когда сдвигают другую. */
let closeOther: (() => void) | null = null;
/** Сдвинули почти до конца — действие справа выполняется сразу, без нажатия. */
const FULL = 0.55;
const HOLD_MS = 450;

/**
 * Сдвиг строки: вправо — `left` (первое действие срабатывает и полным сдвигом), влево — `right`. Долгое нажатие —
 * выделение. Вертикальная прокрутка остаётся у списка (`touch-action: pan-y`).
 */
export function Swipe({ left = [], right = [], onTap, onHold, children, label, className = "m-row", selected }: { left?: SwipeAction[]; right?: SwipeAction[]; onTap?: () => void; onHold?: () => void; children: ReactNode; label: string; className?: string; selected?: boolean }) {
  const [x, setX] = useState(0);
  const [drag, setDrag] = useState(false);
  const from = useRef<{ x: number; y: number; at: number; id: number; moved: boolean } | null>(null);
  const hold = useRef<number | undefined>(undefined);
  const box = useRef<HTMLDivElement>(null);
  const skipClick = useRef(false);
  const max = left.length * WIDTH;
  const min = -right.length * WIDTH;

  const close = useCallback(() => setX(0), []);
  // Открытая строка закрывается прокруткой и нажатием в любом другом месте; нажатие на соседнюю строку её не открывает.
  const opened = x !== 0 && !drag;
  useEffect(() => {
    if (!opened) return;
    const outside = (e: Event) => {
      const t = e.target as Element;
      if (box.current?.contains(t)) return;
      close();
      if (!t.closest?.(".m-swipe")) return;
      const stop = (c: Event) => {
        c.preventDefault();
        c.stopPropagation();
      };
      window.addEventListener("click", stop, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", stop, true), 400);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", close, true);
    };
  }, [opened, close]);
  useEffect(
    () => () => {
      if (closeOther === close) closeOther = null;
    },
    [close],
  );

  const down = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    skipClick.current = false;
    from.current = { x: e.clientX, y: e.clientY, at: x, id: e.pointerId, moved: false };
    window.clearTimeout(hold.current);
    if (onHold)
      hold.current = window.setTimeout(() => {
        if (!from.current || from.current.moved) return;
        from.current = null;
        skipClick.current = true;
        buzz();
        onHold();
      }, HOLD_MS);
  };
  const move = (e: PointerEvent) => {
    const f = from.current;
    if (!f || f.id !== e.pointerId) return;
    const dx = e.clientX - f.x;
    if (!f.moved) {
      if (Math.abs(e.clientY - f.y) > 10) return end();
      if (Math.abs(dx) < 10 || (!left.length && !right.length)) return;
      f.moved = true;
      if (closeOther !== close) closeOther?.();
      closeOther = close;
      window.clearTimeout(hold.current);
      setDrag(true);
      box.current?.setPointerCapture?.(e.pointerId);
    }
    const width = box.current?.clientWidth ?? 360;
    setX(Math.min(left.length ? width : 0, Math.max(min, f.at + dx)));
  };
  const end = () => {
    window.clearTimeout(hold.current);
    const f = from.current;
    from.current = null;
    setDrag(false);
    if (!f?.moved) return;
    skipClick.current = true;
    const width = box.current?.clientWidth ?? 360;
    if (left[0] && x > width * FULL) {
      setX(0);
      buzz();
      left[0].run();
    } else setX(x > WIDTH / 2 && max ? max : x < -WIDTH / 2 && min ? min : 0);
  };
  const act = (a: SwipeAction) => {
    setX(0);
    a.run();
  };
  const side = (list: SwipeAction[], at: "left" | "right") =>
    list.length > 0 && (
      <div className="m-swipe__side" data-at={at} data-full={(at === "left" && x > max + 8) || undefined} hidden={at === "left" ? x <= 0 : x >= 0}>
        {list.map((a) => (
          <button key={a.key} type="button" data-tone={a.tone} onClick={() => act(a)}>
            <Icon name={a.icon} size={22} />
            {a.label}
          </button>
        ))}
      </div>
    );
  return (
    <div ref={box} className="m-swipe" data-selected={selected || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onContextMenu={(e) => onHold && e.preventDefault()}>
      {side(left, "left")}
      {side(right, "right")}
      {onTap ? (
        <button
          type="button"
          className={className}
          aria-label={label}
          aria-pressed={selected}
          data-drag={drag || undefined}
          style={{ transform: `translateX(${x}px)` }}
          onClick={() => {
            if (skipClick.current) {
              skipClick.current = false;
              return;
            }
            if (x !== 0) return setX(0);
            onTap();
          }}
        >
          {children}
        </button>
      ) : (
        <div className={className} data-drag={drag || undefined} style={{ transform: `translateX(${x}px)` }}>
          {children}
        </div>
      )}
    </div>
  );
}

/** `both` — отметка и фото рядом: товар узнают по фото, когда выбирают несколько. */
export function RowBody({ row, select, compact, both }: { row: RowView; select?: boolean; compact?: boolean; both?: boolean }) {
  const photos = useContext(PhotosShown);
  return (
    <>
      {select !== undefined ? (
        <span className="m-check" data-on={select || undefined}>
          {select && <Icon name="readAll" size={16} />}
        </span>
      ) : null}
      {select !== undefined && !both ? null : compact ? null : row.photo !== undefined ? (
        photos && <Photo id={row.photo} icon="stock" />
      ) : row.person ? (
        <span className="m-ava">{initial(row.title)}</span>
      ) : row.icon ? (
        <span className="m-photo" data-tone={row.iconTone}>
          <Icon name={row.icon} size={22} />
        </span>
      ) : null}
      <span className="m-row__t">
        <span className="m-row__a">
          <b data-unread={row.unread || undefined}>{row.title}</b>
          {row.value && <strong>{row.value}</strong>}
        </span>
        {(row.sub || row.tag) && (
          <span className="m-row__b">
            <span>{row.sub}</span>
            {row.tag && <Tag tone={row.tag.tone}>{row.tag.text}</Tag>}
          </span>
        )}
      </span>
    </>
  );
}

export function Row({ row, onOpen }: { row: RowView; onOpen?: () => void }) {
  const label = [row.title, row.sub, row.value, row.tag?.text].filter(Boolean).join(", ");
  return (
    <Swipe label={label} onTap={onOpen}>
      <RowBody row={row} />
    </Swipe>
  );
}
