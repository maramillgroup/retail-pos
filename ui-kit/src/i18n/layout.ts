// Русская раскладка клавиатуры: буква и клавиша, на которой она стоит (замечание 468).
const RU = "йцукенгшщзхъфывапролджэячсмитьбю";
const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.";

/** Текст, набранный сканером в русской раскладке, — латиницей: «ДФ1-1» → «LA1-1». */
export function latinText(text: string): string {
  return text.replace(/[а-яё]/gi, (c) => {
    const i = RU.indexOf(c.toLowerCase());
    if (i < 0) return c;
    return c === c.toLowerCase() ? EN[i] : EN[i].toUpperCase();
  });
}
