import { tr } from "./i18n";

// Штрихкод EAN-13 в SVG для этикеток (ТЗ 10.4). Кодирование — по стандарту GS1.

const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const G = ["0100111", "0110011", "0011011", "0100001", "0011101", "0111001", "0000101", "0010001", "0001001", "0010111"];
const R = ["1110010", "1100110", "1101100", "1000010", "1011100", "1001110", "1010000", "1000100", "1001000", "1110100"];
// Набор L/G для левой половины по первой цифре.
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];

/** Контрольная цифра EAN-13 для первых 12 цифр. */
export function ean13CheckDigit(first12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

/** 95 модулей штрихкода («1» — штрих) или null, если код не EAN-13 с верной контрольной цифрой. */
export function ean13Modules(code: string): string | null {
  if (!/^\d{13}$/.test(code) || ean13CheckDigit(code) !== Number(code[12])) return null;
  const parity = PARITY[Number(code[0])];
  let bits = "101";
  for (let i = 1; i <= 6; i++) bits += (parity[i - 1] === "L" ? L : G)[Number(code[i])];
  bits += "01010";
  for (let i = 7; i <= 12; i++) bits += R[Number(code[i])];
  return bits + "101";
}

/** EAN-13 с цифрами под штрихами; другой код — только текстом. Ширина — по контейнеру. */
export function Ean13({ code, height = 36, bare = false }: { code: string; height?: number; bare?: boolean }) {
  const bits = ean13Modules(code);
  if (!bits) return <span className="uk-barcode-text">{code}</span>;
  const bars: { x: number; w: number }[] = [];
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] !== "1") continue;
    const last = bars[bars.length - 1];
    if (last && last.x + last.w === i) last.w += 1;
    else bars.push({ x: i, w: 1 });
  }
  // Только штрихи, с полями тишины по стандарту (11 модулей слева, 7 справа); цифры — отдельной строкой у вызывающего
  // (этикетки, ADR-0025). Растягивается по ширине и высоте блока.
  if (bare) {
    return (
      <svg className="uk-barcode uk-barcode--bare" viewBox="0 0 113 50" role="img" aria-label={tr("kit.barcode_named", { code })} preserveAspectRatio="none">
        {bars.map((b) => (
          <rect key={b.x} x={b.x + 11} y={0} width={b.w} height={50} fill="currentColor" />
        ))}
      </svg>
    );
  }
  const w = 95 + 14;
  return (
    <svg className="uk-barcode" viewBox={`0 0 ${w} ${height + 10}`} role="img" aria-label={tr("kit.barcode_named", { code })} preserveAspectRatio="none">
      {bars.map((b) => (
        <rect key={b.x} x={b.x + 9} y={0} width={b.w} height={height} fill="currentColor" />
      ))}
      <text x={3} y={height + 9} fontSize={9} fill="currentColor">
        {code[0]}
      </text>
      <text x={12 + 21} y={height + 9} fontSize={9} fill="currentColor" textAnchor="middle">
        {code.slice(1, 7)}
      </text>
      <text x={12 + 67} y={height + 9} fontSize={9} fill="currentColor" textAnchor="middle">
        {code.slice(7)}
      </text>
    </svg>
  );
}

// Code128, набор B (ТЗ 7.7: метка места — Code128 «L» + код места). Ширины полос и пробелов по таблице стандарта.
const C128 = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 " +
  "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 " +
  "232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 " +
  "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 " +
  "111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 " +
  "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 " +
  "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

/** Модули Code128 B: `true` — полоса. Символы вне ASCII 32–126 — `null`. */
export function code128Modules(text: string): boolean[] | null {
  const codes = [...text].map((ch) => ch.charCodeAt(0) - 32);
  if (codes.some((c) => c < 0 || c > 94)) return null;
  const check = codes.reduce((sum, c, i) => sum + c * (i + 1), 104) % 103;
  const out: boolean[] = [];
  for (const v of [104, ...codes, check, 106]) {
    [...C128[v]].forEach((w, i) => {
      for (let k = 0; k < Number(w); k++) out.push(i % 2 === 0);
    });
  }
  return out;
}

/** Штрихкод Code128 (метка места): полосы и подпись моноширинным шрифтом под ними. */
export function Code128({ value, width = 150, height = 44, caption = true }: { value: string; width?: number; height?: number; caption?: boolean }) {
  const m = code128Modules(value);
  if (!m) return <span className="uk-barcode-bad">{value}</span>;
  const k = width / (m.length + 20);
  return (
    <span className="uk-code128" role="img" aria-label={tr("kit.barcode_named", { code: value })}>
      <svg aria-hidden="true" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        <g fill="currentColor">
          {m.map((on, i) => (on ? <rect key={i} x={(i + 10) * k} width={k} height={height} /> : null))}
        </g>
      </svg>
      {caption && <span className="uk-code128__text">{value}</span>}
    </span>
  );
}
