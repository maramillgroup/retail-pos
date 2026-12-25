// Запуск программы (ADR-0089): логотип, название, анимация и шрифт магазина — из копии на этом компьютере (app/brand.ts),
// до загрузки интерфейса и ответа сервера. Компьютер не подключён — знак и название программы. Тем же `retailBoot`
// показывает образец «Профиль компании».
(() => {
  const PARTS = {
    flash: ["wave", "wave", "ring", "mark", "flash"],
    ring: ["ring", "mark"],
    fade: ["mark"],
    glare: ["mark"],
    drop: ["shade", "mark"],
    coin: ["mark"],
    pulse: ["wave", "wave", "mark"],
    orbit: ["moon", "moon", "moon", "mark"],
    sparks: [...Array(12).fill("spark"), "ring", "mark"],
  };
  const FONTS = ["inter", "montserrat", "oswald", "comfortaa", "cormorant", "yeseva", "lobster", "caveat", "pacifico"];
  const add = (parent, tag, name) => {
    const e = document.createElement(tag);
    e.className = `boot__${name}`;
    parent.append(e);
    return e;
  };

  function play(box, { name, logo, animation, font, wait }) {
    const kind = Object.hasOwn(PARTS, animation) ? animation : "flash";
    box.replaceChildren();
    box.className = `boot boot--${kind} boot--font-${FONTS.includes(font) ? font : "inter"}`;
    const top = add(box, "div", "logo");
    top.setAttribute("aria-hidden", "true");
    PARTS[kind].forEach((part, i) => {
      if (part !== "mark") {
        add(top, "i", part).style.setProperty("--n", String(i));
        return;
      }
      const mark = add(top, "div", "mark");
      if (logo) {
        mark.classList.add("boot__mark--logo");
        const img = document.createElement("img");
        img.alt = "";
        img.src = logo;
        mark.append(img);
      } else mark.append(Object.assign(document.createElement("b"), { textContent: [...name][0].toUpperCase() }));
    });
    // Слово при переносе не рвётся; длинное название идёт быстрее, чтобы уложиться в то же время.
    const title = add(box, "div", "name");
    const words = name.split(/\s+/);
    title.style.setProperty("--step", `${Math.min(45, 620 / name.length)}ms`);
    let at = 0;
    words.forEach((word, i) => {
      if (i) title.append(" ");
      const w = add(title, "span", "word");
      for (const letter of word) {
        const s = document.createElement("i");
        s.textContent = letter;
        s.style.setProperty("--at", String(at++));
        w.append(s);
      }
      at++;
    });
    const dots = add(box, "div", "dots");
    for (let n = 0; n < 3; n++) dots.append(document.createElement("i"));
    [...dots.children].forEach((d, n) => d.style.setProperty("--n", String(n)));
    if (wait) add(box, "div", "wait").textContent = wait;
  }
  window.retailBoot = { play };

  const boot = document.getElementById("boot");
  if (!boot) return;
  boot.dataset.at = String(performance.now());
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
  if (name) document.title = name;
  const { data } = name ? read("retail.store_logo") : {};
  const logo = typeof data === "string" && data.startsWith("data:image/") ? data : null;
  play(boot, { ...(name ? read("retail.store_look") : {}), name: name || boot.dataset.app, logo, wait: boot.dataset.wait });
  setTimeout(() => boot.classList.add("boot--long"), 3500);
})();
