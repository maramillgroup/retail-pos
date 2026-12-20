import { expect, test, type Page } from "@playwright/test";
import { addDemoProductCard } from "./demo-product-card";
import { importXlsx } from "./demo-import";
import { addDemoProducts } from "./demo-products";
import { addDemoRevaluations } from "./demo-revaluations";
import { PNG, addDemoWriteoffs, addDraftStates } from "./demo-writeoffs";
import { clickPost, closePanel, labelPair, pair, pick, printShot, scanCode, shots, typePin, docMenu } from "./helpers";
import { readSeed } from "./seed";

const seed = readSeed();

/**
 * Склад (веха В1): приход с новым товаром → проведение с PIN → этикетки → списание по FIFO.
 * Запускается после login.spec: у Дарьи уже свой PIN 4821.
 */
test.describe.serial("склад: приход, этикетки, списание", () => {
  let page: Page;
  let revalueDemo: Awaited<ReturnType<typeof addDemoRevaluations>>;
  let mixedNo = 0;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto("/");
    await page.getByLabel("E-mail владельца").fill(seed.email);
    await page.getByLabel("Пароль").fill(seed.password);
    await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
    await pick(page, "Сотрудник", "Дарья С. — Владелец");
    await typePin(page, "4821");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  });

  test("приход: новый товар из формы, размеры диапазоном, итоги от сервера", async () => {
    await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
    const tabs = page.getByRole("navigation", { name: "Разделы склада" });
    await expect(tabs.getByRole("link")).toHaveText(["Товары", "Приход", "Списание", "Места хранения", "Переоценка", "Поставщики"]);
    // «Склад» открывается на «Товарах» (ADR-0026); товаров ещё нет — «Товаров пока нет», без «+» (товар создаётся в приходе).
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Товары");
    await expect(page.getByText("Товаров пока нет — они появятся после первого прихода")).toBeVisible();
    await shots(page, "06p-products-empty");
    await tabs.getByRole("link", { name: "Приход" }).click();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Приход");
    await expect(page.getByRole("button", { name: "Фильтры" })).toHaveText("1");
    // Приходов нет совсем — «Приходов пока нет» и кнопка создания (ТЗ 8.6).
    await expect(page.getByText("Приходов пока нет")).toBeVisible();
    await shots(page, "06-receipts-empty");

    // Поставщики (ADR-0016): пусто → новый поставщик → карточка → фильтры; затем он выбирается в приходе.
    await tabs.getByRole("link", { name: "Поставщики" }).click();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Поставщики");
    await expect(page.getByText("Поставщиков пока нет")).toBeVisible();
    await shots(page, "05a-suppliers-empty");
    // БИН — разные: одинаковый БИН сервер считает тем же поставщиком (замечание 14).
    for (const [name, city, contact, bin] of [
      ["Обувь Опт", "Алматы", "Ерлан", "100000000001"],
      ["Сапоги Плюс", "Астана", "Марина", "200000000002"],
    ]) {
      await page.getByRole("button", { name: "Новый поставщик", exact: true }).click();
      const card = page.getByRole("dialog", { name: "Новый поставщик" });
      await card.getByRole("button", { name: "Сохранить" }).click();
      await expect(card.getByRole("alert")).toContainText("Введите название поставщика");
      await card.getByLabel("Название").fill(name);
      await card.getByLabel("БИН / ИИН").fill(bin);
      await card.getByLabel("Контактное лицо").fill(contact);
      await card.getByLabel("Телефон").fill("+7 701 111 22 33");
      await card.getByLabel("Город").fill(city);
      await card.getByRole("button", { name: "Сохранить" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    const suppliers = page.getByRole("table", { name: "Поставщики" });
    await expect(suppliers.getByRole("row")).toHaveCount(3);
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toHaveText(/^(Найдено|Всего): 2 поставщика · сумма закупок за год 0\s₸$/);
    await pair(page, "Suppliers", "01-default");
    await page.getByRole("button", { name: "Фильтры" }).click();
    await pair(page, "Suppliers", "02-filters");
    await pick(page, "Город", "Алматы");
    // «Показать N поставщиков», как в других списках (замечание 71 к b1.2).
    await page.getByRole("button", { name: "Показать 1 поставщик", exact: true }).click();
    await expect(suppliers.getByRole("row")).toHaveCount(2);
    await page.getByRole("button", { name: "Убрать фильтр «Алматы»" }).click();
    await expect(suppliers.getByRole("row")).toHaveCount(3);
    await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "Suppliers", "03-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    await pair(page, "Suppliers", "04-share");
    await page.getByRole("dialog", { name: "Поставщики" }).getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "Suppliers", "07-share-save");
    await page.keyboard.press("Escape");
    await suppliers.getByRole("checkbox", { name: "Выбрать строку" }).first().check();
    await pair(page, "Suppliers", "06-selected");
    await suppliers.getByRole("checkbox", { name: "Выбрать строку" }).first().uncheck();
    await suppliers.getByRole("button", { name: "Обувь Опт", exact: true }).click();
    const opened = page.getByRole("dialog", { name: "Обувь Опт" });
    await expect(opened.getByLabel("Контактное лицо")).toHaveValue("Ерлан");
    await expect(opened.getByRole("link", { name: "Приходы этого поставщика ›" })).toBeVisible();
    await pair(page, "Suppliers", "05-row-panel");
    await shots(page, "05b-suppliers-card");
    await opened.getByLabel("Условия").fill("Отсрочка 14 дней");
    await opened.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await shots(page, "05c-suppliers");

    // Места хранения (ADR-0016): пусто → стеллаж с новой зоной → новое место с описанием.
    await tabs.getByRole("link", { name: "Места хранения" }).click();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Места хранения");
    await expect(page.getByText("Мест пока нет")).toBeVisible();
    await shots(page, "05d-places-empty");
    await page.getByRole("button", { name: "+ Новый стеллаж" }).click();
    const rack = page.getByRole("dialog", { name: "Новый стеллаж" });
    await pick(rack, /^Зона/, "+ Новая зона…");
    await rack.getByLabel(/^Буква зоны/).fill("A");
    await rack.getByLabel(/^Название зоны/).fill("Торговый зал");
    await rack.getByLabel(/^Стеллаж/).fill("1");
    await expect(rack.getByText("Будут созданы места: 1")).toBeVisible();
    await rack.getByLabel("Сразу напечатать метки").uncheck();
    await rack.getByRole("button", { name: "Создать места · 1" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Новое место" }).click();
    await page.getByRole("menuitem", { name: "Новое место" }).click();
    const place = page.getByRole("dialog", { name: "Новое место" });
    await place.getByLabel(/^Стеллаж/).fill("2");
    await expect(place.getByText("LA2")).toBeVisible();
    await place.getByLabel("Описание").fill("у примерочной");
    await place.getByRole("button", { name: "Добавить место" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "с товаром" })).toHaveText(/^(Найдено|Всего): 2 места · с товаром 0 · пустых 2$/);
    await tabs.getByRole("link", { name: "Приход" }).click();
    await page.getByRole("button", { name: "+ Новый приход", exact: true }).click();
    // Номер выдаётся при первом сохранении с товаром (замечание 34 к b1.2): пока товаров нет — «Новый приход».
    await expect(page.getByRole("heading", { name: "Новый приход", level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Приход›Новый приход");

    // Новый приход: панель шапки открывается сама — поставщика выбирают первым (ADR-0015).
    const head = page.getByRole("dialog", { name: "Новый приход", exact: true });
    await expect(head).toBeVisible();
    await pair(page, "Receipt", "01-default", "00-head");
    await pick(head, "Поставщик", "Обувь Опт");
    await head.getByLabel("№ накладной").fill("НК-17");
    // Правила дат (замечания 6 и 27 к b1.2): ошибка — у поля, понятным текстом; будущая дата — нельзя.
    await head.getByLabel("Дата прихода").fill("31.02.2026");
    await head.getByRole("button", { name: "Сохранить" }).click();
    await expect(head.getByRole("alert")).toHaveText("Такой даты нет");
    await head.getByLabel("Дата прихода").fill("01.01.2099");
    await head.getByRole("button", { name: "Сохранить" }).click();
    await expect(head.getByRole("alert")).toHaveText("Дата прихода не может быть позже сегодняшней");
    // Дата набирается как удобно: «1.12.26» → «01.12.2026».
    await head.getByLabel("Дата накладной").fill("1.12.26");
    await head.getByLabel("Дата накладной").blur();
    await expect(head.getByLabel("Дата накладной")).toHaveValue("01.12.2026");
    await head.getByLabel("Дата прихода").fill(new Date().toLocaleDateString("ru-RU"));
    await head.getByRole("button", { name: "Сохранить" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Позиций нет. Отсканируйте товар или нажмите «+»")).toBeVisible();
    await expect(page.getByRole("button", { name: "Провести" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Провести" })).toHaveAttribute("data-tip", "Добавьте хотя бы один товар");
    await shots(page, "07a-receipt-empty");

    // Новый товар: карточка, диапазон размеров, количество, цены; наценка и «ниже закупочной».
    await page.getByRole("button", { name: "Добавить товар" }).click();
    const panel = page.getByRole("dialog", { name: "Добавить товар" });
    await pair(page, "Receipt", "02-add");
    await panel.getByLabel(/^Название\*?$/).fill("Ботильоны замша");
    await panel.getByLabel(/^Артикул\*?$/).fill("BT-001");
    await panel.getByLabel(/^Тип\*?$/).fill("Ботильоны");
    await panel.getByLabel("Цвет").fill("чёрный");
    await panel.getByRole("button", { name: "+ Добавить характеристику" }).click();
    await panel.getByLabel("Название характеристики").fill("Высота каблука");
    await panel.getByLabel("Значение").fill("7 см");
    await pick(panel, "Размеры от", "37");
    await pick(panel, "Размеры до", "38");
    const more = (size: string) => panel.getByRole("group", { name: `Количество, размер ${size}`, exact: true }).getByRole("button", { name: "Больше" });
    await more("37").click();
    await more("37").click();
    for (let i = 0; i < 3; i++) await more("38").click();
    await panel.getByRole("button", { name: "Добавить в приход · 5" }).click();
    // Закупочная необязательна (замечание 24 к b1.2) — первой ошибкой будет цена продажи.
    await expect(panel.getByRole("alert")).toContainText("Введите цену продажи");
    // Курсор уходит к полю с ошибкой на следующем кадре — сначала дождаться, иначе набор попадёт в «Цену продажи».
    await expect(panel.getByLabel("Цена продажи")).toBeFocused();
    await panel.getByLabel("Закупочная цена, за ед.").fill("12000");
    await expect(panel.getByLabel("Закупочная цена, за ед.")).toHaveValue("12 000");
    await panel.getByLabel("Цена продажи").fill("10000");
    await expect(panel.getByLabel("Закупочная цена, за ед.")).toHaveValue("12 000");
    await expect(panel.getByText("Ниже закупочной на 2 000 ₸")).toBeVisible();
    await panel.getByLabel("Цена продажи").fill("24000");
    await panel.getByLabel("Место").fill("A1");
    await expect(panel.getByText("Наценка: 12 000 ₸ · 100 %")).toBeVisible();
    await panel.getByRole("button", { name: "Добавить в приход · 5" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const lines = page.getByRole("table", { name: "Позиции документа" });
    await expect(lines.getByRole("row")).toHaveCount(3);
    const totals = page.getByRole("region", { name: "Итоги" });
    await expect(totals).toContainText("Количество: 5");
    await expect(totals).toContainText("Сумма закупа: 60 000 ₸");
    await expect(totals).toContainText("В ценах продажи: 120 000 ₸");
    await expect(totals).toContainText("Наценка: 100 %");
    await expect(page.getByText(/^Сохранено · \d\d:\d\d$/)).toBeVisible();
    await pair(page, "Receipt", "01-default");
    await shots(page, "07-receipt-draft");

    // Строка открывает «Изменить товар»: товар этого черновика правится целиком.
    await lines.getByRole("button", { name: "Ботильоны замша, размер 37", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Изменить товар" });
    await expect(edit.getByLabel(/^Название\*?$/)).toHaveValue("Ботильоны замша");
    await expect(edit.getByLabel("Значение")).toHaveValue("7 см");
    await pair(page, "Receipt", "05-row-panel");
    await edit.getByLabel(/^Название\*?$/).fill("Ботильоны замша, чёрные");
    await edit.getByRole("button", { name: "Сохранить · 5 пар" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(lines).toContainText("Ботильоны замша, чёрные");

    await page.getByRole("region", { name: "Позиции" }).getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "Receipt", "03-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    await pair(page, "Receipt", "04-share");
    await page.getByRole("dialog", { name: "Приход № 1" }).getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "Receipt", "07-share-save");
    await page.keyboard.press("Escape");
  });

  test("проведение с PIN: неверный PIN, затем проведён; история", async () => {
    await page.getByRole("button", { name: "Провести" }).click();
    const dialog = page.getByRole("dialog", { name: "Провести приход" });
    await pair(page, "Receipt", "06-confirm-post", "06-confirm-post-pin");
    await dialog.getByLabel("PIN-код").fill("1357");
    await dialog.getByRole("button", { name: "Подтвердить" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Неверный PIN-код");
    await dialog.getByLabel("PIN-код").fill("4821");
    await dialog.getByRole("button", { name: "Подтвердить" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Проведён");
    await expect(page.getByText("Остатки увеличены, товары в продаже.")).toBeVisible();
    const history = page.getByRole("table", { name: "История документа" });
    await expect(history).toContainText("Проведение");
    await expect(history).toContainText("PIN-код");
    await pair(page, "Receipt", "06-confirm-post");
    await shots(page, "08-receipt-posted");

    // Проведённый приход по макету ReceiptDone: история — старые записи сверху, панель товара — только просмотр.
    await expect(history.getByRole("row").nth(1)).toContainText("Создание");
    await expect(history.getByRole("row").last()).toContainText("Проведение");
    await pair(page, "ReceiptDone", "01-default");
    await page.getByRole("region", { name: "Позиции" }).getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "ReceiptDone", "02-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    await pair(page, "ReceiptDone", "03-share");
    await page.getByRole("dialog", { name: "Приход № 1" }).getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "ReceiptDone", "06-share-save");
    await page.keyboard.press("Escape");
    await page.getByRole("table", { name: "Позиции документа" }).getByRole("button", { name: "Ботильоны замша, чёрные, размер 37", exact: true }).click();
    const view = page.getByRole("dialog", { name: "Товар" });
    await expect(view.getByRole("group", { name: "Количество, размер 37", exact: true })).toHaveText("2");
    await expect(view.getByRole("button", { name: "Больше" })).toHaveCount(0);
    // «Карточка товара ›» ведёт в карточку товара (ADR-0027).
    await expect(view.getByRole("link", { name: "Карточка товара ›" })).toHaveAttribute("href", /^#\/stock\/products\/[0-9a-f-]+$/);
    await pair(page, "ReceiptDone", "04-row-panel");
    await view.getByRole("button", { name: "Характеристики и описание" }).click();
    await expect(view.getByText("Высота каблука")).toBeVisible();
    await shots(page, "08d-receipt-posted-product");
    await view.getByRole("button", { name: "Закрыть" }).last().click();

    // Окно отмены проведения: причина из справочника под PIN (ADR-0017); здесь — только снимок, отмена — в конце.
    await docMenu(page, "Отменить проведение");
    const cancel = page.getByRole("dialog", { name: "Отменить проведение прихода?" });
    await expect(cancel.getByLabel("PIN-код")).toBeVisible();
    await expect(cancel.getByLabel(/^Причина отмены/)).toBeVisible();
    await pair(page, "ReceiptDone", "05-confirm-unpost");
    await cancel.getByRole("button", { name: "Отмена" }).click();

    // Сводка поставщика после проведения (ADR-0016): 1 приход, закуп за год 60 000 ₸, дата прихода.
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Поставщики" }).click();
    const row = page.getByRole("table", { name: "Поставщики" }).getByRole("row", { name: /Обувь Опт/ });
    await expect(row).toContainText("+7 701 111 22 33");
    await expect(row).toContainText("60 000 ₸");
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toHaveText(/^(Найдено|Всего): 2 поставщика · сумма закупок за год 60\s000\s₸$/);
    await shots(page, "08b-suppliers-after-receipt");
    await row.getByRole("button", { name: "Обувь Опт", exact: true }).click();
    await page.getByRole("link", { name: "Приходы этого поставщика ›" }).click();
    await expect(page.getByRole("table", { name: "Приходы" }).getByRole("row")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Убрать фильтр «Обувь Опт»" })).toBeVisible();
    await page.getByRole("link", { name: "Приход № 1" }).click();

    // Место A1 после проведения: 1 товар, 5 пар; панель места — «На этом месте», метка «LA1».
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Места хранения" }).click();
    const places = page.getByRole("table", { name: "Места хранения" });
    await expect(places.getByRole("row")).toHaveCount(3);
    await expect(page.getByRole("status").filter({ hasText: "с товаром" })).toHaveText(/^(Найдено|Всего): 2 места · с товаром 1 · пустых 1$/);
    await pair(page, "Places", "01-default");
    await page.getByRole("button", { name: "Фильтры" }).click();
    await pair(page, "Places", "02-filters");
    await pick(page, "Товар на месте", "Пустые");
    await page.getByRole("button", { name: "Показать", exact: true }).click();
    await expect(places.getByRole("row")).toHaveCount(2);
    await page.getByRole("button", { name: "Убрать фильтр «Пустые»" }).click();
    await page.getByRole("button", { name: "Новое место" }).click();
    await pair(page, "Places", "03-plus-menu");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "Places", "04-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    await pair(page, "Places", "05-share");
    await page.getByRole("dialog", { name: "Места хранения" }).getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "Places", "08-share-save");
    await page.keyboard.press("Escape");
    await places.getByRole("checkbox", { name: "Выбрать строку" }).first().check();
    await expect(page.getByText("Выбрано: 1 · 5 пар")).toBeVisible();
    await pair(page, "Places", "07-selected");
    await places.getByRole("checkbox", { name: "Выбрать строку" }).first().uncheck();
    await shots(page, "08f-places");
    await places.getByRole("button", { name: "Место A1", exact: true }).click();
    const a1 = page.getByRole("dialog", { name: "Место A1" });
    await expect(a1.getByText("На этом месте · 1 тов.")).toBeVisible();
    await expect(a1.getByRole("table", { name: "Товары на месте" }).locator(".uk-szp__p")).toHaveText(["37", "38"]);
    await expect(a1.getByText("Чтобы убрать место, сначала переложите товар")).toBeVisible();
    await expect(a1.getByRole("img", { name: "Штрихкод LA1" })).toBeVisible();
    await pair(page, "Places", "06-row-panel");
    await shots(page, "08c-place-panel");
    await page.keyboard.press("Escape");
    await page.goBack();
    await page.goBack();
  });

  test("этикетки по приходу: 5 штук, печать отмечается в документе", async () => {
    await page.getByRole("link", { name: "Печать этикеток" }).click();
    await expect(page.getByRole("heading", { name: "Печать этикеток" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Этикетки к печати" }).getByRole("row")).toHaveCount(3);
    await expect(page.getByText("К печати: 5")).toBeVisible();
    await expect(page.getByRole("img", { name: /Штрихкод 2\d{12}/ }).first()).toBeVisible();
    await shots(page, "09-labels");
    await page.evaluate(() => {
      window.print = () => undefined;
    });
    await page.getByRole("button", { name: "Печать · 5" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Отправлено на печать: 5" })).toBeVisible();

    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приход" }).click();
    const list = page.getByRole("table", { name: "Приходы" });
    await expect(list).toContainText("Ботильоны 5 пар");
    await expect(list).toContainText("1 товар · 5 пар");
    await expect(list).toContainText("Напечатаны");
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toHaveText(/^(Найдено|Всего): 1 приход · проведено 5 пар на 60\s000\s₸$/);
    await shots(page, "10-receipts");

    // Пары «макет | программа» в состояниях макета ReceiptList (§12.7, шаг 6).
    await pair(page, "ReceiptList", "01-default");
    await page.getByRole("button", { name: "Фильтры" }).click();
    await pair(page, "ReceiptList", "02-filters");
    await page.getByRole("button", { name: "Фильтры" }).click();
    await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "ReceiptList", "04-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    await pair(page, "ReceiptList", "05-share");
    await page.getByRole("dialog", { name: "Приходы" }).getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "ReceiptList", "07-share-save");
    await page.keyboard.press("Escape");
    await list.getByRole("checkbox", { name: "Выбрать строку" }).check();
    await pair(page, "ReceiptList", "06-selected");
    await list.getByRole("checkbox", { name: "Выбрать строку" }).uncheck();

    // Фильтр «Статус: Черновик» — ничего не найдено; таблетка снимает фильтр.
    await page.getByRole("button", { name: "Фильтры" }).click();
    await pick(page, "Статус", "Черновик");
    await expect(page.getByRole("button", { name: "Показать 0 приходов" })).toBeVisible();
    await page.getByRole("button", { name: "Показать 0 приходов" }).click();
    await expect(page.getByText("Ничего не найдено. Измените поиск или фильтры")).toBeVisible();
    await shots(page, "10b-receipts-not-found");
    await page.getByRole("button", { name: "Убрать фильтр «Черновик»" }).click();
    await expect(list.getByRole("row")).toHaveCount(2);

    // Выбор строки — «Выбрано» и число на «Поделиться»; вся строка открывает документ.
    await list.getByRole("checkbox", { name: "Выбрать строку" }).check();
    await expect(page.getByText("Выбрано: 1 · 5 пар · сумма закупа 60 000 ₸")).toBeVisible();
    await expect(page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" })).toHaveText("1");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    const share = page.getByRole("dialog", { name: "Приходы" });
    await share.getByRole("radio", { name: "Сохранить как" }).click();
    await share.getByRole("radio", { name: "Excel" }).click();
    const download = page.waitForEvent("download");
    await share.getByRole("button", { name: "Сохранить Excel" }).click();
    expect((await download).suggestedFilename()).toMatch(/^Приходы_\d\d\.\d\d\.\d{4}\.xlsx$/);
    await list.getByRole("link", { name: "Приход № 1" }).click();
    await expect(page.getByRole("heading", { name: "Приход № 1", level: 1 })).toBeVisible();
    await page.goBack();
  });

  test("списание: поиск товара, размер, причина; себестоимость по партии", async () => {
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Списание" }).click();
    // Списаний нет совсем — «Списаний пока нет» и кнопка создания (ТЗ 8.6).
    await expect(page.getByText("Списаний пока нет")).toBeVisible();
    await shots(page, "11a-writeoffs-empty");
    await page.getByRole("button", { name: "+ Новое списание" }).click();
    // Черновик списания по макету WriteoffDoc (ADR-0019): поиск по складу, размер кнопкой, причина, расчёт себестоимости.
    await expect(page.getByRole("heading", { name: "Новое списание", level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Списание›Новое списание");
    await expect(page.getByRole("button", { name: "Провести" })).toHaveAttribute("data-tip", "Добавьте хотя бы один товар");
    await page.getByRole("button", { name: "Добавить товар" }).click();
    const panel = page.getByRole("dialog", { name: "Добавить товар" });
    await panel.getByLabel("Найдите товар").fill("Ботил");
    const size37 = panel.getByRole("button", { name: "Ботильоны замша, чёрные, размер 37", exact: true });
    await expect(size37).toBeVisible();
    await pair(page, "WriteoffDoc", "02-add");
    await size37.click();
    await panel.getByRole("button", { name: "Добавить в списание · 1" }).click();
    await expect(panel.getByRole("alert")).toHaveText("Выберите причину");
    await panel.getByRole("radio", { name: "Брак" }).click();
    await panel.getByRole("button", { name: "Добавить в списание · 1" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const wlines = page.getByRole("table", { name: "Позиции документа" });
    await expect(wlines).toContainText("Брак");
    await expect(wlines).toContainText("−12 000 ₸");
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("По себестоимости: −12 000 ₸");
    await expect(page.getByText(/^Сохранено · \d\d:\d\d$/)).toBeVisible();
    // Всплывающая надпись «Добавлено в списание» гаснет сама — на парах её нет, как в макете.
    await expect(page.getByRole("status").filter({ hasText: "Добавлено в списание" })).toHaveCount(0, { timeout: 6000 });
    await pair(page, "WriteoffDoc", "01-default");
    await page.getByRole("region", { name: "Позиции" }).getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "WriteoffDoc", "03-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    await pair(page, "WriteoffDoc", "04-share");
    await page.getByRole("dialog", { name: "Списание № 1" }).getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "WriteoffDoc", "07-share-save");
    await page.keyboard.press("Escape");
    await wlines.getByRole("button", { name: "Ботильоны замша, чёрные, размер 37, Брак", exact: true }).click();
    const editPanel = page.getByRole("dialog", { name: "Изменить товар" });
    await expect(editPanel.getByRole("radio", { name: "Брак" })).toHaveAttribute("aria-checked", "true");
    await pair(page, "WriteoffDoc", "05-row-panel");
    // Как в макете WriteoffDone: фото брака и комментарий — продавец добавляет их до проведения.
    await editPanel.locator('input[type="file"]').setInputFiles({ name: "brak.png", mimeType: "image/png", buffer: PNG });
    await expect(editPanel.getByRole("img", { name: "фото брака 1" })).toBeVisible();
    await editPanel.getByLabel("Комментарий").fill("Разошёлся шов на голенище");
    await editPanel.getByRole("button", { name: "Сохранить · 1 пара" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(wlines).toContainText("1 фото");
    await expect(page.getByText(/^Сохранено · \d\d:\d\d$/)).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Изменено в списании" })).toHaveCount(0, { timeout: 6000 });

    await page.getByRole("button", { name: "Провести" }).click();
    const dialog = page.getByRole("dialog", { name: "Провести списание" });
    await pair(page, "WriteoffDoc", "06-confirm-post");
    await dialog.getByLabel("PIN-код").fill("4821");
    await dialog.getByRole("button", { name: "Подтвердить" }).click();
    // Проведённое списание по макету WriteoffDone (ADR-0020): до В5 — без «Деньги › Расходы».
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Проведён");
    await expect(page.getByRole("status").filter({ hasText: "Остатки уменьшены." })).toHaveText(/^Проведён \d\d\.\d\d\.\d{4} в \d\d:\d\d\. Остатки уменьшены\.$/);
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("По себестоимости: −12 000 ₸");
    await expect(page.getByRole("button", { name: "Добавить товар" })).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Позиции документа" })).toContainText("1 фото");
    await pair(page, "WriteoffDone", "01-default");
    await page.getByRole("region", { name: "Позиции" }).getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "WriteoffDone", "02-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    await pair(page, "WriteoffDone", "03-share");
    await page.getByRole("dialog", { name: "Списание № 1" }).getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "WriteoffDone", "06-share-save");
    await page.keyboard.press("Escape");
    await page.getByRole("table", { name: "Позиции документа" }).getByRole("button", { name: "Ботильоны замша, чёрные, размер 37, Брак", exact: true }).click();
    const doneView = page.getByRole("dialog", { name: "Товар" });
    // В просмотре причина — таблеткой, без выбора (замечание 52 к b1.6).
    await expect(doneView.getByRole("radio")).toHaveCount(0);
    await expect(doneView.locator(".uk-pill", { hasText: "Брак" })).toBeVisible();
    await expect(doneView.getByRole("button", { name: "Больше" })).toHaveCount(0);
    // Только просмотр: фото и комментарий видны, добавить или убрать фото нельзя.
    await expect(doneView.getByRole("img", { name: "фото брака 1" })).toBeVisible();
    await expect(doneView.getByLabel("Комментарий")).toHaveValue("Разошёлся шов на голенище");
    await expect(doneView.getByLabel("Комментарий")).toHaveAttribute("readonly", "");
    await expect(doneView.getByRole("button", { name: "Добавить фото" })).toHaveCount(0);
    await expect(doneView.getByRole("button", { name: /^Убрать фото/ })).toHaveCount(0);
    await expect(doneView.locator('input[type="file"]')).toHaveCount(0);
    await pair(page, "WriteoffDone", "04-row-panel");
    // Фото крупно из проведённого (ADR-0020 п. 3): одно фото — без «‹ ›» и «1 из 1», убрать нельзя.
    await doneView.getByRole("button", { name: "Открыть фото брака 1 крупно" }).click();
    const doneViewer = page.getByRole("dialog", { name: "Фото брака" });
    await expect(doneViewer).toBeVisible();
    await expect(doneViewer.getByRole("button")).toHaveText(["Закрыть"]);
    await expect(doneViewer).not.toContainText("из");
    await shots(page, "12i-photo-viewer-posted");
    await page.keyboard.press("Escape");
    await expect(doneViewer).toHaveCount(0);
    await expect(doneView).toBeVisible();
    await doneView.getByRole("button", { name: "Закрыть" }).last().click();
    await docMenu(page, "Отменить проведение");
    const unpostDlg = page.getByRole("dialog", { name: "Отменить проведение списания?" });
    await expect(unpostDlg).toContainText("Остатки вернутся к прежним, документ станет черновиком.");
    await expect(unpostDlg.getByLabel(/^Причина отмены/)).toBeVisible();
    await pair(page, "WriteoffDone", "05-confirm-unpost");
    await unpostDlg.getByRole("button", { name: "Отмена" }).click();
    await shots(page, "11-writeoff-posted");

    // Список списаний по макету Writeoff (ADR-0018). Демо-списания № 2–7 — через API из отдельного прихода № 2
    // (разные причины и авторы, «Разные», три и пять товаров, «× 2», фото, черновик); приход № 1 не затрагивается.
    await addDemoWriteoffs(page, seed);
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Списание" }).click();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Списание");
    const list = page.getByRole("table", { name: "Списания" });
    const row = (n: number) => list.getByRole("row").filter({ has: page.getByRole("link", { name: `Списание № ${n}`, exact: true }) });
    await expect(list.getByRole("row")).toHaveCount(8);
    await expect(row(1)).toContainText("Брак");
    await expect(row(1)).toContainText("Ботильоны замша, чёрные · 37");
    await expect(row(1)).toContainText("−12 000 ₸");
    await expect(row(1)).toContainText("Проведён");
    await expect(row(2)).toContainText("Утеря или кража");
    await expect(row(2)).toContainText("Марина");
    await expect(row(3)).toContainText("Разные");
    await expect(row(3)).toContainText("1 фото");
    await expect(row(3)).toContainText("Татьяна");
    await expect(row(4)).toContainText("Туфли лодочки кожа, беж. · 36 × 2");
    await expect(row(4)).toContainText("2 фото");
    await expect(row(4)).toContainText("−35 500 ₸");
    await expect(row(5)).toContainText("Подарок или для себя");
    await expect(row(5)).toContainText("и ещё 2");
    // Черновик — расчётная себестоимость по самой старой партии с остатком (ADR-0018 п. 5).
    await expect(row(7)).toContainText("Черновик");
    await expect(row(7)).toContainText("−11 000 ₸");
    // Итог списка (замечания 180, 247): число документов с черновиками, количество и сумма — только проведённые:
    // 12 000 + 9 000 + 20 500 + 35 500 + 47 000 + 9 000.
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toHaveText(/^(Найдено|Всего): 7 списаний \(1 черновик\) · проведено 14 пар на −133\s000\s₸ по себестоимости$/);
    await pair(page, "Writeoff", "01-default");
    await page.getByRole("button", { name: "Фильтры" }).click();
    await pair(page, "Writeoff", "02-filters");
    // С фото — № 1, № 3, № 4.
    await pick(page, "С фото", "Без фото");
    await expect(page.getByRole("button", { name: "Показать 4 списания" })).toBeVisible();
    await pick(page, "С фото", "С фото");
    await expect(page.getByRole("button", { name: "Показать 3 списания" })).toBeVisible();
    await pick(page, "Причина", "Брак");
    await pick(page, "Поставщик", "Обувь Опт");
    await page.getByRole("button", { name: "Показать 1 списание" }).click();
    await expect(list.getByRole("row")).toHaveCount(2);
    await page.getByRole("button", { name: "Убрать фильтр «Обувь Опт»" }).click();
    await page.getByRole("button", { name: "Убрать фильтр «С фото»" }).click();
    // «Причина = Брак» находит и списание с разными причинами, если брак есть хотя бы в одной строке.
    await expect(list.getByRole("row")).toHaveCount(4);
    await expect(row(3)).toContainText("Разные");
    await shots(page, "11c-writeoffs-reason-brak");
    await page.getByRole("button", { name: "Убрать фильтр «Брак»" }).click();
    await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "Writeoff", "03-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    await pair(page, "Writeoff", "04-share");
    await page.getByRole("dialog", { name: "Списания" }).getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "Writeoff", "06-share-save");
    await page.keyboard.press("Escape");
    await row(3).getByRole("checkbox", { name: "Выбрать строку" }).check();
    await expect(page.getByText("Выбрано: 1 · 2 пары · −20 500 ₸ по себестоимости")).toBeVisible();
    await pair(page, "Writeoff", "05-selected");
    await row(3).getByRole("checkbox", { name: "Выбрать строку" }).uncheck();
    await shots(page, "11b-writeoffs");
    // Проведённое без фото и комментария: в панели «Товар» нет ни «фото брака», ни поля «Комментарий».
    await list.getByRole("link", { name: "Списание № 2", exact: true }).click();
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Проведён");
    await page.getByRole("table", { name: "Позиции документа" }).getByRole("button", { name: "Туфли лодочки кожа, беж., размер 38, Утеря или кража", exact: true }).click();
    const bareView = page.getByRole("dialog", { name: "Товар" });
    await expect(bareView.getByText("фото брака")).toHaveCount(0);
    await expect(bareView.getByText("Комментарий")).toHaveCount(0);
    await shots(page, "11d-writeoff-posted-bare");
    await bareView.getByRole("button", { name: "Закрыть" }).last().click();
    // Состояния черновика (ADR-0019): нехватка остатка, «Другое» с текстом, товар двумя строками с разными
    // причинами, 4 фото. Черновик № 8 — через API (Дарья), из прихода № 1 и прихода № 2.
    const codes = await addDraftStates(page, seed);
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Списание" }).click();
    await list.getByRole("link", { name: "Списание № 8", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Списание № 8", level: 1 })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Не хватает остатка:" })).toHaveText(
      "Не хватает остатка: Дутики зимние, чёрные · 37 — на складе 0, в списании 1",
    );
    await expect(page.getByRole("button", { name: "Провести" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Провести" })).toHaveAttribute("data-tip", "Исправьте количество");
    // Снимки документа — после «Сохранено» (расчёт сервера, а не «…») и без всплывающей надписи прошлого действия.
    const saved = async () => {
      // Пока черновик не сохранён, в сумме строки и в итоге «…»; надпись «Сохранено» может остаться от прошлого раза.
      await expect(page.getByRole("region", { name: "Позиции" })).not.toContainText("…");
      await expect(page.getByRole("region", { name: "Итоги" })).not.toContainText("…");
      await expect(page.getByText(/^Сохранено · \d\d:\d\d$/)).toBeVisible();
    };
    const quiet = async () => {
      await saved();
      await expect(page.locator(".uk-ds__toast")).toHaveCount(0, { timeout: 6000 });
    };
    const draftLines = page.getByRole("table", { name: "Позиции документа" });
    const dline = (name: string) => draftLines.getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });
    await expect(dline("Дутики зимние, чёрные, размер 37, Порча")).toContainText("на складе 0");
    await expect(dline("Ботильоны замша, чёрные, размер 38, Брак")).toContainText("4 фото");
    await expect(dline("Ботильоны замша, чёрные, размер 38, пятно на заднике")).toContainText("пятно на заднике");
    await quiet();
    await shots(page, "12a-writeoff-draft-states");
    // «Другое»: причина своими словами; «фото брака» — только при «Брак» и «Порча» (замечание 86 к b1.6).
    await draftLines.getByRole("button", { name: "Ботильоны замша, чёрные, размер 38, пятно на заднике", exact: true }).click();
    const other = page.getByRole("dialog", { name: "Изменить товар" });
    await expect(other.getByRole("radio", { name: "Другое" })).toHaveAttribute("aria-checked", "true");
    await expect(other.getByLabel(/^Своя причина/)).toHaveValue("пятно на заднике");
    await expect(other.locator('input[type="file"]')).toHaveCount(0);
    await quiet();
    await shots(page, "12b-writeoff-other");
    await closePanel(other);
    // 4 фото — «+» скрыт; в панели — актуальный остаток размера.
    await draftLines.getByRole("button", { name: "Ботильоны замша, чёрные, размер 38, Брак", exact: true }).click();
    const four = page.getByRole("dialog", { name: "Изменить товар" });
    await expect(four.getByRole("img", { name: /^фото брака \d$/ })).toHaveCount(4);
    await expect(four.getByRole("button", { name: "Добавить фото" })).toHaveCount(0);
    await quiet();
    await shots(page, "12c-writeoff-4-photos");
    // Фото крупно (ADR-0020 п. 3): «1 из 4», стрелки, Esc закрывает только окно фото.
    await four.getByRole("button", { name: "Открыть фото брака 1 крупно" }).click();
    const photo = page.getByRole("dialog", { name: "Фото брака" });
    await expect(photo).toContainText("1 из 4");
    await photo.getByRole("button", { name: "Следующее фото" }).click();
    await expect(photo).toContainText("2 из 4");
    await page.keyboard.press("ArrowLeft");
    await expect(photo).toContainText("1 из 4");
    await shots(page, "12h-photo-viewer");
    await page.keyboard.press("Escape");
    await expect(photo).toHaveCount(0);
    await expect(four).toBeVisible();
    await four.getByRole("button", { name: "Сохранить · 1 пара" }).click();

    // Сканер — ввод с клавиатуры: цифры кода и Enter, фокус не в поле ввода.
    const scan = async (code: string) => {
      await page.getByRole("heading", { name: "Списание № 8", level: 1 }).click();
      await scanCode(page, code);
    };
    const toast = page.locator(".uk-ds__toast");
    // 1) Размера нет в черновике: панель с этим размером, 1 пара; причину выбирают сами (по умолчанию не выбрана).
    await scan(codes.boots37);
    const scanned = page.getByRole("dialog", { name: "Добавить товар" });
    await expect(scanned.getByRole("textbox", { name: "Количество, размер 37: количество", exact: true })).toHaveValue("1");
    await expect(scanned.getByRole("radio", { checked: true })).toHaveCount(0);
    await quiet();
    await shots(page, "12d-scan-known");
    await scanned.getByRole("radio", { name: "Брак" }).click();
    await scanned.getByRole("button", { name: "Добавить в списание · 1" }).click();
    await expect(dline("Ботильоны замша, чёрные, размер 37, Брак")).toBeVisible();
    // Размер вошёл в группу «Ботильоны + Брак»: её 4 фото остались и видны у обеих строк.
    await expect(dline("Ботильоны замша, чёрные, размер 38, Брак")).toContainText("4 фото");
    await expect(dline("Ботильоны замша, чёрные, размер 37, Брак")).toContainText("4 фото");
    await expect(draftLines.getByRole("row")).toHaveCount(5);
    // 2а) Размер в нескольких строках с разными причинами (38: «Брак» и «пятно на заднике»): «Добавить товар»
    //     с этим размером, 1 пара, причина не выбрана — в чужую причину пара не уходит (ADR-0019 п. 7).
    await saved();
    await scan(codes.boots38);
    const again = page.getByRole("dialog", { name: "Добавить товар" });
    await expect(again.getByRole("textbox", { name: "Количество, размер 38: количество", exact: true })).toHaveValue("1");
    await expect(again.getByRole("radio", { checked: true })).toHaveCount(0);
    await quiet();
    await shots(page, "12e-scan-repeat-many-lines");
    await closePanel(again);
    await expect(draftLines.getByRole("row")).toHaveCount(5);
    // 2б) Размер в одной строке: +1 к ней, новой строки нет. Убираем строку «пятно на заднике» — 38 остаётся в одной.
    await dline("Ботильоны замша, чёрные, размер 38, пятно на заднике").getByRole("button", { name: /^Убрать из документа/ }).click();
    await expect(draftLines.getByRole("row")).toHaveCount(4);
    await saved();
    await scan(codes.boots38);
    await expect(toast).toHaveText("+1: Ботильоны замша, чёрные · 38 — в списании 2");
    await expect(draftLines.getByRole("row")).toHaveCount(4);
    await expect(dline("Ботильоны замша, чёрные, размер 38, Брак").getByRole("cell").nth(2)).toHaveText("2");
    // Снимок — после «Сохранено»: в сумме строки и в итоге расчёт сервера, а не «…».
    await saved();
    await shots(page, "12e-scan-repeat-one-line");
    // 3) Неизвестный код: сообщение, черновик не меняется.
    await saved();
    await scan("2999999999992");
    await expect(toast).toHaveText("Штрихкод 2999999999992 не найден — проверьте этикетку или найдите товар поиском");
    await expect(draftLines.getByRole("row")).toHaveCount(4);
    await shots(page, "12f-scan-unknown");
    // 4) Размер без остатка: сообщение, черновик не меняется.
    await scan(codes.dutiki37);
    await expect(toast).toHaveText("Дутики зимние, чёрные · 37: на складе 0 — списывать нечего");
    await expect(draftLines.getByRole("row")).toHaveCount(4);
    await saved();
    await shots(page, "12g-scan-no-stock");
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Списание" }).click();
    await list.getByRole("link", { name: "Списание № 1", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Списание № 1", level: 1 })).toBeVisible();
  });

  test("отмена проведения прихода: нельзя после списания, затем с причиной из справочника", async () => {
    // Товар из прихода списан — окно сразу говорит, что отменить нельзя: без PIN, одна кнопка «Закрыть» (ADR-0017).
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приход" }).click();
    await page.getByRole("table", { name: "Приходы" }).getByRole("link", { name: "Приход № 1" }).click();
    await docMenu(page, "Отменить проведение");
    const blocked = page.getByRole("dialog", { name: "Отменить проведение прихода?" });
    await expect(blocked.getByRole("alert")).toHaveText("Товар из этого прихода уже продан или списан — отменить проведение нельзя");
    await expect(blocked.getByLabel("PIN-код")).toHaveCount(0);
    await expect(blocked.getByRole("button")).toHaveText(["Закрыть"]);
    await shots(page, "12-unpost-blocked");
    await blocked.getByRole("button", { name: "Закрыть" }).click();

    // Отменяем списание — приход снова можно отменить.
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Списание" }).click();
    await page.getByRole("table", { name: "Списания" }).getByRole("link", { name: "Списание № 1", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Списание № 1", level: 1 })).toBeVisible();
    await docMenu(page, "Отменить проведение");
    const wo = page.getByRole("dialog", { name: "Отменить проведение списания?" });
    await pick(wo, /^Причина отмены/, "Ошибка в количестве");
    await wo.getByLabel("PIN-код").fill("4821");
    await wo.getByRole("button", { name: "Отменить проведение" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Черновик с жёлтой плашкой и строкой истории (ADR-0020 п. 2).
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Черновик");
    await expect(page.getByRole("status").filter({ hasText: "Проведение отменено" })).toHaveText(/^Проведение отменено \d\d\.\d\d\.\d{4} в \d\d:\d\d: ошибка в количестве$/);
    await expect(page.getByRole("table", { name: "История документа" }).getByRole("row").last()).toContainText("ошибка в количестве");
    await shots(page, "13b-writeoff-unposted");

    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Приход" }).click();
    await page.getByRole("table", { name: "Приходы" }).getByRole("link", { name: "Приход № 1" }).click();
    await docMenu(page, "Отменить проведение");
    const cancel = page.getByRole("dialog", { name: "Отменить проведение прихода?" });
    // Ни причины, ни PIN — одна подсказка про оба (замечание 58 к b1.2).
    await cancel.getByRole("button", { name: "Отменить проведение" }).click();
    await expect(cancel.getByRole("alert")).toHaveText("Выберите причину и введите PIN-код из 4 цифр или отсканируйте бейдж");
    await cancel.getByLabel("PIN-код").fill("4821");
    await cancel.getByRole("button", { name: "Отменить проведение" }).click();
    await expect(cancel.getByRole("alert")).toHaveText("Выберите причину");
    await pick(cancel, /^Причина отмены/, "Другое");
    await cancel.getByRole("button", { name: "Отменить проведение" }).click();
    await expect(cancel.getByRole("alert")).toHaveText("Напишите причину");
    await pick(cancel, /^Причина отмены/, "Ошибка в цене");
    await cancel.getByLabel("PIN-код").fill("4821");
    await cancel.getByRole("button", { name: "Отменить проведение" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Черновик с жёлтой плашкой и строкой истории «Отмена проведения · ошибка в цене».
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Черновик");
    await expect(page.getByRole("status").filter({ hasText: "Проведение отменено" })).toHaveText(/^Проведение отменено \d\d\.\d\d\.\d{4} в \d\d:\d\d: ошибка в цене$/);
    const history = page.getByRole("table", { name: "История документа" });
    await expect(history.getByRole("row").filter({ hasText: "Печать этикеток" })).toContainText("5 пар");
    await expect(history.getByRole("row").last()).toContainText("Отмена проведения");
    await expect(history.getByRole("row").last()).toContainText("ошибка в цене");
    await shots(page, "13-receipt-unposted");
  });

  test("переоценка: список по макету RevalueList — причины, размеры диапазоном, изменение в ценах продажи", async () => {
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Переоценка" }).click();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Переоценка");
    // Переоценок нет совсем — «Переоценок пока нет» и кнопка создания (ТЗ 8.6).
    await expect(page.getByText("Переоценок пока нет")).toBeVisible();
    await shots(page, "14a-revaluations-empty");

    // Демо-переоценки № 1–3 по образцу макета — через API (приходы № 3 и № 4 с товарами переоценок).
    revalueDemo = await addDemoRevaluations(page, seed);
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Списание" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Переоценка" }).click();
    await expect(page.getByText("Изменение цены продажи товара в наличии: уценка, конец сезона, новая закупочная цена. Количество товара не меняется")).toBeVisible();
    const list = page.getByRole("table", { name: "Переоценки" });
    const row = (n: number) => list.getByRole("row").filter({ has: page.getByRole("link", { name: `Переоценка № ${n}`, exact: true }) });
    await expect(list.getByRole("row")).toHaveCount(4);
    await expect(list.getByRole("row").nth(1)).toContainText("№ 3");
    // № 3 — две причины у строк: «Разные» (ADR-0021 п. 1); размеры не подряд — через запятую.
    await expect(row(3)).toContainText("Разные");
    await expect(row(3)).toContainText("Сапоги замша, серые · 38, 40");
    await expect(row(3)).toContainText("Полусапожки замша, чёрные · 36");
    await expect(row(3)).toContainText("−18 400 ₸");
    await expect(row(3)).toContainText("Черновик");
    await expect(row(3)).toContainText("Марина");
    // № 2 — «× 2»; три размера подряд по одной паре — диапазоном (ADR-0021 п. 2).
    await expect(row(2)).toContainText("Залежался");
    await expect(row(2)).toContainText("Ботильоны лак, бордо · 36, 37 × 2");
    await expect(row(2)).toContainText("Ботильоны челси, коричн. · 38–40");
    await expect(row(2)).toContainText("−27 000 ₸");
    await expect(row(2)).toContainText("Проведён");
    await expect(row(2)).toContainText("Дарья С.");
    await expect(row(1)).toContainText("Новая закупочная цена");
    await expect(row(1)).toContainText("Кроссовки кожа, белые · 36–39");
    await expect(row(1)).toContainText("+8 000 ₸");
    await expect(row(1).locator(".uk-rv-up")).toHaveCount(1);
    await expect(row(3).locator(".uk-rv-down")).toHaveCount(1);
    // Итог — все строки, с черновиком: −18 400 − 27 000 + 8 000.
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toHaveText(/^(Найдено|Всего): 3 переоценки \(1 черновик\) · проведено 10 пар, изменение −19\s000\s₸ в ценах продажи$/);
    await pair(page, "RevalueList", "01-default");

    // Фильтры: «Причина» — по строкам, «Поставщик» — по партиям товаров, «Автор».
    await page.getByRole("button", { name: "Фильтры" }).click();
    await expect(page.getByRole("button", { name: "Показать 3 переоценки" })).toBeVisible();
    await pair(page, "RevalueList", "02-filters");
    await pick(page, "Причина", "Мелкий дефект");
    await expect(page.getByRole("button", { name: "Показать 1 переоценку" })).toBeVisible();
    await pick(page, "Причина", "Залежался");
    await pick(page, "Поставщик", "Обувь Опт");
    await page.getByRole("button", { name: "Показать 1 переоценку" }).click();
    await expect(list.getByRole("row")).toHaveCount(2);
    await expect(row(2)).toBeVisible();
    await page.getByRole("button", { name: "Убрать фильтр «Залежался»" }).click();
    // «Обувь Опт» — кроссовки и ботильоны: № 1 и № 2.
    await expect(list.getByRole("row")).toHaveCount(3);
    await page.getByRole("button", { name: "Убрать фильтр «Обувь Опт»" }).click();
    await page.getByRole("button", { name: "Фильтры" }).click();
    await pick(page, "Автор", "Марина");
    await page.getByRole("button", { name: "Показать 1 переоценку" }).click();
    await expect(list.getByRole("row")).toHaveCount(2);
    await expect(row(3)).toBeVisible();
    await shots(page, "14c-revaluations-author");
    await page.getByRole("button", { name: "Убрать фильтр «Марина»" }).click();
    await expect(list.getByRole("row")).toHaveCount(4);
    // Поиск без результата — «Ничего не найдено» и сброс.
    await page.getByPlaceholder("Поиск: номер, товар, артикул, комментарий").fill("валенки");
    await expect(page.getByText("Ничего не найдено. Измените поиск или фильтры")).toBeVisible();
    await page.getByPlaceholder("Поиск: номер, товар, артикул, комментарий").fill("челси");
    await expect(list.getByRole("row")).toHaveCount(2);
    await page.getByPlaceholder("Поиск: номер, товар, артикул, комментарий").fill("");
    await expect(list.getByRole("row")).toHaveCount(4);

    await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "RevalueList", "03-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    const share = page.getByRole("dialog", { name: "Переоценка" });
    await expect(share).toContainText(/Период: \d\d\.\d\d\.\d{4}–\d\d\.\d\d\.\d{4} · 3 переоценки/);
    await pair(page, "RevalueList", "04-share");
    await share.getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "RevalueList", "06-share-save");
    await share.getByRole("radio", { name: "Excel" }).click();
    const download = page.waitForEvent("download");
    await share.getByRole("button", { name: "Сохранить Excel" }).click();
    expect((await download).suggestedFilename()).toMatch(/^Переоценка_\d\d\.\d\d\.\d{4}\.xlsx$/);
    await row(3).getByRole("checkbox", { name: "Выбрать строку" }).check();
    await expect(page.getByText("Выбрано: 1 · 3 пары · −18 400 ₸")).toBeVisible();
    await expect(page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" })).toHaveText("1");
    await pair(page, "RevalueList", "05-selected");
    await row(3).getByRole("checkbox", { name: "Выбрать строку" }).uncheck();
    await shots(page, "14b-revaluations");
    // Строка открывает документ.
    await list.getByRole("link", { name: "Переоценка № 2", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Переоценка № 2", level: 1 })).toBeVisible();
  });

  test("переоценка: черновик по макету RevalueDoc — товар целиком, цена суммой и %, причины, фото, проведение с PIN", async () => {
    const toList = async () => {
      await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
      await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Переоценка" }).click();
    };
    // Новая переоценка — пустой черновик: «Позиций пока нет», «Провести» неактивна; удаляется без PIN.
    await toList();
    await page.getByRole("button", { name: "Новая переоценка" }).click();
    await expect(page.getByRole("heading", { name: "Новая переоценка", level: 1 })).toBeVisible();
    await expect(page.getByText("Позиций нет. Отсканируйте товар или нажмите «+»")).toBeVisible();
    await expect(page.getByRole("button", { name: "Провести" })).toHaveAttribute("data-tip", "Добавьте хотя бы один товар");
    await shots(page, "15a-revalue-empty");
    await docMenu(page, "Удалить черновик");
    await page.getByRole("dialog", { name: "Удалить черновик переоценки?" }).getByRole("button", { name: "Удалить" }).click();
    await expect(page.getByRole("table", { name: "Переоценки" })).toBeVisible();

    // Черновик № 3 (Марина): сапоги 38 и 40 — «Конец сезона», полусапожки 36 — «Мелкий дефект» с фото и комментарием.
    await page.getByRole("table", { name: "Переоценки" }).getByRole("link", { name: "Переоценка № 3", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Переоценка № 3", level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Переоценка›Переоценка № 3");
    const lines = page.getByRole("table", { name: "Позиции документа" });
    const row = (name: string) => lines.getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });
    await expect(lines.getByRole("row")).toHaveCount(4);
    await expect(row("Сапоги замша, серые, размер 38, Конец сезона")).toContainText("35 000 ₸");
    await expect(row("Сапоги замша, серые, размер 38, Конец сезона")).toContainText("28 000 ₸");
    await expect(row("Сапоги замша, серые, размер 38, Конец сезона")).toContainText("−20 %");
    await expect(row("Сапоги замша, серые, размер 38, Конец сезона")).toContainText("−7 000 ₸");
    await expect(row("Полусапожки замша, чёрные, размер 36, Мелкий дефект")).toContainText("−4 400 ₸");
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Было в ценах продажи: 92 000 ₸");
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Стало: 73 600 ₸");
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Изменение: −18 400 ₸");
    await expect(page.locator(".uk-ds__toast")).toHaveCount(0);
    await pair(page, "RevalueDoc", "01-default");
    await page.getByRole("region", { name: "Позиции" }).getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "RevalueDoc", "03-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    const share = page.getByRole("dialog", { name: "Переоценка № 3" });
    await expect(share.getByRole("checkbox", { name: "Акт переоценки" })).toBeChecked();
    await pair(page, "RevalueDoc", "04-share");
    await share.getByRole("radio", { name: "Сохранить как" }).click();
    // Расширение — рядом с полем, имя набирается без «.pdf» после каждой буквы (замечание 18 к b1.3).
    await expect(share.getByLabel("Имя файла")).toHaveValue("Переоценка_3");
    await share.getByLabel("Имя файла").fill("при/ход");
    await expect(share.getByRole("alert").filter({ hasText: "Имя файла не должно содержать знаки" })).toBeVisible();
    await share.getByLabel("Имя файла").fill("Переоценка_3");
    await pair(page, "RevalueDoc", "07-share-save");
    await page.keyboard.press("Escape");

    // «Изменить товар»: товар целиком — размеры с остатком без «−/+», цена суммой и %, «закупочная».
    await row("Сапоги замша, серые, размер 38, Конец сезона").getByRole("button", { name: "Сапоги замша, серые, размер 38, Конец сезона", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Изменить товар" });
    await expect(edit.getByRole("button", { name: "Больше" })).toHaveCount(0);
    await expect(edit.getByLabel("Новая цена")).toHaveValue("28 000");
    await expect(edit.getByLabel("Изменение, %")).toHaveValue("−20");
    await expect(edit).toContainText("Последняя закупочная: 17 500 ₸");
    await expect(edit).toContainText("Средняя себестоимость остатка: 17 500 ₸");
    await expect(edit.getByRole("radio", { name: "Конец сезона" })).toHaveAttribute("aria-checked", "true");
    await expect(edit.getByRole("button", { name: "Сохранить · 2 пары" })).toBeVisible();
    await pair(page, "RevalueDoc", "05-row-panel");
    // Процент → сумма до целых тенге (сервер): −15 % от 35 000 = 29 750.
    await edit.getByLabel("Изменение, %").fill("−15");
    await expect(edit.getByLabel("Новая цена")).toHaveValue("29 750");
    // Сумма → процент; ниже закупочной — предупреждение, сохранить можно (ADR-0015 п. 3).
    await edit.getByLabel("Новая цена").fill("15000");
    await expect(edit.getByLabel("Изменение, %")).toHaveValue("−57,14");
    await expect(edit.getByRole("status")).toHaveText("Ниже закупочной на 2 500 ₸");
    await shots(page, "15b-revalue-below-cost");
    // Замечание 5 к b1.2: снижение на 150 % — ошибка, цена не остаётся прежней; буквы в процент не вводятся.
    await edit.getByLabel("Изменение, %").fill("−150");
    await expect(edit.getByRole("alert").filter({ hasText: "Снижение должно быть меньше 100 %" })).toBeVisible();
    await expect(edit.getByLabel("Новая цена")).toHaveValue("");
    // Лишние знаки не выбрасываются молча — поле красное (замечание 1 к b1.3); «−5» — верно.
    await edit.getByLabel("Изменение, %").fill("−5а:");
    await expect(edit.getByLabel("Изменение, %")).toHaveAttribute("aria-invalid", "true");
    await edit.getByLabel("Изменение, %").fill("−5");
    await expect(edit.getByLabel("Изменение, %")).toHaveValue("−5");
    await expect(edit.getByLabel("Изменение, %")).not.toHaveAttribute("aria-invalid", "true");
    await edit.getByLabel("Новая цена").fill("28000");
    await expect(edit.getByLabel("Изменение, %")).toHaveValue("−20");
    await closePanel(edit);
    // Фото дефекта и комментарий у полусапожек.
    await row("Полусапожки замша, чёрные, размер 36, Мелкий дефект").getByRole("button", { name: "Полусапожки замша, чёрные, размер 36, Мелкий дефект", exact: true }).click();
    await expect(edit.getByRole("img", { name: "фото дефекта 1" })).toBeVisible();
    await expect(edit.getByLabel("Комментарий")).toHaveValue("Потёртость на носке");
    await expect(edit.getByLabel("Изменение, %")).toHaveValue("−20");
    await expect(edit.getByRole("radio", { name: "Мелкий дефект" })).toHaveAttribute("aria-checked", "true");
    await shots(page, "15c-revalue-defect-photo");
    await closePanel(edit);

    // «Добавить товар»: поиск по складу, размер — товар целиком, +10 % (наценка — зелёная).
    await page.getByRole("button", { name: "Добавить товар" }).click();
    const add = page.getByRole("dialog", { name: "Добавить товар" });
    await add.getByLabel("Найдите товар").fill("ботил");
    await expect(add.getByRole("button", { name: "Ботильоны лак, бордо, размер 36", exact: true })).toBeVisible();
    await pair(page, "RevalueDoc", "02-add");
    await add.getByRole("button", { name: "Ботильоны лак, бордо, размер 36", exact: true }).click();
    await expect(add.getByRole("button", { name: "Добавить в переоценку · 3" })).toBeVisible();
    await expect(add).toContainText("Сейчас 19 200 ₸");
    await add.getByLabel("Изменение, %").fill("10");
    await expect(add.getByLabel("Новая цена")).toHaveValue("21 120");
    await add.getByRole("button", { name: "Добавить в переоценку · 3" }).click();
    await expect(add.getByRole("alert")).toHaveText("Выберите причину");
    await add.getByRole("radio", { name: "Новая закупочная цена" }).click();
    await add.getByRole("button", { name: "Добавить в переоценку · 3" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".uk-ds__toast")).toHaveText("Добавлено в переоценку: Ботильоны лак, бордо · 3 пары");
    await expect(lines.getByRole("row")).toHaveCount(6);
    const saved = async () => {
      await expect(page.getByRole("region", { name: "Позиции" })).not.toContainText("…");
      await expect(page.getByRole("region", { name: "Итоги" })).not.toContainText("…");
      await expect(page.getByText(/^Сохранено · \d\d:\d\d$/)).toBeVisible();
    };
    await saved();
    await expect(row("Ботильоны лак, бордо, размер 37, Новая закупочная цена")).toContainText("+10 %");
    await expect(row("Ботильоны лак, бордо, размер 37, Новая закупочная цена")).toContainText("+3 840 ₸");
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Изменение: −12 640 ₸");
    await expect(page.locator(".uk-ds__toast")).toHaveCount(0, { timeout: 6000 });
    await shots(page, "15d-revalue-markup");
    // «×» убирает товар целиком.
    await row("Ботильоны лак, бордо, размер 36, Новая закупочная цена").getByRole("button", { name: "Убрать из документа: Ботильоны лак, бордо" }).click();
    await expect(lines.getByRole("row")).toHaveCount(4);
    await saved();

    // Сканер: товар в документе — открывается он; неизвестный код и товар без остатка — сообщение.
    const scan = async (code: string) => {
      await page.getByRole("heading", { name: "Переоценка № 3", level: 1 }).click();
      await scanCode(page, code);
    };
    await scan(await revalueDemo.barcode("3802", "40"));
    await expect(page.getByRole("dialog", { name: "Изменить товар" })).toContainText("Сапоги замша, серые · в этой переоценке");
    await closePanel(page.getByRole("dialog", { name: "Изменить товар" }));
    await scan("2999999999992");
    await expect(page.locator(".uk-ds__toast")).toHaveText("Штрихкод 2999999999992 не найден — проверьте этикетку или найдите товар поиском");
    await scan(await revalueDemo.barcode("3809", "37"));
    await expect(page.locator(".uk-ds__toast")).toHaveText("«Дутики зимние, чёрные»: на складе 0 — переоценивать нечего");

    // Остаток изменился, пока черновик лежит: списали сапоги 40 — строка с 0, суммы пересчитаны сервером.
    await revalueDemo.writeoff("Сапоги замша, серые 40", 1);
    // Открываем черновик заново — сервер отдаёт его по текущему остатку.
    await toList();
    await page.getByRole("table", { name: "Переоценки" }).getByRole("link", { name: "Переоценка № 3", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Переоценка № 3", level: 1 })).toBeVisible();
    // Строка 40 остаётся с 0 (ADR-0022 п. 2): количество 2 = сапоги 38 + полусапожки 36.
    await expect(row("Сапоги замша, серые, размер 40, Конец сезона")).toBeVisible();
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Количество: 2");
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Изменение: −11 400 ₸");
    await shots(page, "15e-revalue-stock-changed");

    // Проведение — окно с бейджем или PIN (ТЗ 5.2, ADR-0022 п. 1).
    await page.getByRole("button", { name: "Провести" }).click();
    const confirm = page.getByRole("dialog", { name: "Провести переоценку" });
    await expect(confirm.getByLabel("PIN-код")).toBeVisible();
    await pair(page, "RevalueDoc", "06-confirm-post");
    await confirm.getByLabel("PIN-код").fill("4821");
    await confirm.getByRole("button", { name: "Подтвердить" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Проведённая — экран RevalueDone: количество зафиксировано при проведении.
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Проведён");
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Количество: 2");
  });

  test("переоценка: проведённая по макету RevalueDone — этикетки «Акция» и «Классика», запрет отмены, отмена с ценами «Было»", async () => {
    const open = async (n: number) => {
      await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
      await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Переоценка" }).click();
      await page.getByRole("table", { name: "Переоценки" }).getByRole("link", { name: `Переоценка № ${n}`, exact: true }).click();
      await expect(page.getByRole("heading", { name: `Переоценка № ${n}`, level: 1 })).toBeVisible();
    };
    // № 2 — как в макете: лак 36 и 37 × 2, челси 38–40, «Залежался», −27 000 ₸.
    await open(2);
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Проведён");
    const banner = page.getByRole("status").filter({ hasText: "Новые цены действуют в кассе" });
    await expect(banner).toHaveText(
      /^Проведён \d\d\.\d\d\.\d{4} в \d\d:\d\d\. Новые цены действуют в кассе, количество товара не изменилось\. Не забудьте напечатать этикетки с новой ценой: Печать этикеток ›$/,
    );
    await expect(page.getByRole("button", { name: "Добавить товар" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Изменение: −27 000 ₸");
    await pair(page, "RevalueDone", "01-default");
    await page.getByRole("region", { name: "Позиции" }).getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "RevalueDone", "02-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    await pair(page, "RevalueDone", "03-share");
    await page.getByRole("dialog", { name: "Переоценка № 2" }).getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "RevalueDone", "06-share-save");
    await page.keyboard.press("Escape");
    // Панель «Товар» — только просмотр: размеры с количеством, цена и процент без правки, только выбранная причина.
    await page.getByRole("table", { name: "Позиции документа" }).getByRole("button", { name: "Ботильоны лак, бордо, размер 36, Залежался", exact: true }).click();
    const view = page.getByRole("dialog", { name: "Товар" });
    await expect(view.getByLabel("Новая цена")).toHaveValue("19 200");
    await expect(view.getByLabel("Новая цена")).toHaveAttribute("readonly", "");
    await expect(view.getByLabel("Изменение, %")).toHaveValue("−20");
    // В просмотре причина — таблеткой, без выбора (замечание 52 к b1.6).
    await expect(view.getByRole("radio")).toHaveCount(0);
    await expect(view.locator(".uk-pill", { hasText: "Залежался" })).toBeVisible();
    await expect(view.getByRole("button", { name: "Добавить фото" })).toHaveCount(0);
    await expect(view.getByText("Комментарий")).toHaveCount(0);
    await pair(page, "RevalueDone", "04-row-panel");
    await view.getByRole("button", { name: "Закрыть" }).last().click();
    // Окно отмены — текст ADR-0023 п. 1; отменить можно (цену после № 2 не меняли).
    await docMenu(page, "Отменить проведение");
    const unpostDlg = page.getByRole("dialog", { name: "Отменить проведение переоценки?" });
    await expect(unpostDlg).toContainText("Документ станет черновиком. Этикетки с новой ценой нужно будет заменить.");
    // Что будет с ценами — по каждому товару (ADR-0036 п. 5).
    await expect(unpostDlg).toContainText(/Цена «[^»]+» вернётся:/);
    await expect(unpostDlg.getByLabel("PIN-код")).toBeVisible();
    await pair(page, "RevalueDone", "05-confirm-unpost");
    await unpostDlg.getByRole("button", { name: "Отмена" }).click();
    await shots(page, "16a-revalue-done");

    // «Печать этикеток ›» — экран этикеток с товарами переоценки и новыми ценами; уценка — «Акция».
    await page.evaluate(() => {
      window.print = () => undefined;
    });
    await banner.getByRole("link", { name: "Печать этикеток ›" }).click();
    await expect(page.getByRole("heading", { name: "Печать этикеток" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Этикетки к печати" }).getByRole("row")).toHaveCount(6);
    await expect(page.getByText("К печати: 6")).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Акция/ })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByLabel("Превью этикетки")).toContainText("24 000 ₸");
    await expect(page.getByLabel("Превью этикетки")).toContainText("19 200 ₸");
    await shots(page, "16b-labels-promo");
    await page.getByRole("button", { name: "Печать · 6" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Отправлено на печать: 6" })).toBeVisible();
    // После печати — «Этикетки напечатаны …» (ADR-0023 п. 4); ссылка остаётся.
    await open(2);
    await expect(banner).toHaveText(/Этикетки напечатаны \d\d\.\d\d\.\d{4} в \d\d:\d\d: Печать этикеток ›$/);
    await expect(page.getByRole("table", { name: "История документа" })).toContainText("Печать этикеток");
    await shots(page, "16c-revalue-labels-printed");

    // № 1 — наценка «Новая закупочная цена»: «Классика», без старой цены.
    await open(1);
    await page.getByRole("button", { name: "Печать этикеток" }).click();
    await expect(page.getByText("К печати: 4")).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Классика/ })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByLabel("Превью этикетки")).toContainText("22 000 ₸");
    await expect(page.getByLabel("Превью этикетки")).not.toContainText("20 000 ₸");
    await shots(page, "16d-labels-classic");

    // Смешанная пачка: уценка (челси) и наценка (кроссовки) — один шаблон «Акция»; «было» только у уценки.
    const mixed = await revalueDemo.mixed();
    mixedNo = mixed;
    await open(mixed);
    await page.getByRole("button", { name: "Печать этикеток" }).click();
    await expect(page.getByText("К печати: 7")).toBeVisible();
    await expect(page.getByRole("radio", { name: /^Акция/ })).toHaveAttribute("aria-checked", "true");
    const labelRows = page.getByRole("table", { name: "Этикетки к печати" });
    await labelRows.getByRole("button", { name: /^Показать этикетку: Ботильоны челси/ }).first().click();
    await expect(page.getByLabel("Превью этикетки")).toContainText("16 800 ₸");
    await expect(page.getByLabel("Превью этикетки")).toContainText("15 120 ₸");
    await shots(page, "16e-labels-mixed-markdown");
    await labelRows.getByRole("button", { name: /^Показать этикетку: Кроссовки/ }).first().click();
    await expect(page.getByLabel("Превью этикетки")).toContainText("23 100 ₸");
    await expect(page.getByLabel("Превью этикетки")).not.toContainText("22 000 ₸");
    await shots(page, "16f-labels-mixed-markup");
    // Вся пачка, как уйдёт в печать: одна этикетка со старой зачёркнутой ценой, одна — только с новой.
    await page.emulateMedia({ media: "print" });
    await page.screenshot({ path: "e2e/screenshots/16g-labels-mixed-print.png", fullPage: true });
    await page.emulateMedia({ media: "screen" });

    // № 2 отменить можно, но цену челси после неё меняли — окно говорит, что цена останется (ADR-0036 п. 5,
    // заменяет запрет ADR-0023 п. 2).
    await open(2);
    await docMenu(page, "Отменить проведение");
    const blocked = page.getByRole("dialog", { name: "Отменить проведение переоценки?" });
    await expect(blocked).toContainText(new RegExp(`Цену «Ботильоны челси, коричн\\.» после этой переоценки меняли \\(Переоценка № ${mixed}\\) — останется`));
    await expect(blocked.getByLabel("PIN-код")).toBeVisible();
    await shots(page, "16h-revalue-unpost-blocked");
    await blocked.getByRole("button", { name: "Отмена" }).click();

    // № 3 отменить можно: цены сапог и полусапожек снова «Было» — черновик с жёлтой плашкой.
    await open(3);
    await docMenu(page, "Отменить проведение");
    const undo = page.getByRole("dialog", { name: "Отменить проведение переоценки?" });
    await pick(undo, /^Причина отмены/, "Ошибка в цене");
    await undo.getByLabel("PIN-код").fill("4821");
    await undo.getByRole("button", { name: "Отменить проведение" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Черновик");
    await expect(page.getByRole("status").filter({ hasText: "Проведение отменено" })).toHaveText(/^Проведение отменено \d\d\.\d\d\.\d{4} в \d\d:\d\d: ошибка в цене$/);
    await expect(page.getByRole("table", { name: "История документа" }).getByRole("row").last()).toContainText("ошибка в цене");
    // «Было» — цена товара сейчас: после отмены снова 35 000 и 22 000 ₸.
    const lines = page.getByRole("table", { name: "Позиции документа" });
    await expect(lines.getByRole("row").filter({ hasText: "Сапоги замша, серые" }).first()).toContainText("35 000 ₸");
    await expect(lines.getByRole("row").filter({ hasText: "Полусапожки" })).toContainText("22 000 ₸");
    await shots(page, "16i-revalue-unposted");
  });

  test("этикетки: экран по макетам Labels, LabelsPromo, LabelsFree — восемь видов, печать в мм, штрихкоды, лист A4", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    // Для «Размеры в наличии»: челси 39 списан — на этикетке зачёркнут.
    await revalueDemo.writeoff("Ботильоны челси, коричн. 39", 1);
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await page.getByRole("navigation", { name: "Разделы склада" }).getByRole("link", { name: "Переоценка" }).click();
    await page.getByRole("table", { name: "Переоценки" }).getByRole("link", { name: `Переоценка № ${mixedNo}`, exact: true }).click();
    await page.getByRole("button", { name: "Печать этикеток" }).click();
    await expect(page.getByRole("heading", { name: "Печать этикеток", level: 1 })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Переоценка›Печать этикеток");
    await expect(page.getByText(`Из переоценки № ${mixedNo}. Можно убрать лишнее, поменять количество или добавить товары сканером`)).toBeVisible();
    await expect(page.getByText(`Из переоценки № ${mixedNo} — по количеству штук`)).toBeVisible();
    const table = page.getByRole("table", { name: "Этикетки к печати" });
    await expect(table.getByRole("row")).toHaveCount(8);
    // «Цена»: у уценки — «… · было …» (ADR-0025 п. 6), у наценки — просто цена.
    await expect(table.getByRole("row").nth(1)).toContainText("15 120 ₸ · было 16 800 ₸");
    await expect(table.getByRole("row").nth(4)).toContainText("23 100 ₸");
    await expect(table.getByRole("row").nth(4)).not.toContainText("было");
    // Уценка есть — по ссылке «Акция», «Цена по акции» (ADR-0023, ADR-0025 п. 3).
    await expect(page.getByRole("radio", { name: /^Акция/ })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: "Цена по акции" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText("К печати: 7 этикеток · Акция 58 × 40 мм")).toBeVisible();
    await page.evaluate(() => {
      window.print = () => undefined;
    });
    await pair(page, "LabelsPromo", "01-default");
    await page.getByRole("radio", { name: /^Классика/ }).click();
    await expect(page.getByRole("radio", { name: "Обычная цена" })).toHaveAttribute("aria-checked", "true");
    await pair(page, "Labels", "01-default");
    await page.getByRole("region", { name: "Что печатаем" }).getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "Labels", "02-columns");
    await page.keyboard.press("Escape");

    // Восемь видов: печать одной этикетки (челси 38) — снимок как уходит в печать, 8 точек на мм (203 dpi),
    // и пара с превью макета; код со снимка потом читает zxing (шаг CI).
    const boxes = table.getByRole("checkbox", { name: "Выбрать строку" });
    for (let i = 1; i < 7; i++) await boxes.nth(i).uncheck();
    await expect(page.getByText("К печати: 1 этикетка")).toBeVisible();
    const code = (await table.getByRole("row").nth(1).locator(".uk-lbls__code").textContent())?.trim() ?? "";
    expect(code).toMatch(/^\d{13}$/);
    mkdirSync("e2e/screenshots/labels-print", { recursive: true });
    const expected: Record<string, string> = {};
    const kinds: [string, string, number, number][] = [
      ["classic", "Классика", 58, 40],
      ["bigPrice", "Крупная цена", 58, 40],
      ["box", "На коробку", 58, 40],
      ["promo", "Акция", 58, 40],
      ["showcase", "Образец на витрину", 58, 60],
      ["shop", "С названием магазина", 58, 60],
      ["compact", "Компактная", 40, 30],
      ["mini", "Мини", 40, 25],
    ];
    for (const [key, title, w, h] of kinds) {
      await page.getByRole("radio", { name: new RegExp(`^${title}`) }).click();
      await expect(page.getByText(`К печати: 1 этикетка · ${title} ${w} × ${h} мм`)).toBeVisible();
      // Размер на всех видах, где он включён (ADR-0025 п. 1).
      const label = page.getByLabel("Превью этикетки").locator(".uk-lbl");
      if (key !== "showcase") await expect(label.locator(".uk-lbl__size")).toHaveText("38");
      const shot = await printShot(page, ".uk-print-area .uk-lbl", `e2e/screenshots/labels-print/${key}.png`, 8);
      expected[`${key}.png`] = code;
      await labelPair(page, key, title, w, h, shot);
    }
    writeFileSync("e2e/screenshots/labels-print/expected.json", JSON.stringify(expected, null, 2));
    // «Образец на витрину»: только размеры в наличии — 39 без остатка не показан (замечание 258); «С названием
    // магазина» — название сверху.
    await page.getByRole("radio", { name: /^Образец на витрину/ }).click();
    await expect(page.getByLabel("Превью этикетки").locator(".uk-lbl__chip").first()).toBeVisible();
    await expect(page.getByLabel("Превью этикетки").locator(".uk-lbl__chip", { hasText: /^39$/ })).toHaveCount(0);
    await expect(page.getByLabel("Превью этикетки")).toContainText("Бренд: Обувь Опт");
    await page.getByRole("radio", { name: /^С названием магазина/ }).click();
    await expect(page.getByLabel("Превью этикетки").locator(".uk-lbl__shop")).toHaveText("Демо-магазин обуви");
    await shots(page, "17a-labels-kinds");

    // Поля вида запоминаются для магазина (на сервере): «Место хранения» у «Классики» остаётся после ухода с экрана.
    await page.getByRole("radio", { name: /^Классика/ }).click();
    await page.getByRole("checkbox", { name: "Место хранения" }).check();
    await expect(page.getByLabel("Превью этикетки").locator(".uk-lbl__place")).toBeVisible();
    await page.waitForTimeout(500);
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Переоценка" }).click();
    await page.getByRole("table", { name: "Переоценки" }).getByRole("link", { name: `Переоценка № ${mixedNo}`, exact: true }).click();
    await page.getByRole("button", { name: "Печать этикеток" }).click();
    await page.getByRole("radio", { name: /^Классика/ }).click();
    await expect(page.getByRole("checkbox", { name: "Место хранения" })).toBeChecked();
    await page.getByRole("checkbox", { name: "Место хранения" }).uncheck();

    // Лист A4 наклеек (ADR-0025 п. 4): 7 этикеток на сетке 3 × 7, 70 × 42,3 мм; снимок в настоящем размере (5 px на мм).
    await pick(page, "Бумага", "Лист A4 наклеек (обычный принтер)");
    await expect(page.getByText("Нужен лист A4 на 21 наклейку 70 × 42,3 мм (3 × 7); этикетка печатается по центру каждой наклейки.")).toBeVisible();
    await printShot(page, ".uk-print-area .uk-lbls-sheet", "e2e/screenshots/17b-labels-a4-sheet-classic.png", 5);
    await page.getByRole("radio", { name: /^Образец на витрину/ }).click();
    await expect(page.getByText(/Нужен лист A4 на 12 наклеек 70 × 67,7 мм \(3 × 4\)/)).toBeVisible();
    await printShot(page, ".uk-print-area .uk-lbls-sheet", "e2e/screenshots/17c-labels-a4-sheet-showcase.png", 5);
    await page.getByRole("button", { name: "Печать · 7" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Отправлено на печать: 7 этикеток · Образец на витрину" })).toBeVisible();

    // Без документа (макет LabelsFree): пусто; скан — одна этикетка, повторный скан — ещё одна.
    await page.evaluate(() => {
      window.location.hash = "#/stock/labels";
    });
    await expect(page.getByText("Без прихода: сканируйте товары, у которых отклеилась или стёрлась этикетка")).toBeVisible();
    await expect(page.getByText("Список пуст")).toBeVisible();
    await page.getByRole("radio", { name: /^Классика/ }).click();
    await pair(page, "LabelsFree", "01-default");
    const scan = async (c: string) => {
      await page.getByRole("heading", { name: "Печать этикеток", level: 1 }).click();
      await scanCode(page, c);
    };
    await scan(code);
    await expect(page.getByRole("table", { name: "Этикетки к печати" }).getByRole("row")).toHaveCount(2);
    await scan(code);
    await expect(page.getByText("К печати: 2 этикетки · Классика 58 × 40 мм")).toBeVisible();
    await expect(page.getByText("Отдельные товары")).toBeVisible();
    await shots(page, "17d-labels-free-scanned");
  });

  test("товары: список по макету Products — фильтры, размеры в наличии, «Место», выбор, «Поделиться», этикетки выбранных", async () => {
    const demo = await addDemoProducts(page, seed);
    const tabs = page.getByRole("navigation", { name: "Разделы склада" });
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Склад" }).click();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Товары");
    await expect(tabs.getByRole("link", { name: "Товары" })).toHaveAttribute("aria-current", "page");
    const table = page.getByRole("table", { name: "Товары" });
    const found = page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ });

    await expect(page.getByRole("button", { name: "Убрать фильтр «В наличии»" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Фильтры" })).toHaveText("1");
    await expect(found).toContainText(/^(Найдено|Всего): \d+ товар(а|ов)? · \d+ па(ра|ры|р) · на [\d\u00a0 ]+₸$/);
    // Строка открывает карточку товара (ADR-0027).
    await expect(table.getByRole("link").first()).toHaveAttribute("href", /^#\/stock\/products\/[0-9a-f-]+$/);
    await expect(page.getByText("1–50 из")).toBeVisible();
    await pair(page, "Products", "01-default");
    await shots(page, "18a-products");

    // «Размеры в наличии» — без зачёркнутых: размеры без остатка не показываются (замечание 258).
    await expect(table.locator(".uk-szp__p").first()).toBeVisible();
    await expect(table.locator(".uk-szp__p--off")).toHaveCount(0);

    // Фильтры: панель, «Показать N товаров»; «Заканчивается» — у всех строк 1–2 пары.
    await page.getByRole("button", { name: "Фильтры" }).click();
    await expect(page.getByRole("button", { name: /^Показать \d+ товар/ })).toBeVisible();
    await pair(page, "Products", "02-filters");
    await pick(page, "Наличие", "Заканчивается");
    await page.getByRole("button", { name: /^Показать \d+ товар/ }).click();
    await expect(page.getByRole("button", { name: "Убрать фильтр «Заканчивается»" })).toBeVisible();
    // Таблица обновляется после ответа сервера — ждём, пока во всех строках останется 1–2 пары.
    await expect
      .poll(async () => (await table.locator("tbody tr td:nth-child(6)").allInnerTexts()).every((q) => ["1", "2"].includes(q.trim())))
      .toBe(true);
    await page.getByRole("button", { name: "Убрать фильтр «Заканчивается»" }).click();
    // «Нет в наличии» — три товара, списанные целиком, среди них.
    await page.getByRole("button", { name: "Фильтры" }).click();
    await pick(page, "Наличие", "Нет в наличии");
    await page.getByRole("button", { name: /^Показать \d+ товар/ }).click();
    for (const name of demo.soldOut) await expect(table).toContainText(name);
    // «Без продаж 90+»: приход 100 дней назад, продаж нет.
    await page.getByRole("button", { name: "Фильтры" }).click();
    await page.getByRole("button", { name: "Сбросить" }).click();
    await pick(page, "Без продаж", "90+ дней");
    await page.getByRole("button", { name: /^Показать \d+ товар/ }).click();
    await expect(page.getByRole("button", { name: "Убрать фильтр «Без продаж 90+ дней»" })).toBeVisible();
    for (const a of demo.idle90.slice(0, 3)) await expect(table).toContainText(a);
    await shots(page, "18b-products-idle90");
    // Категория → тип «Лоферы», размер, цена.
    await page.getByRole("button", { name: "Фильтры" }).click();
    await page.getByRole("button", { name: "Сбросить" }).click();
    await pick(page, "Категория", "Лоферы");
    await page.getByRole("group", { name: "Размеры" }).getByRole("button", { name: "38", exact: true }).click();
    // Замечание 49 к b1.2: «от» больше «до» — ошибка у полей, фильтр не применяется.
    await page.getByLabel("Цена от").fill("30 000");
    await page.getByLabel("Цена до").fill("10 000");
    await expect(page.getByRole("alert").filter({ hasText: "Цена «от» больше цены «до»" })).toBeVisible();
    await expect(page.getByLabel("Цена от")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Цена до")).toHaveAttribute("aria-invalid", "true");
    // Замечание 208: при ошибке «Показать» неактивна.
    await expect(page.getByRole("button", { name: /^Показать \d+ товар/ })).toBeDisabled();
    await page.getByLabel("Цена до").fill("");
    await page.getByLabel("Цена от").fill("20 000");
    await page.getByRole("button", { name: /^Показать \d+ товар/ }).click();
    await expect(page.getByRole("button", { name: "Убрать фильтр «Лоферы»" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Убрать фильтр «от 20.000.₸»$/ })).toBeVisible();
    await expect(table).toContainText(demo.twoPlaces);
    await shots(page, "18c-products-filtered");
    await page.getByRole("button", { name: "Убрать фильтр «Лоферы»" }).click();
    await page.getByRole("button", { name: "Убрать фильтр «Размер 38»" }).click();
    // Несколько размеров сразу — таблетка «Размеры 37, 38».
    await page.getByRole("button", { name: "Фильтры" }).click();
    for (const z of ["37", "38"]) await page.getByRole("group", { name: "Размеры" }).getByRole("button", { name: z, exact: true }).click();
    await page.getByRole("button", { name: /^Показать \d+ товар/ }).click();
    await page.getByRole("button", { name: "Убрать фильтр «Размеры 37, 38»" }).click();
    await page.getByRole("button", { name: /^Убрать фильтр «от 20.000.₸»$/ }).click();
    await page.getByRole("button", { name: "Фильтры" }).click();
    await pick(page, "Наличие", "В наличии");
    await page.getByRole("button", { name: /^Показать \d+ товар/ }).click();

    // Поиск по артикулу и скан штрихкода размера.
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("4190");
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table).toContainText(demo.twoPlaces);
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("");
    await expect(page.getByText("1–50 из")).toBeVisible();

    // ⚙: столбцы, «Место» выключен по умолчанию; включили — у лоферов «A1, A2».
    await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "Products", "03-columns");
    await page.getByRole("checkbox", { name: "Место" }).check();
    await page.keyboard.press("Escape");
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("Лоферы нубук");
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toContainText(/^(Найдено|Всего): 2 товара/);
    await expect(table.getByRole("row").filter({ hasText: demo.twoPlaces })).toContainText("A1, A2");
    await shots(page, "18d-products-place-column");
    await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await page.getByRole("button", { name: "По умолчанию" }).click();
    await page.keyboard.press("Escape");
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("");
    await expect(page.getByText("1–50 из")).toBeVisible();

    // Вторая страница.
    await page.getByRole("button", { name: "Следующие" }).click();
    await expect(page.getByText(/^51–\d+ из \d+ товар/)).toBeVisible();
    await page.getByRole("button", { name: "Предыдущие" }).click();

    // Выбор строки — «Выбрано: 1 · N пар · на …», «Поделиться» с числом.
    const first = table.getByRole("row").nth(1);
    await first.getByRole("checkbox").check();
    await expect(page.getByText(/^Выбрано: 1 · \d+ па(ра|ры|р) · на \d/)).toBeVisible();
    await pair(page, "Products", "05-selected");
    await first.getByRole("checkbox").uncheck();

    // «Поделиться»: печать и «Сохранить как»; «Также: Этикетки ›».
    await page.getByRole("button", { name: "Поделиться" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Этикетки ›" })).toBeVisible();
    await pair(page, "Products", "04-share");
    await dialog.getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "Products", "06-share-save");
    // Ничего не выбрано — пустой список этикеток, путь «Склад › Товары › Печать этикеток» (макет LabelsFree).
    await dialog.getByRole("radio", { name: "Печать", exact: true }).click();
    await dialog.getByRole("button", { name: "Этикетки ›" }).click();
    await expect(page.getByRole("navigation", { name: "Где вы" })).toHaveText("Склад›Товары›Печать этикеток");
    await expect(page.getByText("Список пуст")).toBeVisible();
    await page.getByRole("radio", { name: /^Классика/ }).click();
    await pair(page, "LabelsFree", "01-default");

    // Выбраны лоферы — по одной этикетке на размер в наличии (37 и 38).
    await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Товары" }).click();
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("Лоферы нубук, синие");
    await expect(table.getByRole("row")).toHaveCount(2);
    await table.getByRole("row").nth(1).getByRole("checkbox").check();
    await page.getByRole("button", { name: "Поделиться" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Этикетки ›" }).click();
    const labels = page.getByRole("table", { name: "Этикетки к печати" });
    await expect(labels.getByRole("row")).toHaveCount(3);
    await expect(page.getByText("К печати: 2 этикетки · Классика 58 × 40 мм")).toBeVisible();
    await shots(page, "18e-products-labels-selected");
  });

  test("карточка товара: по макету Product — владелец и продавец, цена с PIN, размеры, история, этикетки, скан", async () => {
    const demo = await addDemoProductCard(page, seed);
    const crumbs = page.getByRole("navigation", { name: "Где вы" });
    await page.evaluate(() => {
      window.location.hash = "#/stock/products";
    });
    const search = page.getByPlaceholder("Поиск: название, артикул или скан штрихкода");
    const table = page.getByRole("table", { name: "Товары" });
    await search.fill(demo.article);
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toContainText(/^(Найдено|Всего): 1 товар/);
    await table.getByRole("link", { name: demo.name }).click();
    await expect(crumbs).toHaveText(`Склад›Товары›${demo.name}`);
    const cardUrl = new URL(page.url()).hash;

    // Владелец: закупочная и наценка, все значки; размеры 37 и 40 — «нет».
    const data = page.getByRole("region", { name: "Фото и данные" });
    await expect(page.getByText("В продаже", { exact: true })).toBeVisible();
    await expect(data).toContainText("Закупочная цена, последняя12 500 ₸");
    await expect(data).toContainText("Наценка11 500 ₸ · 92 %");
    await expect(data).toContainText("Остаток3 пары на 72 000 ₸");
    await expect(data).toContainText("Высота каблука6 см");
    await expect(data).toContainText("Размеры36–40");
    const sizes = page.getByRole("table", { name: "Размеры" });
    await expect(sizes.getByRole("row").filter({ hasText: /^37/ })).toContainText("нет");
    for (const b of ["Изменить", "Переоценить", "Печать этикеток"]) await expect(page.getByRole("button", { name: b, exact: true })).toBeVisible();
    // Фото загружены и показаны под политикой безопасности окна приложения (CSP из tauri.conf.json, img-src blob:).
    const photo = page.getByLabel("Главное фото").locator("img");
    await expect.poll(() => photo.evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    await pair(page, "Product", "01-default");
    await shots(page, "19a-product-owner");
    await page.getByRole("region", { name: "Размеры" }).getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "Product", "02-columns");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
    const share = page.getByRole("dialog");
    await expect(share.getByRole("checkbox", { name: "Размеры и остатки" })).toBeChecked();
    await pair(page, "Product", "03-share");
    await share.getByRole("radio", { name: "Сохранить как" }).click();
    await pair(page, "Product", "04-share-save");
    await share.getByRole("button", { name: "Отмена" }).click();

    // Правка: ввод в поле панели — не скан (ADR-0027 п. 6); цена 24 000 → 22 000 ₸ с PIN, размер 41 добавлен.
    await page.getByRole("button", { name: "Изменить", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Изменить товар" });
    await expect(panel.getByRole("textbox", { name: /^Название\s*\*?$/ })).toHaveValue(demo.name);
    await expect(panel.getByLabel("Описание")).toHaveValue("Маломерят на полразмера. Замшу чистить сухой щёткой.");
    await pair(page, "Product", "05-edit");
    const fast = async (selector: string, code: string) =>
      page.evaluate(
        ([sel, c]) => {
          const el = document.querySelector(sel) as HTMLElement;
          el.focus();
          for (const key of [...c.split(""), "Enter"]) el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        },
        [selector, code] as const,
      );
    await fast('[role="dialog"] input[type="text"]', demo.barcode);
    await expect(panel).toBeVisible();
    await expect(crumbs).toHaveText(`Склад›Товары›${demo.name}`);
    await panel.getByLabel("Цена продажи").fill("22 000");
    await pick(panel, "Размеры до", "41");
    await expect(panel.getByRole("table", { name: "Размеры товара" })).toContainText("создастся сам");
    await panel.getByRole("button", { name: "Сохранить" }).click();
    const confirm = page.getByRole("dialog", { name: "Изменить цену продажи" });
    await confirm.getByLabel("PIN-код").fill("4821");
    await confirm.getByRole("button", { name: "Подтвердить" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Сохранено. Новая цена действует в кассе" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Печать этикеток ›" })).toBeVisible();
    await expect(data).toContainText("Цена продажи22 000 ₸");
    await expect(sizes.getByRole("row").filter({ hasText: /^41/ })).toContainText("нет");
    const history = page.getByRole("table", { name: "История товара" });
    await expect(history.getByRole("row").filter({ hasText: "Изменение цены" })).toContainText("24 000 → 22 000 ₸");
    await expect(history.getByRole("row").filter({ hasText: "Изменение цены" })).toContainText("Дарья С.");
    await pair(page, "Product", "07-edit-saved");
    await shots(page, "19b-product-price-changed");

    // Вся история — панель.
    await page.getByRole("button", { name: /^Показать всю историю · \d+ ›$/ }).click();
    const all = page.getByRole("dialog", { name: "История товара" });
    await expect(all.getByRole("table", { name: "Все события товара" })).toContainText("Создание товара");
    await pair(page, "Product", "06-history");
    await all.getByRole("button", { name: "Закрыть" }).last().click();

    // Печать этикеток из карточки — по одной на размер в наличии (36, 38, 39).
    await page.getByRole("button", { name: "Печать этикеток", exact: true }).click();
    await expect(crumbs).toHaveText(`Склад›Товары›${demo.name}›Печать этикеток`);
    await expect(page.getByRole("table", { name: "Этикетки к печати" }).getByRole("row")).toHaveCount(4);
    await shots(page, "19c-product-labels");
    await crumbs.getByRole("link", { name: demo.name }).click();
    await expect(page.getByText("В продаже", { exact: true })).toBeVisible();

    // «Переоценить» — новый черновик переоценки сразу с панелью этого товара (ADR-0022, ADR-0027); закрыли панель без
    // «Добавить» — черновик удаляется сам, снова карточка (замечание 7 к b1.4).
    await page.getByRole("button", { name: "Переоценить", exact: true }).click();
    await expect(crumbs).toHaveText(/^Склад›Переоценка›(Новая переоценка|Переоценка № \d+)$/);
    const add = page.getByRole("dialog", { name: "Добавить товар" });
    await expect(add).toContainText(demo.name);
    await shots(page, "19e-product-discount");
    await closePanel(add);
    await expect(page.getByText("В продаже", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Удалить черновик" })).toHaveCount(0);

    // Управляющий (Марина): в «Изменить товар» единица — текстом, как в макете 05-edit.
    await page.getByRole("button", { name: /Демо-магазин/ }).click();
    await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
    await pick(page, "Сотрудник", "Марина — Управляющий");
    await typePin(page, "7395");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
    await page.evaluate((h) => {
      window.location.hash = h;
    }, cardUrl);
    await expect(crumbs).toHaveText(`Склад›Товары›${demo.name}`);
    await page.getByRole("button", { name: "Изменить", exact: true }).click();
    const managerPanel = page.getByRole("dialog", { name: "Изменить товар" });
    await expect(managerPanel).toContainText("Единицапара — по категории «Обувь»Подставляется по типу или категории. Менять может владелец");
    await expect(managerPanel.getByRole("button", { name: "Единица", exact: true })).toHaveCount(0);
    await pair(page, "Product", "05-edit", "05-edit-manager");
    await managerPanel.getByRole("button", { name: "Отмена" }).click();

    // Продавец (ТЗ 5.2): карточку видит без закупочной и наценки; «Изменить» и «Переоценить» нет, «Печать этикеток» есть.
    await page.getByRole("button", { name: /Демо-магазин/ }).click();
    await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
    await scanCode(page, seed.users["Татьяна"].badge);
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
    await page.evaluate((h) => {
      window.location.hash = h;
    }, cardUrl);
    await expect(crumbs).toHaveText(`Склад›Товары›${demo.name}`);
    await expect(data).toContainText("Цена продажи22 000 ₸");
    await expect(data).not.toContainText("Закупочная");
    await expect(data).not.toContainText("Наценка");
    await expect(page.getByRole("button", { name: "Изменить", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Переоценить", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Печать этикеток", exact: true })).toBeVisible();
    await pair(page, "Product", "01-default", "01-default-seller");
    await shots(page, "19d-product-seller");

    // Скан на «Товарах» открывает карточку (ТЗ 8.8); быстрый набор в поиске и в фильтре — не скан.
    await page.evaluate(() => {
      window.location.hash = "#/stock/products";
    });
    await expect(crumbs).toHaveText("Склад›Товары");
    await fast('input[placeholder="Поиск: название, артикул или скан штрихкода"]', demo.barcode);
    await page.getByRole("button", { name: "Фильтры" }).click();
    await fast("#filters input", demo.barcode);
    await page.waitForTimeout(500);
    await expect(crumbs).toHaveText("Склад›Товары");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await scanCode(page, demo.barcode);
    await expect(crumbs).toHaveText(`Склад›Товары›${demo.name}`);
    // Свой код «2…» не найден — без «Создать товар»: такие коды выдаёт программа (замечание 115 к b1.6); карточка не меняется.
    await scanCode(page, "2999999999991");
    await expect(page.getByText("Штрихкод 2999999999991 не найден — проверьте этикетку")).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Штрихкод не найден" })).toHaveCount(0);
    // Код с ошибкой контрольной цифры — сразу «отсканируйте ещё раз».
    await scanCode(page, "2000000000191");
    await expect(page.getByText("Штрихкод с ошибкой: не сходится контрольная цифра — отсканируйте ещё раз")).toBeVisible();
    await expect(crumbs).toHaveText(`Склад›Товары›${demo.name}`);
  });

  test("приход из Excel: по макету ImportExcel — 500 строк, сопоставление столбцов, исправления, дубль, половинные размеры, время", async () => {
    const { mkdirSync, writeFileSync, readFileSync } = await import("node:fs");
    mkdirSync("e2e/screenshots/import", { recursive: true });
    const crumbs = page.getByRole("navigation", { name: "Где вы" });
    // Прошлый тест закончился под продавцом — загружает и проводит приход владелец.
    await page.getByRole("button", { name: /Демо-магазин/ }).click();
    await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
    await pick(page, "Сотрудник", "Дарья С. — Владелец");
    await typePin(page, "4821");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
    await page.evaluate(() => {
      window.location.hash = "#/stock/receipts";
    });
    await page.getByRole("button", { name: "Новый приход", exact: true }).click();
    await page.getByRole("menuitem", { name: "Новый приход из Excel" }).click();
    await expect(crumbs).toHaveText(/^Склад›Приход›(Новый приход|Приход № \d+)›Из Excel$/);
    await expect(page.getByRole("heading", { name: /^(Из Excel в приход № \d+|Новый приход из Excel)$/ })).toBeVisible();
    await expect(page.getByText("Загрузите файл — здесь появятся строки")).toBeVisible();
    await shots(page, "20a-import-empty");

    // Шаг 1 — шаблон: лист «Приход» (заголовки по ADR-0028 п. 1 и два примера) и «Подсказки».
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Скачать шаблон" }).click()]);
    expect(download.suggestedFilename()).toBe("шаблон_прихода.xlsx");
    await download.saveAs("e2e/screenshots/import/шаблон_прихода.xlsx");
    const zip = readFileSync("e2e/screenshots/import/шаблон_прихода.xlsx").toString("utf8");
    // Ячейки — по адресу (A1, K3): пустые в файле пропущены, столбец берётся из адреса.
    const col = (ref: string) => [...ref.replace(/\d+/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const sheets = [...zip.matchAll(/<sheetData>(.*?)<\/sheetData>/g)].map((m) =>
      [...m[1].matchAll(/<row[^>]*>(.*?)<\/row>/g)].map((r) => {
        const cells: string[] = [];
        for (const c of r[1].matchAll(/<c r="([A-Z]+\d+)"[^>]*?(?:t="inlineStr"[^>]*><is><t[^>]*>(.*?)<\/t><\/is>|><v>(.*?)<\/v>)<\/c>/g)) cells[col(c[1])] = c[2] ?? c[3] ?? "";
        return Array.from(cells, (v) => v ?? "");
      }),
    );
    expect(sheets[0][0]).toEqual(["Артикул", "Название", "Категория", "Тип", "Пол", "Сезон", "Цвет", "Бренд", "Материал", "Страна", "Размеры", "Закупочная цена", "Цена продажи", "Штрихкод"]);
    writeFileSync("e2e/screenshots/import/template.json", JSON.stringify(sheets, null, 1));
    // Снимок шаблона для отчёта: оба листа таблицами.
    const browser = page.context().browser();
    if (!browser) throw new Error("нет браузера");
    const tmp = await browser.newPage();
    const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    await tmp.setContent(
      `<body style="font:14px system-ui;padding:16px">${sheets
        .map((rows, i) => `<h3>Лист «${i === 0 ? "Приход" : "Подсказки"}»</h3><table border="1" cellspacing="0" cellpadding="6" style="border-collapse:collapse">${rows.map((r, k) => `<tr>${Array.from({ length: rows[0].length }, (_, j) => r[j] ?? "").map((c) => (k === 0 ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join("")}</tr>`).join("")}</table>`)
        .join("")}</body>`,
    );
    await tmp.setViewportSize({ width: 1440, height: 900 });
    await tmp.screenshot({ path: "e2e/screenshots/import/template.png", fullPage: true });
    await tmp.close();

    // Шаг 2 — файл на 500 строк; «Розница» не узнана — окно «ваш столбец → поле программы».
    const started = Date.now();
    await page.getByLabel("Файл прихода").setInputFiles({ name: "ИТ_1-20.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: importXlsx() });
    const map = page.getByRole("dialog", { name: "Сопоставьте столбцы" });
    await expect(map).toContainText("программа не узнала 4 столбца");
    await expect(map.getByLabel("Поле для столбца «Материал»")).toHaveText("Материал");
    await expect(map.getByRole("button", { name: "Проверить строки" })).toBeDisabled();
    await shots(page, "20b-import-column-map");
    await pick(map, "Поле для столбца «Розница»", "Цена продажи *");
    // Свои характеристики (ADR-0028 п. 10): заголовок — название, ячейка — значение.
    for (const h of ["Подошва", "Подкладка", "Каблук"]) await pick(map, `Поле для столбца «${h}»`, "Своя характеристика");
    await expect(map.getByLabel("Поле для столбца «Артикул»").locator("option", { hasText: "Своя характеристика" })).toHaveCount(0);
    await map.getByLabel("Поле для столбца «Каблук»").scrollIntoViewIfNeeded();
    await shots(page, "20b2-import-column-map-attrs");
    await map.getByRole("button", { name: "Проверить строки" }).click();
    const steps = page.getByText(/^\d+ готов/);
    await expect(steps).toHaveText("457 готовы · 43 с ошибками");
    const checkedMs = Date.now() - started;
    const table = page.getByRole("table", { name: "Строки файла" });
    const row = (n: number) => table.locator("tbody tr").filter({ has: page.locator("td:first-child", { hasText: new RegExp(`^${n}$`) }) });
    await expect(page.getByRole("radio", { name: "С ошибками · 43" })).toHaveAttribute("aria-checked", "true");
    await expect(row(14)).toContainText("Нет цены продажи");
    await expect(row(87)).toContainText("Размера «4» нет в сетке «Обувь RU»");
    await expect(row(203)).toContainText("Дубль строки 201 — объединить?");
    await pair(page, "ImportExcel", "01-default");
    await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    await pair(page, "ImportExcel", "02-columns");
    await page.keyboard.press("Escape");

    // Исправления в строке: цена (строка 14), размер (строка 87), объединение дубля (строка 203).
    await page.getByLabel("Цена, строка 14").fill("35 000");
    await page.getByLabel("Цена, строка 14").press("Enter");
    await expect(steps).toHaveText("458 готовы · 42 с ошибками");
    await page.getByLabel("Размер, строка 87").fill("34");
    await page.getByLabel("Размер, строка 87").press("Enter");
    await expect(steps).toHaveText("459 готовы · 41 с ошибками");
    await table.getByRole("button", { name: "Дубль строки 201 — объединить?" }).click();
    await expect(steps).toHaveText("459 готовы · 40 с ошибками");
    await shots(page, "20c-import-fixed");
    // «Все»: как программа разобрала размеры, статус готовых строк, пустая закупка.
    await page.getByRole("radio", { name: /^Все · / }).click();
    await expect(row(2)).toContainText("36 · 36,5 · 37 ×2");
    await expect(row(3)).toContainText("37 ×2 · 38,5");
    await expect(row(6)).toContainText("не указана");
    await expect(row(2)).toContainText("новый товар");
    await shots(page, "20d-import-all");

    // «Добавить 459 строк в приход» — в черновик, затем проведение с PIN.
    const applyAt = Date.now();
    await page.getByRole("button", { name: "Добавить 459 строк в приход" }).click();
    // 459 строк уходят в черновик одним запросом; на медленной машине «Приёмки В1» (7 ширин) — дольше 5 с.
    // Время только записывается в timing.json, ожидание — с запасом.
    await expect(crumbs).toHaveText(/^Склад›Приход›Приход № \d+$/, { timeout: 30_000 });
    const appliedMs = Date.now() - applyAt;
    const lines = page.getByRole("table", { name: "Позиции" });
    await expect(lines).toContainText("закупка не указана");
    // Первая строка без закупки — в середине экрана: «закупка не указана» на снимке.
    await lines.getByText("закупка не указана").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shots(page, "20e-import-receipt", { fullPage: false });
    await clickPost(page);
    const post = page.getByRole("dialog", { name: "Провести приход" });
    await post.getByLabel("PIN-код").fill("4821");
    await post.getByRole("button", { name: "Подтвердить" }).click();
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Проведён", { timeout: 30000 });
    writeFileSync("e2e/screenshots/import/timing.json", JSON.stringify({ rows: 500, upload_and_check_ms: checkedMs, add_to_receipt_ms: appliedMs }));

    // Половинные размеры: список товаров, карточка, этикетка и скан.
    await page.evaluate(() => {
      window.location.hash = "#/stock/products";
    });
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("X-0000");
    const products = page.getByRole("table", { name: "Товары" });
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toContainText(/^(Найдено|Всего): 1 товар/);
    await expect(products).toContainText("36,5");
    await products.getByRole("link").first().click();
    await expect(crumbs).toHaveText("Склад›Товары›Ботильоны тестовые 0");
    const sizes = page.getByRole("table", { name: "Размеры" });
    const half = sizes.getByRole("row").filter({ hasText: /^36,5/ });
    await expect(half).toContainText("1");
    // Карточка после загрузки: материал и свои характеристики из файла; «Каблук» у строки 2 заполнен.
    const card = page.getByRole("region", { name: "Фото и данные" });
    await expect(card).toContainText("Материалкожа");
    await expect(card).toContainText("Подошварезина");
    await expect(card).toContainText("Подкладкабайка");
    await expect(card).toContainText("Каблук6 см");
    const code = (await half.locator(".uk-prod-code").innerText()).trim();
    await shots(page, "20f-import-half-size-card");
    await page.getByRole("button", { name: "Печать этикеток", exact: true }).click();
    await expect(page.getByRole("table", { name: "Этикетки к печати" })).toContainText("36,5");
    await page.evaluate(() => {
      window.location.hash = "#/stock/products";
    });
    await expect(crumbs).toHaveText("Склад›Товары");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await scanCode(page, code);
    await expect(crumbs).toHaveText(/^Склад›Товары›Ботильоны тестовые 0$/);
    // Товар с пустой закупкой: в карточке «не указана», наценки нет.
    await page.evaluate(() => {
      window.location.hash = "#/stock/products";
    });
    // Поиск по артикулу: точное совпадение «X-0004» — первым, частичное «X-0004-2» (по названию раньше) — ниже.
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("X-0004");
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toContainText(/^(Найдено|Всего): 2 товара/);
    const found = page.getByRole("table", { name: "Товары" });
    await expect(found.locator("tbody tr").nth(0)).toContainText("Сапоги тестовые 4");
    await expect(found.locator("tbody tr").nth(0)).toContainText("X-0004");
    await expect(found.locator("tbody tr").nth(1)).toContainText("Ботильоны тестовые 498");
    await expect(found.locator("tbody tr").nth(1)).toContainText("X-0004-2");
    await shots(page, "20j-import-search-exact-first");
    await found.getByRole("link").first().click();
    await expect(crumbs).toHaveText("Склад›Товары›Сапоги тестовые 4");
    const data = page.getByRole("region", { name: "Фото и данные" });
    await expect(data).toContainText("Закупочная цена, последняяне указана");
    await expect(data).toContainText("Наценка—");
    // «Каблук» пустой — характеристика не создаётся.
    await expect(data).toContainText("Подошварезина");
    await expect(data).not.toContainText("Каблук");
    await shots(page, "20g-import-cost-unknown-card");

    // Вторая загрузка того же файла: «Розница» и свои столбцы узнаны сами — окна сопоставления нет (ADR-0028 п. 11).
    await page.evaluate(() => {
      window.location.hash = "#/stock/receipts";
    });
    await page.getByRole("button", { name: "Новый приход", exact: true }).click();
    await page.getByRole("menuitem", { name: "Новый приход из Excel" }).click();
    await expect(crumbs).toHaveText(/^Склад›Приход›(Новый приход|Приход № \d+)›Из Excel$/);
    await page.getByLabel("Файл прихода").setInputFiles({ name: "ИТ_21-40.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: importXlsx() });
    await expect(page.getByText(/^\d+ готов/)).toHaveText("457 готовы · 43 с ошибками");
    await expect(page.getByRole("dialog", { name: "Сопоставьте столбцы" })).toHaveCount(0);
    await shots(page, "20h-import-second-file");
    // Править — в том же окне: запомненный выбор показан.
    await page.getByRole("button", { name: "Сопоставление столбцов" }).click();
    const again = page.getByRole("dialog", { name: "Сопоставьте столбцы" });
    await expect(again).toContainText("все столбцы узнаны");
    await expect(again.getByLabel("Поле для столбца «Розница»")).toHaveText("Цена продажи *");
    await expect(again.getByLabel("Поле для столбца «Подошва»")).toHaveText("Своя характеристика");
    await again.getByLabel("Поле для столбца «Каблук»").scrollIntoViewIfNeeded();
    await shots(page, "20i-import-second-file-columns");
    await again.getByRole("button", { name: "Отмена" }).click();
  });
});
