import { expect, test, type Page } from "@playwright/test";
import { openSetting, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Стили по ТЗ §8 (решение заказчика к b1.7): тема и масштаб в «Настройки › Внешний вид» (замечание 349), витрина ui-kit внутри приложения —
 * только владельцу; на 1440, 960 и 640 px в обеих темах окно не прокручивается вбок. Проверки — действиями, без снимков.
 */
const seed = readSeed();
const root = (page: Page) => page.locator("html");

async function enter(page: Page, who = "Дарья С. — Владелец", pin = "4821") {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function storeMenu(page: Page) {
  // В узком окне у кнопки магазина видна только буква — по классу.
  await page.locator(".uk-store__btn").first().click();
}

async function noSideScroll(page: Page, where: string) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, `${where}: окно прокручивается вбок на ${over} px`).toBeLessThanOrEqual(0);
}

/** Таблица тем ТЗ §8.2 (ревизия 247): название → фон окна (ADR-0045). */
const THEME_GROUND: [string, string, string][] = [
  ["Классика", "classic", "rgb(244, 242, 237)"],
  ["Графит", "graphite", "rgb(43, 47, 51)"],
  ["Морская", "sea", "rgb(241, 245, 248)"],
  ["Карамель", "caramel", "rgb(248, 243, 234)"],
  ["Сумерки", "dusk", "rgb(37, 44, 56)"],
  ["Сирень", "lilac", "rgb(245, 243, 249)"],
  ["Лес", "forest", "rgb(238, 244, 239)"],
  ["Роза", "rose", "rgb(248, 243, 244)"],
  ["Полночь", "midnight", "rgb(30, 27, 41)"],
];

