import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@retail/ui-kit";
import "./app/app.css";
import { App } from "./app/App";
import { installJournal } from "./app/journal";

// Журнал ошибок на компьютере — с первой секунды (замечание 74 к b1.2).
installJournal(__APP_VERSION__);

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
