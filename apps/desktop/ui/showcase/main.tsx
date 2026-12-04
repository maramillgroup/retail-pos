import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@retail/ui-kit";
import { Showcase } from "./Showcase";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Showcase />
    </StrictMode>,
  );
}
