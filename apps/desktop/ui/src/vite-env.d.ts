/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** Адрес сервера учёта; по умолчанию — сервер разработки (ADR-0002). */
  readonly VITE_API_BASE?: string;
}
