/**
 * PDF-файл из блока печати — на самом телефоне, без сервера и без окна печати системы (ADR-0134). `window.print()` в
 * программе со значка iPhone ничего не открывает и об этом не сообщает, поэтому лист рисуется здесь и уходит в меню
 * «Поделиться» готовым файлом. Страница в файле — картинка: места строк, рамок и штрихкодов берутся у браузера, поэтому
 * лист тот же, что в предварительном просмотре.
 */

/** Бумага, мм: размер листа и поля (сверху, справа, снизу, слева). */
interface Paper {
  widthMm: number;
  heightMm: number;
  marginsMm: [number, number, number, number];
}

const MM = 96 / 25.4;
const PT = 72 / 96;
/** Точек картинки на точку CSS: лист A4 — 240 на дюйм, чек и этикетка — 576, штрихкод читается и с бумаги, и с экрана. */
const SHEET_SCALE = 2.5;
const SMALL_SCALE = 6;
/** Холст больше Safari на телефоне не создаёт (16,7 млн точек). */
const MAX_PIXELS = 14_000_000;

interface Box {
  top: number;
  bottom: number;
}

/** Где заканчиваются страницы: строка таблицы, снимок и этикетка не разрезаются, если помещаются на страницу целиком. */
export function pageCuts(height: number, page: number, solid: Box[]): number[] {
  const cuts: number[] = [];
  let from = 0;
  while (height - from > page + 0.5) {
    const full = from + page;
    let cut = full;
    for (let moved = true; moved; ) {
      moved = false;
      for (const b of solid) {
        if (b.top < cut - 0.5 && b.bottom > cut + 0.5) {
          cut = b.top;
          moved = true;
        }
      }
    }
    if (cut <= from + 0.5) cut = full;
    cuts.push(cut);
    from = cut;
  }
  cuts.push(height);
  return cuts;
}

export interface PdfPage {
  jpeg: Uint8Array;
  /** Точек в картинке. */
  px: [number, number];
  /** Размер страницы, пунктов. */
  pt: [number, number];
}

