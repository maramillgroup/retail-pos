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
    const S = 512;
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
      g.fillStyle = "#2f6b5e";
      g.fillRect(0, 0, S, S);
      g.fillStyle = "#fff";
      g.font = `700 ${S * 0.5}px ${o.font.family}`;
      g.textAlign = "center";
      g.textBaseline = "alphabetic";
      const ch = [...o.name][0].toUpperCase();
      const m = g.measureText(ch);
      g.fillText(ch, S / 2, S / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
      s.pal = [[47, 107, 94], [226, 160, 52], [214, 90, 66]];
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
  /** Логотип нужного размера: `d` — в точках экрана. */
  const face = (s, d) => {
    const c = canvas(d, d);
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(s.logo, 0, 0, d, d);
    return c;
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

  /* 1. Частицы: по всему окну летят тысячи точек цвета логотипа, закручиваются и складываются в него и в название. */
  const particles = {
    sharp: 0.94,
    init(s) {
      const c = canvas(s.W, s.H);
      const g = c.getContext("2d", { willReadFrequently: true });
      disc(g, s);
      whole(g, s);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const pts = [];
      const take = (x0, y0, x1, y1, step, logo) => {
        for (let y = y0; y < y1; y += step)
          for (let x = x0; x < x1; x += step) {
            const i = ((y | 0) * c.width + (x | 0)) * 4;
            if (d[i + 3] < 130) continue;
            const n = pts.length;
            const a = Math.atan2(y - s.cy, x - s.cx) + 2.4 + rnd(n) * 1.8;
            const far = Math.max(s.W, s.H) * (0.12 + rnd(n + 9e3) * 0.5);
            pts.push({ x, y, a, far, d: rnd(n + 5e3) * 0.26 + (logo ? 0 : 0.07), z: 0.5 + rnd(n + 7e3) * 1.6, c: rgb([d[i] & 240, d[i + 1] & 240, d[i + 2] & 240]), step });
          }
      };
      const st = Math.max(2, (s.R * 2) / 58);
      take(s.cx - s.R, s.cy - s.R, s.cx + s.R, s.cy + s.R, st, true);
      take(Math.max(0, s.cx - s.nw / 2 - 4), s.ny - s.px, Math.min(s.W, s.cx + s.nw / 2 + 4), Math.min(s.H, s.ny + s.px * 0.35), Math.max(1.6, s.px / 24), false);
      pts.sort((a, b) => (a.c < b.c ? -1 : 1));
      s.pts = pts;
    },
    draw(g, s, t) {
      fill(g, s);
      const solid = inout(part(t, 0.8, 0.95));
      if (solid < 1) {
        let last = "";
        for (const p of s.pts) {
          const k = part(t, p.d, p.d + 0.58);
          const e = inout(k);
          const r = p.far * (1 - e);
          const a = p.a - e * 2.4 - t * 0.9;
          const px = lerp(s.cx + Math.cos(a) * r, p.x, e ** 2);
          const py = lerp(s.cy + Math.sin(a) * r * 0.75, p.y, e ** 2);
          const z = lerp(p.step * p.z * 1.7, p.step + 0.4, e);
          if (p.c !== last) g.fillStyle = last = p.c;
          g.globalAlpha = part(t, 0, 0.06 + p.d * 0.5) * 0.95;
          g.fillRect(px - z / 2, py - z / 2, z, z);
        }
        g.globalAlpha = 1;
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
      const k = Math.min(1, 300 / s.W);
      s.lw = Math.round(s.W * k);
      s.lh = Math.round(s.H * k);
      s.lk = k;
      s.lc = canvas(s.lw, s.lh);
      s.lg = s.lc.getContext("2d");
      s.li = s.lg.createImageData(s.lw, s.lh);
      s.lf = new Float32Array(s.lw * s.lh);
      s.drops = [0, 1, 2, 3, 4, 5, 6].map((i) => {
        const a = (i / 7) * TAU + 0.5;
        return { x: s.cx + Math.cos(a) * s.W * 0.62, y: s.cy + Math.sin(a) * s.H * 0.8, r: 0.5 + rnd(i + 3) * 0.42, d: i * 0.035, c: s.pal[i % 3], w: rnd(i) * 6 };
      });
    },
    draw(g, s, t, time) {
      fill(g, s);
      const calm = out(part(t, 0.62, 1));
      if (t < 0.99) {
        const { lw, lh, lk, lf } = s;
        const sum = s.drops.reduce((n, d) => n + d.r ** 2, 0);
        const B = s.drops.map((d) => {
          const e = inout(part(t, d.d, d.d + 0.5));
          const wob = (1 - calm) * s.R * 0.34 * e;
          const x = lerp(d.x, s.cx, e) + Math.sin(time * 5 + d.w) * wob;
          const y = lerp(d.y, s.cy, e) + Math.cos(time * 4.2 + d.w * 2) * wob;
          const r = lerp(s.R * d.r * 1.25, (s.R * 1.0 * d.r) / Math.sqrt(sum), e ** 3);
          return [x * lk, y * lk, (r * lk) ** 2, ...d.c];
        });
        const px = s.li.data;
        let i = 0;
        for (let y = 0; y < lh; y++)
          for (let x = 0; x < lw; x++, i++) {
            let f = 0, r = 0, gg = 0, b = 0;
            for (const q of B) {
              const dx = x - q[0], dy = y - q[1];
              const v = q[2] / (dx * dx + dy * dy + 0.5);
              f += v;
              const w = v * v;
              r += q[3] * w;
              gg += q[4] * w;
              b += q[5] * w;
            }
            lf[i] = f;
            const j = i * 4;
            if (f < 0.85) {
              px[j + 3] = 0;
              continue;
            }
            let w = 0;
            for (const q of B) {
              const dx = x - q[0], dy = y - q[1];
              w += (q[2] / (dx * dx + dy * dy + 0.5)) ** 2;
            }
            // Объём: свет сверху слева по наклону поля, у края ярче.
            const nx = x ? lf[i - 1] - f : 0, ny = y ? lf[i - lw] - f : 0;
            const tilt = (-(nx + ny) * s.R * lk * 0.42) / (f * f);
            const li = clamp(tilt, -0.6, 1) * 70 + clamp(tilt - 0.42) ** 2 * 900;
            px[j] = r / w + li;
            px[j + 1] = gg / w + li;
            px[j + 2] = b / w + li;
            px[j + 3] = clamp((f - 1) / (Math.hypot(nx, ny) * 1.2 + 0.004) + 0.5) * 255;
          }
        s.lg.putImageData(s.li, 0, 0);
        g.imageSmoothingQuality = "high";
        g.drawImage(s.lc, 0, 0, s.W, s.H);
      }
      const show = part(t, 0.5, 0.86);
      if (show > 0) {
        g.save();
        g.beginPath();
        const n = 48, r = s.R * out(show);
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
      const n = 260;
      const pt = [];
      for (let i = 0; i <= n; i++) {
        const u = lerp(u0, u1, i / n);
        const p = f(u), q = f(u + 0.004);
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        const w = u * turn;
        const ends = Math.min(1, i / 22, (n - i) / 22);
        const h = width * (0.24 + 0.76 * Math.abs(Math.cos(w))) * (0.25 + 0.75 * ends) * (0.8 + 0.3 * p[2]);
        // К краю лента смотрит то вдоль кривой, то вниз: получается складка.
        const nx = (-(q[1] - p[1]) / len) * 0.75, ny = ((q[0] - p[0]) / len) * 0.75 + 0.3 * Math.sign(q[0] - p[0] || 1);
        pt.push([p[0], p[1], p[2], nx * h * 0.5, ny * h * 0.5, Math.cos(w), Math.sin(w * 1 + 0.6)]);
      }
      for (let i = 0; i < n; i++) {
        const a = pt[i], b = pt[i + 1];
        if (near !== undefined && a[2] > 0 !== near) continue;
        const face = a[5] >= 0 ? c : mix(c, [0, 0, 0], 0.32);
        const li = a[6];
        g.fillStyle = g.strokeStyle = rgb(li > 0 ? mix(face, [255, 255, 255], li ** 4 * 0.55) : mix(face, [0, 0, 0], -li * 0.28));
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(a[0] - a[3], a[1] - a[4]);
        g.lineTo(b[0] - b[3], b[1] - b[4]);
        g.lineTo(b[0] + b[3], b[1] + b[4]);
        g.lineTo(a[0] + a[3], a[1] + a[4]);
        g.closePath();
        g.fill();
        g.stroke();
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
          if (p.o) g.strokeText(p.ch, 0, 0);
          else g.fillText(p.ch, 0, 0);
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
        const q = canvas(220, 320), g = q.getContext("2d");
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
        g.fill();
        g.save();
        g.clip();
        g.strokeStyle = rgb(mix(c, [255, 255, 255], 0.65), 0.35);
        g.lineWidth = 1.6;
        for (let i = -4; i <= 4; i++) {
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
      g.drawImage(img, -len * 0.344 * w, -len, len * 0.688 * w, len);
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
  const neon = {
    sharp: 0.72,
    init(s) {
      s.tube = s.pal.map((c) => {
        const m = Math.max(...c, 1);
        const v = c.map((x) => (x / m) * 255);
        return lum(v) < 0.5 ? mix(v, [255, 255, 255], 0.35) : v;
      });
      s.wall = canvas(s.W, s.H);
      const g = s.wall.getContext("2d");
      g.fillStyle = "#17131a";
      g.fillRect(0, 0, s.W, s.H);
      const h = Math.max(12, s.H / 20), w = h * 2.5;
      for (let y = 0, r = 0; y < s.H; y += h, r++)
        for (let x = r % 2 ? -w / 2 : 0, i = 0; x < s.W; x += w, i++) {
          g.fillStyle = rgb(mix([92, 74, 84], [58, 46, 56], rnd(r * 61 + i)));
          g.fillRect(x + 1.2, y + 1.2, w - 2.4, h - 2.4);
          g.fillStyle = "rgba(255,255,255,.07)";
          g.fillRect(x + 1.2, y + 1.2, w - 2.4, 1.2);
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
        g.drawImage(s.wall, 0, 0);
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
        for (const [m, a, col] of [[7, 0.1, c], [4, 0.17, c], [2.2, 0.35, c], [1, 1, mix(c, [255, 255, 255], 0.35 + 0.4 * on)]]) {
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
        g.font = s.font;
        g.textAlign = "center";
        g.textBaseline = "alphabetic";
        const len = s.px * 5;
        g.setLineDash([len * draw2, len]);
        const buzz = blink * (full < 1 || Math.sin(time * 37) > -0.97 ? 1 : 0.7);
        tube(s.tube[1], Math.max(1.1, s.px * 0.028), buzz, () => g.strokeText(s.name, s.cx, s.ny));
        g.setLineDash([]);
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
        g.fillStyle = rgb(c);
        g.beginPath();
        g.moveTo(at(y0) - 0.5, y0);
        g.lineTo(at(y0) + w + 1, y0);
        g.lineTo(at(y1) + w + 1, y1);
        g.lineTo(at(y1) - 0.5, y1);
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
        g.strokeStyle = "rgba(255,255,255,.9)";
        g.lineWidth = Math.max(1.2, s.H * 0.004);
        g.strokeText(s.name, lerp(-len * 0.55, s.W * 0.25, big ** 0.9), s.H * 0.8);
        g.globalAlpha = 1;
      }
    },
  };

  /* 8. Коробка: падает, крышка отлетает, из света поднимается логотип, буквы выпрыгивают следом. */
  const box = {
    sharp: 0.84,
    init(s) {
      s.paper = Array.from({ length: 34 }, (_, i) => ({ a: -Math.PI / 2 + (rnd(i) - 0.5) * 2.2, v: 0.5 + rnd(i + 20) * 0.9, r: rnd(i + 60) * 6, c: s.pal[i % 3], z: 0.5 + rnd(i + 70) }));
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
      const face = (pts, c) => {
        g.fillStyle = g.strokeStyle = rgb(c);
        g.lineWidth = 1;
        g.beginPath();
        pts.forEach((p) => g.lineTo(p[0], p[1]));
        g.closePath();
        g.fill();
        g.stroke();
      };
      const hw = 1.35, hd = 0.85, ht = 0.95;
      const base = s.pal[0], dim = (c, k) => mix(c, [0, 0, 0], k);
      if (gone < 1) {
        const [sx, sy] = P(0, 0, 0);
        g.fillStyle = `rgba(0,0,0,${0.16 * (0.3 + 0.7 * fall)})`;
        g.beginPath();
        g.ellipse(sx, sy - hop + U * 0.12, U * 1.9 * (0.5 + 0.5 * fall), U * 0.55, 0, 0, TAU);
        g.fill();
        // Внутри: дальние стенки и дно.
        face([P(-hw, 0, -hd), P(hw, 0, -hd), P(hw, ht, -hd), P(-hw, ht, -hd)], dim(base, 0.5));
        face([P(-hw, 0, -hd), P(-hw, 0, hd), P(-hw, ht, hd), P(-hw, ht, -hd)], dim(base, 0.6));
      }
      const open = part(t, 0.3, 0.6);
      if (open > 0) {
        const glow = out(part(t, 0.3, 0.45)) * (1 - part(t, 0.66, 0.84));
        const top = by - U * 0.8;
        const q = g.createLinearGradient(0, top, 0, top - s.H * 0.75);
        q.addColorStop(0, rgb(mix(s.pal[1], [255, 255, 255], 0.55), 0.95 * glow));
        q.addColorStop(1, rgb(s.pal[1], 0));
        g.fillStyle = q;
        g.beginPath();
        g.moveTo(s.cx - U * 1.35, top);
        g.lineTo(s.cx + U * 1.35, top);
        g.lineTo(s.cx + U * 3.4, top - s.H * 0.75);
        g.lineTo(s.cx - U * 3.4, top - s.H * 0.75);
        g.fill();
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
          g.scale(Math.cos(p.r + f * 11), 1);
          g.fillStyle = rgb(p.c);
          g.fillRect(-s.R * 0.09 * p.z, -s.R * 0.05 * p.z, s.R * 0.18 * p.z, s.R * 0.1 * p.z);
          g.restore();
        }
        disc(g, s, s.cx, ly, s.R * lerp(0.55, 1, out(rise)));
      }
      if (gone < 1) {
        face([P(-hw, 0, hd), P(hw, 0, hd), P(hw, ht, hd), P(-hw, ht, hd)], base);
        face([P(hw, 0, hd), P(hw, 0, -hd), P(hw, ht, -hd), P(hw, ht, hd)], dim(base, 0.22));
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
          face([L(a, y0, b), L(a, y0, -b), L(a, y1, -b), L(a, y1, b)], dim(c, 0.3));
          face([L(-a, y1, b), L(a, y1, b), L(a, y1, -b), L(-a, y1, -b)], mix(c, [255, 255, 255], 0.16));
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
    init() {},
    draw(g, s, t, time, idle) {
      fill(g, s);
      const c = s.pal[0];
      const on = out(part(t, 0, 0.4));
      const rest = part(t, 0.86, 1);
      // Луч сверху и пятно на полу.
      const q = g.createLinearGradient(0, 0, 0, s.H);
      q.addColorStop(0, rgb(mix(c, [255, 255, 255], 0.1), 0.42 * on * (1 - rest * 0.55)));
      q.addColorStop(1, rgb(c, 0));
      g.fillStyle = q;
      const sway = Math.sin(t * 5) * s.W * 0.06 * (1 - rest);
      // Край луча мягкий: он сложен из узких и широких.
      g.globalAlpha = 0.17;
      for (let i = 0; i < 8; i++) {
        const k = 0.65 + i * 0.09;
        g.beginPath();
        g.moveTo(s.cx - s.R * 0.6 * k + sway * 2, 0);
        g.lineTo(s.cx + s.R * 0.6 * k + sway * 2, 0);
        g.lineTo(s.cx + s.R * 3.2 * on * k, s.H);
        g.lineTo(s.cx - s.R * 3.2 * on * k, s.H);
        g.fill();
      }
      g.globalAlpha = 1;
      const e = out(part(t, 0, 0.92));
      const a = (1 - e) * TAU * 2.5 + idle * Math.sin(time * 1.6) * 0.28;
      const y = s.cy + (1 - back(part(t, 0, 0.5))) * s.H * 0.9;
      const cos = Math.cos(a), sin = Math.sin(a);
      const th = s.R * 0.26;
      const R = s.R;
      const w = Math.max(0.012, Math.abs(cos));
      const dir = cos >= 0 ? 1 : -1;
      const steps = Math.max(2, Math.ceil(Math.abs(sin) * th));
      const rim = mix(s.pal[1], [255, 255, 255], 0.15);
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        g.fillStyle = rgb(mix(mix(rim, [0, 0, 0], 0.45), rim, Math.sin(k * Math.PI)));
        g.beginPath();
        g.ellipse(s.cx + sin * dir * th * (k - 0.5) * -1, y, R * w, R, 0, 0, TAU);
        g.fill();
      }
      // Насечка на ребре.
      if (Math.abs(sin) > 0.08) {
        g.strokeStyle = "rgba(0,0,0,.22)";
        g.lineWidth = 1;
        g.beginPath();
        for (let i = 0; i < 40; i++) {
          const b = (i / 40) * TAU;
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
      g.restore();
      name(g, s, t > 0.99, (p) => {
        const k = part(t, 0.42 + p.k * 0.26, 0.7 + p.k * 0.26);
        const an = (1 - out(k)) * Math.PI * 1.5;
        return { sx: Math.cos(an), a: part(k, 0, 0.25), c: mix(s.pal[1], s.ink, out(k)) };
      });
    },
  };

  const KINDS = { particles, liquid, ribbon, flight, flower, neon, curtain, box, pulse, medal };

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
  /** По стольким кадрам видно, успевает ли компьютер. */
  const PROBE = 6;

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
  window.retailScenes = {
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
        s.face = face(s, Math.round(s.R * 2 * k));
      };
      size(Math.min(devicePixelRatio || 1, 1.5));
      cv.parentElement.querySelectorAll(".boot__sharp").forEach((e) => e.remove());
      K.init(s);
      let n = 0, spent = 0;
      return {
        fits: () => cv.clientWidth === W && cv.clientHeight === H,
        draw(time, gap = 0) {
          if (gap > 0) {
            n++;
            spent += gap;
            if (n === PROBE) {
              const slow = spent / n / SLOW_MS;
              if (slow > 1 && s.k > 0.5) {
                size(Math.max(0.36, s.k * (slow > 2 ? 0.36 : 0.65)));
                s.slow ??= overlay(cv, s, K.sharp);
              }
              n = spent = 0;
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
