import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Витрина ui-kit (ТЗ 12.7): отдельная страница, в приложение не входит.
export default defineConfig({
  root: "showcase",
  plugins: [react()],
  clearScreen: false,
  server: { host: "127.0.0.1", port: 4175, strictPort: true },
});