/** Файл PDF 1.4: на каждой странице — одна картинка во весь лист. */
export function pdfFile(pages: PdfPage[]): Uint8Array {
  const text = new TextEncoder();
  const parts: Uint8Array[] = [];
  const at: number[] = [];
  let size = 0;
  const put = (p: string | Uint8Array) => {
    const bytes = typeof p === "string" ? text.encode(p) : p;
    parts.push(bytes);
    size += bytes.length;
  };
  const object = (n: number, dict: string, stream?: Uint8Array) => {
    at[n] = size;
    put(`${n} 0 obj\n${dict}\n`);
    if (stream) {
      put("stream\n");
      put(stream);
      put("\nendstream\n");
    }
    put("endobj\n");
  };
  put("%PDF-1.4\n");
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
  pages.forEach((p, i) => {
    const n = 3 + i * 3;
    const [w, h] = p.pt.map((v) => v.toFixed(2));
    const draw = text.encode(`q ${w} 0 0 ${h} 0 0 cm /P Do Q`);
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    object(n + 1, `<< /Length ${draw.length} >>`, draw);
    object(n + 2, `<< /Type /XObject /Subtype /Image /Width ${p.px[0]} /Height ${p.px[1]} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg);
  });
  const xref = size;
  const count = 3 + pages.length * 3;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) put(`${String(at[n]).padStart(10, "0")} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

type Ctx = CanvasRenderingContext2D;
/** Что нарисовать: место — от верха листа, `clip` — область, за край которой не выходит (этикетка). */
interface Op extends Box {
  clip: DOMRect | null;
  draw: (c: Ctx) => void;
}

const px = (v: string) => parseFloat(v) || 0;
const clear = (color: string) => color === "transparent" || /^rgba\(.*, 0\)$/.test(color);

function outline(c: Ctx, r: DOMRect, radius: number, inset = 0) {
  c.beginPath();
  const [w, h] = [r.width - inset * 2, r.height - inset * 2];
  if (radius > 0 && typeof c.roundRect === "function") c.roundRect(r.left + inset, r.top + inset, w, h, Math.max(0, Math.min(radius - inset, w / 2, h / 2)));
  else c.rect(r.left + inset, r.top + inset, w, h);
}

const radiusOf = (s: CSSStyleDeclaration, r: DOMRect) => (s.borderTopLeftRadius.includes("%") ? (px(s.borderTopLeftRadius) / 100) * r.width : px(s.borderTopLeftRadius));

const SIDES = ["Top", "Right", "Bottom", "Left"] as const;

function borders(s: CSSStyleDeclaration, r: DOMRect, radius: number): ((c: Ctx) => void) | null {
  const sides = SIDES.map((side) => ({ side, w: px(s[`border${side}Width`]), style: s[`border${side}Style`], color: s[`border${side}Color`] })).filter((b) => b.w > 0 && b.style !== "none" && b.style !== "hidden");
  if (sides.length === 0) return null;
  const line = (c: Ctx, b: (typeof sides)[number]) => {
    c.strokeStyle = b.color;
    c.lineWidth = b.w;
    c.setLineDash(b.style === "dashed" ? [b.w * 3, b.w * 3] : []);
  };
  const first = sides[0];
  if (radius > 0 && sides.length === 4 && first) {
    return (c) => {
      line(c, first);
      outline(c, r, radius, first.w / 2);
      c.stroke();
    };
  }
  // Ячейки одной таблицы делят линию: она идёт по самому краю, иначе соседние рисуют две.
  const shared = s.borderCollapse === "collapse" && s.display === "table-cell";
  return (c) => {
    for (const b of sides) {
      const d = shared ? 0 : b.w / 2;
      line(c, b);
      c.beginPath();
      if (b.side === "Top" || b.side === "Bottom") {
        const y = b.side === "Top" ? r.top + d : r.bottom - d;
        c.moveTo(r.left, y);
        c.lineTo(r.right, y);
      } else {
        const x = b.side === "Left" ? r.left + d : r.right - d;
        c.moveTo(x, r.top);
        c.lineTo(x, r.bottom);
      }
      c.stroke();
    }
  };
}

/** Слова текста на своих местах. Буквы по одной — где холст ставит их иначе: цифры одной ширины, разрядка, перенос внутри слова. */
function words(range: Range, node: Text, s: CSSStyleDeclaration, place: (r: DOMRect) => DOMRect, add: (box: DOMRect, draw: (c: Ctx) => void) => void) {
  const font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
  const upper = s.textTransform === "uppercase";
  const spaced = px(s.letterSpacing) !== 0;
  const strike = s.textDecorationLine.includes("line-through") ? Math.max(px(s.textDecorationThickness), px(s.fontSize) / 16) : 0;
  const rects = (from: number, to: number) => {
    range.setStart(node, from);
    range.setEnd(node, to);
    return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0).map(place);
  };
  const put = (raw: string, r: DOMRect, centre: boolean) => {
    const text = upper ? raw.toUpperCase() : raw;
    add(r, (c) => {
      c.font = font;
      c.fillStyle = s.color;
      c.textBaseline = "alphabetic";
      const m = c.measureText(text);
      const y = r.top + (r.height * m.fontBoundingBoxAscent) / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
      c.fillText(text, centre ? r.left + (r.width - m.width) / 2 : r.left, y);
    });
  };
  // Зачёркнуто — одной линией, и через пробелы.
  if (strike) {
    for (const r of rects(0, node.data.length)) {
      add(r, (c) => {
        c.fillStyle = s.color;
        c.fillRect(r.left, r.top + r.height * 0.55 - strike / 2, r.width, strike);
      });
    }
  }
  for (const m of node.data.matchAll(/\S+/gu)) {
    const [from, word] = [m.index, m[0]];
    const whole = rects(from, from + word.length);
    const one = whole[0];
    if (one && whole.length === 1 && !spaced && !/\d/.test(word)) {
      put(word, one, false);
      continue;
    }
    let i = from;
    for (const ch of word) {
      const r = rects(i, i + ch.length)[0];
      if (r) put(ch, r, true);
      i += ch.length;
    }
  }
}

/** Штрихкод и QR-код: прямоугольники и контуры в своих координатах `viewBox`. */
function vector(svg: SVGSVGElement, r: DOMRect): (c: Ctx) => void {
  const [x0 = 0, y0 = 0, w = r.width, h = r.height] = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).filter(Boolean).map(Number);
  let [kx, ky] = [r.width / w, r.height / h];
  if (svg.getAttribute("preserveAspectRatio") !== "none") kx = ky = Math.min(kx, ky);
  const num = (e: Element, name: string) => Number(e.getAttribute(name) ?? 0);
  const shapes = [...svg.querySelectorAll("rect, path")].map((e) => ({ e, fill: getComputedStyle(e).fill }));
  return (c) => {
    c.translate(r.left + (r.width - w * kx) / 2, r.top + (r.height - h * ky) / 2);
    c.scale(kx, ky);
    c.translate(-x0, -y0);
    for (const { e, fill } of shapes) {
      if (fill === "none") continue;
      c.fillStyle = fill;
      if (e.tagName === "rect") c.fillRect(num(e, "x"), num(e, "y"), num(e, "width"), num(e, "height"));
      else c.fill(new Path2D(e.getAttribute("d") ?? ""));
    }
  };
}

function picture(img: HTMLImageElement, s: CSSStyleDeclaration, r: DOMRect, radius: number): (c: Ctx) => void {
  return (c) => {
    const [iw, ih] = [img.naturalWidth, img.naturalHeight];
    if (!iw || !ih) return;
    if (s.objectFit !== "cover" && s.objectFit !== "contain") return c.drawImage(img, r.left, r.top, r.width, r.height);
    const k = (s.objectFit === "cover" ? Math.max : Math.min)(r.width / iw, r.height / ih);
    outline(c, r, radius);
    c.clip();
    c.drawImage(img, r.left + (r.width - iw * k) / 2, r.top + (r.height - ih * k) / 2, iw * k, ih * k);
    if (!s.filter.includes("grayscale")) return;
    // Логотип на чеке — без цвета; `filter` холст Safari не знает.
    c.globalCompositeOperation = "saturation";
    c.fillStyle = "#000";
    c.fillRect(r.left, r.top, r.width, r.height);
  };
}

/** Всё содержимое листа по порядку и куски, которые нельзя резать между страницами. */
function read(root: HTMLElement): { ops: Op[]; solid: Box[]; bottom: number } {
  const origin = root.getBoundingClientRect();
  const ops: Op[] = [];
  const solid: Box[] = [];
  // Один на весь лист: каждый живой `Range` Safari пересчитывает при любом изменении страницы — от тысяч программа замирала.
  const range = document.createRange();
  let bottom = 0;
  const from = (r: DOMRect) => new DOMRect(r.left - origin.left, r.top - origin.top, r.width, r.height);
  const visit = (el: Element, clip: DOMRect | null) => {
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") return;
    const r = from(el.getBoundingClientRect());
    const radius = radiusOf(s, r);
    const add = (box: DOMRect, draw: (c: Ctx) => void) => ops.push({ top: box.top, bottom: box.bottom, clip, draw });
    bottom = Math.max(bottom, r.bottom);
    if (el.matches("tr, figure, img, svg, .uk-lbls-sheet__cell, .uk-rcpt__line")) solid.push({ top: r.top, bottom: r.bottom });
    if (!clear(s.backgroundColor)) {
      add(r, (c) => {
        c.fillStyle = s.backgroundColor;
        outline(c, r, radius);
        c.fill();
      });
    }
    if (el instanceof HTMLImageElement) add(r, picture(el, s, r, radius));
    if (el instanceof SVGSVGElement) return void add(r, vector(el, r));
    const edge = borders(s, r, radius);
    if (edge) add(r, edge);
    const inner = s.overflowY === "hidden" && el !== root ? r : clip;
    for (const n of el.childNodes) {
      if (n instanceof Element) visit(n, inner);
      else if (n instanceof Text && n.data.trim()) {
        words(range, n, s, from, (box, draw) => {
          ops.push({ top: box.top, bottom: box.bottom, clip: inner, draw });
          solid.push({ top: box.top, bottom: box.bottom });
        });
      }
    }
  };
  visit(root, null);
  return { ops, solid, bottom };
}

/** Страница листа: `from`–`to` — какая часть содержимого на ней, поля и размер — точками CSS. */
async function paint(ops: Op[], from: number, to: number, size: [number, number], left: number, top: number, scale: number): Promise<PdfPage> {
  const [w, h] = size;
  const k = Math.min(scale, Math.sqrt(MAX_PIXELS / (w * h)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  const c = canvas.getContext("2d");
  if (!c) throw new Error("canvas");
  c.fillStyle = "#fff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.scale(k, k);
  c.translate(left, top - from);
  c.beginPath();
  // Поля остаются пустыми; полточки — для линии на самом краю.
  c.rect(-left, from - 1, w, to - from + 2);
  c.clip();
  for (const op of ops) {
    if (op.bottom < from + 0.5 || op.top > to - 0.5) continue;
    c.save();
    if (op.clip) {
      outline(c, op.clip, 0);
      c.clip();
    }
    op.draw(c);
    c.restore();
  }
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.92));
  const px: [number, number] = [canvas.width, canvas.height];
  // Память холста Safari отдаёт не сразу: у длинного списка страниц много.
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error("canvas");
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), px, pt: [w * PT, h * PT] };
}

