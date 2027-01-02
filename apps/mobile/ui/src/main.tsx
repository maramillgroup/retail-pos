import "./i18n/words";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { pinOnPhone } from "@retail/ui-kit";
import { installJournal } from "@desktop/app/journal";
import { prefs } from "@desktop/app/prefs";
import { App } from "./app/App";
import { watchOwnWindows } from "./app/leave";
import { installNav } from "./app/nav";
import { followKeyboard, followTheme, keepPageInPlace, quietFields, quietFocus } from "./app/phone";
import { listenPushTaps } from "./app/push";
import { ShareReady } from "./ui/ShareReady";
import "./style.css";
import "./docs.css";

installJournal(__APP_VERSION__);
installNav();
followKeyboard();
keepPageInPlace();
followTheme();
quietFields();
quietFocus();
watchOwnWindows();
listenPushTaps();
// ADR-0120: не приживётся — вернуть «system», клавиатуру телефона.
pinOnPhone("round");

// Без автозамены в полях: артикулы и штрихкоды — не слова.
document.addEventListener("focusin", (e) => {
  const el = e.target;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.setAttribute("autocorrect", "off");
    el.setAttribute("autocapitalize", "off");
    el.spellcheck = false;
  }
});

const root = document.getElementById("root");
// Токен телефона читается из защищённого хранилища до первого экрана: иначе мелькнёт регистрация.
if (root)
  void prefs.init().finally(() =>
    createRoot(root).render(
      <StrictMode>
        <App />
        <ShareReady />
      </StrictMode>,
    ),
  );
