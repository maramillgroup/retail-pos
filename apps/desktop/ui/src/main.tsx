import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { initPinPad, keepFullScreen, localApi } from "@retail/ui-kit";

import { connectLocalServer } from "./api/client";
import { markLocalFailed } from "./api/link";
import { App } from "./app/App";
import { installJournal, journal } from "./app/journal";
import { prefs } from "./app/prefs";

// Журнал ошибок на компьютере — с первой секунды (замечание 74 к b1.2).
installJournal(__APP_VERSION__);
keepFullScreen();
initPinPad(prefs.pinPad(), prefs.savePinPad);

// Без автозамены и проверки правописания macOS в полях (артикулы, штрихкоды, поиск — «крот ×», «неттакого»;
// замечание 8 к b1.3): ставится каждому полю, как только в него попадает курсор.
document.addEventListener("focusin", (e) => {
  const el = e.target;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.setAttribute("autocorrect", "off");
    el.setAttribute("autocapitalize", "off");
    el.spellcheck = false;
  }
});

const root = document.getElementById("root");
// Токен компьютера читается из хранилища ОС до первого экрана: иначе мелькнёт «Регистрация компьютера».
// Сервер на ПК (ADR-0044 п. 1) — до первого экрана: первый запуск создаёт базу, пока виден экран загрузки.
const boot = async () => {
  // Не запустился (ADR-0074) — причина в журнал, а сотрудник видит это у точки связи: программа не молчит.
  const url = await localApi((e) => {
    journal("error", String(e));
    markLocalFailed();
  });
  if (url) connectLocalServer(url);
  await prefs.init();
};
if (root)
  void boot().finally(() =>
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  );
