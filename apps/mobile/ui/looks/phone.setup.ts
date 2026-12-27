import { test as setup } from "@playwright/test";
import { register } from "../e2e/helpers";

// Один телефон на все группы браузера: подключение на сервере ограничено по частоте, и черновики у него свои.
setup("подключить телефон", async ({ page }) => {
  const engine = setup.info().project.name.replace("setup-", "");
  await register(page, `Вид: ${engine}`);
  await page.context().storageState({ path: `looks-report/phone-${engine}.json` });
});
