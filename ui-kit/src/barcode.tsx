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
export function Ean13({ code, height = 36 }: { code: string; height?: number }) {
  const bits = ean13Modules(code);
  if (!bits) return <span className="uk-barcode-text">{code}</span>;
  const bars: { x: number; w: number }[] = [];
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] !== "1") continue;
    const last = bars[bars.length - 1];
    if (last && last.x + last.w === i) last.w += 1;
    else bars.push({ x: i, w: 1 });
  }
  const w = 95 + 14;
  return (
    <svg className="uk-barcode" viewBox={`0 0 ${w} ${height + 10}`} role="img" aria-label={`Штрихкод ${code}`} preserveAspectRatio="none">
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
