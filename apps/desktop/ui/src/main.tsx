import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setPinPadInDialogs } from "@retail/ui-kit";

import { App } from "./app/App";
import { installJournal } from "./app/journal";
import { prefs } from "./app/prefs";

// Журнал ошибок на компьютере — с первой секунды (замечание 74 к b1.2).
installJournal(__APP_VERSION__);
setPinPadInDialogs(prefs.pinPad());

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
if (root)
  void prefs.init().finally(() =>
    createRoot(root).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  );
