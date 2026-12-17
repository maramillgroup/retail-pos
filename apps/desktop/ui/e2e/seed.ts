import { readFileSync } from "node:fs";

export type Seed = { email: string; password: string; users: Record<string, { pin: string; badge: string }> };

/** Разбор вывода `retail-server seed-demo` (файл из переменной SEED_FILE). */
export function readSeed(path?: string): Seed {
  const file = path ?? process.env.SEED_FILE;
  if (!file) throw new Error("SEED_FILE не задан");
  const text = readFileSync(file, "utf8");
  const head = /e-mail (\S+), пароль (\S+)/.exec(text);
  if (!head) throw new Error("в выводе seed-demo нет e-mail и пароля");
  const users: Seed["users"] = {};
  for (const m of text.matchAll(/^(\S+)\s+\S+\s+временный PIN (\d{4})\s+бейдж (B\w+)/gm)) {
    users[m[1]] = { pin: m[2], badge: m[3] };
  }
  return { email: head[1], password: head[2], users };
}
