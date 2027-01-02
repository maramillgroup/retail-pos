/**
 * Проверка вида открытого экрана: выполняется в странице, возвращает список недочётов. Правила — про то, что видно
 * глазом: выход за край, обрезанные и наложенные надписи, надпись не по центру кнопки, разная высота соседей.
 */
export interface Flaw {
  rule: string;
  /** Элемент: класс и надпись. */
  what: string;
  /** На сколько точек; для контраста — его значение. */
  by: number;
}

/** Образец бумаги и экрана — уменьшенная картинка, а не элементы. */
export function audit(opts: { bottom: number; top: number; keyboard: boolean }): Flaw[] {
  const PAPER = ".uk-a4, .uk-theme-sample, .m-toast";
  const out: Flaw[] = [];
  const W = document.documentElement.clientWidth;
  const H = window.innerHeight;
  const tops = [...document.querySelectorAll<HTMLElement>('[role="dialog"], .m-cam')].filter((e) => e.getBoundingClientRect().height > 0);
  const root = tops.at(-1) ?? document.querySelector<HTMLElement>(".m-app") ?? document.body;
  const style = new Map<Element, CSSStyleDeclaration>();
  const css = (e: Element) => {
    let s = style.get(e);
    if (!s) style.set(e, (s = getComputedStyle(e)));
    return s;
  };
  const cls = (e: Element) => (typeof e.className === "string" && e.className.split(" ")[0]) || "";
  const name = (e: Element): string => {
    let at: Element | null = e;
    while (at && !cls(at)) at = at.parentElement;
    const text = ((e as HTMLElement).innerText || e.getAttribute("aria-label") || (e as HTMLInputElement).placeholder || "").trim().replace(/\s+/g, " ").slice(0, 60);
    return `${at === e ? "" : `${e.tagName.toLowerCase()} в `}.${at ? cls(at) : "?"} «${text}»`;
  };
  const add = (rule: string, e: Element, by: number) => out.push({ rule, what: name(e), by: Math.round(by * 10) / 10 });
  const hidden = (e: Element): boolean => {
    for (let a: Element | null = e; a; a = a.parentElement) {
      const s = css(a);
      if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) < 0.05) return true;
      const r = a.getBoundingClientRect();
      // Надпись только для чтения вслух и свёрнутое.
      if (s.position === "absolute" && r.width <= 1.5 && r.height <= 1.5) return true;
      if (s.clip === "rect(0px, 0px, 0px, 0px)" || s.clipPath === "inset(50%)") return true;
      if (a.hasAttribute("hidden") || a.getAttribute("aria-hidden") === "true") return true;
      if (a === root) break;
    }
    return false;
  };
  const scrollsX = (e: Element) => ["auto", "scroll"].includes(css(e).overflowX) && e.scrollWidth > e.clientWidth + 1;
  const inLane = (e: Element): boolean => {
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (scrollsX(a)) return true;
    return false;
  };
  const sideways = (e: Element) => e.closest(".m-swipe__side") !== null;

  // 1. Страница и окно не шире экрана.
  if (document.documentElement.scrollWidth > W + 1) add("страница шире экрана", document.body, document.documentElement.scrollWidth - W);
  const all = [...root.querySelectorAll<HTMLElement>("*")].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && !sideways(e) && !e.closest(PAPER) && !(e instanceof SVGElement && e.tagName !== "svg") && !e.closest("svg *");
  });

  // Надписи: прямые текстовые узлы и их видимые прямоугольники.
  // `lines` — видимая часть строк: лишнее скрыто многоточием или краем окна.
  const texts: { e: HTMLElement; r: DOMRect; full: DOMRect[]; lines: DOMRect[] }[] = [];
  const clip = (q: DOMRect, e: HTMLElement): DOMRect => {
    let [l, t, r, b] = [q.left, q.top, q.right, q.bottom];
    for (let a: HTMLElement | null = e; a && a !== root.parentElement; a = a.parentElement) {
      const s = css(a);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      const c = a.getBoundingClientRect();
      if (s.overflowX !== "visible") [l, r] = [Math.max(l, c.left), Math.min(r, c.right)];
      if (s.overflowY !== "visible") [t, b] = [Math.max(t, c.top), Math.min(b, c.bottom)];
    }
    return new DOMRect(l, t, Math.max(0, r - l), Math.max(0, b - t));
  };
  for (const e of all) {
    for (const n of e.childNodes) {
      if (n.nodeType !== Node.TEXT_NODE || !n.textContent?.trim()) continue;
      const g = document.createRange();
      g.selectNodeContents(n);
      const full = [...g.getClientRects()].filter((q) => q.width > 0.5);
      if (full.length && !hidden(e)) texts.push({ e, r: g.getBoundingClientRect(), full, lines: full.map((q) => clip(q, e)).filter((q) => q.width > 1 && q.height > 2) });
    }
  }

  // Поля и кнопки таблицы — на экране, а не за краем полосы прокрутки: до них сдвигом не догадаться (замечание 1102).
  for (const t of all.filter((e) => e.matches("table, .uk-rmk__item-box"))) {
    if (t.closest(".uk-sh, .uk-pv")) continue;
    const far = Math.max(...[...t.querySelectorAll("input, button")].map((e) => e.getBoundingClientRect().right - W), 0);
    if (far > 1) add("поле или кнопка таблицы за краем экрана", t, far);
    else if (t.matches("table:not(.uk-heat)") && t.scrollWidth > W + 1) add("таблица шире экрана: на телефоне нужны строки", t, t.scrollWidth - W);
  }

  // 2. Надпись не обрезана, не выходит за свою кнопку и за край.
  for (const { e, r, full: lines, lines: shown } of texts) {
    const lane = inLane(e);
    const out = Math.max(...shown.map((q) => Math.max(q.right - W, -q.left)), 0);
    if (!lane && out > 1) add("надпись за краем экрана", e, out);
    for (let a: HTMLElement | null = e; a && a !== root.parentElement; a = a.parentElement) {
      const s = css(a);
      if (s.overflowX === "visible" && s.overflowY === "visible") continue;
      // Прокрутка: строка у края области видна целиком, стоит прокрутить.
      if (["auto", "scroll"].includes(s.overflowY) && a.scrollHeight > a.clientHeight + 1) break;
      const b = a.getBoundingClientRect();
      const clamp = s.webkitLineClamp !== "none" && s.webkitLineClamp !== "";
      const dots = s.textOverflow === "ellipsis" || clamp;
      if (s.overflowX !== "auto" && s.overflowX !== "scroll" && !a.matches(".m-swipe")) {
        const cut = Math.max(r.right - b.right, b.left - r.left);
        if (cut > 1.5 && !lane) add(dots ? (a.closest("button, [role=tab], [role=radio], h1, h2, label") && !a.closest(".m-row, .m-line, .m-item") ? "надпись кнопки или заголовка с многоточием" : "многоточие") : "надпись обрезана сбоку", e, cut);
      }
      if (s.overflowY === "hidden" || s.overflowY === "clip") {
        // Строка перерезана по высоте; целиком скрытые строки при «ещё» — не она.
        const half = lines.map((q) => ({ top: b.top - q.top, bottom: q.bottom - b.bottom, h: q.height })).filter((q) => (q.top > q.h * 0.2 && q.top < q.h * 0.8) || (q.bottom > q.h * 0.2 && q.bottom < q.h * 0.8));
        if (half.length && !clamp) add("строка перерезана по высоте", e, Math.max(...half.map((q) => Math.max(q.top, q.bottom))));
        if (clamp && a.scrollHeight > a.clientHeight + 2) add("многоточие", e, a.scrollHeight - a.clientHeight);
      }
      if (lane) break;
    }
  }

  // Слово не рвётся посередине, на экран не попадает служебная запись.
  for (const { e, full } of texts) {
    for (const n of e.childNodes) {
      const t = n.nodeType === Node.TEXT_NODE ? (n.textContent ?? "") : "";
      if (/\d{4}-\d\d-\d\dT\d\d|\bundefined\b|\bNaN\b|\[object /.test(t)) add("служебная запись вместо надписи", e, 0);
      if (full.length < 2 || t.includes("://")) continue;
      for (const m of t.matchAll(/[\p{L}\d]{3,24}/gu)) {
        const g = document.createRange();
        g.setStart(n, m.index);
        g.setEnd(n, m.index + m[0].length);
        const q = [...g.getClientRects()].filter((x) => x.width > 0.5);
        if (q.length > 1 && (q.at(-1)?.top ?? 0) - (q[0]?.top ?? 0) > 4) add(`слово разорвано: «${m[0]}»`, e, 0);
      }
    }
  }

  // 3. Кнопки, переключатели, ярлыки: надпись по центру и внутри.
  const buttons = all.filter((e) => e.matches('button, [role="radio"], [role="tab"], [role="switch"], a[href], label:has(> input[type="radio"]), .m-tag, .m-badge, .uk-badge, .uk-tag, .uk-pill') && !hidden(e));
  const contentBox = (e: HTMLElement) => {
    const box = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
    const put = (q: DOMRect) => {
      if (!q.width && !q.height) return; // Скрытый значок места не занимает.
      box.l = Math.min(box.l, q.left);
      box.t = Math.min(box.t, q.top);
      box.r = Math.max(box.r, q.right);
      box.b = Math.max(box.b, q.bottom);
    };
    // Число у значка стоит в его углу.
    for (const t of texts) if (e.contains(t.e) && !t.e.closest(".m-badge")) t.full.forEach(put);
    for (const v of e.querySelectorAll("svg, img")) if (!hidden(v.parentElement ?? v) || v.parentElement?.getAttribute("aria-hidden") === "true") put(v.getBoundingClientRect());
    return box.l === Infinity ? null : box;
  };
  const painted = (e: Element) => {
    const s = css(e);
    return !/rgba?\(.*, 0\)|transparent/.test(s.backgroundColor) || s.borderTopWidth !== "0px" || s.boxShadow !== "none";
  };
  for (const e of buttons) {
    const b = e.getBoundingClientRect();
    const c = contentBox(e);
    // Сдвинутая строка списка уходит за край нарочно, а её надписи разной высоты.
    if (!c || e.matches(".m-row")) continue;
    const s = css(e);
    const over = Math.max(c.r - b.right, b.left - c.l, c.b - b.bottom, b.top - c.t);
    // Строка чуть выше 1.2 em — у прямоугольника шрифта; наружу выходит от 3 точек.
    if (over > 3 && !scrollsX(e) && s.display !== "inline" && s.overflowX === "visible") add("надпись шире или выше кнопки", e, over);
    // В переключателе и кнопке — не больше двух строк.
    const rowsIn = new Set(texts.filter((t) => t.e === e || (e.contains(t.e) && t.full.length > 2)).flatMap((t) => t.full.map((q) => Math.round(q.top / 4)))).size;
    if (rowsIn > 2 && e.matches("button, [role=radio], [role=tab]") && s.textAlign === "center" && b.height < 120) add("надпись кнопки больше двух строк", e, rowsIn);
    if (b.height > 84 || s.display === "inline" || !painted(e)) continue;
    const dy = (c.t + c.b) / 2 - (b.top + b.bottom) / 2;
    if (Math.abs(dy) > 1.6) add("надпись не по центру по высоте", e, dy);
    // По ширине — у круглых и овальных: у полей выбора и строк надпись слева, стрелка справа.
    const oval = parseFloat(s.borderTopLeftRadius) >= b.height / 2 - 1 || s.borderTopLeftRadius.endsWith("%");
    const row = /space-between|start|left/.test(`${s.justifyContent} ${s.textAlign}`) && b.width > (c.r - c.l) * 1.6 && b.width > 160;
    const dx = (c.l + c.r) / 2 - (b.left + b.right) / 2;
    if (oval && !row && Math.abs(dx) > 1.6) add("надпись не по центру по ширине", e, dx);
  }

  // 4. Нажимают пальцем: не мельче 40 и не за краем.
  for (const e of buttons.filter((x) => x.matches("button, [role=radio], [role=tab], [role=switch], a[href]"))) {
    const b = e.getBoundingClientRect();
    const s = css(e);
    if (!inLane(e) && !e.closest(".m-swipe") && (b.right > W + 1 || b.left < -1)) add("кнопка за краем экрана", e, Math.max(b.right - W, -b.left));
    let frame = inLane(e) || e.closest(".m-swipe") ? null : e.parentElement;
    while (frame && !["hidden", "clip"].includes(css(frame).overflowX)) frame = frame.parentElement;
    const c = frame?.getBoundingClientRect() ?? b;
    if (Math.max(b.right - c.right, c.left - b.left) > 2) add("кнопка за краем своего окна", e, Math.max(b.right - c.right, c.left - b.left));
    // Нажать можно и по строке или подписи вокруг.
    const big = e.closest("label, .m-line, .m-row, .m-facts > div")?.getBoundingClientRect() ?? b;
    if (s.display !== "inline" && (Math.max(b.height, big.height) < 40 || Math.max(b.width, big.width) < 36)) add("мелкая для пальца", e, Math.min(b.height, b.width));
  }

  // 5. Соседи в одном ряду — одной высоты и на одной линии.
  const rows = new Map<Element, HTMLElement[]>();
  for (const e of buttons) if (e.parentElement && painted(e) && e.matches("button, [role=radio], [role=tab]")) rows.set(e.parentElement, [...(rows.get(e.parentElement) ?? []), e]);
  for (const row of rows.values())
    for (let i = 1; i < row.length; i++) {
      const [a, b] = [row[i - 1], row[i]];
      if (!a || !b || cls(a) !== cls(b)) continue;
      const [p, q] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
      if (q.left < p.right - 1 || q.top > p.bottom) continue;
      if (Math.abs(p.height - q.height) > 1.5) add("соседние кнопки разной высоты", b, q.height - p.height);
      else if (Math.abs(p.top - q.top) > 1.5) add("соседние кнопки не на одной линии", b, q.top - p.top);
    }

  // 6. Ничего не наложено: в середине надписи и кнопки — она сама, а не чужой элемент.
  const seen = (e: HTMLElement, x: number, y: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      const s = css(a);
      if (s.overflowY === "visible" && s.overflowX === "visible") continue;
      const b = a.getBoundingClientRect();
      if (x <= b.left || x >= b.right || y <= b.top || y >= b.bottom) return null;
    }
    return document.elementFromPoint(x, y);
  };
  // Липкая полоса, выпавший список: то, что под ними, закрыто нарочно.
  const above = (e: Element, other: Element) => {
    for (let a: Element | null = e; a && !a.contains(other); a = a.parentElement) if (["sticky", "fixed"].includes(css(a).position) || a.matches('[role="listbox"], [role="menu"], .uk-pick__pop, .uk-rowlink, .uk-psum__link')) return true;
    return false;
  };
  const covered = new Set<Element>();
  for (const { e, lines } of texts) {
    const q = lines[0];
    if (!q || css(e).pointerEvents === "none" || covered.has(e)) continue;
    const hit = seen(e, q.left + Math.min(q.width / 2, 30), q.top + q.height / 2);
    if (!hit || hit === e || e.contains(hit) || hit.contains(e)) continue;
    // Круглая «Касса» приподнята над меню: строку под ней прокручивают.
    if (hit.closest("[data-till]") || above(hit, e) || hit.closest("label")?.contains(e)) continue;
    covered.add(e);
    add(`надпись закрыта элементом ${name(hit)}`, e, 0);
  }
  // Две надписи друг на друге.
  const flat = texts.flatMap((t) => t.lines.map((q) => ({ e: t.e, q }))).filter(({ e, q }) => q.top < H && q.bottom > 0 && seen(e, q.left + q.width / 2, q.top + q.height / 2) !== null);
  flat.sort((a, b) => a.q.top - b.q.top);
  for (let i = 0; i < flat.length; i++)
    for (let j = i + 1; j < flat.length; j++) {
      const [a, b] = [flat[i], flat[j]];
      if (!a || !b || b.q.top > a.q.bottom) break;
      if (a.e === b.e || above(a.e, b.e) || above(b.e, a.e)) continue;
      const x = Math.min(a.q.right, b.q.right) - Math.max(a.q.left, b.q.left);
      const y = Math.min(a.q.bottom, b.q.bottom) - Math.max(a.q.top, b.q.top);
      if (x > 2 && y > Math.min(a.q.height, b.q.height) * 0.35) add(`надпись наложена на ${name(a.e)}`, b.e, y);
    }

  // 7. Вырез и нижняя полоса: кнопки, которые не прокручиваются, — между ними.
  for (const e of buttons.filter((x) => x.matches("button"))) {
    let moves = false;
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (["auto", "scroll"].includes(css(a).overflowY) && a.scrollHeight > a.clientHeight + 1) moves = true;
    if (moves) continue;
    const b = e.getBoundingClientRect();
    if (b.width > W * 0.98 && b.height > H * 0.5) continue;
    if (b.top < opts.top - 1) add("под вырезом", e, opts.top - b.top);
    // Сама полоса жеста — нижние 13 точек из 34: до 12 точек захода кнопку видно и можно нажать.
    if (b.bottom > H - opts.bottom + (opts.keyboard ? 1 : opts.bottom ? 12 : 1)) add(opts.bottom ? "под нижней полосой" : "ниже экрана и не прокручивается", e, b.bottom - H + opts.bottom);
  }

  // Закреплённые внизу кнопки стоят у самого края: под ними не выглядывает прокрученное.
  for (const e of all) {
    if (css(e).position !== "sticky" || css(e).bottom === "auto") continue;
    let box = e.parentElement;
    while (box && !["auto", "scroll"].includes(css(box).overflowY)) box = box.parentElement;
    if (!box || box.scrollHeight - box.clientHeight - box.scrollTop < 8) continue;
    const gap = box.getBoundingClientRect().bottom - e.getBoundingClientRect().bottom;
    if (gap > 4 && gap < 60) add("под закреплёнными кнопками видно содержимое", e, gap);
  }

  // Подсказка внутри поля помещается целиком.
  const pen = document.createElement("canvas").getContext("2d");
  for (const f of all) {
    if (!(f instanceof HTMLInputElement) || !f.placeholder || f.value || !pen || hidden(f)) continue;
    const s = css(f);
    pen.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const room = f.clientWidth - parseFloat(s.paddingLeft);
    const need = pen.measureText(f.placeholder).width;
    if (need > room + 2) add(`подсказка в поле обрезана: «${f.placeholder}»`, f, need - room);
  }

  // 8. Поле, в которое набирают, видно над клавиатурой.
  if (opts.keyboard) {
    const f = document.activeElement;
    if (f instanceof HTMLElement && f.matches("input, textarea")) {
      const b = f.getBoundingClientRect();
      const low = H - opts.bottom;
      if (b.bottom > low + 1 || b.top < opts.top - 1) add("поле закрыто клавиатурой", f, Math.max(b.bottom - low, opts.top - b.top));
      else {
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        if (hit && hit !== f && !f.contains(hit) && !hit.contains(f)) add(`поле закрыто элементом ${name(hit)}`, f, 0);
      }
      // Окно подтверждения: кнопки видны вместе с клавиатурой (замечание 965).
      const last = f.closest(".uk-cf")?.querySelector(".uk-cf__actions");
      if (last && last.getBoundingClientRect().bottom > low + 1) add("кнопки окна закрыты клавиатурой", last, last.getBoundingClientRect().bottom - low);
    }
  }
  return out;
}

