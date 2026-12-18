// Самопроверка «flow» (только при RETAIL_SELFTEST=flow; workflow «Печать и файлы на macOS»): в окне программы, как
// продавец, — регистрация компьютера, вход владельца по PIN, печать этикеток 58 × 40, 40 × 30 и листом A4, шаблон
// прихода и Excel из «Поделиться». Печать уходит в PDF (RETAIL_PRINT_TO_PDF), кнопку «Save» в окне сохранения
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
    await until(() => heading("Регистрация компьютера") || heading("Вход в систему"), "экран регистрации или входа");
    if (heading("Регистрация компьютера")) {
      fill(field("E-mail владельца"), P.email);
      fill(field("Пароль"), P.password);
      await press("Зарегистрировать компьютер");
    }
    await until(() => heading("Вход в систему"), "экран входа");
    // «Сотрудник» — список ui-kit (замечание 10 к b1.4): открыть и выбрать, как человек.
    (await until(() => document.querySelector('button[aria-label="Сотрудник"]'), "список сотрудников")).click();
    (
      await until(
        () => [...document.querySelectorAll('[role=listbox][aria-label="Сотрудник"] [role=option]')].find((o) => text(o).startsWith("Дарья")),
        "Дарья в списке",
      )
    ).click();
    for (const d of P.pin) await press(d);
    await press("Войти");
    await until(() => document.querySelector('nav[aria-label="Главное меню"]'), "главное меню");
    // Меню уже на экране, но каркас окна ещё не подключил свои обработчики: его первое действие ставит адрес
    // «#/home» и затирает переход, нажатый в эти миллисекунды. Человек так быстро не нажмёт — ждём этот адрес.
    await until(() => window.location.hash === "#/home", "адрес главной после входа");
    await wait(500);
    log("вход: владелец, главное меню");
  }


  async function printLabels(kind, printer, file) {
    await press(new RegExp(`^${kind}`));
    // «Бумага» — список ui-kit (замечание 16 к b1.3): открыть и выбрать вариант, как человек.
    (await until(() => document.querySelector('button[aria-label="Бумага"]'), "список «Бумага»")).click();
    const option = await until(
      () => [...document.querySelectorAll('[role=listbox][aria-label="Бумага"] [role=option]')].find((o) => text(o).startsWith(printer)),
      `вариант «${printer}»`,
    );
    option.click();
    await wait(800);
    const bar = await until(() => [...document.querySelectorAll(".uk-lbls__bar span")].find((s) => text(s).startsWith("К печати")), "строка «К печати»");
    const total = Number(/К печати: (\d+)/.exec(text(bar))[1]);
    const paper = printer.startsWith("Лист") ? "a4" : "thermal";
    log(`печать: ${file} — ${text(bar)}, бумага «${printer}»`);
    window.__retailPrints.push({ file, kind, printer: paper, total, line: text(bar) });
    await press(/^Печать · \d+$/);
    await wait(7000);
    // Следующее действие человека после печати убирает служебный стиль печати (printPage, ui-kit/src/native.ts).
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  }

  async function run() {
    await login();
    window.__retailPrints = [];
    // Этикетки по проведённому приходу.
    await stock("Приход");
    const posted = await until(
      () => [...document.querySelectorAll("tbody tr")].find((r) => text(r).includes("Проведён") && r.querySelector("a.uk-rowlink")),
      "проведённый приход в списке",
    );
    posted.querySelector("a.uk-rowlink").click();
    await press("Печать этикеток");
    await until(() => heading("Печать этикеток"), "экран «Печать этикеток»");
    await wait(1500);
    await printLabels("Классика", "Этикетка на страницу", "print-1.pdf");
    await printLabels("Компактная", "Этикетка на страницу", "print-2.pdf");
    await printLabels("Классика", "Лист A4 наклеек", "print-3.pdf");

    // Лист из «Поделиться»: A4, книжный, поля «Обычные» (20 мм).
    await stock("Приход");
    await press(/^Поделиться/);
    const sheet = await until(() => document.querySelector('[role="dialog"]'), "окно «Поделиться»");
    await press("Печать", sheet);
    window.__retailPrints.push({ file: "print-4.pdf", kind: "Поделиться", printer: "sheet", total: 0, line: "список приходов, A4, поля 20 мм" });
    log("печать: print-4.pdf — список приходов из «Поделиться», A4, поля 20 мм");
    // «Печать» — и переключатель «Вывод», и кнопка подтверждения; нажимаем кнопку.
    (await until(() => [...sheet.querySelectorAll("button:not([role])")].find((b) => text(b) === "Печать"), "кнопка «Печать»")).click();
    await wait(7000);
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    await wait(1000);
    log(`ожидание печати: ${JSON.stringify(window.__retailPrints)}`);

    // Шаблон прихода: «+» → «Новый приход из Excel» → «Скачайте шаблон»; окно «Сохранить как» — кнопку жмёт mouse.swift.
    await stock("Приход");
    await press("Новый приход");
    // Пункт «+» — «Новый приход из Excel»; заголовок экрана — «Новый приход из Excel» или «Из Excel в приход № N».
    await press("Новый приход из Excel");
    await until(() => heading("Из Excel в приход") || heading("Новый приход из Excel"), "экран «Из Excel в приход»");
    log("экран: Из Excel в приход");
    await press(/Скачайте шаблон/);
    log("файл: шаблон_прихода.xlsx — окно сохранения открыто");
    await wait(12000);

    // «Поделиться» → «Сохранить как» → Excel.
    await stock("Приход");
    await press(/^Поделиться/);
    const dlg = await until(() => document.querySelector('[role="dialog"]'), "окно «Поделиться»");
    await press("Сохранить как", dlg);
    await press("Excel", dlg);
    await until(() => control("Сохранить Excel", dlg), "кнопка «Сохранить Excel»");
    // Имя набирается без расширения, «.xlsx» дописывает окно (замечание 18 к b1.3).
    const fileName = `${field("Имя файла").value}.xlsx`;
    log(`файл: ${fileName} — окно сохранения открыто`);
    window.__retailShareFile = fileName;
    await press("Сохранить Excel", dlg);
    await wait(12000);

    // «Поделиться» → «Сохранить как» → PDF: файл PDF через окно «Сохранить как» (ADR-0031 п. 2).
    await stock("Приход");
    await press(/^Поделиться/);
    const dlgPdf = await until(() => document.querySelector('[role="dialog"]'), "окно «Поделиться»");
    await press("Сохранить как", dlgPdf);
    await press("PDF", dlgPdf);
    await until(() => control("Сохранить PDF", dlgPdf), "кнопка «Сохранить PDF»");
    const pdfName = `${field("Имя файла").value}.pdf`;
    log(`файл: ${pdfName} — окно сохранения PDF открыто`);
    await press("Сохранить PDF", dlgPdf);
    await wait(12000);
    log(`ГОТОВО ${JSON.stringify({ prints: window.__retailPrints, share: fileName, pdf: pdfName })}`);
  }

  window.addEventListener("load", () => {
    run().catch((e) =>
      log(`ОШИБКА ${e && e.message ? e.message : e} | адрес ${location.hash} | на экране: ${text(document.body).slice(0, 400)}`),
    );
  });
})();
