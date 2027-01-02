// Самопроверка «flow» (только при RETAIL_SELFTEST=flow; workflow «Печать и файлы на macOS»): в окне программы, как
// продавец, — регистрация компьютера, вход владельца по PIN, печать этикеток 58 × 40, 40 × 30 и листом A4, шаблон
// приёмки, Excel и PDF списка из окна «Печать и экспорт». Печать уходит в PDF (RETAIL_PRINT_TO_PDF), кнопку «Save» в окне сохранения
// нажимает infra/ci/mouse.swift событиями мыши системы. Ход — в журнал (команда selftest_log), итог проверяют
// infra/ci/pdfcheck.swift и infra/ci/check_print_save.py.
(() => {
  if (window.top !== window || window.__retailSelftest) return;
  window.__retailSelftest = true;
  const P = { email: __EMAIL__, password: __PASSWORD__, pin: __PIN__ };
  const log = (m) => window.__TAURI_INTERNALS__.invoke("selftest_log", { msg: String(m) });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const text = (el) => (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
  const name = (el) => el.getAttribute("aria-label") || text(el) || el.getAttribute("title") || "";
  const match = (s, n) => (n instanceof RegExp ? n.test(s) : s === n);
  async function until(fn, what, ms = 30000) {
    const t = Date.now();
    while (Date.now() - t < ms) {
      try {
        const v = fn();
        if (v) return v;
      } catch {
        /* ещё не готово */
      }
      await wait(250);
    }
    throw new Error(`не дождался: ${what}`);
  }
  const control = (n, root = document) =>
    [...root.querySelectorAll("button, a, [role=radio], [role=menuitem]")].find((b) => !b.disabled && match(name(b), n));
  const press = async (n, root) => (await until(() => control(n, root), `кнопка «${n}»`)).click();
  const field = (label) => {
    const l = [...document.querySelectorAll("label")].find((x) => text(x).startsWith(label));
    if (!l) return null;
    return l.htmlFor ? document.getElementById(l.htmlFor) : l.querySelector("input, select, textarea");
  };
  const fill = (el, v) => {
    const proto = el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const heading = (t) => [...document.querySelectorAll("h1, h2")].find((h) => text(h).startsWith(t));
  // Раздел склада — как человек: «Склад» в главном меню, затем вкладка раздела.
  const stock = async (tab) => {
    await press("Склад", await until(() => document.querySelector('nav[aria-label="Главное меню"]'), "главное меню"));
    await press(tab, await until(() => document.querySelector('nav[aria-label="Разделы склада"]'), "разделы склада"));
    await until(() => document.querySelector("tbody tr"), `список «${tab}»`);
    await wait(1500);
    log(`экран: Склад › ${tab}`);
  };

  async function login() {
    // После регистрации страница может загрузиться заново — тогда сразу экран входа.
    await until(() => heading("Регистрация компьютера") || document.querySelector(".uk-lock-card"), "экран регистрации или входа");
    if (heading("Регистрация компьютера")) {
      fill(field("E-mail владельца"), P.email);
      fill(field("Пароль"), P.password);
      await press("Зарегистрировать компьютер");
    }
    await until(() => document.querySelector(".uk-lock-card"), "экран входа");
    // «Сотрудник» — список ui-kit (замечание 10 к b1.4): открыть и выбрать, как человек.
    (await until(() => document.querySelector('button[aria-label="Сотрудник"]'), "список сотрудников")).click();
    (
      await until(
        () => [...document.querySelectorAll('[role=listbox][aria-label="Сотрудник"] [role=option]')].find((o) => text(o).startsWith("Дарья")),
        "Дарья в списке",
      )
    ).click();
    // Четвёртая цифра входит сама (ADR-0118).
    for (const d of P.pin) await press(d);
    await until(() => document.querySelector('nav[aria-label="Главное меню"]'), "главное меню");
    // Меню уже на экране, но каркас окна ещё не подключил свои обработчики: его первое действие ставит адрес
    // «#/home» и затирает переход, нажатый в эти миллисекунды. Человек так быстро не нажмёт — ждём этот адрес.
    await until(() => window.location.hash === "#/home", "адрес главной после входа");
    await wait(500);
    log("вход: владелец, главное меню");
  }

  // «Настройки › Печать»: размер этикеток в принтере — строка настройки, открыть и выбрать, как человек (ADR-0049, 0086).
  async function labelPaper(paper) {
    const name = "Размер этикеток в принтере";
    window.location.hash = "#/settings/print";
    // Вкладка «Этикетки» — внутри «Печати», рядом с «Чеками» и «Документами».
    await press("Этикетки");
    const line = await until(() => [...document.querySelectorAll("button.uk-nset-ev__name")].find((b) => text(b).startsWith(name)), `строка «${name}»`);
    if (line.getAttribute("aria-expanded") !== "true") line.click();
    const option = await until(
      () => [...document.querySelectorAll(`[role=radiogroup][aria-label="${name}"] [role=radio]`)].find((o) => text(o).toLowerCase().startsWith(paper.toLowerCase())),
      `вариант «${paper}»`,
    );
    option.click();
    await wait(500);
  }

  // Окно «Печать и экспорт» — одно для списка и документа.
  async function printDialog() {
    await press(/^Поделиться/);
    return until(() => document.querySelector('[role="dialog"]'), "окно «Печать и экспорт»");
  }
  // «Печать» и «Сохранить» — и переключатель «Вывод», и кнопка подтверждения; нажимаем кнопку.
  const confirm = async (label, dlg) =>
    (await until(() => [...dlg.querySelectorAll("button:not([role])")].find((b) => !b.disabled && text(b) === label), `кнопка «${label}»`)).click();
  const hint = (dlg, start) => [...dlg.querySelectorAll(".uk-sh__hint")].map(text).find((t) => t.startsWith(start));
  const closed = () => until(() => !document.querySelector('[role="dialog"]'), "окно «Печать и экспорт» закрылось");

  async function printLabels(kind, paper, file) {
    await labelPaper(paper);
    // Этикетки по проведённой приёмке.
    await stock("Приёмка");
    const posted = await until(
      () => [...document.querySelectorAll("tbody tr")].find((r) => text(r).includes("Проведена") && r.querySelector("a.uk-rowlink")),
      "проведённая приёмка в списке",
    );
    posted.querySelector("a.uk-rowlink").click();
    await until(() => /^#\/stock\/receipts\/.+/.test(window.location.hash) && heading("Приёмка №"), "экран приёмки");
    const dlg = await printDialog();
    (await until(() => dlg.querySelector('input[type=radio][aria-label="Этикетки товаров"]:not(:disabled)'), "форма «Этикетки товаров»")).click();
    await press(kind, dlg);
    const line = await until(() => {
      const t = hint(dlg, "К печати: ");
      return t && !t.startsWith("К печати: 0 ") ? t : null;
    }, "строка «К печати»");
    const total = Number(/К печати: (\d+)/.exec(line)[1]);
    log(`печать: ${file} — ${line}`);
    window.__retailPrints.push({ file, kind, printer: paper.startsWith("лист") ? "a4" : "thermal", total, line });
    await confirm("Печать", dlg);
    await closed();
    await wait(7000);
    // Следующее действие человека после печати убирает служебный стиль печати (printPage, ui-kit/src/native.ts).
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  }

  async function run() {
    await login();
    // ВРЕМЕННО [ЗАМЕР-a4]: сколько миллиметров помещается на страницу печати macOS.
    log(`[ЗАМЕР] zoom ${getComputedStyle(document.body).zoom} scale ${document.documentElement.dataset.scale} окно ${innerWidth}×${innerHeight} dpr ${devicePixelRatio} ${navigator.userAgent}`);
    let no = 0;
    const probe = async (what, pageCss, build) => {
      const keep = [...document.adoptedStyleSheets];
      if (pageCss) {
        const r = new CSSStyleSheet();
        r.replaceSync(pageCss);
        document.adoptedStyleSheets = [...keep, r];
      }
      const area = document.createElement("div");
      area.className = "uk-print-area uk-print-area--sheet";
      build(area);
      document.body.appendChild(area);
      no += 1;
      const res = await window.__TAURI_INTERNALS__.invoke("print_page", { paper: { widthMm: 210, heightMm: 297, marginsMm: [20, 20, 20, 20] }, printer: null });
      log(`[ЗАМЕР] print-${no}.pdf ${what}: ${res}`);
      await wait(2500);
      area.remove();
      document.adoptedStyleSheets = keep;
    };
    const ruler = (area) => {
      for (let i = 1; i <= 100; i += 1) {
        const d = document.createElement("div");
        d.style.height = "5mm";
        d.style.lineHeight = "5mm";
        d.textContent = `R${i * 5}`;
        area.appendChild(d);
      }
    };
    const sheetOf = (min, css = {}) => (area) => {
      for (const n of [1, 2]) {
        const d = document.createElement("div");
        d.className = "uk-a4 uk-a4--page";
        d.style.minHeight = min;
        Object.assign(d.style, css);
        d.innerHTML = `<h3>Лист ${n}</h3><div class="uk-a4__foot"><span>Низ ${n}</span><span>x</span></div>`;
        area.appendChild(d);
      }
    };
    const AT = "@page { size: A4 portrait; margin: 20mm; }";
    await probe("линейка без @page", null, ruler);
    await probe("линейка с @page", AT, ruler);
    await probe("линейка, @page только size", "@page { size: A4 portrait; }", ruler);
    await probe("линейка, @page только margin", "@page { margin: 20mm; }", ruler);
    await probe("лист 256 без @page", null, sheetOf("256mm"));
    await probe("лист 256 с @page", AT, sheetOf("256mm"));
    await probe("лист 254 с @page", AT, sheetOf("254mm"));
    await probe("лист 250 с @page", AT, sheetOf("250mm"));
    await probe("лист 240 с @page", AT, sheetOf("240mm"));
    await probe("лист 256 block с @page", AT, sheetOf("256mm", { display: "block" }));
    log("ГОТОВО");
    return;
    window.__retailPrints = [];
    await printLabels("Классика", "термолента 58 × 40", "print-1.pdf");
    await printLabels("Компактная", "термолента 40 × 30", "print-2.pdf");
    await printLabels("Классика", "лист A4 на 21", "print-3.pdf");

    // Список приёмок: A4, ориентация — по числу столбцов, поля «Обычные» (20 мм).
    await stock("Приёмка");
    const sheet = await printDialog();
    const look = await until(() => hint(sheet, "Ориентация"), "строка «Ориентация»");
    const land = look.includes("альбомная");
    window.__retailPrints.push({ file: "print-4.pdf", kind: land ? "альбомный" : "книжный", printer: "sheet", total: 0, line: `список приёмок, A4 ${land ? "альбомный" : "книжный"}, поля 20 мм` });
    log(`печать: print-4.pdf — список приёмок, ${look}`);
    await confirm("Печать", sheet);
    await wait(7000);
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await wait(1000);
    // Длинный документ: страниц в PDF столько же, сколько в просмотре (ADR-0148).
    await stock("Товары");
    const long = await printDialog();
    const pages = await until(() => long.querySelectorAll(".uk-a4-view").length, "страницы списка товаров");
    const wide = (await until(() => hint(long, "Ориентация"), "строка «Ориентация»")).includes("альбомная");
    window.__retailPrints.push({ file: "print-5.pdf", kind: wide ? "альбомный" : "книжный", printer: "sheet", total: 0, pages, line: `список товаров, A4, страниц в просмотре ${pages}` });
    log(`печать: print-5.pdf — список товаров, страниц ${pages}`);
    await confirm("Печать", long);
    await wait(7000);
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await wait(1000);
    log(`ожидание печати: ${JSON.stringify(window.__retailPrints)}`);

    // Шаблон приёмки: «+» → «Новая приёмка из Excel» → «Скачать шаблон»; окно «Сохранить как» — кнопку жмёт mouse.swift.
    await stock("Приёмка");
    await press("Новая приёмка");
    // Пункт «+» — «Новая приёмка из Excel»; заголовок экрана — «Новая приёмка из Excel» или «Из Excel в приёмку № N».
    await press("Новая приёмка из Excel");
    await until(() => heading("Из Excel в приёмку") || heading("Новая приёмка из Excel"), "экран «Из Excel в приёмку»");
    log("экран: Из Excel в приёмку");
    await press("Скачать шаблон");
    log("файл: шаблон_приёмки.xlsx — окно сохранения открыто");
    await wait(12000);

    // «Вывод» — «Сохранить», «Формат» — Excel, затем PDF: файл через окно «Сохранить как» (ADR-0031 п. 2, ADR-0049).
    for (const format of ["Excel", "PDF"]) {
      await stock("Приёмка");
      const dlg = await printDialog();
      await press("Сохранить", dlg);
      await press(format, dlg);
      log(`файл: ${format} списка приёмок — окно сохранения открыто`);
      await confirm("Сохранить", dlg);
      await wait(12000);
    }
    log(`ГОТОВО ${JSON.stringify({ prints: window.__retailPrints })}`);
  }

  window.addEventListener("load", () => {
    run().catch((e) =>
      log(`ОШИБКА ${e && e.message ? e.message : e} | адрес ${location.hash} | на экране: ${text(document.body).slice(0, 400)}`),
    );
  });
})();