/** Контраст надписей с фоном в нынешней теме: 4,5 у обычных, 3 у крупных (WCAG AA, ADR-0045). */
export function contrast(): Flaw[] {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const cache = new Map<string, number[]>();
  const rgba = (c: string): number[] => {
    let v = cache.get(c);
    if (!v && ctx) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
      cache.set(c, (v = [...ctx.getImageData(0, 0, 1, 1).data]));
    }
    return v ?? [0, 0, 0, 0];
  };
  const light = (c: number[]) => {
    const [r = 0, g = 0, b = 0] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const back = (el: Element | null): number[] | null => {
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== "none") return null;
      // Заливка псевдоэлементом: каков фон под надписью, отсюда не видно.
      if (["::before", "::after"].some((p) => getComputedStyle(e, p).content !== "none" && (rgba(getComputedStyle(e, p).backgroundColor)[3] ?? 0) > 0)) return null;
      const c = rgba(s.backgroundColor);
      if (c[3] === 255) return c;
      if ((c[3] ?? 0) > 0) return null;
    }
    return null;
  };
  const out: Flaw[] = [];
  const once = new Set<string>();
  for (const e of document.querySelectorAll<HTMLElement>(".m-app *, .m-veil *, .m-toast")) {
    if (![...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) continue;
    const r = e.getBoundingClientRect();
    if (!r.width || r.width <= 1.5 || !r.height || e.closest(":disabled, [aria-disabled=true], [aria-hidden=true], svg, .uk-theme-sample, .m-swipe__side[hidden]")) continue;
    const s = getComputedStyle(e);
    const key = `${typeof e.className === "string" ? e.className : ""}|${e.parentElement?.className}|${s.color}`;
    if (once.has(key)) continue;
    once.add(key);
    const bg = back(e);
    if (!bg) continue;
    const [a, b] = [light(rgba(s.color)), light(bg)];
    const k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(s.fontSize);
    const need = size >= 24 || (size >= 18.6 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
    if (k < need - 0.05) out.push({ rule: "бледная надпись", what: `.${typeof e.className === "string" && e.className.split(" ")[0] ? e.className.split(" ")[0] : `${e.tagName.toLowerCase()} в ${e.parentElement?.className}`} «${e.innerText.trim().slice(0, 40)}»`, by: Math.round(k * 100) / 100 });
  }
  return out;
}
