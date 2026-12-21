/**
 * Сообщение внизу экрана от любого экрана, в том числе перед переходом на другой: «Черновик удалён» после удаления
 * черновика показывается уже на списке (замечание 245). Показывает оболочка программы.
 */
export const NOTICE_EVENT = "retail:notice";

export function showNotice(text: string) {
  window.dispatchEvent(new CustomEvent<string>(NOTICE_EVENT, { detail: text }));
}
