import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * Снимки витрины ui-kit в размерах артбордов холста и пары «макет | программа» (ТЗ 12.7, шаги 4 и 6).
 * Состояние открывается теми же нажатиями, что и на холсте. Макет — docs/mockups/<Экран>/<состояние>.png,
 * программа — showcase-out/app/…, пара — showcase-out/pairs/… (слева макет, справа программа).
 */
const MOCKUPS = "../../../docs/mockups";

/** Выбор в списке ui-kit (бывший системный список). */
async function pick(page: Page, label: string, option: string) {
  await page.getByRole("button", { name: label, exact: true }).and(page.locator('[aria-haspopup="listbox"]')).click();
  await page.getByRole("listbox", { name: label }).getByRole("option", { name: option, exact: true }).click();
}
const OUT = "showcase-out";

interface Shot {
  /** Файл макета в docs/mockups/<scene>/. */
  file: string;
  /** Нажатия по порядку: роль и подпись элемента. */
  steps?: { role: "button" | "link" | "radio" | "checkbox"; name: string }[];
  /** Высота окна, если отличается от артборда (меню магазина). */
  height?: number;
}

const SHARE = { role: "button", name: "Поделиться: печать, PDF, Excel" } as const;
const SCENES: Record<string, Shot[]> = {
  TopBar: [{ file: "01-default" }, { file: "02-store-menu", steps: [{ role: "button", name: "[НАЗВАНИЕ МАГАЗИНА]" }], height: 420 }],
  Sidebar: [{ file: "01-default" }],
  ReceiptList: [
    { file: "01-default" },
    { file: "02-filters", steps: [{ role: "button", name: "Фильтры" }] },
    { file: "03-plus-menu", steps: [{ role: "button", name: "Новый приход" }] },
    { file: "04-columns", steps: [{ role: "button", name: "Столбцы: показать, скрыть, порядок" }] },
    { file: "05-share", steps: [SHARE] },
    { file: "06-selected", steps: [{ role: "checkbox", name: "Выбрать строку" }] },
    { file: "07-share-save", steps: [SHARE, { role: "radio", name: "Сохранить как" }] },
  ],
  Receipt: [
    { file: "01-default" },
    { file: "03-columns", steps: [{ role: "button", name: "Столбцы: показать, скрыть, порядок" }] },
    { file: "04-share", steps: [SHARE] },
    { file: "05-row-panel", steps: [{ role: "button", name: "Сапоги зимние кожа/мех, размер 37" }] },
    { file: "06-confirm-post", steps: [{ role: "button", name: "Провести" }] },
    { file: "07-share-save", steps: [SHARE, { role: "radio", name: "Сохранить как" }] },
    { file: "08-share-whatsapp", steps: [SHARE, { role: "radio", name: "WhatsApp" }] },
  ],
  ReceiptDone: [
    { file: "01-default" },
    { file: "03-share", steps: [SHARE] },
    { file: "05-confirm-unpost", steps: [{ role: "button", name: "Отменить проведение" }] },
  ],
  WriteoffDoc: [{ file: "01-default" }, { file: "06-confirm-post", steps: [{ role: "button", name: "Провести" }] }],
};

/** Размер PNG из заголовка файла. */
function pngSize(path: string): { w: number; h: number } {
  const b = readFileSync(path);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

async function pair(page: Page, scene: string, file: string, mock: Buffer, app: Buffer, w: number, h: number) {
  const img = (b: Buffer) => `data:image/png;base64,${b.toString("base64")}`;
  await page.setViewportSize({ width: w * 2 + 48, height: h + 44 });
  await page.setContent(
    `<body style="margin:0;background:#3a3a36;font:600 15px system-ui;color:#fff">
      <div style="display:flex;gap:16px;padding:0 16px"><div style="width:${w}px;padding:10px 0">Макет · ${scene} · ${file}</div><div style="width:${w}px;padding:10px 0">Программа (витрина ui-kit)</div></div>
      <div style="display:flex;gap:16px;padding:0 16px"><img src="${img(mock)}" width="${w}" height="${h}"><img src="${img(app)}" width="${w}" height="${h}"></div>
    </body>`,
  );
  await page.screenshot({ path: `${OUT}/pairs/${scene}/${file}.png`, fullPage: true });
}

for (const [scene, shots] of Object.entries(SCENES)) {
  test(`витрина: ${scene}`, async ({ page }) => {
    mkdirSync(`${OUT}/app/${scene}`, { recursive: true });
    mkdirSync(`${OUT}/pairs/${scene}`, { recursive: true });
    for (const s of shots) {
      const mockPath = `${MOCKUPS}/${scene}/${s.file}.png`;
      const { w, h } = pngSize(mockPath);
      await page.setViewportSize({ width: w, height: s.height ?? h });
      await page.goto(`/?s=${scene}`);
      await page.evaluate(() => document.fonts.ready);
      for (const st of s.steps ?? []) {
        await page.getByRole(st.role, { name: st.name, exact: true }).first().click();
        await page.waitForTimeout(300);
      }
      await page.waitForTimeout(300);
      const app = await page.screenshot({ path: `${OUT}/app/${scene}/${s.file}.png` });
      await pair(page, scene, s.file, readFileSync(mockPath), app, w, s.height ?? h);
    }
  });
}

/**
 * Окно сопоставления столбцов (ADR-0028 п. 6): в макете его нет — снимки витрины без пары. До выбора — «Кат.», «Опт»,
 * «Розница» и «Примечание» не узнаны, «Проверить строки» недоступна; после выбора полей — доступна.
 */
test("витрина: ColumnMap — окно «ваш столбец → поле программы»", async ({ page }) => {
  mkdirSync(`${OUT}/app/ColumnMap`, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?s=ColumnMap");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${OUT}/app/ColumnMap/01-unknown.png` });
  await pick(page, "Поле для столбца «Кат.»", "Категория *");
  await pick(page, "Поле для столбца «Опт»", "Закупочная цена");
  await pick(page, "Поле для столбца «Розница»", "Цена продажи *");
  // Свои характеристики (ADR-0028 п. 10): заголовок — название, ячейка — значение; лишний столбец — пропустить.
  await pick(page, "Поле для столбца «Подошва»", "Своя характеристика");
  await pick(page, "Поле для столбца «Подкладка»", "Своя характеристика");
  await pick(page, "Поле для столбца «Примечание»", "— пропустить —");
  await expect(page.getByLabel("Поле для столбца «Артикул»").locator("option", { hasText: "Своя характеристика" })).toHaveCount(0);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/app/ColumnMap/02-mapped.png` });
});