/** Блок печати (`.uk-print-area`) — в PDF: чек — одной страницей по своей длине, этикетки — по одной, листы — A4 или A5. */
export async function areaPdf(area: Element, paper: Paper): Promise<Uint8Array> {
  const box = document.createElement("div");
  // Не внутри `body`: там действует масштаб экрана, и миллиметры были бы не миллиметрами.
  box.className = `uk-paper-file ${area.className.replace(/\buk-print-area\b(?!-)/, "")}`;
  box.setAttribute("aria-hidden", "true");
  // Переменные вида этой печати: «Сдвиг этикетки».
  if (area instanceof HTMLElement) box.style.cssText = area.style.cssText;
  const [mt, mr, mb, ml] = paper.marginsMm.map((m) => m * MM) as [number, number, number, number];
  const width = paper.widthMm * MM;
  box.style.width = `${width - ml - mr}px`;
  for (const n of area.children) if (!(n instanceof HTMLStyleElement)) box.append(n.cloneNode(true));
  document.documentElement.append(box);
  try {
    box.getBoundingClientRect();
    await document.fonts?.ready;
    await Promise.all([...box.querySelectorAll("img")].map((i) => i.decode().catch(() => undefined)));
    const receipt = area.matches(".uk-print-area--receipt");
    const labels = area.matches(".uk-print-area--thermal");
    const pages: PdfPage[] = [];
    for (const sheet of box.children) {
      const { ops, solid, bottom } = read(sheet as HTMLElement);
      if (receipt || labels) {
        const height = receipt ? bottom : paper.heightMm * MM;
        const left = Math.max(0, (width - sheet.getBoundingClientRect().width) / 2);
        pages.push(await paint(ops, 0, height, [width, height], left, 0, SMALL_SCALE));
        continue;
      }
      let from = 0;
      for (const to of pageCuts(bottom, paper.heightMm * MM - mt - mb, solid)) {
        pages.push(await paint(ops, from, to, [width, paper.heightMm * MM], ml, mt, SHEET_SCALE));
        from = to;
      }
    }
    return pdfFile(pages);
  } finally {
    box.remove();
  }
}
