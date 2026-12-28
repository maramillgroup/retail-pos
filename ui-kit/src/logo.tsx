import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button, Dialog, ErrorBanner, IconButton } from "./components";
import { Icon } from "./icons";
import { fillScale, firstCrop, fitCrop, wholeScale, zoomCrop, zoomLevel, zoomTo, type LogoCrop } from "./logo-crop";
import { tr } from "./i18n";

/** Готовый логотип — квадрат, круг вырезает экран: на чек он идёт с тем же фоном. Кругу запуска на Retina нужно 700 точек. */
const LOGO_SIDE = 1024;
const SOURCE_SIDE = 1024;
/** Сервер принимает картинку до 2 МБ. */
const MAX_BYTES = 2 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/webp"];
export const LOGO_ACCEPT = TYPES.join(",");
const BACKGROUNDS = (): [string, string][] => [
  ["#ffffff", tr("kit.logo_white")],
  ["#1f2421", tr("kit.logo_black")],
  ["#f1e7da", tr("kit.logo_beige")],
  ["#2f6b5e", tr("kit.logo_green")],
];

/** Логотип магазина в круге; нет логотипа — буква. */
export function BrandMark({ logo, letter, size = "m" }: { logo?: string | null; letter: string; size?: "m" | "l" }) {
  return (
    <span className="uk-mark" data-size={size} data-logo={logo ? "true" : undefined} aria-hidden="true">
      {logo ? <img src={logo} alt="" draggable={false} /> : (letter.trim()[0] ?? tr("kit.app_letter")).toUpperCase()}
    </span>
  );
}

const canvasOf = (width: number, height: number) => {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(width));
  c.height = Math.max(1, Math.round(height));
  return c;
};
const encode = (c: HTMLCanvasElement, type: string) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, 0.92));

/**
 * Файл с компьютера — в картинку для кадра: до 1024 px, прозрачность остаётся. Окно на Mac в WebP не сохраняет и отдаёт
 * PNG; тяжёлый PNG — фото, ему подходит JPEG. Не картинка — `null`.
 */
export async function prepareLogo(file: File): Promise<Blob | null> {
  if (!TYPES.includes(file.type)) return null;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, SOURCE_SIDE / Math.max(bmp.width, bmp.height));
    const c = canvasOf(bmp.width * k, bmp.height * k);
    c.getContext("2d")?.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await encode(c, "image/webp");
    return blob && blob.size <= MAX_BYTES ? blob : await encode(c, "image/jpeg");
  } catch {
    return null;
  }
}

/**
 * Копия логотипа строкой — для запуска программы, пока сервер ещё не отвечает; крупнее `LOGO_SIDE` не нужна. Окно на Mac
 * в WebP не сохраняет: там JPEG, иначе тяжёлый PNG не поместился бы в хранилище окна.
 */
export async function logoData(url: string): Promise<string> {
  const img = await loadImage(url);
  const side = Math.min(LOGO_SIDE, Math.max(img.naturalWidth, 1));
  const c = canvasOf(side, side);
  const g = c.getContext("2d");
  if (g) g.imageSmoothingQuality = "high";
  g?.drawImage(img, 0, 0, side, side);
  const webp = c.toDataURL("image/webp", 0.92);
  return webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/jpeg", 0.92);
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, fail) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => fail(new Error(tr("kit.logo_bad_file")));
    img.src = src;
  });
}

const sizeOf = (img: HTMLImageElement) => ({ width: img.naturalWidth, height: img.naturalHeight });

function paint(canvas: HTMLCanvasElement, img: HTMLImageElement, crop: LogoCrop) {
  const g = canvas.getContext("2d");
  if (!g) return;
  const side = canvas.width;
  const w = img.naturalWidth === 0 ? 0 : crop.scale * side;
  const h = (w * img.naturalHeight) / img.naturalWidth;
  g.fillStyle = crop.background;
  g.fillRect(0, 0, side, side);
  g.imageSmoothingQuality = "high";
  g.drawImage(img, side / 2 + crop.x * side - w / 2, side / 2 + crop.y * side - h / 2, w, h);
}

