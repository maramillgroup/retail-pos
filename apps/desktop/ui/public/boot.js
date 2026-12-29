// Запуск программы (ADR-0089): логотип, название, анимация и шрифт магазина — из копии на этом устройстве (app/brand.ts),
// до загрузки интерфейса и ответа сервера. Не подключено — буква и название программы. Тем же `retailBoot`
// показывает образец «Внешний вид». Сами анимации — boot-scenes.js.
(() => {
  /** Длина появления, секунды (решение владельца 26.12.2026). */
  const LENGTH = 3;
  /** Кадр задержался из-за загрузки программы — анимация ждёт вместе с ним, а не перескакивает вперёд. */
  const MAX_GAP = 0.05;
  const FONTS = {
    inter: ["Inter", 800],
    montserrat: ["Montserrat", 700],
    oswald: ["Oswald", 700],
    comfortaa: ["Comfortaa", 700],
    cormorant: ["Cormorant Garamond", 700, 1.2],
    yeseva: ["Yeseva One", 400],
    lobster: ["Lobster", 400, 1.1],
    caveat: ["Caveat", 700, 1.35],
    pacifico: ["Pacifico", 400],
  };
  const add = (parent, tag, name) => {
    const e = document.createElement(tag);
    e.className = `boot__${name}`;
    parent.append(e);
    return e;
  };
  /** Шрифт и картинка лежат на устройстве; не прочитались за это время — запуск идёт без них. */
  const soon = (p, ms = 400) => Promise.race([p, new Promise((ok) => setTimeout(ok, ms))]).catch(() => undefined);
  const picture = async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  };

  /** Safari 16 после шрифтов названия сам закрывает страницу на одном из следующих экранов — в нём везде Inter; `ray()` знает Safari 17. */
  const plain = navigator.vendor.startsWith("Apple") && !CSS.supports("offset-path", "ray(1deg)");
  document.documentElement.toggleAttribute("data-plain-fonts", plain);

  /** Проигрывает запуск в `box`; появление закончилось — `data-played` и событие `boot:played`. */
  async function play(box, { name, logo, animation, font, wait }) {
    const kind = retailScenes.has(animation) ? animation : "stroke";
    const face = !plain && Object.hasOwn(FONTS, font) ? font : "inter";
    const [family, weight, scale] = FONTS[face];
    box.replaceChildren();
    box.className = `boot boot--${kind} boot--font-${face}`;
    delete box.dataset.played;
    const cv = add(box, "canvas", "scene");
    cv.setAttribute("aria-hidden", "true");
    add(box, "span", "name").textContent = name;
    if (wait) add(box, "div", "wait").textContent = wait;
    const [img] = await Promise.all([logo ? soon(picture(logo), logo.startsWith("data:") ? 400 : 1500) : null, soon(document.fonts.load(`${weight} 40px "${family}"`, name))]);
    const o = { name, logo: img, font: { family: `"${family}", Inter, system-ui, sans-serif`, weight, scale } };
    // Когда образец останавливается: движение закончилось, у пульсации — между двумя ударами.
    const end = kind === "pulse" ? LENGTH : LENGTH * 1.2;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const over = () => {
      if (box.dataset.played) return;
      box.dataset.played = "true";
      box.dispatchEvent(new Event("boot:played"));
    };
    let scene = null, time = 0, last = 0;
    /** Последний кадр стоит на месте и перерисовывается, только когда меняется размер. */
    const rest = () => {
      new ResizeObserver(() => {
        if (!cv.clientWidth) return;
        if (!scene?.fits()) scene = retailScenes.make(cv, kind, o, LENGTH);
        scene.draw(end);
      }).observe(cv);
      over();
    };
    const step = (now) => {
      // Заставку убрали или запустили другую — эта останавливается.
      if (!cv.isConnected) return;
      if (cv.clientWidth && !scene?.fits()) scene = retailScenes.make(cv, kind, o, LENGTH);
      if (still) return rest();
      const gap = last ? now - last : 0;
      last = now;
      time += Math.min(gap / 1000, MAX_GAP);
      scene?.draw(time, gap || 1);
      if (time >= LENGTH) over();
      if (!wait && time >= end) return rest();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  window.retailBoot = { play };

  const boot = document.getElementById("boot");
  if (!boot) return;
  const read = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key) || "null") || {};
    } catch {
      return {};
    }
  };
  let name = "";
  try {
    name = (localStorage.getItem("retail.store_name") || "").trim();
  } catch {
    // Хранилище недоступно — название программы.
  }
  const look = name ? read("retail.store_look") : {};
  const { data } = name ? read("retail.store_logo") : {};
  let logo = typeof data === "string" && data.startsWith("data:image/") ? data : null;
  // Телефон открыт по ссылке магазина, но ещё не подключён: название и логотип сервер уже поставил в страницу (ADR-0111).
  const icon = document.querySelector('link[rel="apple-touch-icon"]')?.href ?? "";
  if (!name && document.querySelector('link[rel="manifest"]')?.href.includes("/store/")) {
    name = document.title;
    if (icon.includes("/store/")) logo = icon.replace("icon-180.png", "icon-512.png");
  }
  if (name) document.title = name;
  // Нажали, пока программа ещё загружалась, — первый экран откроется сразу, как будет готов.
  for (const e of ["keydown", "pointerdown"]) addEventListener(e, () => (boot.dataset.skip = "true"), { capture: true, once: true });
  void play(boot, { ...look, name: name || boot.dataset.app, logo, wait: boot.dataset.wait });
  setTimeout(() => boot.classList.add("boot--long"), 5000);
})();