test("330 / 349: «Настройки › Внешний вид» — девять тем плитками и масштаб 90 / 100 / 115 %, сразу и на сервере за сотрудником", async ({ page, browser }) => {
  await enter(page);
  // Из «Мой профиль» — ссылка; сама настройка — вкладка «Внешний вид» в «Настройках».
  await storeMenu(page);
  await page.getByRole("menuitem", { name: "Мой профиль" }).click();
  await page.getByRole("dialog", { name: "Мой профиль" }).getByRole("link", { name: /Настройки › Внешний вид/ }).click();
  await expect(page).toHaveURL(/#\/settings\/look$/);
  const theme = page.getByRole("radiogroup", { name: "Тема" });
  const scale = (await openSetting(page, "Размер текста")).getByRole("radiogroup");
  await expect(theme.getByRole("radio")).toHaveCount(9);

  for (const [name, id, ground] of THEME_GROUND) {
    await theme.getByRole("radio", { name }).click();
    await expect(root(page)).toHaveAttribute("data-theme", id);
    await expect(theme.getByRole("radio", { name })).toHaveAttribute("aria-checked", "true");
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), name).toBe(ground);
  }

  // Масштаб меняет координаты под указателем — выбор с клавиатуры, как нажатие кнопки.
  await scale.getByRole("radio", { name: /^115/ }).press("Enter");
  await expect(root(page)).toHaveAttribute("data-scale", "115");

  // Выбор хранится на сервере за сотрудником: на другом компьютере после входа — те же «Лес» и 115 %.
  await theme.getByRole("radio", { name: "Лес" }).click();
  await expect(root(page)).toHaveAttribute("data-theme", "forest");
  const other = await browser.newContext();
  const second = await other.newPage();
  await expect(async () => {
    await enter(second);
    await expect(root(second)).toHaveAttribute("data-theme", "forest", { timeout: 2000 });
    await expect(root(second)).toHaveAttribute("data-scale", "115", { timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await other.close();

  // Вернуть как было: «Классика», 100 %.
  await theme.getByRole("radio", { name: "Классика" }).click();
  await scale.getByRole("radio", { name: /^100/ }).press("Enter");
  await expect(root(page)).toHaveAttribute("data-theme", "classic");
  await expect(root(page)).toHaveAttribute("data-scale", "100");
  // Возврат тоже сохранён на сервере — следующие сценарии идут в «Классике» и 100 %.
  const check = await browser.newContext();
  const third = await check.newPage();
  await expect(async () => {
    await enter(third);
    await expect(root(third)).toHaveAttribute("data-scale", "100", { timeout: 2000 });
    await expect(root(third)).toHaveAttribute("data-theme", "classic", { timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await check.close();
});

test("витрина ui-kit у владельца: токены, детали, шаблоны во всех состояниях, девять тем, 1440 / 960 / 640 px", async ({ page }) => {
  await enter(page);
  // Тема сотрудника до витрины («как в системе» — без атрибута): после ухода с витрины — она же. Читать после того,
  // как каркас применил тему и масштаб сотрудника (настройки приходят с сервера после входа).
  await expect(root(page)).toHaveAttribute("data-scale", /^\d+$/);
  const before = await root(page).getAttribute("data-theme");
  // 351, 359: пункта в меню магазина нет — витрина открывается только по адресу.
  await storeMenu(page);
  await expect(page.getByRole("menuitem", { name: "Мой профиль" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Витрина ui-kit" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    window.location.hash = "#/kit";
  });
  await expect(page.getByRole("heading", { name: "Витрина ui-kit" })).toBeVisible();
  // Замечание 161: на витрине в левом меню ничего не подсвечено.
  await expect(page.getByRole("navigation", { name: "Главное меню" }).locator('[aria-current="page"]')).toHaveCount(0);
  const parts = page.getByRole("navigation", { name: "Раздел витрины" });
  const themes = page.getByRole("radiogroup", { name: "Тема", exact: true });
  await expect(themes.getByRole("radio")).toHaveCount(9);

  for (const width of [1440, 960, 640]) {
    await page.setViewportSize({ width, height: 900 });
    // Все девять тем на 1440 px; на 960 и 640 px — светлая «Классика» и тёмная «Графит».
    for (const [t, id] of THEME_GROUND.filter(([, i]) => width === 1440 || i === "classic" || i === "graphite")) {
      await themes.getByRole("radio", { name: t }).click();
      await expect(root(page)).toHaveAttribute("data-theme", id);

      await parts.getByRole("button", { name: "Токены", exact: true }).click();
      await expect(page.getByRole("region", { name: "Цвета" })).toContainText("--accent");
      await noSideScroll(page, `токены, ${width}, ${t}`);

      // Замечание 155: у отступов — px, скругления только 8, 12 и круглое.
      await expect(page.getByRole("region", { name: "Отступы" })).toContainText("48 px");
      await expect(page.getByRole("region", { name: "Скругления" }).locator("code")).toHaveText(["--radius", "--radius-lg", "--radius-pill"]);

      // Замечание 154: согласованный набор — семь видов и плитка, с русскими названиями и где применяется.
      await parts.getByRole("button", { name: "Кнопки", exact: true }).click();
      const kinds = page.getByRole("region", { name: "Кнопки — согласованный набор (ADR-0036)" }).getByRole("group");
      await expect(kinds).toHaveCount(8);
      for (const k of ["Главная", "Вторичная", "Опасная", "Текстовая", "Значок", "Сегменты", "Таблетка", "Плитка выбора"]) await expect(page.getByRole("group", { name: k, exact: true })).toBeVisible();
      await expect(page.getByRole("group", { name: "Текстовая", exact: true })).toContainText("Сбросить фильтры");
      await noSideScroll(page, `кнопки, ${width}, ${t}`);

      await parts.getByRole("button", { name: "Детали", exact: true }).click();
      await expect(page.getByRole("checkbox", { name: "Весь раздел «Склад»" })).toBeVisible();
      await noSideScroll(page, `детали, ${width}, ${t}`);

      await parts.getByRole("button", { name: "Список", exact: true }).click();
      const list = page.getByRole("radiogroup", { name: "Состояние списка" });
      await expect(page.getByRole("table", { name: "Приёмки" })).toBeVisible();
      await list.getByRole("radio", { name: "Загрузка" }).click();
      await expect(page.getByLabel("Загрузка приёмок")).toBeVisible();
      await list.getByRole("radio", { name: "Пусто" }).click();
      await expect(page.getByText("Приёмок пока нет")).toBeVisible();
      await list.getByRole("radio", { name: "Ничего не найдено" }).click();
      await expect(page.getByText("Ничего не найдено. Измените поиск или фильтры")).toBeVisible();
      await page.getByRole("button", { name: "Сбросить фильтры" }).click();
      await expect(page.getByRole("table", { name: "Приёмки" })).toBeVisible();
      // Замечание 156: в «Ошибке» нет пустой полосы над плашкой — плашка сразу под строкой инструментов.
      await list.getByRole("radio", { name: "Ошибка" }).click();
      await expect(page.getByText("Не удалось загрузить приёмки. Проверьте связь")).toBeVisible();
      await expect(page.locator(".uk-kit .uk-chips")).toHaveCount(0);
      await list.getByRole("radio", { name: "Нет связи" }).click();
      await expect(page.getByText("Нет связи с сервером — список появится, когда связь вернётся")).toBeVisible();
      await list.getByRole("radio", { name: "Нет прав" }).click();
      await expect(page.getByText(/^Нет прав на этот раздел/)).toBeVisible();
      // Вкладки, ⚙, «+» с меню, «Выбрано», узкий вид с «⋯».
      await list.getByRole("radio", { name: "С данными" }).click();
      await expect(page.getByRole("navigation", { name: "Разделы (пример)" })).toBeVisible();
      await expect(page.getByText(/^Выбрано: 1 приёмка/)).toBeVisible();
      await page.getByRole("button", { name: "Новая приёмка" }).click();
      await expect(page.getByRole("menuitem", { name: "Новая приёмка из Excel" })).toBeVisible();
      await page.keyboard.press("Escape");
      await page.getByRole("radiogroup", { name: "Ширина" }).getByRole("radio", { name: /^Узкое окно/ }).click();
      await expect(page.getByRole("button", { name: /^Ещё/ }).first()).toBeVisible();
      await page.getByRole("radiogroup", { name: "Ширина" }).getByRole("radio", { name: "Широкое окно" }).click();
      await noSideScroll(page, `список, ${width}, ${t}`);

      await parts.getByRole("button", { name: "Документ", exact: true }).click();
      const doc = page.getByRole("radiogroup", { name: "Состояние документа" });
      await expect(page.getByRole("heading", { name: "Приёмка № 14" })).toBeVisible();
      // Замечание 157: в позициях — товары; у проведённого — «⋯» без корзины; история; конфликт версий; без «Отменён».
      await expect(page.getByRole("table", { name: "Позиции документа" })).toContainText("Ботильоны замшевые");
      await expect(page.getByRole("table", { name: "История документа" })).toBeVisible();
      await expect(doc.getByRole("radio", { name: "Отменён" })).toHaveCount(0);
      await doc.getByRole("radio", { name: "Проведена" }).click();
      await expect(page.getByRole("button", { name: /Удалить/ })).toHaveCount(0);
      await doc.getByRole("radio", { name: "Конфликт версий" }).click();
      await expect(page.getByRole("button", { name: "Загрузить заново" })).toBeVisible();
      await doc.getByRole("radio", { name: "Загрузка" }).click();
      await expect(page.getByLabel("Загрузка приёмки")).toBeVisible();
      await noSideScroll(page, `документ, ${width}, ${t}`);

      await parts.getByRole("button", { name: "Карточка", exact: true }).click();
      await expect(page.getByRole("region", { name: "Фото и данные" })).toContainText("Остаток");
      await page.getByRole("radiogroup", { name: "Состояние карточки" }).getByRole("radio", { name: "Без фото" }).click();
      await expect(page.getByRole("region", { name: "Данные", exact: true })).toContainText("Поставщик");
      await noSideScroll(page, `карточка, ${width}, ${t}`);

      await parts.getByRole("button", { name: "Настройки", exact: true }).click();
      await page.getByRole("radiogroup", { name: "Состояние настроек" }).getByRole("radio", { name: "Ошибка в поле" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Введите название магазина" })).toBeVisible();
      await noSideScroll(page, `настройки, ${width}, ${t}`);

      // Замечание 159: вход — выбор сотрудника и цифры; есть ошибка, регистрация и смена PIN.
      await parts.getByRole("button", { name: "Вход", exact: true }).click();
      await expect(page.getByRole("region", { name: "Вход", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Сотрудник", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "5", exact: true })).toBeVisible();
      const entry = page.getByRole("radiogroup", { name: "Экран входа" });
      await entry.getByRole("radio", { name: "Неверный PIN" }).click();
      await expect(page.getByText("Неверный PIN-код")).toBeVisible();
      await entry.getByRole("radio", { name: "Регистрация компьютера" }).click();
      await expect(page.getByRole("heading", { name: "Регистрация компьютера" })).toBeVisible();
      await entry.getByRole("radio", { name: "Смена PIN-кода" }).click();
      await expect(page.getByRole("heading", { name: "Задайте свой PIN-код" })).toBeVisible();
      await noSideScroll(page, `вход, ${width}, ${t}`);

      // Замечание 158: панель — «Изменить товар»; переключатель состояний того же вида, что на других вкладках.
      await parts.getByRole("button", { name: "Панель", exact: true }).click();
      const pstate = page.getByRole("radiogroup", { name: "Состояние панели" });
      const panel = page.getByRole("dialog", { name: "Изменить товар" });
      await page.getByRole("button", { name: "Открыть панель" }).click();
      await panel.getByRole("button", { name: "Сохранить" }).click();
      await expect(panel).toHaveCount(0);
      await pstate.getByRole("radio", { name: "С ошибкой" }).click();
      await page.getByRole("button", { name: "Открыть панель" }).click();
      await expect(panel.getByText("Введите название")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
      await pstate.getByRole("radio", { name: "Только просмотр" }).click();
      await page.getByRole("button", { name: "Открыть панель" }).click();
      await page.getByRole("dialog", { name: "Товар" }).getByRole("button", { name: "Закрыть" }).last().click();
      await expect(page.getByRole("dialog", { name: "Товар" })).toHaveCount(0);

      await parts.getByRole("button", { name: "Окна", exact: true }).click();
      await page.getByRole("radiogroup", { name: "Вид окна" }).getByRole("radio", { name: "С PIN-кодом" }).click();
      await page.getByRole("button", { name: "Открыть окно" }).click();
      await expect(page.getByRole("dialog", { name: "Провести приёмку № 14?" })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog", { name: "Провести приёмку № 14?" })).toHaveCount(0);
    }
  }

  // Ушли с витрины — снова тема сотрудника.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await expect(page.getByRole("heading", { name: "Витрина ui-kit" })).toHaveCount(0);
  if (before) await expect(root(page)).toHaveAttribute("data-theme", before);
  else await expect(root(page)).not.toHaveAttribute("data-theme", /.+/);
});

test("витрины ui-kit нет у продавца — ни в меню магазина, ни по прямому адресу", async ({ page }) => {
  await enter(page, "Татьяна — Продавец", "5937");
  await storeMenu(page);
  await expect(page.getByRole("menuitem", { name: "Мой профиль" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Витрина ui-kit" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    window.location.hash = "#/kit";
  });
  await page.waitForTimeout(500);
  await expect(page.getByRole("heading", { name: "Витрина ui-kit" })).toHaveCount(0);
});

/** Таблицы, которые прокручиваются вбок: подпись, на сколько px шире, ширины столбцов — для поиска причины. */
async function wideTables(page: Page): Promise<string[]> {
  return page.locator(".uk-table-wrap").evaluateAll((ws) =>
    ws
      .filter((w) => w.scrollWidth > w.clientWidth + 1)
      .map((w) => {
        const cols = [...w.querySelectorAll("thead th")].map((th) => `${(th.textContent ?? "").trim() || "□"} ${Math.round(th.getBoundingClientRect().width)}`);
        return `«${w.querySelector("caption")?.textContent ?? "таблица"}»: шире на ${w.scrollWidth - w.clientWidth} px (окно ${w.clientWidth}; ${cols.join(", ")})`;
      }),
  );
}

test("аудит b1.7: на 1440 и 1280 таблицы списков и карточки товара не прокручиваются вбок", async ({ page }) => {
  await enter(page);
  const tabs = ["Товары", "Приёмка", "Списание", "Переоценка", "Места хранения", "Поставщики"];
  const found: string[] = [];
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const tab of tabs) {
      const [section, strip] = tab === "Поставщики" ? ["Контрагенты", "Разделы контрагентов"] : ["Склад", "Разделы склада"];
      await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: section }).click();
      await page.getByRole("navigation", { name: strip }).getByRole("link", { name: tab, exact: true }).click();
      await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
      await expect(page.locator(".uk-table-wrap").first()).toBeVisible();
      for (const w of await wideTables(page)) found.push(`${width} · ${tab}: ${w}`);
      if (tab === "Товары") {
        await page.locator("table.uk-table tbody a.uk-rowlink").first().click();
        await expect(page.getByRole("region", { name: "Фото и данные" })).toBeVisible();
        for (const w of await wideTables(page)) found.push(`${width} · карточка товара: ${w}`);
      }
    }
  }
  expect(found).toEqual([]);
});

test("аудит b1.7: на 640 меню магазина открывается поверх выехавшего меню и затемнения", async ({ page }) => {
  await enter(page);
  await page.setViewportSize({ width: 640, height: 900 });
  await page.getByRole("button", { name: "Меню: полное, иконки или скрытое" }).click();
  await expect(page.locator(".uk-sb__dim")).toBeVisible();
  await storeMenu(page);
  const item = page.getByRole("menuitem", { name: "Мой профиль" });
  await expect(item).toBeVisible();
  // Сверху в точке пункта — сам пункт, а не затемнение.
  const top = await item.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return Boolean(at && (at === el || el.contains(at)));
  });
  expect(top, "пункт меню магазина закрыт затемнением").toBe(true);
  await item.click();
  await expect(page.getByRole("dialog", { name: "Мой профиль" })).toBeVisible();
});
