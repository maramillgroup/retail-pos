import { STRINGS, type StringKey } from "@desktop/i18n";

/**
 * Слова общих экранов, где программа для компьютера называет себя компьютером: на телефоне — «телефон». Подключается
 * первым в `main.tsx`: часть строк экраны читают один раз при загрузке.
 */
export const WORDS: Record<"ru" | "kk", Partial<Record<StringKey, string>>> = {
  ru: {
    "receipt.barcode_create_plus": "Штрихкод {code} не найден. Добавьте товар кнопкой «+» вверху экрана",
    "elsewhere.text": "Документ начат на устройстве «{name}».",
    "elsewhere.hint": "Менять его можно там. «Продолжить здесь» перенесёт его на этот телефон.",
    "settings.look_hint": "Только для вас, на любом устройстве. Печать всегда чёрным на белом",
    "settings.this_computer": "Подключение телефона",
    "settings.computer_linked": "Подключить снова можно по e-mail и паролю владельца",
    "settings.unlink_computer": "Отключить телефон",
    "settings.unlink_computer_question": "Отключить телефон от магазина?",
    "settings.unlink_computer_text": "Телефон перестанет входить в магазин «{storeName}». Подтвердите PIN-кодом владельца.",
    "settings.text_and_menu": "Размер текста",
    "settings.unlink_line": "Отключить телефон от магазина",
    "settings.for_all_computers": "Для всех устройств магазина",
    "settings.only_this_computer": "Только на этом телефоне",
    "settings.only_for_you": "Только для вас, на любом устройстве",
    "settings.offline_available": "Недоступна на телефоне",
    "settings.offline_work_short": "Без связи телефон не проводит продажи и документы",
    "settings.offline_work_text": "Телефон работает прямо с сервером: без интернета продажи и документы проводит компьютер.",
    "settings.offline_not_available": "Когда связь появится, телефон продолжит работу сам.",
    "settings.start_text": "Логотип и название при открытии программы",
    "assistant.no_microphone": "Микрофон недоступен. Разрешите его в настройках телефона",
  },
  kk: {
    "receipt.barcode_create_plus": "{code} штрихкоды табылмады. Тауарды экранның жоғарғы жағындағы «+» түймесімен қосыңыз",
    "elsewhere.text": "Құжат «{name}» құрылғысында басталған.",
    "elsewhere.hint": "Оны сонда өзгертуге болады. «Осында жалғастыру» оны осы телефонға ауыстырады.",
    "settings.look_hint": "Тек сіз үшін, кез келген құрылғыда. Басып шығару әрқашан ақ-қара",
    "settings.this_computer": "Телефонды қосу",
    "settings.computer_linked": "Иесінің e-mail мен құпиясөзі арқылы қайта қосуға болады",
    "settings.unlink_computer": "Телефонды ажырату",
    "settings.unlink_computer_question": "Телефонды дүкеннен ажырату керек пе?",
    "settings.unlink_computer_text": "Телефон «{storeName}» дүкеніне кірмейтін болады. Иесінің PIN-кодымен растаңыз.",
    "settings.text_and_menu": "Мәтін өлшемі",
    "settings.unlink_line": "Телефонды дүкеннен ажырату",
    "settings.for_all_computers": "Дүкеннің барлық құрылғысы үшін",
    "settings.only_this_computer": "Тек осы телефонда",
    "settings.only_for_you": "Тек сіз үшін, кез келген құрылғыда",
    "settings.offline_available": "Телефонда қолжетімсіз",
    "settings.offline_work_short": "Байланыс болмаса, телефон сату мен құжаттарды өткізбейді",
    "settings.offline_work_text": "Телефон тікелей сервермен жұмыс істейді: интернетсіз сату мен құжаттарды компьютер өткізеді.",
    "settings.offline_not_available": "Байланыс пайда болғанда телефон жұмысын өзі жалғастырады.",
    "settings.start_text": "Бағдарлама ашылғандағы логотип пен атау",
    "assistant.no_microphone": "Микрофон қолжетімсіз. Телефон баптауларында рұқсат беріңіз",
  },
};

Object.assign(STRINGS.ru, WORDS.ru);
Object.assign(STRINGS.kk, WORDS.kk);
