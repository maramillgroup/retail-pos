import { KIT_STRINGS } from "@retail/ui-kit";
import { STRINGS, type StringKey } from "@desktop/i18n";
import { kk } from "./kk";
import { ru } from "./ru";

/**
 * Слова общих экранов, где программа для компьютера называет себя компьютером: на телефоне — «телефон». Подключается
 * первым в `main.tsx`: часть строк экраны читают один раз при загрузке.
 */
export const WORDS: Record<"ru" | "kk", Partial<Record<StringKey, string>>> = {
  ru: {
    // Подсказки в полях и надписи кнопок — короче: на узком телефоне длинные обрезаются.
    "common.search_placeholder": "Товар или штрихкод",
    "receipt.find_in_base_hint": "Найти в базе",
    "receipt.no_supplier_text": "Поставщик не указан: приёмка не попадёт в закуп у поставщиков. Указать его можно на шаге «Накладная».",
    "receipt.as_in_invoice": "как в накладной",
    "receipt.as_supplier": "как в накладной",
    "receipt.name_example": "Ботильоны замша",
    "receipt.type_example": "ботильоны, платья",
    "receipt.add_to_receipt": "Добавить",
    "receipt.add_to_receipt_total": "Добавить · {total}",
    "revalue.add": "Добавить",
    "revalue.add_total": "Добавить · {total}",
    "writeoff.add": "Добавить",
    "writeoff.add_total": "Добавить · {total}",
    "places.description_example": "у окна",
    "pos.check_held": "Чек отложен. Он в «Отложенных»",
    "pos.return_no_cash": "В кассе {have}, вернуть наличными нужно {need}. Внесите наличные и повторите возврат",
    "pos.check_no_or_scan": "Номер или скан",
    "pos.phone_tail_hint": "4 последние цифры",
    "pos.actual_amount": "сумма",
    // Просьба отсканировать бейдж или ввести код стоит сразу под этой строкой.
    "pos.start_work_hint": "Начало работы другого сотрудника",
    "pos.all_counted_sum": "всё — {countedT}",
    "staff.position_hint": "старший продавец",
    "promos.name_example": "Осенние ботильоны",
    "assistant.kb_placeholder": "Поиск по статьям",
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
    "common.search_placeholder": "Тауар не штрихкод",
    "receipt.find_in_base_hint": "Базадан табу",
    "receipt.no_supplier_text": "Жеткізуші көрсетілмеген: қабылдау жеткізушілерден сатып алуға кірмейді. Оны «Жүкқұжат» қадамында көрсетуге болады.",
    "receipt.as_in_invoice": "жүкқұжаттағыдай",
    "receipt.as_supplier": "жүкқұжаттағыдай",
    "receipt.name_example": "Күдері ботильондар",
    "receipt.type_example": "ботильон, көйлек",
    "receipt.add_to_receipt": "Қосу",
    "receipt.add_to_receipt_total": "Қосу · {total}",
    "revalue.add": "Қосу",
    "revalue.add_total": "Қосу · {total}",
    "writeoff.add": "Қосу",
    "writeoff.add_total": "Қосу · {total}",
    "places.description_example": "терезе жанында",
    "pos.check_held": "Чек кейінге қалдырылды. Ол «Кейінге қалдырылғандар» ішінде",
    "pos.return_no_cash": "Кассада {have}, қолма-қол {need} қайтару керек. Қолма-қол ақша салып, қайтаруды қайталаңыз",
    "pos.check_no_or_scan": "Нөмір не скан",
    "pos.phone_tail_hint": "соңғы 4 сан",
    "pos.actual_amount": "сома",
    "pos.start_work_hint": "Басқа қызметкердің жұмысының басталуы",
    "pos.all_counted_sum": "барлығы — {countedT}",
    "staff.position_hint": "аға сатушы",
    "promos.name_example": "Күзгі ботильондар",
    "assistant.kb_placeholder": "Мақалалардан іздеу",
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

/** «PIN‑код» и «QR‑код» — с неразрывным дефисом: на узком экране слово не делится на две строки. */
for (const table of [KIT_STRINGS.ru, KIT_STRINGS.kk, STRINGS.ru, STRINGS.kk, ru, kk] as Record<string, unknown>[])
  for (const [key, text] of Object.entries(table)) if (typeof text === "string") table[key] = text.replace(/(PIN|QR)-(?=\p{L})/gu, "$1\u2011");
