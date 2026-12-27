/**
 * Номера чеков, смен и документов (вопрос 127, ADR-0063): у каждого компьютера свой счёт. В базе номер — одно целое,
 * «номер компьютера × 1 000 000 + счёт»; на экране — «2‑48». Прежние номера показываются как были: «48».
 * То же правило на сервере — `contracts::numbering`.
 */
const PER_NODE = 1_000_000;

/** «2‑48» (неразрывный дефис) или «48»; номера нет — пусто. */
export function noText(n: number | null | undefined): string {
  if (n === null || n === undefined) return "";
  const node = Math.floor(n / PER_NODE);
  return node === 0 ? String(n) : `${node}\u2011${n % PER_NODE}`;
}

/** Чем отделяют номер компьютера: дефис, тире, точка, косая черта или пробел — что есть на клавиатуре под рукой. */
const SEP = "[-\u2010-\u2015\u2212./ ]";
const TYPED = new RegExp(`^№?\\s*(?:(\\d{1,4})${SEP})?(\\d{1,10})$`);

/** Номер, как его набрали: «2-48», «2‑48», «2 48», «№ 48»; не номер — `null`. */
export function parseNo(text: string): number | null {
  const m = TYPED.exec(text.trim());
  if (!m) return null;
  const n = Number(m[2]);
  if (m[1] === undefined) return n > 0 && n < 2 ** 31 ? n : null;
  const node = Number(m[1]);
  return node > 0 && node <= 2146 && n > 0 && n < PER_NODE ? node * PER_NODE + n : null;
}

/** Номер для поиска при наборе: «2-» — уже все номера второго компьютера (`number_starts` на сервере). */
export function typedNo(text: string): number | null {
  const node = Number(new RegExp(`^№?\\s*(\\d{1,4})${SEP}$`).exec(text.trimStart())?.[1] ?? 0);
  return node > 0 && node <= 2146 ? node * PER_NODE : parseNo(text);
}

/** Номер содержит набранное: «48» — у любого компьютера, «2-4» — только у второго. */
export function noHas(n: number | null, typed: string): boolean {
  if (n === null) return false;
  const q = typed.trim().replace(/^№\s*/, "").replace(new RegExp(SEP, "g"), "\u2011");
  return noText(n).startsWith(q) || (!q.includes("\u2011") && String(n % PER_NODE).includes(q));
}