/** Цвет угла картинки — фон круга вокруг вытянутого логотипа; угол прозрачный — белый. */
function cornerColor(img: HTMLImageElement): string {
  const c = canvasOf(1, 1);
  const g = c.getContext("2d");
  if (!g) return "#ffffff";
  g.drawImage(img, 0, 0, 2, 2, 0, 0, 1, 1);
  const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
  return a < 200 ? "#ffffff" : `#${[r, gr, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** Окно «Логотип»: сдвиг мышью или стрелками, масштаб бегунком, колесом или «+» и «−», фон круга, образцы размеров. */
export function LogoEditor({ src, crop, error, busy, onClose, onSave }: { src: string; crop: LogoCrop | null; error?: string | null; busy?: boolean; onClose: () => void; onSave: (logo: Blob, crop: LogoCrop) => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [auto, setAuto] = useState("#ffffff");
  const [c, setC] = useState<LogoCrop | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const canvases = useRef<(HTMLCanvasElement | null)[]>([]);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const first = useRef(crop);
  useEffect(() => {
    let live = true;
    loadImage(src)
      .then((i) => {
        if (!live) return;
        const color = cornerColor(i);
        setAuto(color);
        setImg(i);
        setC(first.current ? fitCrop(first.current, sizeOf(i)) : firstCrop(sizeOf(i), color));
        frame.current?.focus({ preventScroll: true });
      })
      .catch((e: unknown) => live && setFailed(e instanceof Error ? e.message : tr("kit.logo_bad_file")));
    return () => {
      live = false;
    };
  }, [src]);
  useEffect(() => {
    if (img && c) for (const x of canvases.current) if (x) paint(x, img, c);
  }, [img, c]);
  const change = (f: (v: LogoCrop, size: ReturnType<typeof sizeOf>) => LogoCrop) => img && setC((v) => v && f(v, sizeOf(img)));
  const move = (x: number, y: number) => change((v, s) => fitCrop({ ...v, x: v.x + x, y: v.y + y }, s));
  const zoom = (by: number) => change((v, s) => zoomCrop(v, by, s));
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  // Колесо — своим обработчиком: React ставит его пассивным, и окно прокручивалось бы вместе с масштабом.
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const on = (e: WheelEvent) => {
      e.preventDefault();
      zoomRef.current(Math.exp(-e.deltaY * 0.002));
    };
    el.addEventListener("wheel", on, { passive: false });
    return () => el.removeEventListener("wheel", on);
  }, []);
  const onPointer = (e: PointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    const side = e.currentTarget.clientWidth;
    move((e.clientX - from.x) / side, (e.clientY - from.y) / side);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key];
    if (step) move(step[0], step[1]);
    else if (e.key === "+" || e.key === "=") zoom(1.08);
    else if (e.key === "-") zoom(1 / 1.08);
    else return;
    e.preventDefault();
  };
  const save = () => {
    if (!img || !c) return;
    const out = canvasOf(LOGO_SIDE, LOGO_SIDE);
    paint(out, img, c);
    void (async () => {
      const png = await encode(out, "image/png");
      const logo = png && png.size > MAX_BYTES ? await encode(out, "image/jpeg") : png;
      if (logo) onSave(logo, c);
    })();
  };
  const canvas = (i: number, className: string, side: number) => (
    <canvas
      ref={(el) => {
        canvases.current[i] = el;
      }}
      className={className}
      width={side}
      height={side}
      aria-hidden="true"
    />
  );
  const list = BACKGROUNDS();
  const colors = list.some(([v]) => v === auto) ? list : [[auto, tr("kit.logo_own_color")] as [string, string], ...list];
  return (
    <Dialog title={tr("kit.logo_title")} onClose={onClose}>
      {(failed ?? error) && <ErrorBanner message={failed ?? error ?? ""} />}
      <div className="uk-logo">
        <div
          ref={frame}
          className="uk-logo__frame"
          role="group"
          tabIndex={0}
          aria-label={tr("kit.logo_frame")}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={onPointer}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={onKey}
        >
          {canvas(0, "uk-logo__canvas", 600)}
        </div>
        <div className="uk-logo__side">
          <div className="uk-logo__samples">
            {canvas(1, "uk-logo__sample", 192)}
            {canvas(2, "uk-logo__sample uk-logo__sample--s", 64)}
          </div>
          <div className="uk-logo__group">
            <span className="uk-nset-field__label">{tr("kit.logo_zoom")}</span>
            <div className="uk-logo__zoom">
              <IconButton label={tr("kit.logo_smaller")} onClick={() => zoom(1 / 1.12)}>
                <Icon name="minus" />
              </IconButton>
              <input
                type="range"
                className="uk-logo__range"
                min={0}
                max={100}
                aria-label={tr("kit.logo_zoom")}
                value={img && c ? zoomLevel(c, sizeOf(img)) : 0}
                onChange={(e) => {
                  const level = Number(e.target.value);
                  change((v, s) => zoomTo(v, level, s));
                }}
              />
              <IconButton label={tr("kit.logo_bigger")} onClick={() => zoom(1.12)}>
                <Icon name="plus" />
              </IconButton>
            </div>
          </div>
          <div className="uk-logo__zoom">
            <Button onClick={() => change((v, s) => ({ ...v, scale: wholeScale(s), x: 0, y: 0 }))}>{tr("kit.logo_whole")}</Button>
            <Button onClick={() => change((v, s) => ({ ...v, scale: fillScale(s), x: 0, y: 0 }))}>{tr("kit.logo_fill")}</Button>
          </div>
          <div className="uk-logo__group">
            <span className="uk-nset-field__label">{tr("kit.logo_background")}</span>
            <div className="uk-logo__colors" role="radiogroup" aria-label={tr("kit.logo_background")}>
              {colors.map(([v, name]) => (
                <button
                  key={v}
                  type="button"
                  role="radio"
                  className="uk-logo__color"
                  aria-checked={c?.background === v}
                  aria-label={name}
                  data-tip={name}
                  style={{ background: v }}
                  onClick={() => change((x) => ({ ...x, background: v }))}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="uk-dialog__actions">
        <Button onClick={onClose}>{tr("kit.cancel")}</Button>
        <Button variant="primary" disabled={!c || busy} onClick={save}>
          {tr("kit.save")}
        </Button>
      </div>
    </Dialog>
  );
}

/** Верх «Профиля компании»: логотип, название магазина, город и организация, действия с логотипом. */
export function ProfileHead({ name, line, logo, loading, error, onPick, onEdit, onRemove }: { name: string; line: string; logo: string | null; loading?: boolean; error?: string | null; onPick: (f: File) => void; onEdit?: () => void; onRemove: () => void }) {
  return (
    <section className="uk-card uk-profile" aria-label={tr("kit.logo_title")} aria-busy={loading || undefined}>
      <BrandMark logo={logo} letter={name} size="l" />
      <div className="uk-profile__text">
        <h2 className="uk-profile__name">{name}</h2>
        {line && <p className="uk-profile__line">{line}</p>}
        <div className="uk-profile__acts">
          <label className="uk-btn uk-btn--secondary">
            {logo ? tr("kit.logo_replace") : tr("kit.logo_upload")}
            <input
              type="file"
              accept={LOGO_ACCEPT}
              className="uk-visually-hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onPick(f);
                e.target.value = "";
              }}
            />
          </label>
          {logo && onEdit && <Button onClick={onEdit}>{tr("kit.logo_edit")}</Button>}
          {logo && (
            <Button variant="text" onClick={onRemove}>
              {tr("kit.remove")}
            </Button>
          )}
        </div>
        {error && (
          <p className="uk-set-err" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
