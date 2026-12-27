// Замер предложенных анимаций в окне программы, около 55 секунд. Данные не меняет.
// Анимации запуска (ADR-0089): логотип и название магазина на одном холсте. Кадр зависит только от времени: t от 0 до 1 —
// появление, дальше — ожидание, пока программа загружается. Цвета берутся из логотипа. Коды — contracts START_ANIMATIONS.
(() => {
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const part = (t, a, b) => clamp((t - a) / (b - a));
  const out = (x) => 1 - (1 - x) ** 3;
  const out5 = (x) => 1 - (1 - x) ** 5;
  const inout = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2);
  const back = (x) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
  const lerp = (a, b, k) => a + (b - a) * k;
  const TAU = Math.PI * 2;
  const rnd = (n) => {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const mix = (a, b, k) => [0, 1, 2].map((i) => lerp(a[i], b[i], k));
  const canvas = (w, h) => Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
  const lum = (c) => (c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11) / 255;

  /** Три заметных и непохожих цвета логотипа; не хватает — оттенки первого. */
  function palette(img) {
    const c = canvas(40, 40);
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(img, 0, 0, 40, 40);
    const d = g.getImageData(0, 0, 40, 40).data;
    const bins = new Map();
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 200) continue;
      const p = [d[i], d[i + 1], d[i + 2]];
      const sat = Math.max(...p) - Math.min(...p);
      const key = p.map((v) => v >> 5).join();
      const b = bins.get(key) || { n: 0, s: [0, 0, 0], w: 0 };
      b.n++;
      p.forEach((v, k) => (b.s[k] += v));
      b.w += 0.15 + (sat / 255) * 1.6;
      bins.set(key, b);
    }
    const res = [];
    for (const b of [...bins.values()].sort((a, z) => z.w - a.w)) {
      const p = b.s.map((v) => v / b.n);
      if (lum(p) > 0.9 || b.n < 6) continue;
      if (res.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 75)) res.push(p);
      if (res.length === 3) break;
    }
    if (!res.length) res.push([47, 107, 94]);
    if (res.length < 2) res.push(mix(res[0], [255, 255, 255], 0.45));
    if (res.length < 3) res.push(mix(res[0], [0, 0, 0], 0.4));
    return res;
  }

  /** Сцена: размеры, логотип-круг, буквы названия на своих местах. */
  function scene(W, H, o) {
    const s = { W, H, bg: [244, 242, 237], ink: [31, 36, 33], cx: W / 2, cy: H * 0.41, R: Math.min(W * 0.17, H * 0.19) };
    // Кругу на чётком экране Mac нужно около 700 точек.
    const S = 1024;
    s.logo = canvas(S, S);
    const g = s.logo.getContext("2d");
    g.beginPath();
    g.arc(S / 2, S / 2, S / 2, 0, TAU);
    g.clip();
    if (o.logo) {
      g.fillStyle = "#fff";
      g.fillRect(0, 0, S, S);
      g.imageSmoothingQuality = "high";
      g.drawImage(o.logo, 0, 0, S, S);
      s.pal = palette(s.logo);
    } else {
      const l = g.createLinearGradient(S * 0.15, 0, S * 0.85, S);
      l.addColorStop(0, "#3c8071");
      l.addColorStop(1, "#22534a");
      g.fillStyle = l;
      g.fillRect(0, 0, S, S);
      g.strokeStyle = "#dcbf8a";
      g.lineWidth = S * 0.011;
      g.beginPath();
      g.arc(S / 2, S / 2, S * 0.445, 0, TAU);
      g.stroke();
      g.fillStyle = "#fff";
      g.font = `${o.font.weight} ${S * 0.46}px ${o.font.family}`;
      g.textAlign = "center";
      g.textBaseline = "alphabetic";
      const ch = [...o.name][0].toUpperCase();
      const m = g.measureText(ch);
      g.fillText(ch, S / 2, S / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
      s.pal = [[47, 107, 94], [212, 176, 116], [226, 178, 168]];
    }
    const m = canvas(1, 1).getContext("2d");
    const font = (px) => `${o.font.weight} ${px}px ${o.font.family}`;
    let px = Math.min(H * 0.105, W * 0.085) * (o.font.scale || 1);
    m.font = font(px);
    const width = m.measureText(o.name).width;
    if (width > W * 0.84) px *= (W * 0.84) / width;
    s.px = px;
    s.font = font(px);
    s.fontAt = font;
    s.name = o.name;
    m.font = s.font;
    const total = m.measureText(o.name).width;
    s.ny = s.cy + s.R + H * 0.075 + px * 0.75;
    s.nw = total;
    const chars = [...o.name];
    let head = "";
    s.letters = chars.map((ch, i) => {
      const x0 = m.measureText(head).width;
      head += ch;
      const w = m.measureText(head).width - x0;
      return { ch, x: s.cx - total / 2 + x0 + w / 2, w, k: chars.length > 1 ? i / (chars.length - 1) : 0, i };
    });
    return s;
  }
  const fill = (g, s) => {
    g.fillStyle = rgb(s.bg);
    g.fillRect(0, 0, s.W, s.H);
  };
  const disc = (g, s, x = s.cx, y = s.cy, r = s.R, a = 1) => {
    if (r <= 0 || a <= 0 || s.sharpLogo) return;
    g.globalAlpha = a;
    // Логотип на месте — точка в точку экрана: без пересчёта размера край круга ровный (замечание 814).
    if (Math.abs(r - s.R) < 0.01) g.drawImage(s.face, Math.round((x - r) * s.k) / s.k, Math.round((y - r) * s.k) / s.k, s.face.width / s.k, s.face.height / s.k);
    else g.drawImage(s.logo, x - r, y - r, r * 2, r * 2);
    g.globalAlpha = 1;
  };
  /** Название целиком: в конце — без зазоров между буквами рукописных шрифтов. */
  const whole = (g, s, a = 1) => {
    if (s.sharpName) return;
    g.globalAlpha = a;
    g.font = s.font;
    g.fillStyle = rgb(s.ink);
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.fillText(s.name, s.cx, s.ny);
    g.globalAlpha = 1;
  };
  /** Буквы по одной: f(буква) → { x, y, sx, sy, r, a, c }; все на месте — рисуется целиком. */
  const name = (g, s, done, f) => {
    if (done || s.sharpName) return whole(g, s);
    g.font = s.font;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    for (const l of s.letters) {
      const p = f(l);
      if (!p || p.a <= 0) continue;
      const mid = s.px * 0.35;
      g.save();
      g.globalAlpha = clamp(p.a ?? 1);
      g.translate(l.x + (p.x || 0), s.ny - mid + (p.y || 0));
      if (p.r) g.rotate(p.r);
      g.scale(p.sx ?? 1, p.sy ?? 1);
      g.fillStyle = rgb(p.c || s.ink);
      g.fillText(l.ch, 0, mid);
      g.restore();
    }
  };
  /**
   * Название контуром на отдельном холсте. Буквы многих шрифтов сложены из частей, обводка показывает их стыки внутри
   * буквы: поэтому середина вырезается и остаётся только внешний край.
   */
  const contour = (text, c, set, x, y) => {
    const g = c.getContext("2d");
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.lineJoin = "round";
    set(g);
    g.strokeText(text, x, y);
    g.globalCompositeOperation = "destination-out";
    g.fillStyle = "#000";
    g.fillText(text, x, y);
    g.globalCompositeOperation = "source-over";
    return c;
  };
  /** Логотип нужного размера: `d` — в точках экрана. */
  const face = (s, d) => {
    const c = canvas(d, d);
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(s.logo, 0, 0, d, d);
    return c;
  };
  /**
   * Мягкий луч света: ширина растёт сверху вниз от `a` до 1, края и низ гаснут плавно. Считается один раз по точкам, с лёгким
   * шумом — без него на светлом фоне видны ступени.
   */
  const beam = (c, a) => {
    const w = 256, h = 192, q = canvas(w, h), g = q.getContext("2d"), d = g.createImageData(w, h);
    for (let y = 0, i = 0; y < h; y++)
      for (let x = 0; x < w; x++, i += 4) {
        const v = y / h, u = (x / w - 0.5) / (lerp(a, 1, v) * 0.5);
        d.data[i] = c[0];
        d.data[i + 1] = c[1];
        d.data[i + 2] = c[2];
        d.data[i + 3] = Math.exp(-u * u * 2.6) * (1 - v) ** 1.15 * part(1 - Math.abs(u), 0, 0.3) * 255 + rnd(i) - 0.5;
      }
    g.putImageData(d, 0, 0);
    return q;
  };
  /** Мягкая тень-пятно. */
  const blot = (g, x, y, rx, ry, a) => {
    if (a <= 0) return;
    g.save();
    g.translate(x, y);
    g.scale(rx, ry);
    const q = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [at, k] of [[0, 1], [0.45, 0.72], [0.75, 0.22], [1, 0]]) q.addColorStop(at, `rgba(24,14,20,${a * k})`);
    g.fillStyle = q;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
  };
  const shine = (g, s, k, r = s.R) => {
    if (k <= 0 || k >= 1) return;
    g.save();
    g.beginPath();
    g.arc(s.cx, s.cy, r, 0, TAU);
    g.clip();
    const x = s.cx + lerp(-2.2, 2.2, k) * r;
    const l = g.createLinearGradient(x - r * 0.6, s.cy - r * 0.3, x + r * 0.6, s.cy + r * 0.3);
    l.addColorStop(0, "rgba(255,255,255,0)");
    l.addColorStop(0.5, "rgba(255,255,255,.75)");
    l.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = l;
    g.fillRect(s.cx - r, s.cy - r, r * 2, r * 2);
    g.restore();
  };

  /* 1. Частицы: по всему окну летят тысячи круглых искр цвета логотипа, закручиваются и складываются в него и в название. */
  const particles = {
    sharp: 0.94,
    init(s) {
      const c = canvas(s.W, s.H);
      const g = c.getContext("2d", { willReadFrequently: true });
      disc(g, s);
      whole(g, s);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const pts = [], colors = new Map();
      const take = (x0, y0, x1, y1, step, logo) => {
        for (let y = y0, j = 0; y < y1; y += step * 0.87, j++)
          for (let x = x0 + (j % 2) * step * 0.5; x < x1; x += step) {
            const i = ((y | 0) * c.width + (x | 0)) * 4;
            if (d[i + 3] < 130) continue;
            const key = ((d[i] >> 5) << 6) | ((d[i + 1] >> 5) << 3) | (d[i + 2] >> 5);
            const q = colors.get(key) || { n: 0, s: [0, 0, 0], at: colors.size };
            q.n++;
            for (let k = 0; k < 3; k++) q.s[k] += d[i + k];
            colors.set(key, q);
            const n = pts.length;
            const a = Math.atan2(y - s.cy, x - s.cx) + 2.4 + rnd(n) * 1.8;
            const far = Math.max(s.W, s.H) * (0.12 + rnd(n + 9e3) * 0.5);
            // Немногие — близко к глазам: крупные и прозрачные.
            const near = rnd(n + 3e3) > 0.985;
            pts.push({ x, y, a, far, d: rnd(n + 5e3) * 0.26 + (logo ? 0 : 0.07), z: near ? 5 + rnd(n) * 6 : 0.5 + rnd(n + 7e3) ** 2 * 2, o: near ? 0.3 : 0.95, q, step });
          }
      };
      const fine = s.W * s.k > 1600;
      take(s.cx - s.R, s.cy - s.R, s.cx + s.R, s.cy + s.R, Math.max(2, (s.R * 2) / (fine ? 92 : 56)), true);
      take(Math.max(0, s.cx - s.nw / 2 - 4), s.ny - s.px, Math.min(s.W, s.cx + s.nw / 2 + 4), Math.min(s.H, s.ny + s.px * 0.35), Math.max(1.5, s.px / (fine ? 34 : 23)), false);
      s.pts = pts.sort((a, b) => a.q.at - b.q.at);
      // Круглая искра каждого цвета — один раз, на общем листе.
      const S = 48;
      s.dots = canvas(S * colors.size, S);
      const b = s.dots.getContext("2d");
      for (const q of colors.values()) {
        const p = q.s.map((v) => v / q.n), x = q.at * S + S / 2;
        const l = b.createRadialGradient(x - S * 0.12, S * 0.38, 0, x, S / 2, S * 0.46);
        l.addColorStop(0, rgb(mix(p, [255, 255, 255], 0.22)));
        l.addColorStop(0.55, rgb(p));
        l.addColorStop(1, rgb(mix(p, [0, 0, 0], 0.06)));
        b.fillStyle = l;
        b.beginPath();
        b.arc(x, S / 2, S * 0.46, 0, TAU);
        b.fill();
      }
    },
    draw(g, s, t) {
      fill(g, s);
      const solid = inout(part(t, 0.8, 0.95));
      if (solid < 1) {
        const S = 48, skip = s.slow ? 2 : 1, big = s.slow ? 1.2 : 1.05;
        // Тысячи мелких картинок: простое сглаживание в разы быстрее, а на искре разницы не видно.
        g.imageSmoothingQuality = "low";
        for (let i = 0; i < s.pts.length; i += skip) {
          const p = s.pts[i];
          const k = part(t, p.d, p.d + 0.58);
          const e = inout(k);
          const r = p.far * (1 - e);
          const a = p.a - e * 2.4 - t * 0.9;
          const px = lerp(s.cx + Math.cos(a) * r, p.x, e ** 2);
          const py = lerp(s.cy + Math.sin(a) * r * 0.75, p.y, e ** 2);
          const z = lerp(p.step * p.z * 1.7, p.step * 1.3, e) * big;
          g.globalAlpha = part(t, 0, 0.06 + p.d * 0.5) * lerp(p.o, 0.95, e);
          g.drawImage(s.dots, p.q.at * S, 0, S, S, px - z / 2, py - z / 2, z, z);
        }
        g.globalAlpha = 1;
        g.imageSmoothingQuality = "high";
      }
      disc(g, s, s.cx, s.cy, s.R, solid);
      whole(g, s, solid);
      shine(g, s, part(t, 0.86, 1.06));
    },
  };

  /* 2. Жидкость: капли цветов логотипа стекаются, сливаются в одну дрожащую каплю, внутри проступает логотип. */
  const liquid = {
    sharp: 0.9,
    init(s) {
      s.drops = [0, 1, 2, 3, 4, 5, 6].map((i) => {
        const a = (i / 7) * TAU + 0.5;
        return { x: s.cx + Math.cos(a) * s.W * 0.62, y: s.cy + Math.sin(a) * s.H * 0.8, r: 0.5 + rnd(i + 3) * 0.42, d: i * 0.035, c: s.pal[i % 3], w: rnd(i) * 6 };
      });
    },
    /** Сетка, по которой считаются цвет и свет; край капли рисуется линией и чёткий при любой сетке. */
    grid(s, n) {
      if (s.lside === n) return;
      s.lside = n;
      s.lk = Math.min(1, n / s.W);
      // Одна клетка снаружи окна с каждой стороны: там край капли замыкается.
      s.lw = Math.ceil(s.W * s.lk) + 3;
      s.lh = Math.ceil(s.H * s.lk) + 3;
      s.lc = canvas(s.lw, s.lh);
      s.lg = s.lc.getContext("2d");
      s.li = s.lg.createImageData(s.lw, s.lh);
      s.lf = new Float32Array(s.lw * s.lh);
    },
    /** Край капли — линия, где поле равно 1: точки на рёбрах сетки, соединённые по порядку. */
    outline(s) {
      const { lw, lh, lf } = s, next = new Map(), at = new Map();
      const f = (x, y) => (x === 0 || y === 0 || x === lw - 1 || y === lh - 1 ? 0 : lf[y * lw + x]);
      for (let y = 0; y < lh - 1; y++)
        for (let x = 0; x < lw - 1; x++) {
          const v = [f(x, y), f(x + 1, y), f(x + 1, y + 1), f(x, y + 1)];
          const m = (v[0] > 1) + (v[1] > 1) + (v[2] > 1) + (v[3] > 1);
          if (m === 0 || m === 4) continue;
          const id = 2 * (y * lw + x), edges = [id, id + 3, id + 2 * lw, id + 1];
          const cross = [];
          for (let e = 0; e < 4; e++) {
            const a = v[e], b = v[(e + 1) % 4];
            if (a > 1 === b > 1) continue;
            const k = (1 - a) / (b - a);
            at.set(edges[e], [[x + k, y], [x + 1, y + k], [x + 1 - k, y + 1], [x, y + 1 - k]][e]);
            cross.push([edges[e], a > 1]);
          }
          cross.forEach(([e, leaves], i) => leaves && next.set(e, cross[(i + 1) % cross.length][0]));
        }
      const path = new Path2D();
      for (const start of [...next.keys()]) {
        if (!next.has(start)) continue;
        let e = start, first = true;
        while (next.has(e)) {
          const p = at.get(e), x = (p[0] - 1) / s.lk, y = (p[1] - 1) / s.lk;
          if (first) path.moveTo(x, y);
          else path.lineTo(x, y);
          first = false;
          const to = next.get(e);
          next.delete(e);
          e = to;
        }
        path.closePath();
      }
      return path;
    },
    draw(g, s, t, time) {
      fill(g, s);
      const calm = out(part(t, 0.62, 1));
      if (t < 0.99) {
        this.grid(s, s.slow ? 240 : s.k > 1 ? 460 : 340);
        const { lw, lh, lk, lf } = s;
        const sum = s.drops.reduce((n, d) => n + d.r ** 2, 0);
        const B = s.drops.map((d) => {
          const e = inout(part(t, d.d, d.d + 0.5));
          const wob = (1 - calm) * s.R * 0.34 * e;
          const x = lerp(d.x, s.cx, e) + Math.sin(time * 5 + d.w) * wob;
          const y = lerp(d.y, s.cy, e) + Math.cos(time * 4.2 + d.w * 2) * wob;
          const r = lerp(s.R * d.r * 1.25, (s.R * 1.0 * d.r) / Math.sqrt(sum), e ** 3);
          return { x: x * lk + 1, y: y * lk + 1, r2: (r * lk) ** 2, c: d.c };
        });
        const px = s.li.data;
        let i = 0;
        for (let y = 0; y < lh; y++)
          for (let x = 0; x < lw; x++, i++) {
            let f = 0, r = 0, gg = 0, b = 0, w = 0, fx = 0, fy = 0;
            for (const q of B) {
              const dx = x - q.x, dy = y - q.y, d2 = dx * dx + dy * dy + 0.5;
              const v = q.r2 / d2, k = (q.r2 / (d2 + q.r2 * 0.3)) ** 2;
              f += v;
              fx += (v * dx) / d2;
              fy += (v * dy) / d2;
              r += q.c[0] * k;
              gg += q.c[1] * k;
              b += q.c[2] * k;
              w += k;
            }
            lf[i] = f;
            const j = i * 4;
            if (f < 0.55) {
              px[j + 3] = 0;
              continue;
            }
            // Капля выпуклая, как шар: наклон поверхности по полю 1/f, свет сверху слева, у края — отражённый.
            const size = s.R * lk, nx = (fx / (f * f)) * size, ny = (fy / (f * f)) * size;
            const n2 = Math.min(0.98, (nx * nx + ny * ny) * 0.9), nz = Math.sqrt(1 - n2);
            const lit = (-nx * 0.45 - ny * 0.62) * 0.85 + nz * 0.64;
            const gloss = (Math.max(0, lit) / 0.915) ** 24 * 46 + n2 ** 5 * 26;
            const k = 0.74 + 0.36 * Math.max(0, lit);
            px[j] = (r / w) * k + gloss;
            px[j + 1] = (gg / w) * k + gloss;
            px[j + 2] = (b / w) * k + gloss;
            px[j + 3] = 255;
          }
        s.lg.putImageData(s.li, 0, 0);
        const path = this.outline(s);
        if (!s.slow) {
          // Много тонких слоёв, а не несколько плотных: у тени не видно ступеней.
          const layers = s.k > 1 ? 16 : 8;
          g.fillStyle = `rgba(40,20,30,${0.14 / layers})`;
          for (let q = 1; q <= layers; q++) {
            g.save();
            g.translate(0, (s.R * 0.18 * q) / layers);
            g.fill(path);
            g.restore();
          }
        }
        g.save();
        g.clip(path);
        g.drawImage(s.lc, -1.5 / lk, -1.5 / lk, lw / lk, lh / lk);
        g.restore();
      }
      const show = part(t, 0.5, 0.86);
      if (show > 0) {
        g.save();
        g.beginPath();
        const n = 120, r = s.R * out(show);
        for (let i = 0; i <= n; i++) {
          const a = (i / n) * TAU;
          const q = r * (1 + (1 - calm) * 0.13 * Math.sin(a * 3 + time * 6) + (1 - calm) * 0.06 * Math.sin(a * 5 - time * 8));
          g.lineTo(s.cx + Math.cos(a) * q, s.cy + Math.sin(a) * q);
        }
        g.clip();
        const z = s.R * lerp(1.25, 1, calm);
        disc(g, s, s.cx, s.cy, z, part(show, 0, 0.4));
        g.restore();
      }
      name(g, s, t > 0.98, (l) => {
        const k = part(t, 0.56 + l.k * 0.2, 0.76 + l.k * 0.2);
        return { y: (1 - back(k)) * -s.px * 1.6, sy: 1 + (1 - k) * 1.1 * (k > 0), sx: 0.7 + 0.3 * k, a: part(k, 0, 0.3), c: mix(s.pal[l.i % 3], s.ink, part(k, 0.5, 1)) };
      });
    },
  };

  /* 3. Лента: шёлковые ленты влетают в окно, обвивают логотип, одна проходит под ним и открывает название. */
  const ribbon = {
    sharp: 0.84,
    init() {},
    /** Лента по кривой f(u) → [x, y, глубина]; ширина и цвет меняются с поворотом ткани. */
    silk(g, s, f, u0, u1, width, c, turn, near) {
      const n = s.slow ? 200 : 460;
      const pt = [];
      for (let i = 0; i <= n; i++) {
        const u = lerp(u0, u1, i / n);
        const p = f(u), q = f(u + 0.004);
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        const w = u * turn;
        // Концы сужаются плавно, на повороте ткань складывается, но не ломается.
        const ends = Math.sin(Math.min(1, (i / n) * 7, (1 - i / n) * 7) * Math.PI * 0.5) ** 0.8;
        const cos = Math.cos(w);
        const h = width * (0.2 + 0.8 * Math.sqrt(cos * cos + 0.02)) * ends * (0.8 + 0.3 * p[2]) * 0.5;
        const nx = (-(q[1] - p[1]) / len) * 0.8 * h, ny = ((q[0] - p[0]) / len) * 1.05 * h;
        pt.push([p[0], p[1], p[2], nx, ny, cos, Math.sin(w + 0.6), h]);
      }
      const seen = (i) => near === undefined || pt[i][2] > 0 === near;
      // Мягкая тень под лентой.
      if (near !== false && !s.slow) {
        g.fillStyle = "rgba(30,15,25,.035)";
        for (let k = 1; k <= 4; k++) {
          for (let i = 0; i < n; ) {
            if (!seen(i)) {
              i++;
              continue;
            }
            const a = i;
            while (i < n && seen(i)) i++;
            const y = k * width * 0.05;
            g.beginPath();
            for (let j = a; j <= i; j += 4) g.lineTo(pt[j][0] - pt[j][3], pt[j][1] - pt[j][4] + y);
            for (let j = i; j >= a; j -= 4) g.lineTo(pt[j][0] + pt[j][3], pt[j][1] + pt[j][4] + y);
            g.fill();
          }
        }
      }
      const quad = (a, b, x, y) => {
        g.beginPath();
        g.moveTo(a[0] + a[3] * x, a[1] + a[4] * x);
        g.lineTo(b[0] + b[3] * x, b[1] + b[4] * x);
        g.lineTo(b[0] + b[3] * y, b[1] + b[4] * y);
        g.lineTo(a[0] + a[3] * y, a[1] + a[4] * y);
        g.closePath();
      };
      const back = mix(c, [0, 0, 0], 0.34);
      g.lineWidth = 0.7;
      for (let i = 0; i < n; i++) {
        if (!seen(i)) continue;
        const a = pt[i], b = pt[i + 1];
        const face = mix(back, c, part(a[5], -0.18, 0.18));
        const li = a[6];
        g.fillStyle = g.strokeStyle = rgb(li > 0 ? mix(face, [255, 255, 255], li ** 4 * 0.5) : mix(face, [0, 0, 0], -li * 0.26));
        quad(a, b, -1, 1);
        g.fill();
        g.stroke();
      }
      if (s.slow) return;
      // Шёлк: вдоль ленты бегут тонкие блики, у краёв — светлая кромка.
      for (const [x, y, w, a] of [[-0.62, -0.34, 1.7, 0.2], [-0.08, 0.1, 2.3, 0.15], [0.42, 0.56, 1.4, 0.17], [-0.97, -0.9, 0, 0.32], [0.9, 0.97, 0, 0.26]])
        for (let i = 0; i < n; i++) {
          if (!seen(i) || pt[i][7] < 2) continue;
          const l = w ? Math.max(0, Math.sin(i * 0.035 * w + x * 9)) ** 2 : 1;
          if (l < 0.04) continue;
          g.fillStyle = `rgba(255,255,255,${a * l * (0.35 + 0.65 * Math.abs(pt[i][5]))})`;
          quad(pt[i], pt[i + 1], x, y);
          g.fill();
        }
    },
    draw(g, s, t) {
      fill(g, s);
      const { W, H, R, cx, cy } = s;
      // Влетает издалека, делает два витка вокруг логотипа и улетает.
      const orbit = (side, up) => (u) => {
        const m = clamp(u, -0.4, 1.7);
        const a = side * (m * TAU * 1.9 + up);
        const far = Math.abs(m - 0.5) * 2;
        const r = R * 1.5 + Math.max(0, far - 0.3) ** 2 * W * 0.95;
        return [cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.34 + (m - 0.5) * -H * 0.55 * side, Math.sin(a)];
      };
      const low = (u) => [lerp(-W * 0.12, W * 1.12, u), s.ny - s.px * 0.3 + Math.sin(u * 9 + 0.6) * H * 0.07 * (1 - part(t, 0.5, 0.9) * 0.4), Math.cos(u * 9)];
      const head = inout(part(t, 0, 0.94)) * 2.05;
      const runs = [
        [orbit(1, 0.4), head - 0.52, head, R * 0.8, s.pal[0], 17],
        [orbit(-1, 2.2), head - 0.6, head - 0.08, R * 0.6, s.pal[1], 21],
      ];
      for (const r of runs) this.silk(g, s, ...r, false);
      const k = part(t, 0.24, 0.66);
      if (k > 0 && !s.sharpLogo) {
        const z = back(k);
        g.save();
        g.translate(cx, cy);
        g.rotate((1 - out(k)) * -2.4);
        g.drawImage(s.logo, -R * z, -R * z, R * 2 * z, R * 2 * z);
        g.restore();
      }
      for (const r of runs) this.silk(g, s, ...r, true);
      const go = inout(part(t, 0.34, 1)) * 1.7;
      name(g, s, t > 0.99, (l) => {
        const q = part(go - 0.22 - (l.x / W + 0.12) / 1.24, 0, 0.16);
        return { y: (1 - out(q)) * s.px * 0.35, r: (1 - out(q)) * -0.25, a: q };
      });
      if (go > 0 && go < 1.7) this.silk(g, s, low, go - 0.62, go, R * 0.55, s.pal[2], 15);
    },
  };

  /* 4. Полёт: камера летит сквозь буквы названия и цветные круги, в глубине — логотип. */
  const flight = {
    sharp: 0.86,
    init(s) {
      const ch = s.letters.map((l) => l.ch).filter((c) => c.trim());
      s.fly = Array.from({ length: 84 }, (_, i) => {
        const a = rnd(i) * TAU, r = 0.26 + rnd(i + 50) * 0.75;
        return { x: Math.cos(a) * r, y: Math.sin(a) * r * 0.8, z: 0.7 + (i / 84) * 6.4, ch: i % 4 === 3 ? "" : ch[i % ch.length], c: s.pal[i % 3], r: (rnd(i + 90) - 0.5) * 1.1, o: i % 3 === 0 };
      }).reverse();
    },
    draw(g, s, t) {
      fill(g, s);
      const go = part(t, 0, 0.88);
      const cam = 7 * (1 - (1 - go) ** 1.7) - 0.2;
      const base = Math.max(s.W, s.H) * 0.5;
      const lz = 8.2 - cam;
      const k = part(t, 0.02, 0.86);
      disc(g, s, s.cx, lerp(s.H / 2, s.cy, inout(k)), s.R * (1.4 / lz), part(t, 0, 0.12));
      g.textAlign = "center";
      g.textBaseline = "middle";
      for (const p of s.fly) {
        const z = p.z - cam;
        if (z < 0.12 || z > 6.5) continue;
        const q = 1 / z;
        const a = part(z, 0.12, 0.7) * part(6.5 - z, 0, 2.5);
        const size = s.px * 1.9 * q;
        g.save();
        g.globalAlpha = a;
        g.translate(s.cx + p.x * base * q, s.H / 2 + p.y * base * q);
        g.rotate(p.r + cam * 0.12 * (p.r > 0 ? 1 : -1));
        g.lineWidth = Math.max(1, size * 0.035);
        g.strokeStyle = g.fillStyle = rgb(p.c);
        if (p.ch) {
          g.font = s.fontAt(Math.min(900, size));
          if (p.o) {
            // Стыки частей буквы закрывает заливка фоном.
            g.lineWidth *= 2;
            g.lineJoin = "round";
            g.strokeText(p.ch, 0, 0);
            g.fillStyle = rgb(s.bg);
          }
          g.fillText(p.ch, 0, 0);
        } else {
          g.beginPath();
          g.arc(0, 0, size * 0.45, 0, TAU);
          if (p.o) g.stroke();
          else g.fill();
        }
        g.restore();
      }
      // Само название прилетает из-за камеры.
      name(g, s, t > 0.99, (l) => {
        const q = part(t, 0.5 + l.k * 0.22, 0.76 + l.k * 0.22);
        const z = 1 + (1 - out5(q)) * 7;
        return { x: (l.x - s.cx) * (z - 1) * 0.6, y: (z - 1) * s.H * 0.05, sx: z, sy: z, a: part(q, 0.02, 0.5) };
      });
    },
  };

  /* 5. Цветок: на лёгком ветру летят лепестки, раскрывается пышный цветок, в его сердце — логотип. */
  const flower = {
    sharp: 0.3,
    init(s) {
      // Лепесток каждого цвета рисуется один раз: светлый у основания, насыщенный к краю, с прожилками.
      const soft = s.pal.map((c) => (lum(c) < 0.32 ? mix(c, [255, 255, 255], 0.22) : c));
      s.petals = [...soft, ...soft.map((c) => mix(c, [255, 255, 255], 0.42))].map((c) => {
        // Поле вокруг — для мягкой тени, размер — по самому крупному лепестку на этом экране.
        const z = clamp((s.R * 2.75 * s.k) / 320, 1, 3);
        const q = canvas(260 * z, 360 * z), g = q.getContext("2d");
        g.scale(z, z);
        g.translate(20, 20);
        g.beginPath();
        g.moveTo(110, 318);
        g.bezierCurveTo(40, 262, -22, 120, 34, 42);
        g.bezierCurveTo(58, 8, 92, 4, 110, 24);
        g.bezierCurveTo(128, 4, 162, 8, 186, 42);
        g.bezierCurveTo(242, 120, 180, 262, 110, 318);
        const l = g.createRadialGradient(110, 318, 10, 110, 250, 280);
        l.addColorStop(0, rgb(mix(c, [0, 0, 0], 0.18)));
        l.addColorStop(0.35, rgb(c));
        l.addColorStop(1, rgb(mix(c, [255, 255, 255], 0.5)));
        g.fillStyle = l;
        g.shadowColor = "rgba(50,20,40,.42)";
        g.shadowBlur = 13 * z;
        g.shadowOffsetY = 3 * z;
        g.fill();
        g.shadowColor = "transparent";
        g.save();
        g.clip();
        g.strokeStyle = "rgba(255,255,255,.4)";
        g.lineWidth = 3;
        g.stroke();
        g.strokeStyle = rgb(mix(c, [255, 255, 255], 0.65), 0.22);
        g.lineWidth = 0.9;
        for (let i = -4; i <= 4; i += 0.5) {
          g.beginPath();
          g.moveTo(110, 318);
          g.quadraticCurveTo(110 + i * 26, 190, 110 + i * 20, 20);
          g.stroke();
        }
        // Тень с одного бока даёт изгиб.
        const d = g.createLinearGradient(0, 0, 220, 0);
        d.addColorStop(0, "rgba(255,255,255,.28)");
        d.addColorStop(0.5, "rgba(255,255,255,0)");
        d.addColorStop(1, rgb(mix(c, [0, 0, 0], 0.5), 0.3));
        g.fillStyle = d;
        g.fillRect(0, 0, 220, 320);
        g.restore();
        return q;
      });
      s.wind = Array.from({ length: 44 }, (_, i) => ({ x: rnd(i) * 1.5 - 0.45, y: rnd(i + 30) * 1.25 - 0.35, z: 0.35 + rnd(i + 60) ** 2 * 1.1, r: rnd(i + 90) * 6, v: 0.5 + rnd(i + 120) * 0.8, k: i % 6 }));
    },
    petal(g, img, x, y, r, len, w, a) {
      if (a <= 0 || len <= 0) return;
      g.save();
      g.globalAlpha = a;
      g.translate(x, y);
      g.rotate(r);
      g.drawImage(img, -len * 0.40625 * w, -len * 1.0625, len * 0.8125 * w, len * 1.125);
      g.restore();
    },
    draw(g, s, t, time) {
      fill(g, s);
      const { W, H, R, cx, cy } = s;
      const bloom = part(t, 0.04, 0.6);
      const fade = part(t, 0.66, 0.98);
      // Мягкий свет за цветком.
      const q = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.6);
      const glow = out(bloom) * (1 - fade * 0.65) * 0.34;
      q.addColorStop(0, rgb(mix(s.pal[0], [255, 255, 255], 0.35), glow));
      q.addColorStop(1, rgb(s.pal[0], 0));
      g.fillStyle = q;
      g.fillRect(0, 0, W, H);
      const wind = (front) => {
        for (const p of s.wind) {
          if (p.z > 0.8 !== front) continue;
          const x = (p.x + t * p.v * 0.62) * W, y = (p.y + t * p.v * 0.34 + Math.sin(t * 5 + p.r) * 0.03) * H;
          const a = part(t, 0, 0.1) * (1 - part(t, 0.72, 1)) * (front ? 0.85 : 0.6);
          this.petal(g, s.petals[p.k], x, y, p.r + t * 3.4 * p.v, R * 0.62 * p.z, 0.25 + 0.75 * Math.abs(Math.cos(p.r + t * 6 * p.v)), a);
        }
      };
      g.imageSmoothingQuality = s.k > 1 ? "medium" : "low";
      wind(false);
      // Четыре слоя: дальний раскрывается первым и шире всех; потом лепестки отрываются и улетают по ветру.
      const layers = [[11, 2.75, 0, 0], [10, 2.3, 0.3, 1], [9, 1.9, 0.12, 3], [8, 1.55, 0.45, 2]];
      layers.forEach(([n, size, shift, k], j) => {
        const open = back(part(t, 0.03 + j * 0.05, 0.4 + j * 0.06));
        const color = (i) => s.petals[(k + (i % 2) * 3 * (j % 2)) % 6];
        // До первого оторвавшегося лепестка слой движется целиком: на медленном компьютере — одной картинкой (замечание 820).
        if (s.slow && t < 0.6) {
          const r = R * size, d = Math.round(r * 2 * s.k);
          s.whorls ??= [];
          if (s.whorls[j]?.width !== d) {
            const q = (s.whorls[j] = canvas(d, d)).getContext("2d");
            q.scale(d / (r * 2), d / (r * 2));
            for (let i = 0; i < n; i++) this.petal(q, color(i), r, r, (i / n) * TAU, r, 1.05, 1);
          }
          g.save();
          g.globalAlpha = part(t, 0.03 + j * 0.05, 0.1 + j * 0.05) * 0.96;
          g.translate(cx, cy);
          g.rotate(shift + (1 - open) * 1.7 + t * 0.25);
          g.scale(open, open);
          g.drawImage(s.whorls[j], -r, -r, r * 2, r * 2);
          g.restore();
          return;
        }
        for (let i = 0; i < n; i++) {
          const a = (i / n) * TAU + shift + (1 - open) * 1.7 + t * 0.25;
          const off = inout(part(t, 0.6 + rnd(i * 7 + j) * 0.12, 0.88 + rnd(i * 7 + j) * 0.12));
          const d = off * R * 2.4;
          this.petal(
            g,
            color(i),
            cx + Math.cos(a - Math.PI / 2) * d + off * W * 0.16,
            cy + Math.sin(a - Math.PI / 2) * d + off * off * H * 0.12,
            a + off * 1.8,
            R * size * open * (1 - off * 0.45),
            (0.5 + 0.55 * open) * (1 - off * 0.35),
            part(t, 0.03 + j * 0.05, 0.1 + j * 0.05) * (1 - off) * 0.96,
          );
        }
      });
      g.imageSmoothingQuality = "high";
      const show = part(t, 0.3, 0.62);
      if (show > 0) {
        const z = R * back(show);
        const sh = g.createRadialGradient(cx, cy, z * 0.85, cx, cy, z * 1.25);
        sh.addColorStop(0, `rgba(30,10,25,${0.34 * (1 - fade)})`);
        sh.addColorStop(1, "rgba(30,10,25,0)");
        g.fillStyle = sh;
        g.fillRect(cx - z * 1.3, cy - z * 1.3, z * 2.6, z * 2.6);
        disc(g, s, cx, cy, z, part(show, 0, 0.4));
        s.pose = { x: 0, y: 0, w: z / R, h: z / R, name: 1 };
      }
      wind(true);
      name(g, s, t > 0.99, (l) => {
        const k = part(t, 0.6 + l.k * 0.18, 0.8 + l.k * 0.18);
        const e = out(k);
        return { x: (1 - e) * -s.px * 0.5, y: Math.sin((1 - e) * 2.6) * -s.px * 0.55, r: (1 - e) * 0.7, sx: 0.55 + 0.45 * e, sy: 0.55 + 0.45 * e, a: e, c: mix(s.pal[l.i % 3], s.ink, part(k, 0.4, 1)) };
      });
      shine(g, s, part(t, 0.86, 1.06));
    },
  };

  /* 6. Неоновая вывеска: в темноте на кирпичной стене загораются трубки, мигают и включаются на полную. */
  const GLOW = [12, 10.4, 9, 7.8, 6.7, 5.7, 4.8, 4, 3.3, 2.7, 2.2];
  const neon = {
    sharp: 0.72,
    /**
     * Название трубкой. У многих шрифтов буква сложена из частей, и обводка показывала их стыки внутри буквы: поэтому
     * середина вырезается, остаётся только внешний край.
     */
    sign(s, on) {
      const w = Math.max(1.1, s.px * 0.028), pad = s.px * 0.6;
      const q = canvas((s.nw + pad * 2) * s.k, s.px * 2.2 * s.k), g = q.getContext("2d");
      g.scale(s.k, s.k);
      g.font = s.font;
      g.textAlign = "center";
      g.textBaseline = "alphabetic";
      g.lineJoin = "round";
      const x = s.nw / 2 + pad, y = s.px * 1.4, c = s.tube[1];
      const line = (m, col) => {
        g.lineWidth = w * m * 2;
        g.strokeStyle = col;
        g.strokeText(s.name, x, y);
      };
      const cut = (a) => {
        g.globalCompositeOperation = "destination-out";
        g.fillStyle = `rgba(0,0,0,${a})`;
        g.fillText(s.name, x, y);
        g.globalCompositeOperation = "source-over";
      };
      if (on) {
        for (const m of GLOW) line(m, rgb(c, 0.05));
        cut(0.72);
      }
      const t = contour(s.name, canvas(q.width, q.height), (b) => {
        b.scale(s.k, s.k);
        b.font = s.font;
        b.textAlign = "center";
        b.lineWidth = w * 2;
        b.strokeStyle = on ? rgb(mix(c, [255, 255, 255], 0.75)) : rgb(mix(c, [255, 255, 255], 0.35), 0.35);
      }, x, y);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(t, 0, 0);
      return { q, x: s.cx - x, y: s.ny - y, w: q.width / s.k, h: q.height / s.k };
    },
    init(s) {
      s.tube = s.pal.map((c) => {
        const m = Math.max(...c, 1);
        const v = c.map((x) => (x / m) * 255);
        return lum(v) < 0.5 ? mix(v, [255, 255, 255], 0.35) : v;
      });
      s.wall = canvas(s.W * s.k, s.H * s.k);
      const g = s.wall.getContext("2d");
      g.scale(s.k, s.k);
      g.fillStyle = "#17131a";
      g.fillRect(0, 0, s.W, s.H);
      const h = Math.max(12, s.H / 20), w = h * 2.5;
      for (let y = 0, r = 0; y < s.H; y += h, r++)
        for (let x = r % 2 ? -w / 2 : 0, i = 0; x < s.W; x += w, i++) {
          const c = mix([92, 74, 84], [58, 46, 56], rnd(r * 61 + i)), n = r * 97 + i * 13;
          const l = g.createLinearGradient(0, y, 0, y + h);
          l.addColorStop(0, rgb(mix(c, [255, 255, 255], 0.1)));
          l.addColorStop(0.25, rgb(c));
          l.addColorStop(1, rgb(mix(c, [0, 0, 0], 0.22)));
          g.fillStyle = l;
          g.beginPath();
          g.roundRect(x + 1.2 + rnd(n) * 0.8, y + 1.2 + rnd(n + 1) * 0.8, w - 2.6 - rnd(n + 2), h - 2.6 - rnd(n + 3), 2.4);
          g.fill();
          // Шероховатость кирпича.
          for (let q = 0; q < 16; q++) {
            g.fillStyle = q % 2 ? "rgba(255,255,255,.05)" : "rgba(0,0,0,.13)";
            g.beginPath();
            g.arc(x + 3 + rnd(n + q * 7) * (w - 6), y + 3 + rnd(n + q * 11 + 5) * (h - 6), 0.4 + rnd(n + q) * 1.1, 0, TAU);
            g.fill();
          }
        }
    },
    draw(g, s, t, time) {
      const dayT = inout(part(t, 0.8, 1));
      const night = part(t, 0, 0.1);
      fill(g, s);
      // Мигание: включилась, погасла, ещё раз — и горит.
      const blink = t < 0.4 ? 0.3 : t < 0.43 ? 1 : t < 0.46 ? 0.15 : t < 0.5 ? 0.9 : t < 0.53 ? 0.25 : 1;
      const draw1 = inout(part(t, 0.06, 0.4)), draw2 = inout(part(t, 0.12, 0.42));
      const full = out(part(t, 0.53, 0.66));
      const power = blink * draw1 * 0.55 + full * 0.45;
      if (dayT < 1) {
        g.globalAlpha = night * (1 - dayT);
        g.drawImage(s.wall, 0, 0, s.W, s.H);
        // Стена видна только там, куда достаёт свет.
        const far = Math.max(s.W, s.H) * (0.25 + 0.5 * power);
        const q = g.createRadialGradient(s.cx, s.cy + s.R * 0.4, s.R * 0.4, s.cx, s.cy + s.R * 0.4, far);
        q.addColorStop(0, `rgba(10,7,14,${0.9 - 0.62 * power})`);
        q.addColorStop(1, "rgba(10,7,14,.96)");
        g.fillStyle = q;
        g.fillRect(0, 0, s.W, s.H);
        g.globalCompositeOperation = "lighter";
        const l = g.createRadialGradient(s.cx, s.cy, s.R * 0.6, s.cx, s.cy, far * 0.8);
        l.addColorStop(0, rgb(s.tube[0], 0.5 * power));
        l.addColorStop(0.5, rgb(s.tube[1], 0.14 * power));
        l.addColorStop(1, rgb(s.tube[1], 0));
        g.fillStyle = l;
        g.fillRect(0, 0, s.W, s.H);
        g.globalCompositeOperation = "source-over";
        g.globalAlpha = 1;
      }
      const k = part(t, 0.53, 0.72);
      disc(g, s, s.cx, s.cy, s.R, Math.max(k, 0.12 * night * blink * draw1));
      if (dayT > 0) whole(g, s, dayT);
      const lit = 1 - dayT;
      if (lit <= 0) return shine(g, s, part(t, 0.94, 1.06));
      // Трубка: широкое сияние, цвет, белая середина.
      const tube = (c, w, on, path) => {
        for (const [m, a, col] of [...GLOW.map((m) => [m, 0.055, c]), [1.7, 0.3, c], [1, 1, mix(c, [255, 255, 255], 0.35 + 0.4 * on)]]) {
          g.lineWidth = w * m;
          g.strokeStyle = rgb(col, a * (m > 1 ? on : 0.25 + 0.75 * on) * lit);
          path();
        }
      };
      g.lineCap = g.lineJoin = "round";
      const w = Math.max(1.6, s.R * 0.035);
      const arc = (r, from, to) => () => {
        g.beginPath();
        g.arc(s.cx, s.cy, r, from, to);
        g.stroke();
      };
      if (draw1 > 0) {
        tube(s.tube[0], w, blink, arc(s.R * 1.14, -Math.PI / 2 - Math.PI * draw1, -Math.PI / 2 + Math.PI * draw1));
        // Лучи вокруг — отдельные трубки, зажигаются по очереди.
        for (let i = 0; i < 20; i++) {
          const on = part(t, 0.2 + i * 0.012, 0.23 + i * 0.012) * (blink > 0.5 || i % 3 ? 1 : 0.2);
          if (on <= 0) continue;
          const a = (i / 20) * TAU - Math.PI / 2;
          if (Math.sin(a) > 0.72) continue;
          const r1 = s.R * 1.3, r2 = s.R * (i % 2 ? 1.46 : 1.62);
          tube(s.tube[1 + (i % 2)], w * 0.8, on, () => {
            g.beginPath();
            g.moveTo(s.cx + Math.cos(a) * r1, s.cy + Math.sin(a) * r1);
            g.lineTo(s.cx + Math.cos(a) * r2, s.cy + Math.sin(a) * r2);
            g.stroke();
          });
        }
      }
      if (draw2 > 0) {
        const buzz = blink * (full < 1 || Math.sin(time * 37) > -0.97 ? 1 : 0.7);
        const open = (p, a) => {
          if (a <= 0) return;
          g.save();
          g.beginPath();
          g.rect(p.x, p.y, p.w * draw2, p.h);
          g.clip();
          g.globalAlpha = a * lit;
          g.drawImage(p.q, p.x, p.y, p.w, p.h);
          g.restore();
        };
        if (s.signAt !== s.k) {
          s.signAt = s.k;
          s.dim = this.sign(s, false);
          s.lit = this.sign(s, true);
        }
        open(s.dim, 1);
        open(s.lit, buzz);
      }
    },
  };

  /* 7. Шторы: крупные цветные полосы перекрывают окно, по ним проходит огромное название, полосы уходят. */
  const curtain = {
    sharp: 0.96,
    init(s) {
      s.bands = [s.pal[0], s.pal[1], mix(s.pal[0], [0, 0, 0], 0.35), s.pal[2], s.pal[0]];
    },
    draw(g, s, t) {
      fill(g, s);
      const k = part(t, 0.56, 0.96);
      if (k > 0) {
        disc(g, s, s.cx + (1 - out5(k)) * -s.W * 0.22, s.cy, s.R * lerp(1.7, 1, out(k)));
        name(g, s, k >= 1, (l) => {
          const q = out5(part(t, 0.6 + l.k * 0.14, 0.84 + l.k * 0.14));
          return { x: (1 - q) * -s.W * 0.18, a: q };
        });
      }
      const n = s.bands.length, slant = s.H * 0.35;
      const w = (s.W + slant) / n;
      s.bands.forEach((c, i) => {
        // Полоса растёт снизу или сверху и уходит в другую сторону.
        const inn = inout(part(t, i * 0.035, 0.26 + i * 0.035)), away = inout(part(t, 0.52 + i * 0.045, 0.8 + i * 0.045));
        if (inn <= 0 || away >= 1) return;
        const up = i % 2;
        const y0 = up ? s.H * (1 - inn) : s.H * away, y1 = up ? s.H * (1 - away) : s.H * inn;
        const at = (y) => i * w - slant + ((s.H - y) / s.H) * slant;
        // Складки ткани идут вдоль полосы, край подола волнистый.
        const tilt = slant / s.H, m = 1 / (1 + tilt * tilt), x0 = at(s.H);
        const l = g.createLinearGradient(x0, s.H, x0 + w * m, s.H + w * tilt * m);
        for (let f = 0; f <= 24; f++) {
          const v = Math.sin((f / 24) * TAU * 3 + i) * 0.6 + Math.sin((f / 24) * TAU * 1.5 + i * 2) * 0.4;
          l.addColorStop(f / 24, rgb(v > 0 ? mix(c, [255, 255, 255], v * 0.16) : mix(c, [0, 0, 0], -v * 0.24)));
        }
        const hem = (y, k) => (y > 0 && y < s.H ? Math.sin(k * TAU * 3 + i) * s.H * 0.008 : 0);
        const shape = (dx) => {
          g.beginPath();
          for (let q = 0; q <= 40; q++) g.lineTo(at(y0) + dx + (q / 40) * (w + 1), y0 + hem(y0, q / 40));
          for (let q = 40; q >= 0; q--) g.lineTo(at(y1) + dx + (q / 40) * (w + 1), y1 + hem(y1, q / 40));
          g.closePath();
        };
        g.fillStyle = "rgba(20,8,16,.05)";
        for (const dx of [5, 9, 13]) {
          shape(dx);
          g.fill();
        }
        g.fillStyle = l;
        shape(0);
        g.fill();
      });
      const big = part(t, 0.16, 0.74);
      if (big > 0 && big < 1) {
        const size = s.H * 0.5;
        g.font = s.fontAt(size);
        g.textAlign = "left";
        g.textBaseline = "middle";
        const len = g.measureText(s.name).width;
        g.globalAlpha = part(big, 0, 0.12) * (1 - part(big, 0.72, 0.9));
        g.fillStyle = "#fff";
        g.fillText(s.name, lerp(s.W * 0.55, -Math.max(0, len - s.W * 0.6), big ** 0.9), s.H * 0.36);
        const tall = s.H * 0.4;
        s.row ??= canvas(1, 1);
        if (s.row.width !== Math.round(s.W * s.k)) Object.assign(s.row, { width: Math.round(s.W * s.k), height: Math.round(tall * 2 * s.k) });
        contour(s.name, s.row, (b) => {
          b.scale(s.k, s.k);
          b.font = g.font;
          b.textAlign = "left";
          b.textBaseline = "middle";
          b.strokeStyle = "rgba(255,255,255,.9)";
          b.lineWidth = Math.max(2.2, s.H * 0.007);
        }, lerp(-len * 0.55, s.W * 0.25, big ** 0.9), tall);
        g.drawImage(s.row, 0, s.H * 0.4, s.W, tall * 2);
        g.globalAlpha = 1;
      }
    },
  };

  /* 8. Коробка: падает, крышка отлетает, из света поднимается логотип, буквы выпрыгивают следом. */
  const box = {
    sharp: 0.84,
    init(s) {
      s.paper = Array.from({ length: 70 }, (_, i) => ({ a: -Math.PI / 2 + (rnd(i) - 0.5) * 2.3, v: 0.4 + rnd(i + 90) * 1.05, r: rnd(i + 180) * 6, c: s.pal[i % 3], z: 0.5 + rnd(i + 270), k: i % 3 }));
      s.beam = beam(mix(s.pal[1], [255, 255, 255], 0.2), 0.4);
    },
    draw(g, s, t, time) {
      fill(g, s);
      const U = s.R * 1.0;
      const gone = inout(part(t, 0.7, 0.95));
      const fall = part(t, 0, 0.2);
      const hop = fall < 1 ? (1 - fall ** 2) * -s.H * 0.9 : -Math.abs(Math.sin(part(t, 0.2, 0.32) * Math.PI)) * U * 0.22;
      const by = s.H * 0.66 + hop + gone * s.H * 0.75;
      const squash = 1 - 0.14 * Math.sin(part(t, 0.19, 0.27) * Math.PI);
      const yaw = 0.55, pitch = 0.42;
      const P = (x, y, z, dy = 0, roll = 0) => {
        if (roll) [x, y] = [x * Math.cos(roll) - y * Math.sin(roll), x * Math.sin(roll) + y * Math.cos(roll)];
        const X = x * Math.cos(yaw) + z * Math.sin(yaw), Z = -x * Math.sin(yaw) + z * Math.cos(yaw);
        const Y = y * Math.cos(pitch) - Z * Math.sin(pitch), D = y * Math.sin(pitch) + Z * Math.cos(pitch);
        const k = 7 / (7 - D);
        return [s.cx + X * U * k, by - Y * U * k * squash + dy];
      };
      /** Грань: свет плавно меняется от первого угла к третьему; `edge` — светлый срез картона. */
      const face = (pts, c, edge = 0) => {
        const q = g.createLinearGradient(pts[0][0], pts[0][1], pts[2][0], pts[2][1]);
        q.addColorStop(0, rgb(mix(c, [0, 0, 0], 0.14)));
        q.addColorStop(1, rgb(mix(c, [255, 255, 255], 0.13)));
        g.fillStyle = g.strokeStyle = q;
        g.lineWidth = 0.8;
        g.lineJoin = "round";
        g.beginPath();
        pts.forEach((p) => g.lineTo(p[0], p[1]));
        g.closePath();
        g.fill();
        g.stroke();
        if (!edge) return;
        g.strokeStyle = rgb(mix(c, [255, 255, 255], 0.5), edge);
        g.lineWidth = Math.max(1.4, U * 0.016);
        g.beginPath();
        g.moveTo(...pts[2]);
        g.lineTo(...pts[3]);
        g.stroke();
      };
      const hw = 1.35, hd = 0.85, ht = 0.95;
      const base = s.pal[0], dim = (c, k) => mix(c, [0, 0, 0], k);
      if (gone < 1) {
        const [sx, sy] = P(0, 0, 0);
        const near = 0.5 + 0.5 * fall;
        blot(g, sx, sy - hop + U * 0.14, U * 2.5 * near, U * 0.8, 0.3 * (0.3 + 0.7 * fall));
        blot(g, sx, sy - hop + U * 0.12, U * 1.75 * near, U * 0.5, 0.36 * fall);
        // Внутри: дальние стенки и дно.
        face([P(-hw, 0, -hd), P(hw, 0, -hd), P(hw, ht, -hd), P(-hw, ht, -hd)], dim(base, 0.5), 0.5);
        face([P(hw, 0, hd), P(hw, 0, -hd), P(hw, ht, -hd), P(hw, ht, hd)], dim(base, 0.6), 0.5);
      }
      const open = part(t, 0.3, 0.6);
      if (open > 0) {
        const glow = out(part(t, 0.3, 0.45)) * (1 - part(t, 0.66, 0.84));
        const top = by - U * 0.8;
        g.save();
        g.globalAlpha = glow;
        // Луч выходит из коробки, а не начинается над ней.
        g.translate(s.cx, top + U * 0.5);
        g.scale(1, -1);
        g.drawImage(s.beam, -U * 3.4, 0, U * 6.8, s.H * 0.8);
        g.restore();
        const rise = part(t, 0.34, 0.8);
        const ly = lerp(by - U * 0.3, s.cy, back(rise));
        const f = part(t, 0.32, 1);
        for (const p of s.paper) {
          const d = p.v * out(f) * s.H * 0.72;
          const x = s.cx + Math.cos(p.a) * d * 1.25, y = by - U + Math.sin(p.a) * d + f * f * s.H * 0.5;
          g.save();
          g.globalAlpha = (1 - part(f, 0.7, 1)) * part(f, 0, 0.06);
          g.translate(x, y);
          g.rotate(p.r + f * 7 * p.v);
          // Конфетти: кружки, лепестки и завитки ленты; оборот темнее лица.
          const flip = Math.cos(p.r + f * 11), z = s.R * 0.075 * p.z;
          g.scale(flip, 1);
          g.fillStyle = g.strokeStyle = rgb(flip > 0 ? mix(p.c, [255, 255, 255], 0.12) : mix(p.c, [0, 0, 0], 0.22));
          g.beginPath();
          if (p.k === 0) g.arc(0, 0, z * 0.7, 0, TAU);
          else if (p.k === 1) g.ellipse(0, 0, z * 1.25, z * 0.5, 0, 0, TAU);
          else {
            g.lineWidth = z * 0.42;
            g.lineCap = "round";
            g.moveTo(-z * 1.6, 0);
            g.bezierCurveTo(-z * 0.8, -z * 1.6, 0, z * 1.6, z * 0.8, 0);
            g.quadraticCurveTo(z * 1.2, -z * 0.8, z * 1.7, -z * 0.1);
          }
          if (p.k === 2) g.stroke();
          else g.fill();
          g.restore();
        }
        disc(g, s, s.cx, ly, s.R * lerp(0.55, 1, out(rise)));
      }
      if (gone < 1) {
        face([P(-hw, 0, hd), P(hw, 0, hd), P(hw, ht, hd), P(-hw, ht, hd)], base, 0.7);
        // Лента с бантом: на крышке и на передней стенке.
        const tie = s.pal[2], tw = 0.17;
        face([P(-tw, 0, hd), P(tw, 0, hd), P(tw, ht, hd), P(-tw, ht, hd)], tie);
        face([P(-hw, 0, -hd), P(-hw, 0, hd), P(-hw, ht, hd), P(-hw, ht, -hd)], dim(base, 0.3), 0.6);
        face([P(-hw, 0, -tw), P(-hw, 0, tw), P(-hw, ht, tw), P(-hw, ht, -tw)], dim(tie, 0.26));
        // Крышка другого цвета: подскакивает и улетает.
        const up = part(t, 0.28, 0.66);
        if (up < 1) {
          const dy = -out(up) * s.H * 1.1, roll = up * -1.5;
          const L = (x, y, z) => {
            const p = P(x, y - ht, z, 0, roll), o = P(0, ht, 0), zero = P(0, 0, 0);
            return [p[0] + o[0] - zero[0] + up * s.W * 0.22, p[1] + o[1] - zero[1] + dy];
          };
          const a = hw + 0.08, b = hd + 0.08, y0 = ht - 0.28, y1 = ht + 0.05, c = s.pal[1];
          face([L(-a, y0, b), L(a, y0, b), L(a, y1, b), L(-a, y1, b)], dim(c, 0.12));
          face([L(-a, y0, -b), L(-a, y0, b), L(-a, y1, b), L(-a, y1, -b)], dim(c, 0.3));
          face([L(-a, y0, -tw), L(-a, y0, tw), L(-a, y1, tw), L(-a, y1, -tw)], dim(tie, 0.26));
          face([L(-a, y1, b), L(a, y1, b), L(a, y1, -b), L(-a, y1, -b)], mix(c, [255, 255, 255], 0.16));
          face([L(-tw, y0, b), L(tw, y0, b), L(tw, y1, b), L(-tw, y1, b)], dim(tie, 0.1));
          face([L(-tw, y1, b), L(tw, y1, b), L(tw, y1, -b), L(-tw, y1, -b)], tie);
          face([L(-a, y1, tw), L(a, y1, tw), L(a, y1, -tw), L(-a, y1, -tw)], mix(tie, [255, 255, 255], 0.08));
          const o = L(0, y1, 0);
          g.save();
          g.translate(o[0], o[1]);
          g.rotate(-roll * 0.9);
          for (const m of [-1, 1]) {
            const q = g.createLinearGradient(0, 0, m * U * 0.62, -U * 0.3);
            q.addColorStop(0, rgb(dim(tie, 0.38)));
            q.addColorStop(0.5, rgb(tie));
            q.addColorStop(1, rgb(mix(tie, [255, 255, 255], 0.38)));
            g.fillStyle = q;
            g.beginPath();
            g.moveTo(0, 0);
            g.bezierCurveTo(m * U * 0.2, -U * 0.5, m * U * 0.75, -U * 0.55, m * U * 0.62, -U * 0.16);
            g.bezierCurveTo(m * U * 0.56, U * 0.06, m * U * 0.2, U * 0.06, 0, 0);
            g.fill();
            g.fillStyle = rgb(dim(tie, 0.45), 0.55);
            g.beginPath();
            g.moveTo(m * U * 0.08, -U * 0.05);
            g.bezierCurveTo(m * U * 0.26, -U * 0.32, m * U * 0.56, -U * 0.36, m * U * 0.5, -U * 0.17);
            g.bezierCurveTo(m * U * 0.44, -U * 0.04, m * U * 0.2, -U * 0.02, m * U * 0.08, -U * 0.05);
            g.fill();
          }
          const knot = g.createRadialGradient(-U * 0.03, -U * 0.1, 0, 0, -U * 0.05, U * 0.13);
          knot.addColorStop(0, rgb(mix(tie, [255, 255, 255], 0.35)));
          knot.addColorStop(1, rgb(dim(tie, 0.2)));
          g.fillStyle = knot;
          g.beginPath();
          g.ellipse(0, -U * 0.05, U * 0.12, U * 0.1, 0, 0, TAU);
          g.fill();
          g.restore();
        }
      }
      name(g, s, t > 0.99, (l) => {
        const k = part(t, 0.56 + l.k * 0.18, 0.8 + l.k * 0.18);
        return { x: (s.cx - l.x) * (1 - out(k)), y: (1 - k) * s.H * 0.1 - Math.sin(k * Math.PI) * s.H * 0.16, r: (1 - out(k)) * (l.i % 2 ? 2.4 : -2.4), a: part(k, 0, 0.2), sx: 0.4 + 0.6 * out(k), sy: 0.4 + 0.6 * out(k), c: mix(mix(s.pal[1], [255, 255, 255], 0.5), s.ink, part(k, 0.6, 0.95)) };
      });
    },
  };

  /* 9. Пульсация: удар сердца — и по всему окну волной поднимается поле точек в цветах логотипа. */
  const pulse = {
    sharp: 0.22,
    init(s) {
      const step = Math.max(9, Math.sqrt((s.W * s.H) / 2300));
      s.dots = [];
      for (let y = step / 2, j = 0; y < s.H; y += step * 0.87, j++)
        for (let x = (j % 2 ? 0 : step / 2) + step / 4; x < s.W; x += step) {
          const dx = x - s.cx, dy = y - s.cy;
          s.dots.push({ x, y, d: Math.hypot(dx, dy), a: Math.atan2(dy, dx) });
        }
      s.step = step;
    },
    draw(g, s, t, time, idle, D) {
      fill(g, s);
      // Первый удар сразу, второй — на 40 %; при ожидании — каждые 1,1 с. Удар двойной: «тук-тук».
      const beats = [0.02, 0.4].map((b) => (t - b) * D);
      if (t > 1) beats.push((time - D) % 1.1);
      const far = Math.hypot(s.W, s.H) * 0.62;
      const waves = beats.flatMap((b) => [b, b - 0.17]).filter((b) => b > 0 && b < 1.4).map((b, i) => ({ r: far * (1 - (1 - b / 1.4) ** 1.8) * 1.05, p: (1 - b / 1.4) * (i % 2 ? 0.65 : 1), i }));
      const w = s.step * 3.2;
      const appear = part(t, 0, 0.12);
      for (const p of s.dots) {
        let up = 0, c = 0;
        for (const q of waves) {
          const k = Math.exp(-(((p.d - q.r) / w) ** 2)) * q.p;
          if (k > up) c = q.i;
          up += k;
        }
        const calm = p.d < s.R * 1.12;
        if (calm && t > 0.2) continue;
        const r = s.step * (0.07 + 0.42 * Math.min(1, up));
        const m = p.d + up * s.step * 1.5;
        g.fillStyle = up > 0.05 ? rgb(s.pal[(c + (((p.a + 7) * 1.6) | 0)) % 3], Math.min(1, 0.12 + up * 1.3)) : rgb(s.ink, 0.13 * appear);
        g.beginPath();
        g.arc(s.cx + Math.cos(p.a) * m, s.cy + Math.sin(p.a) * m, r, 0, TAU);
        g.fill();
      }
      const kick = (b) => (b > 0 && b < 0.5 ? Math.exp(-b * 9) * Math.sin(Math.min(1, b / 0.07) * Math.PI * 0.5) : 0);
      const beat = beats.reduce((n, b) => n + kick(b) * 0.24 + kick(b - 0.17) * 0.16, 0);
      const R = s.R * (back(part(t, 0, 0.22)) + beat);
      const halo = g.createRadialGradient(s.cx, s.cy, R * 0.9, s.cx, s.cy, R * 1.7);
      halo.addColorStop(0, rgb(s.pal[0], Math.min(0.75, beat * 3.2)));
      halo.addColorStop(1, rgb(s.pal[0], 0));
      g.fillStyle = halo;
      g.fillRect(s.cx - R * 1.8, s.cy - R * 1.8, R * 3.6, R * 3.6);
      disc(g, s, s.cx, s.cy, R);
      name(g, s, false, (l) => {
        const k = part(t, 0.2 + Math.abs(l.k - 0.5) * 0.5, 0.5 + Math.abs(l.k - 0.5) * 0.5);
        const z = back(k) * (1 + beat * 0.35);
        return { x: (l.x - s.cx) * beat * 0.35, sx: z, sy: z, a: part(k, 0, 0.3) };
      });
      s.pose = { x: 0, y: 0, w: R / s.R, h: R / s.R, name: 1 + beat * 0.35 };
    },
  };

  /* 10. Медаль: тяжёлый объёмный диск влетает, вращается в луче света, по ребру бегут блики. */
  const medal = {
    sharp: 0.92,
    init(s) {
      s.beam = beam(mix(s.pal[0], [255, 255, 255], 0.1), 0.2);
    },
    draw(g, s, t, time, idle) {
      fill(g, s);
      const c = s.pal[0];
      const on = out(part(t, 0, 0.4));
      const rest = part(t, 0.86, 1);
      // Луч сверху и пятно на полу.
      const sway = Math.sin(t * 5) * s.W * 0.06 * (1 - rest);
      g.save();
      g.globalAlpha = 0.62 * on * (1 - rest * 0.55);
      g.transform(1, 0, (-sway * 2) / s.H, 1, s.cx + sway * 2, 0);
      g.drawImage(s.beam, -s.R * 4 * on, 0, s.R * 8 * on, s.H);
      g.restore();
      const e = out(part(t, 0, 0.92));
      const a = (1 - e) * TAU * 2.5 + idle * Math.sin(time * 1.6) * 0.28;
      const y = s.cy + (1 - back(part(t, 0, 0.5))) * s.H * 0.9;
      const cos = Math.cos(a), sin = Math.sin(a);
      const th = s.R * 0.26;
      const R = s.R;
      const w = Math.max(0.012, Math.abs(cos));
      const dir = cos >= 0 ? 1 : -1;
      const steps = Math.max(2, Math.ceil(Math.abs(sin) * th * s.k * 1.3));
      const rim = mix(s.pal[1], [255, 255, 255], 0.15);
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        // Металл: светлая полоса посередине ребра, у краёв темнее; сверху свет, снизу тень.
        const m = mix(mix(rim, [0, 0, 0], 0.45), rim, Math.sin(k * Math.PI));
        const l = g.createLinearGradient(0, y - R, 0, y + R);
        l.addColorStop(0, rgb(mix(m, [255, 255, 255], 0.45)));
        l.addColorStop(0.35, rgb(m));
        l.addColorStop(0.55, rgb(mix(m, [255, 255, 255], 0.2)));
        l.addColorStop(1, rgb(mix(m, [0, 0, 0], 0.4)));
        g.fillStyle = l;
        g.beginPath();
        g.ellipse(s.cx + sin * dir * th * (k - 0.5) * -1, y, R * w, R, 0, 0, TAU);
        g.fill();
      }
      // Насечка на ребре.
      if (Math.abs(sin) > 0.08) {
        g.strokeStyle = "rgba(0,0,0,.16)";
        g.lineWidth = 0.8;
        g.beginPath();
        for (let i = 0; i < 110; i++) {
          const b = (i / 110) * TAU;
          const ex = Math.cos(b) * R * w;
          if (ex * sin * dir > 0) continue;
          g.moveTo(s.cx + ex + sin * dir * th * 0.5, y + Math.sin(b) * R);
          g.lineTo(s.cx + ex - sin * dir * th * 0.5, y + Math.sin(b) * R);
        }
        g.stroke();
      }
      const fx = s.cx - sin * dir * th * 0.5;
      s.pose = { x: fx - s.cx, y: y - s.cy, w, h: 1, name: 1 };
      g.save();
      g.translate(fx, y);
      g.scale(w, 1);
      g.drawImage(s.logo, -R, -R, R * 2, R * 2);
      g.beginPath();
      g.arc(0, 0, R, 0, TAU);
      g.clip();
      const sh = (((a / Math.PI) % 1) + 1) % 1;
      const l = g.createLinearGradient(-R + (sh - 0.5) * 5 * R, -R, R + (sh - 0.5) * 5 * R, R);
      l.addColorStop(0.3, "rgba(255,255,255,0)");
      l.addColorStop(0.5, `rgba(255,255,255,${0.8 * clamp(Math.abs(sin) * 3)})`);
      l.addColorStop(0.7, "rgba(255,255,255,0)");
      g.fillStyle = l;
      g.fillRect(-R, -R, R * 2, R * 2);
      g.fillStyle = `rgba(0,0,0,${0.35 * (1 - w)})`;
      g.fillRect(-R, -R, R * 2, R * 2);
      // Кромка лица; когда медаль встала, остаётся чистый логотип.
      if (rest < 1) {
        const m = g.createLinearGradient(-R * 0.6, -R, R * 0.6, R);
        m.addColorStop(0, rgb(mix(rim, [255, 255, 255], 0.75), 1 - rest));
        m.addColorStop(0.5, rgb(mix(rim, [0, 0, 0], 0.25), 1 - rest));
        m.addColorStop(1, rgb(mix(rim, [255, 255, 255], 0.35), 1 - rest));
        g.strokeStyle = m;
        g.lineWidth = R * 0.07;
        g.beginPath();
        g.arc(0, 0, R * 0.985, 0, TAU);
        g.stroke();
      }
      g.restore();
      name(g, s, t > 0.99, (p) => {
        const k = part(t, 0.42 + p.k * 0.26, 0.7 + p.k * 0.26);
        const an = (1 - out(k)) * Math.PI * 1.5;
        return { sx: Math.cos(an), a: part(k, 0, 0.25), c: mix(s.pal[1], s.ink, out(k)) };
      });
    },
  };

  /* Росчерк: перо одним движением обводит логотип, логотип открывается вслед за ним, затем черта ведёт название. */
  const stroke = {
    sharp: 0.72,
    init(s) {
      // Путь пера: издалека слева, петля вокруг логотипа, уход вправо под название.
      const R = s.R * 1.13, p = [];
      const A = [-s.W * 0.06, s.H * 0.86], a0 = Math.PI * 0.78, turn = TAU * 1.2;
      const at = (a, r) => [s.cx + Math.cos(a) * r, s.cy + Math.sin(a) * r];
      const B = at(a0, R), tan = [-Math.sin(a0), Math.cos(a0)];
      const bez = (q, n) => {
        for (let i = 0; i < n; i++) {
          const u = i / n, v = 1 - u;
          p.push([0, 1].map((k) => v ** 3 * q[0][k] + 3 * v * v * u * q[1][k] + 3 * v * u * u * q[2][k] + u ** 3 * q[3][k]));
        }
      };
      bez([A, [s.W * 0.16, s.H * 0.98], [B[0] - tan[0] * s.R * 1.5, B[1] - tan[1] * s.R * 1.5], B], 90);
      s.from = p.length;
      for (let i = 0; i < 260; i++) p.push(at(a0 + (i / 260) * turn, R));
      s.to = p.length;
      const a1 = a0 + turn, C = at(a1, R), t1 = [-Math.sin(a1), Math.cos(a1)];
      const y = s.ny + s.px * 0.62;
      bez([C, [C[0] + t1[0] * s.R * 1.2, C[1] + t1[1] * s.R * 1.2], [s.W * 0.86, s.H * 0.2], [s.W * 1.05, s.H * 0.02]], 110);
      s.a0 = a0;
      s.turn = turn;
      s.under = y;
      // Толщина — как у пера с нажимом: нормаль и ширина в каждой точке.
      s.pen = p.map((q, i) => {
        const b = p[Math.min(p.length - 1, i + 1)], c = p[Math.max(0, i - 1)];
        const dx = b[0] - c[0], dy = b[1] - c[1], l = Math.hypot(dx, dy) || 1;
        return [q[0], q[1], -dy / l, dx / l, s.R * (0.02 + 0.044 * (0.5 + 0.5 * Math.sin(Math.atan2(dy, dx) + 0.7)) ** 1.6)];
      });
      const raw = s.pen.map((q) => [...q]);
      s.pen.forEach((q, i) => {
        for (const k of [0, 1, 2, 3, 4]) {
          let sum = 0, m = 0;
          const near = Math.min(12, i, raw.length - 1 - i);
          for (let j = i - near; j <= i + near; j++, m++) sum += raw[j][k];
          q[k] = sum / m;
        }
      });
      s.gold = lum(s.pal[1]) > 0.35 ? s.pal[1] : mix(s.pal[1], [255, 255, 255], 0.3);
    },
    line(g, s, a, b, c, grow = 1) {
      a = Math.max(0, a | 0);
      b = Math.min(s.pen.length - 1, b | 0);
      if (b - a < 2) return;
      const w = (i) => s.pen[i][4] * grow * Math.sin(Math.min(1, (i - a) / 40, (b - i) / 34) * 1.5708);
      g.beginPath();
      for (let i = a; i <= b; i++) g.lineTo(s.pen[i][0] + s.pen[i][2] * w(i), s.pen[i][1] + s.pen[i][3] * w(i));
      for (let i = b; i >= a; i--) g.lineTo(s.pen[i][0] - s.pen[i][2] * w(i), s.pen[i][1] - s.pen[i][3] * w(i));
      g.closePath();
      g.fillStyle = rgb(c);
      g.fill();
    },
    draw(g, s, t) {
      fill(g, s);
      const n = s.pen.length;
      const ease = (x) => lerp(x, inout(x), 0.55);
      const head = ease(part(t, 0, 0.74)) * (n + 40), tail = ease(part(t, 0.3, 0.96)) * (n + 40);
      // Логотип открывается сектором вслед за пером.
      const open = clamp((head - s.from) / ((s.to - s.from) / 1.2));
      if (open > 0) {
        g.save();
        if (open < 1) {
          g.beginPath();
          g.arc(s.cx, s.cy, s.R * out(open), 0, TAU);
          g.clip();
        }
        disc(g, s, s.cx, s.cy, s.R * lerp(1.25, 1, out(open)), part(open, 0, 0.2));
        g.restore();
      }
      this.line(g, s, tail - 14, head - 26, s.pal[0], 0.55);
      this.line(g, s, tail, head, s.gold);
      // Искры слетают с пера и гаснут.
      for (let i = 0; i < 26; i++) {
        const at = ((i + 0.5) / 26) * n * 0.96, age = (inout(part(t, 0, 0.92)) * (n + 200) - at) / 170;
        if (age <= 0 || age >= 1) continue;
        const p = s.pen[at | 0], side = rnd(i) > 0.5 ? 1 : -1, d = s.R * (0.1 + rnd(i + 40) * 0.34) * out(age);
        const x = p[0] + p[2] * d * side, y = p[1] + p[3] * d * side + age * age * s.R * 0.16;
        const z = s.R * (0.05 + rnd(i + 9) * 0.09) * Math.sin(Math.PI * age);
        g.fillStyle = rgb(i % 3 ? s.gold : s.pal[0]);
        g.beginPath();
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * TAU, r = k % 2 ? z * 0.26 : z;
          g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
        }
        g.fill();
      }
      name(g, s, t > 0.985, (l) => {
        const k = out(part(t, 0.5 + l.k * 0.26, 0.72 + l.k * 0.26));
        return { y: (1 - k) * s.px * 0.5, a: k, c: mix(s.gold, s.ink, part(k, 0.45, 1)) };
      });
      shine(g, s, part(t, 0.8, 1.05));
    },
  };

  /** Светлый на тёмном: цвет логотипа, поднятый до яркости огня. */
  const lit = (c) => {
    // Сначала насыщеннее, потом ярче: у огня видно цвет, а не белизну.
    const m = (c[0] + c[1] + c[2]) / 3, q = c.map((v) => Math.max(0, m + (v - m) * 1.7)), k = 255 / Math.max(...q, 1);
    return mix(q.map((v) => v * k), [255, 255, 255], 0.08);
  };
  const star4 = (g, x, y, z, a = 0) => {
    g.moveTo(x + Math.cos(a) * z, y + Math.sin(a) * z);
    for (let k = 1; k < 8; k++) {
      const r = k % 2 ? z * 0.12 : z, b = a + (k / 8) * TAU;
      g.lineTo(x + Math.cos(b) * r, y + Math.sin(b) * r);
    }
    g.closePath();
  };

  /* Фейерверк: вечернее небо, залпы цветов логотипа, в последнем зажигается логотип; небо светлеет. */
  const firework = {
    sharp: 0.86,
    init(s) {
      const gold = [255, 208, 128], w = [255, 250, 238], [a, b, c] = s.pal.map(lit);
      const W = s.W, H = s.H, U = Math.min(W * 0.62, H);
      // x, y, секунда разрыва, размер, искр, цвет, цвет сердцевины, вид
      s.shells = [
        [W * 0.24, H * 0.36, 0.34, U * 0.34, 170, a, w, "ball"],
        [W * 0.77, H * 0.3, 0.56, U * 0.36, 180, gold, w, "willow"],
        [W * 0.6, H * 0.6, 0.78, U * 0.22, 90, c, gold, "ring"],
        [W * 0.12, H * 0.62, 0.92, U * 0.27, 130, b, w, "ball"],
        [W * 0.89, H * 0.62, 1.06, U * 0.3, 150, c, w, "ball"],
        [s.cx, s.cy, 1.28, U * 0.62, 380, gold, w, "willow"],
        [s.cx, s.cy, 1.3, U * 0.4, 200, a, w, "ball"],
        [W * 0.3, H * 0.2, 1.56, U * 0.24, 130, b, w, "ring"],
        [W * 0.72, H * 0.2, 1.7, U * 0.26, 140, a, gold, "ball"],
      ].map(([x, y, at, size, few, c1, c2, kind], q) => {
        const sparks = [], n = Math.round(few * 1.6);
        for (let i = 0; i < n; i++) {
          // Точки по шару, а не по кругу: у залпа видна глубина.
          const z = 1 - (2 * (i + 0.5)) / n, f = i * 2.39996 + q, r = Math.sqrt(1 - z * z);
          const v = kind === "ring" ? 0.96 + rnd(i) * 0.06 : 0.82 + rnd(i + q * 99) * 0.24;
          const flat = kind === "ring" ? [Math.cos((i / n) * TAU) * 1, Math.sin((i / n) * TAU) * 0.42 + Math.cos((i / n) * TAU) * 0.25] : [Math.cos(f) * r, Math.sin(f) * r];
          sparks.push([flat[0] * v, flat[1] * v, rnd(i * 3 + q), rnd(i * 7 + q)]);
        }
        return { x, y, at, size, c1, c2, kind, sparks, life: kind === "willow" ? 1.65 : 1.15 };
      });
      s.stars = Array.from({ length: 150 }, (_, i) => [rnd(i) * W, rnd(i + 500) ** 1.3 * H * 0.95, 0.4 + rnd(i + 900) ** 3 * 1.1, rnd(i + 77) * TAU]);
      s.dark = mix(mix(s.pal[0], [18, 18, 40], 0.72), [0, 0, 0], 0.45);
      s.sky = canvas(W / 6, H / 6);
      const S = 128;
      s.glow = [a, gold].map((c1) => {
        const q = canvas(S, S), g = q.getContext("2d"), l = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
        l.addColorStop(0, rgb(mix(c1, w, 0.6), 0.9));
        l.addColorStop(0.18, rgb(c1, 0.42));
        l.addColorStop(0.5, rgb(c1, 0.1));
        l.addColorStop(1, rgb(c1, 0));
        g.fillStyle = l;
        g.fillRect(0, 0, S, S);
        return q;
      });
    },
    draw(g, s, t, time, idle, D) {
      const day = inout(part(t, 0.74, 0.96)), night = out(part(t, 0, 0.07)) * (1 - day);
      const sec = t * D;
      fill(g, s);
      if (night > 0) {
        // Небо и зарево — на мелком холсте: они размыты сами по себе, а рисовать их крупно в десять раз дольше.
        const m = s.sky.getContext("2d"), sky = m.createLinearGradient(0, 0, 0, s.sky.height);
        sky.addColorStop(0, rgb(mix(s.dark, [0, 0, 0], 0.35)));
        sky.addColorStop(1, rgb(mix(s.dark, s.pal[0], 0.32)));
        m.setTransform(1, 0, 0, 1, 0, 0);
        m.globalCompositeOperation = "source-over";
        m.globalAlpha = 1;
        m.fillStyle = sky;
        m.fillRect(0, 0, s.sky.width, s.sky.height);
        m.setTransform(s.sky.width / s.W, 0, 0, s.sky.height / s.H, 0, 0);
        m.globalCompositeOperation = "lighter";
        for (const q of s.shells) {
          const a = sec - q.at;
          if (a <= 0 || a > q.life) continue;
          const flash = Math.exp(-a * 7), z = q.size * (1.5 + flash);
          m.globalAlpha = 0.22 * (1 - a / q.life) ** 0.8 + 0.78 * flash;
          m.drawImage(s.glow[q.kind === "willow" ? 1 : 0], q.x - z, q.y - z, z * 2, z * 2);
        }
        g.globalAlpha = night;
        g.imageSmoothingQuality = "low";
        g.drawImage(s.sky, 0, 0, s.W, s.H);
        g.imageSmoothingQuality = "high";
        g.fillStyle = "#fff";
        for (const [x, y, r, p] of s.stars) {
          g.globalAlpha = night * (0.35 + 0.35 * Math.sin(p + sec * 4));
          g.beginPath();
          g.arc(x, y, r * 0.6, 0, TAU);
          g.fill();
        }
        g.globalCompositeOperation = "lighter";
        const thin = Math.max(0.75, s.H / 900);
        s.shells.forEach((q, n) => {
          // Ракета поднимается к месту разрыва.
          const up = (sec - q.at + 0.34) / 0.34;
          if (up > 0 && up < 1 && n !== 6) {
            const y = (k) => lerp(s.H * 1.02, q.y, out(clamp(k))), x = (k) => q.x + Math.sin(clamp(k) * 5 + n) * s.W * 0.004;
            for (const [len, w, a] of [[0.3, 1, 0.35], [0.12, 1.8, 0.9]]) {
              g.globalAlpha = night * a;
              g.strokeStyle = rgb([255, 220, 160]);
              g.lineWidth = thin * w;
              g.beginPath();
              g.moveTo(x(up - len), y(up - len));
              g.lineTo(x(up - len / 2), y(up - len / 2));
              g.lineTo(x(up), y(up));
              g.stroke();
            }
          }
          const a = sec - q.at;
          if (a <= 0 || a > q.life) return;
          const k = a / q.life, fade = (1 - k) ** 0.8;
          const drag = q.kind === "willow" ? 2.6 : 3.6, g1 = q.size * (q.kind === "willow" ? 0.34 : 0.2);
          const go = (b) => (1 - Math.exp(-drag * Math.max(0, b))) * q.size;
          const at = (p, b) => [q.x + p[0] * go(b), q.y + p[1] * go(b) + g1 * b * b];
          const step = s.slow ? 3 : 1;
          const tail = q.kind === "willow" ? 0.4 : 0.2;
          // Хвосты: длинный тусклый, короткий яркий, каждый слой одной линией — это быстро и тонко.
          const hot = mix(q.c1, q.c2, 0.5 * (1 - k) ** 3);
          const coats = s.slow ? [[1, 0.8, 0.36, q.c1, 2], [0.24, 1.4, 0.95, hot, 1]] : [[1, 0.55, 0.2, q.c1, 7], [0.78, 0.75, 0.2, q.c1, 6], [0.56, 0.95, 0.24, q.c1, 5], [0.36, 1.15, 0.34, hot, 4], [0.2, 1.35, 0.5, hot, 3], [0.09, 1.5, 0.7, hot, 2]];
          for (const [part1, w, al, c, bends] of coats) {
            const len = tail * part1;
            g.globalAlpha = night * al * fade;
            g.strokeStyle = rgb(c);
            g.lineWidth = thin * w;
            g.lineCap = "round";
            g.beginPath();
            for (let i = 0; i < q.sparks.length; i += step) {
              const p = q.sparks[i];
              if (k > 0.45 + p[2] * 0.55) continue;
              g.moveTo(...at(p, a - len));
              for (let j = 1; j <= bends; j++) g.lineTo(...at(p, a - len * (1 - j / bends)));
              // Небольшими пучками: одна линия из сотен пересечений рисуется в десятки раз дольше.
              if (i % 24 >= 24 - step) {
                g.stroke();
                g.beginPath();
              }
            }
            g.stroke();
          }
          // Мерцающие головки и треск в конце.
          g.globalAlpha = night * Math.min(1, fade * 1.3);
          g.fillStyle = rgb(mix(q.c1, [255, 255, 255], 0.55));
          g.beginPath();
          for (let i = 0; i < q.sparks.length; i += step) {
            const p = q.sparks[i];
            if (k > 0.5 + p[2] * 0.5) continue;
            const blink = Math.sin(a * 46 * (0.6 + p[3]) + p[3] * 40);
            if (k > 0.3 && blink < 0) continue;
            const [x, y] = at(p, a), r = thin * (0.9 + p[3] * 0.9) * (k > 0.3 ? 1 + blink : 1);
            if (k > 0.4 && p[3] > 0.55) star4(g, x, y, r * 4.2, p[2]);
            else {
              g.moveTo(x + r * 0.62, y);
              g.arc(x, y, r * 0.62, 0, TAU);
            }
            if (i % 24 >= 24 - step) {
              g.fill();
              g.beginPath();
            }
          }
          g.fill();
        });
        g.globalCompositeOperation = "source-over";
        g.globalAlpha = 1;
      }
      const on = part(t, 1.28 / D, 1.28 / D + 0.16);
      if (on > 0) disc(g, s, s.cx, s.cy, on < 1 ? s.R * Math.max(0, back(on)) : s.R, part(on, 0, 0.2));
      name(g, s, t > 0.985, (l) => {
        const k = out(part(t, 0.52 + Math.abs(l.k - 0.5) * 0.24, 0.72 + Math.abs(l.k - 0.5) * 0.24));
        return { y: (1 - k) * s.px * 0.5, a: k, c: mix(s.ink, [255, 236, 200], night) };
      });
      shine(g, s, part(t, 0.88, 1.06));
    },
  };

  /* Кружево: от логотипа расходится тонкий узор, ряд за рядом, и остаётся ажурной каймой. */
  const lace = {
    sharp: 0.3,
    init(s) {
      const R = s.R, P = 24, main = lum(s.pal[0]) > 0.72 ? mix(s.pal[0], s.ink, 0.4) : s.pal[0];
      const gold = lum(s.pal[1]) > 0.75 ? mix(s.pal[1], s.ink, 0.25) : s.pal[1], third = lum(s.pal[2]) > 0.72 ? mix(s.pal[2], s.ink, 0.22) : s.pal[2];
      const rows = [];
      const row = (from, c, w, dense, f) => rows.push({ from, c, w, dense, f });
      // f(u) — радиус и угол (в долях лепестка) для u от 0 до 1 внутри одного лепестка.
      const T = TAU / P, wave = Math.sin, PI = Math.PI;
      row(0.0, gold, 1.5, 8, (u) => [1.06, u]);
      for (const h of [0, 0.5]) row(0.02, main, 1, 40, (u) => [1.14 + 0.055 * Math.cos(u * TAU * 3 + h * TAU), u + 0.05 * wave(u * TAU * 3 + h * TAU)]);
      row(0.05, gold, 1.2, 8, (u) => [1.22, u]);
      for (let k = 0; k < 4; k++) row(0.1 + k * 0.012, k ? main : gold, k ? 0.8 : 1.3, 26, (u) => [1.24 + (0.27 - k * 0.055) * wave(u * PI) ** 0.75, 0.5 + (u - 0.5) * (1 - k * 0.16)]);
      for (const h of [-1, 1]) row(0.16, main, 0.8, 22, (u) => [1.24 + u * 0.24, 0.5 + h * 0.5 * wave(u * PI * 1.5) * (1 - u)]);
      for (let k = 0; k < 6; k++) row(0.22 + k * 0.01, k % 3 ? main : gold, 0.75, 30, (u) => [1.78 + 0.2 * wave(u * TAU + (k / 6) * TAU) + 0.03 * wave(u * TAU * 3), u]);
      row(0.3, gold, 1.3, 14, (u) => [2.02, u]);
      for (let k = 0; k < 6; k++) row(0.32 + k * 0.012, k ? third : main, k ? 0.8 : 1.3, 34, (u) => [2.05 + (0.62 - k * 0.1) * wave(u * PI) ** 0.62, 0.5 + (u - 0.5) * (1 - k * 0.15)]);
      for (let k = 0; k < 5; k++) for (const h of [-1, 1]) row(0.38 + k * 0.01, third, 0.7, 12, (u) => [2.05 + 0.1 * k + u * 0.16, 0.5 + h * u * 0.3 * (1 - k * 0.15)]);
      for (let k = 0; k < 8; k++) row(0.42 + k * 0.01, k % 4 ? main : gold, 0.75, 40, (u) => [3.05 + 0.33 * wave(u * TAU + (k / 8) * TAU) + 0.05 * wave(u * TAU * 4 + k), u]);
      for (let k = 0; k < 7; k++) row(0.5 + k * 0.012, k ? main : gold, k ? 0.8 : 1.4, 44, (u) => [3.45 + (1.05 - k * 0.14) * wave(u * PI) ** 0.55, 0.5 + (u - 0.5) * (1 - k * 0.13)]);
      for (let k = 0; k < 8; k++) row(0.56 + k * 0.01, k % 4 ? third : gold, 0.8, 44, (u) => [5.0 + 0.5 * wave(u * TAU + (k / 8) * TAU), u]);
      s.rows = rows.map((r) => {
        const n = Math.round(r.dense * 2.2), pts = [];
        for (let i = 0; i <= n; i++) {
          const [q, a] = r.f(i / n);
          pts.push([q * R, (a - 0.5) * T - PI / 2]);
        }
        // Ряд целиком — готовой линией, пока он не растёт.
        const full = new Path2D();
        for (let p = 0; p < P; p++) pts.forEach(([q, a], i) => full[i ? "lineTo" : "moveTo"](s.cx + Math.cos(a + p * T) * q, s.cy + Math.sin(a + p * T) * q));
        return { ...r, pts, full, far: Math.max(...pts.map((v) => v[0])) };
      });
      s.dots = [[1.35, 0.5, 0.02, gold, 0.16], [1.6, 0.5, 0.026, gold, 0.2], [1.52, 0, 0.018, main, 0.2], [2.3, 0.5, 0.034, main, 0.4], [2.78, 0.5, 0.03, gold, 0.42], [2.62, 0, 0.026, third, 0.42], [3.75, 0.5, 0.05, gold, 0.58], [4.62, 0.5, 0.04, main, 0.6]].map(([q, a, r, c, from]) => ({ q: q * R, a: (a - 0.5) * T - PI / 2, r: r * R, c, from }));
      s.P = P;
      s.T = T;
    },
    draw(g, s, t) {
      fill(g, s);
      const reach = s.R * lerp(7, 1.3, inout(part(t, 0.58, 0.87)));
      const unit = Math.max(0.8, s.H / 860);
      // Готовые ряды лежат на своём холсте: каждый кадр рисуется только то, что ещё растёт.
      if (!s.done || s.done.width !== g.canvas.width || t < s.seen) {
        s.done = canvas(g.canvas.width, g.canvas.height);
        s.rows.forEach((r) => (r.baked = false));
      }
      s.seen = t;
      const m = s.done.getContext("2d");
      const pen = (q, r) => {
        q.lineJoin = "round";
        q.lineCap = "round";
        q.globalAlpha = r.w > 1 ? 0.95 : 0.72;
        q.strokeStyle = rgb(r.c);
        q.lineWidth = unit * r.w;
      };
      const grow = [];
      for (const r of s.rows) {
        const k = inout(part(t, r.from * 0.92, r.from * 0.92 + 0.2));
        if (k >= 1 && !r.baked) {
          m.setTransform(s.k, 0, 0, s.k, 0, 0);
          pen(m, r);
          m.stroke(r.full);
          r.baked = true;
        } else if (k > 0 && k < 1) grow.push([r, k]);
      }
      g.globalAlpha = 1;
      g.drawImage(s.done, 0, 0, s.W, s.H);
      for (const [r, k] of grow) {
        pen(g, r);
        g.beginPath();
        const n = Math.max(1, Math.round((r.pts.length - 1) * k)), jump = s.slow ? 2 : 1;
        for (let p = 0; p < s.P; p++)
          for (let i = 0; i <= n; i += jump) {
            const [q, b] = r.pts[i], x = s.cx + Math.cos(b + p * s.T) * q, y = s.cy + Math.sin(b + p * s.T) * q;
            if (i) g.lineTo(x, y);
            else g.moveTo(x, y);
          }
        g.stroke();
      }
      g.globalAlpha = 1;
      // Узор тает от краёв к логотипу.
      if (reach < s.R * 6.99) {
        const l = g.createRadialGradient(s.cx, s.cy, Math.max(s.R * 1.235, reach - s.R * 0.9), s.cx, s.cy, Math.max(s.R * 1.245, reach));
        l.addColorStop(0, rgb(s.bg, 0));
        l.addColorStop(1, rgb(s.bg));
        g.fillStyle = l;
        g.fillRect(0, 0, s.W, s.H);
      }
      for (const d of s.dots) {
        const k = back(part(t, d.from, d.from + 0.12)) * clamp((reach - d.q) / (s.R * 0.4));
        if (k <= 0) continue;
        g.globalAlpha = 1;
        g.fillStyle = rgb(d.c);
        g.beginPath();
        for (let p = 0; p < s.P; p++) {
          const b = d.a + p * s.T, x = s.cx + Math.cos(b) * d.q, y = s.cy + Math.sin(b) * d.q;
          g.moveTo(x + d.r * k, y);
          g.arc(x, y, d.r * k, 0, TAU);
        }
        g.fill();
      }
      g.globalAlpha = 1;
      const up = part(t, 0, 0.2);
      disc(g, s, s.cx, s.cy, up < 1 ? s.R * Math.max(0, back(up)) : s.R);
      name(g, s, t > 0.985, (l) => {
        const k = out(part(t, 0.79 + Math.abs(l.k - 0.5) * 0.18, 0.89 + Math.abs(l.k - 0.5) * 0.18));
        return { y: (1 - k) * s.px * 0.4, a: k, c: mix(s.pal[0], s.ink, k) };
      });
      shine(g, s, part(t, 0.9, 1.06));
    },
  };

  const KINDS = { stroke, firework, lace, particles, liquid, ribbon, flight, flower, neon, curtain, box, pulse, medal };

  /** Полоска ожидания: программа ещё загружается, а анимация уже закончилась. */
  function waiting(g, s, time, a) {
    if (a <= 0) return;
    const w = s.R * 1.1, y = Math.min(s.H - 14, s.ny + s.px * 0.35 + s.H * 0.07), h = Math.max(3, s.H * 0.006);
    const k = (time * 0.8) % 1;
    g.globalAlpha = a;
    g.fillStyle = rgb(s.ink, 0.14);
    g.beginPath();
    g.roundRect(s.cx - w / 2, y, w, h, h);
    g.fill();
    g.save();
    g.clip();
    g.fillStyle = rgb(s.pal[0]);
    g.fillRect(s.cx - w / 2 + (k * 1.5 - 0.5) * w, y, w * 0.45, h);
    g.restore();
    g.globalAlpha = 1;
  }

  /** Дольше стольких миллисекунд на кадр — холст становится мельче: старому ноутбуку так легче. */
  const SLOW_MS = 26;
  /**
   * По стольким кадрам видно, успевает ли компьютер. Считается обычный кадр, а не среднее: пока программа загружается,
   * несколько кадров задерживает она, и быстрый компьютер зря получал размытую картинку.
   */
  const PROBE = 7;
  /** Больше точек на экране 5K не нужно: разница не видна, а рисовать вдвое дольше. */
  const MAX_DOTS = 9e6;

  /**
   * Чёткие логотип и название поверх мелкого холста: рисуются один раз в точках экрана и проявляются, когда они встали
   * на место (`sharp` анимации), — иначе на медленном компьютере они остаются размытыми (замечание 814).
   */
  function overlay(cv, s, from) {
    const k = devicePixelRatio || 1;
    const put = (c, x, y) => {
      c.className = "boot__sharp";
      c.setAttribute("aria-hidden", "true");
      // По целым точкам экрана: иначе браузер снова сгладит края.
      Object.assign(c.style, { left: `${Math.round(x * k) / k}px`, top: `${Math.round(y * k) / k}px`, width: `${c.width / k}px`, height: `${c.height / k}px` });
      cv.after(c);
      return c;
    };
    const logo = put(face(s, Math.round(s.R * 2 * k)), s.cx - s.R, s.cy - s.R);
    const w = Math.min(s.W, s.nw + s.px), h = s.px * 2, x = s.cx - w / 2, y = s.ny - s.px * 1.35;
    const title = canvas(w * k, h * k);
    const g = title.getContext("2d");
    g.setTransform(k, 0, 0, k, -Math.round(x * k), -Math.round(y * k));
    whole(g, s);
    put(title, x, y).style.transformOrigin = `50% ${s.ny - s.px * 0.35 - y}px`;
    return (t) => {
      const p = s.pose, on = part(t, from, from + 0.06), named = part(t, 0.97, 1);
      logo.style.opacity = on;
      title.style.opacity = named;
      // Размытых логотипа и названия под чёткими больше нет.
      s.sharpLogo = on === 1;
      s.sharpName = named === 1;
      if (!p) return;
      logo.style.transform = `translate(${p.x}px, ${p.y}px) scale(${p.w}, ${p.h})`;
      title.style.transform = `scale(${p.name})`;
    };
  }

  /** Рисует запуск на холсте. `o` — название, логотип (картинка) и шрифт. Возвращает кадр по секундам от начала. */
  window.retailScenesNew = {
    has: (kind) => Object.hasOwn(KINDS, kind),
    make(cv, kind, o, D) {
      const W = cv.clientWidth, H = cv.clientHeight;
      const g = cv.getContext("2d");
      const s = scene(W, H, o);
      const K = KINDS[kind];
      const size = (k) => {
        s.k = k;
        cv.width = Math.round(W * k);
        cv.height = Math.round(H * k);
        g.imageSmoothingQuality = "high";
        s.face = face(s, Math.round(s.R * 2 * k));
      };
      size(Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_DOTS / (W * H))));
      cv.parentElement.querySelectorAll(".boot__sharp").forEach((e) => e.remove());
      K.init(s);
      let gaps = [];
      return {
        fits: () => cv.clientWidth === W && cv.clientHeight === H,
        draw(time, gap = 0) {
          if (gap > 0) {
            gaps.push(gap);
            if (gaps.length === PROBE) {
              const slow = gaps.sort((a, b) => a - b)[PROBE >> 1] / SLOW_MS;
              if (slow > 1 && !s.slow) {
                if (s.k > 1) {
                  size(1);
                  s.slow = overlay(cv, s, K.sharp);
                } else s.slow = () => {};
              }
              gaps = [];
            }
          }
          const t = time / D;
          g.setTransform(s.k, 0, 0, s.k, 0, 0);
          K.draw(g, s, kind === "pulse" ? t : Math.min(t, 1.06), time, part(t, 1, 1.4), D);
          s.slow?.(t);
          if (gap > 0) waiting(g, s, time, part(time, D + 0.25, D + 0.5));
        },
      };
    },
  };
})();
(async () => {
  const gl = document.createElement("canvas").getContext("webgl");
  const ext = gl && gl.getExtension("WEBGL_debug_renderer_info");
  const out = { screen: [innerWidth, innerHeight, devicePixelRatio], cores: navigator.hardwareConcurrency, ua: navigator.userAgent.match(/Chrome\/[\d.]+|Version\/[\d.]+/)?.[0], gpu: gl ? gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) : "нет", kinds: {} };
  for (const kind of ["stroke", "firework", "lace", "ribbon", "flight", "flower", "neon", "curtain", "box", "pulse", "medal"]) {
    const box = document.createElement("div");
    box.className = "boot";
    box.style.cssText = "position:fixed;inset:0;z-index:99999;background:#f4f2ed";
    const cv = document.createElement("canvas");
    cv.className = "boot__scene";
    cv.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
    box.append(cv);
    document.body.append(box);
    const scene = retailScenesNew.make(cv, kind, { name: "Демо-магазин", logo: null, font: { family: "Inter, sans-serif", weight: 800 } }, 3);
    const gaps = [], draws = [], widths = [cv.width];
    await new Promise((done) => {
      let last = 0, time = 0;
      const step = (now) => {
        const gap = last ? now - last : 0;
        last = now;
        if (gap) gaps.push(gap);
        time += Math.min(gap / 1000, 0.05);
        const a = performance.now();
        scene.draw(time, gap || 1);
        draws.push(performance.now() - a);
        if (widths.at(-1) !== cv.width) widths.push(cv.width);
        time < 3.6 ? requestAnimationFrame(step) : done();
      };
      requestAnimationFrame(step);
    });
    box.remove();
    const at = (a, q) => Math.round([...a].sort((x, y) => x - y)[Math.floor(a.length * q)]);
    out.kinds[kind] = { frames: gaps.length, gap50: at(gaps, 0.5), gap95: at(gaps, 0.95), draw50: at(draws, 0.5), widths };
    await new Promise((r) => setTimeout(r, 500));
  }
  delete window.retailScenesNew;
  return JSON.stringify(out);
})();
