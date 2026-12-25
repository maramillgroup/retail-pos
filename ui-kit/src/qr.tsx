import qrcode from "qrcode-generator";
import type { ReactNode } from "react";

/** Поля тишины вокруг кода — 4 модуля (ISO/IEC 18004). */
const QUIET = 4;

/** Модули QR-кода по строкам: `true` — тёмный. Коррекция M: код читается и с потёртой таблички. */
export function qrModules(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)));
}

/** QR-код в SVG: тёмный на белом в любой теме, иначе камера телефона его не прочтёт. Ширина — по контейнеру. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const rows = qrModules(text);
  const size = rows.length + 2 * QUIET;
  const d = rows.flatMap((row, r) => row.flatMap((dark, c) => (dark ? [`M${c + QUIET} ${r + QUIET}h1v1h-1z`] : []))).join("");
  return (
    <svg className="uk-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <path className="uk-qr__paper" d={`M0 0h${size}v${size}H0z`} />
      <path d={d} />
    </svg>
  );
}

/** Табличка с QR-кодом для кассы, лист A4 или A5: логотип и название магазина, приглашение, код, что делать покупателю, адрес страницы. */
export function QrPoster({ size, store, logo, title, qr, text, link }: { size: "A4" | "A5"; store: string; logo?: string | null; title: string; qr: ReactNode; text: string; link: string }) {
  return (
    <div className={size === "A5" ? "uk-a4 uk-poster uk-poster--a5" : "uk-a4 uk-poster"}>
      {logo && <img className="uk-poster__logo" src={logo} alt="" />}
      <b className="uk-poster__store">{store}</b>
      <span className="uk-poster__title">{title}</span>
      <span className="uk-poster__qr">{qr}</span>
      <span>{text}</span>
      <span className="uk-poster__link">{link}</span>
    </div>
  );
}
