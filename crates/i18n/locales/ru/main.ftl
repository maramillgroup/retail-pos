# Тексты сервера и программы на ПК, которые видит сотрудник (ADR-0048). Тот же набор ключей — в locales/kk.


## app_window.rs

app-help-support = Написать в поддержку — «Справка › Написать в поддержку»
app-name = Учёт магазина
menu-about = О программе «Учёт магазина»
menu-hide = Скрыть «Учёт магазина»
menu-hide-others = Скрыть остальные
menu-show-all = Показать все
menu-quit = Завершить «Учёт магазина»
menu-edit = Правка
menu-undo = Отменить
menu-redo = Повторить
menu-cut = Вырезать
menu-copy = Копировать
menu-paste = Вставить
menu-select-all = Выбрать всё
menu-view = Вид
menu-fullscreen = Во весь экран
menu-window = Окно
menu-minimize = Свернуть
menu-zoom = Изменить масштаб
menu-close-window = Закрыть окно
menu-help = Справка
menu-version = Версия { $version }
menu-send-journal = Отправить журнал в поддержку
menu-write-support = Написать в поддержку

## journal.rs

support-bad-number = неверный номер поддержки
share-bad-phone = неверный номер телефона
os-notify-no-bundle = программа запущена без пакета macOS
os-notify-no-answer = система не дала разрешения на уведомления
os-notify-timeout = система не ответила за 10 секунд
share-receipt-too-long = текст чека слишком длинный

## local_server.rs

pc-server-start-failed = сервер ПК не запустился: { $e }
pc-server-no-output = нет вывода сервера ПК
pc-server-stopped = сервер ПК остановился при запуске (код { $code }): { $text }
pc-server-timeout = сервер ПК не ответил за 2 минуты

## printing.rs

print-no-answer = Печать не ответила — попробуйте ещё раз
print-printer-not-found = Принтер «{ $name }» не найден — выберите другой
print-window-not-found = Окно программы не найдено
print-printer-unavailable = Принтер недоступен — проверьте, что он включён и подключён
print-job-rejected = Принтер не принял задание
print-failed = Печать не удалась: { $e }
pdf-not-saved = PDF не сохранился — попробуйте ещё раз
pdf-not-saved-because = PDF не сохранился: { $e }
pdf-unsupported = Сохранение PDF в этой системе не поддерживается

## secret.rs

secret-no-store = нет хранилища ОС

## share.rs

share-unsupported = «Поделиться» есть в программе для Mac и Windows

## contracts/api.rs

receipt-thanks = Спасибо за покупку!

## contracts/menu.rs

section-pos = Касса
section-home = Главная
section-sales = Продажи
section-stock = Склад
section-partners = Контрагенты
section-money = Финансы
section-analytics = Аналитика
section-staff = Персонал
section-assistant = Помощник
section-settings = Настройки

## contracts/notify

event-pos-shift-diff-name = Расхождение при закрытии смены
event-pos-shift-open-name = Незакрытая смена
event-pos-return-twice-name = Повторный возврат одного товара
event-pos-return-name = Крупный возврат
event-pos-manual-discount-name = Крупная ручная скидка
event-pos-below-cost-name = Продажа ниже закупочной цены
event-pos-cash-name = Внесение и изъятие наличных
event-promos-new-name = Новая акция
event-pos-shift-moved-name = Перенос смены на другое устройство
event-pos-shift-late-name = Чеки после закрытия смены
event-pos-shift-start-name = Открытие смены
event-pos-shift-total-name = Итоги закрытой смены
event-my-sale-name = Продажа
event-my-return-name = Возврат
event-orders-short-name = Недостаток товара для заказа
event-orders-waiting-name = Невыданный заказ
event-orders-new-name = Новый заказ
event-orders-cancel-name = Отмена заказа
event-my-order-name = Оформление заказа
event-stock-negative-name = Отрицательный остаток
event-stock-price-conflict-name = Разные цены на двух устройствах
event-stock-writeoff-name = Крупное списание
event-stock-shortage-name = Недостача при инвентаризации
event-stock-price-name = Изменение цены товара
event-stock-low-name = Низкий остаток размера
event-my-receipt-name = Приёмка
event-my-writeoff-name = Списание
event-my-revalue-name = Переоценка
event-my-inventory-name = Инвентаризация
event-staff-wrong-pin-name = Неверный PIN-код
event-money-expense-due-name = Срок ежемесячного расхода
event-staff-rights-name = Изменение прав доступа
event-staff-birthday-name = День рождения сотрудника
event-my-expense-name = Расход
event-my-salary-name = Выплата зарплаты
event-system-offline-name = Нет связи с сервером
event-system-backup-failed-name = Резервная копия не создана
event-system-sync-held-name = Данные не приняты сервером
event-system-pc-server-name = Работа без связи недоступна
event-system-printer-name = Принтер недоступен
event-assistant-budget-name = Предел расходов на Помощника
event-system-update-name = Новая версия программы
event-auth-ask-name = Запрос разрешения
event-system-device-name = Подключение устройства
event-assistant-asks-limit-name = Предел вопросов Помощнику
event-assistant-ticket-reply-name = Ответ поддержки
event-system-export-ready-name = Выгрузка готова

## contracts/permissions.rs

perm-home-view = открыть Главную
perm-home-profit = видеть прибыль и маржу
perm-pos-sell = продавать
perm-pos-shift-open-close = открыть и закрыть смену, Z-отчёт
perm-pos-shift-staff-end = снять со смены другого сотрудника
perm-pos-return = оформить возврат
perm-pos-cash-in-out = внесение наличных
perm-pos-cash-out = изъятие наличных
perm-pos-discount-manual = ручная скидка
perm-pos-sell-no-stock = продажа без остатка
perm-pos-line-remove = удаление товара из чека
perm-pos-discount-birthday = скидка ко дню рождения
perm-pos-customer-find = найти покупателя по телефону и привязать к чеку
perm-sales-receipts-view = список и карточка чеков
perm-sales-promos-manage = создавать и менять акции
perm-sales-customers-view = список и карточка покупателей
perm-sales-customers-edit = изменить имя, размеры и заметку покупателя
perm-sales-customers-delete = удалить данные по просьбе покупателя
perm-sales-customers-edit-birthdate = изменить телефон и дату рождения покупателя
perm-sales-orders-manage = заказы онлайн: создать, собрать, выдать
perm-stock-products-view = товары и остатки
perm-stock-products-view-cost = видеть закупочную цену и себестоимость
perm-stock-products-edit = изменить карточку товара в его приёмке
perm-stock-receipt-draft = создать и править черновик приёмки
perm-stock-receipt-post = провести приёмку
perm-stock-writeoff-draft = черновик списания
perm-stock-writeoff-post = провести списание
perm-stock-inventory-count = выполнять инвентаризацию: считать товар
perm-stock-inventory-post = начинать и проводить инвентаризацию, решать «На проверке»
perm-stock-revalue-draft = создать и править черновик переоценки
perm-stock-revalue-post = провести переоценку
perm-stock-unpost = отменить проведение любого документа
perm-stock-places-manage = изменять места хранения
perm-stock-suppliers-manage = изменять поставщиков
perm-stock-labels-print = печать этикеток
perm-money-cash-view = кассовые смены и Z-отчёты
perm-money-expenses-manage = вносить и исправлять расходы
perm-money-profit-view = прибыль и убытки
perm-money-month-close = закрыть и открыть месяц
perm-analytics-view = отчёты
perm-analytics-view-cost = отчёты с себестоимостью и маржой
perm-staff-view = список сотрудников
perm-staff-edit = добавлять и изменять сотрудников, схемы оплаты
perm-staff-badges = печатать бейджи, сбрасывать PIN-код
perm-staff-access-close = закрывать доступ сотруднику
perm-staff-personal-view = видеть личные данные сотрудников: дату рождения и ИИН
perm-staff-timesheet-view = видеть табель и зарплату
perm-staff-history-all = видеть в «Истории» действия всех сотрудников, а не только свои
perm-staff-payroll-pay = выплачивать зарплату, исправлять табель, закрывать его месяц
perm-ai-chat = пользоваться чатом, поручать черновики
perm-ai-dialogs-all = видеть диалоги сотрудников
perm-ai-kb-edit = добавлять и менять статьи базы знаний
perm-ai-tickets-all = видеть обращения сотрудников
perm-settings-company = Компания, Печать, Контрагенты, Связь и копии
perm-settings-roles = Роли и права
perm-settings-security = Конфиденциальность и безопасность
perm-settings-devices = Устройства: личные и общие
perm-settings-notify = Настройки уведомлений
perm-settings-assistant = Помощник
perm-settings-backup-restore = скачать и восстановить копию, выгрузить все данные
perm-settings-modules = включить и выключить модули магазина
section-personal = Личное
perm-self-pin-change = сменить свой PIN-код
perm-self-look = Внешний вид (личные настройки)

## domain/barcode.rs

barcode-charset = Штрихкод — латинские буквы, цифры и «-», без пробелов
barcode-own-ean = Код с «2» — свой EAN-13 из 13 цифр
barcode-check-digit = Штрихкод с ошибкой: не сходится контрольная цифра — отсканируйте ещё раз
barcode-length = Штрихкод — от 4 до 32 знаков

## domain/money.rs

domain-currency-unknown = неизвестный код валюты: { $code }
domain-currency-mismatch = разные валюты: { $a } и { $b }
domain-money-overflow = переполнение суммы
domain-division-by-zero = деление на ноль

## domain/pos.rs

domain-receipt-empty = в чеке нет товаров
domain-qty-above-zero = количество — больше нуля
domain-price-negative = цена не может быть меньше нуля
domain-discount-range = скидка не может быть меньше нуля или больше суммы строки
domain-payments-mismatch = сумма оплат не равна итогу чека
domain-received-less = получено меньше, чем наличными к оплате
domain-payment-above-zero = сумма оплаты — больше нуля

## domain/pricing.rs

domain-discount-percent = процент скидки должен быть от 0 до 100
domain-discount-above-line = скидка больше суммы строки
domain-qty-must-be-positive = количество должно быть больше нуля
domain-price-change-range = цену можно снизить не больше чем на 100 % и поднять не больше чем на 1000 %

## domain/sizes.rs

sizes-none = Нет размеров
sizes-bad-size = Не понятен размер «{ $s }»
sizes-bad-qty = Не понятно количество в «{ $s }»
sizes-qty-range = «{ $s }»: количество от 1 до 999

## domain/stock.rs

domain-cost-negative = закупочная цена не может быть отрицательной
domain-stock-short = недостаточно остатка: есть { $available }, нужно { $requested }
domain-batch-not-found = партия не найдена
domain-batch-spent = партия приёмки уже расходовалась — отмена проведения невозможна
domain-no-batches = нет партий для оценки себестоимости
domain-issue-not-found = выдача по этому документу не найдена
domain-return-too-many = возвращается больше, чем было продано: продано { $sold }, уже возвращено { $returned }, возврат { $requested }
domain-delivery-no-lines = доставку не к чему отнести

## auth/pin.rs

pin-four-digits = PIN-код — ровно 4 цифры
pin-too-simple = Слишком простой PIN-код: не используйте одинаковые цифры или цифры подряд

## auth/routes/mod.rs

device-unlink-owner-only = Отвязать компьютер может только владелец — его PIN-кодом
pin-free-owner-only = Включить проверку без PIN-кодов может только владелец — его PIN-кодом

## auth/confirm.rs

confirm-own-pin = Подтвердите своим PIN-кодом
confirm-badge-foreign = Бейдж не найден или принадлежит другому сотруднику
confirm-no-right = У этого сотрудника нет права подтвердить действие
confirm-denied = Это действие вам запрещено
confirm-employee-not-found = Сотрудник не найден
confirm-pin-temporary = PIN-код временный. Войдите под своим именем и задайте новый
badge-invalid = Бейдж не найден или не действует

## auth/login.rs

login-too-many = Слишком много попыток. Повторите через минуту
login-too-many-wrong = Слишком много неверных попыток. Повторите через { $minutes } мин
login-wrong-password = Неверный e-mail или пароль
pin-free-on = «Проверка без PIN-кодов» включена на этом компьютере
pin-free-off = «Проверка без PIN-кодов» выключена на этом компьютере
login-paused = Вход приостановлен на { $minutes } мин: неверный PIN-код { $count } раз подряд
pin-same-as-current = Новый PIN-код совпадает с текущим
pin-changed-own = Смена своего PIN-кода

## auth/face.rs

face-login = Вход по Face ID
face-login-failed = Вход по Face ID не выполнен. Введите PIN-код
face-confirm-failed = Подтверждение по Face ID не принято. Повторите или введите PIN-код
face-on = Вход по Face ID на телефоне включён
face-off = Вход по Face ID на телефоне выключен

## auth/roles.rs

role-name-length = Название роли — от 1 до 40 символов
role-exists = Роль «{ $name }» уже есть
role-owner-names = владелец, иесі, дүкен иесі
role-name-of-owner = «{ $name }» — название роли владельца. Выберите другое
confirm-own-pin-or-badge = Подтвердите своим PIN-кодом или бейджем
role-unknown-permission = Неизвестное право «{ $code }»
role-unknown-block = Неизвестный блок Главной «{ $b }»
role-owner-all = У владельца все права — их не снять
role-owner-name = Название роли «Владелец» меняет только владелец
role-own-roles-right = Нельзя снять у своей роли право «Роли и права» — иначе роли будет некому менять
role-right-needs = Право «{ $right }» действует только вместе с правом «{ $needs }». Отметьте оба
role-right-needs-all = Для права «{ $right }» у права «{ $needs }» нужна область «все»
role-notify-beyond = Нельзя выдать уведомления ролей, которые не меняете сами
role-notify-empty = Выберите хотя бы одну роль, уведомления которой можно менять
role-right-beyond = Нельзя выдать право «{ $right }»: у вас его нет
role-right-beyond-all = Нельзя выдать право «{ $right }» по всем сотрудникам: у вас оно только на свои записи
role-wider = Роль «{ $name }» шире вашей: в ней есть право «{ $right }». Назначить её или взять из неё права может только сотрудник, у которого есть это право
role-builtin-delete = Встроенную роль не удалить — её можно переименовать
role-in-use = Роль назначена: { $users }. Сначала смените им роль в разделе «Персонал»

## auth/staff.rs

staff-name-length = Имя — от 1 до 60 символов
staff-email-with-password = E-mail и пароль задаются вместе
staff-email-owner-only = Вход по e-mail и паролю — только у владельца
staff-password-length = Пароль владельца — не короче 10 символов
staff-phone-taken = Сотрудник с таким телефоном уже есть. Если его доступ закрыт, откройте доступ в его карточке
staff-last-name-length = Фамилия — до 60 символов
staff-position-length = Должность — до 60 символов
staff-note-length = Комментарий — до 500 символов
staff-date-format = Дата — в формате ДД.ММ.ГГГГ
staff-birth-future = Дата рождения не может быть в будущем
staff-role-choose = Выберите роль
staff-owner-by-owner = Карточку владельца и роль «Владелец» меняет только владелец
staff-owner-one = Владелец в магазине один. Выберите другую роль
staff-owner-fixed = Роль и доступ владельца, который зарегистрировал магазин, не меняются
staff-own-role = Свою роль изменить нельзя
staff-own-discount = Свою скидку меняет только владелец
staff-discount-range = Скидка — от 0,01 до 100 %
staff-return-range = Предел возврата больше нуля и до 100 000 000
staff-right-unknown = Такого действия или значения нет
staff-right-owner = У владельца все действия разрешены
staff-right-self = Свои действия меняет только владелец
staff-right-beyond = Нельзя разрешить больше, чем разрешено вам
staff-owner-secret = PIN-код и бейдж владельца меняет только сам владелец
staff-access-by-owner = Доступ закрывает и открывает только владелец
staff-own-access = Закрыть доступ самому себе нельзя
staff-close-reason = Выберите причину
staff-closed = Доступ сотрудника закрыт. Сначала откройте доступ
staff-already-closed = Доступ сотрудника уже закрыт
staff-already-open = Доступ сотрудника уже открыт
staff-badges-empty = Выберите сотрудников для печати бейджей
staff-field-phone = Телефон
staff-field-whatsapp = WhatsApp

## catalog/locations.rs

zone-name = Название зоны
zone-exists = Зона { $l } уже есть
zone-letter = Буква зоны — одна латинская буква A–Z
zone-letters-taken = Все буквы зон заняты
rack-number-range = Номер стеллажа — от 1 до 999
shelf-count-range = Полок — от 0 до 99
location-note-length = Описание места — до 60 символов
location-exists = Место { $code } уже есть
shelf-range = Полка — от 1 до 99 или пусто
location-unused-edit = Место не используется — его нельзя изменить
location-has-goods = На месте лежат товары — сначала переложите их
location-already-unused = Место уже не используется

## catalog/mod.rs

text-length-range = { $what } — от 1 до { $max } символов
phone-format = { $what }: номер в формате +7 701 123 45 67

## catalog/products.rs

gender-values = Пол: женское, мужское, унисекс или детское
season-values = Сезон: зима, осень-весна, лето или всесезон
type-length = Тип — до 60 символов
field-name = Название
field-article = Артикул
sale-price-negative = Цена продажи не может быть отрицательной
description-length = Описание — до 4000 символов
sizes-required = Добавьте хотя бы один размер
photo-max = Фото — не больше 4
photo-not-found = Фото не найдено — загрузите его снова
category-not-found = Категория не найдена
article-exists = Товар с артикулом «{ $article }» уже есть
factory-article-length = Заводской артикул — до 100 знаков
article-length = Артикул — до 40 знаков
factory-article-exists = Товар с таким заводским артикулом уже есть: арт. { $article }, «{ $name }». Добавьте количество к нему или создайте новую карточку
barcode-taken = Штрихкод { $code } уже привязан к другому товару
nkt-format = Код НКТ: NTIN — 13–14 цифр, GTIN — 8, 13 или 14 цифр
size-repeated = Размер повторяется
category-no-sizes = У товара этой категории нет размеров — один вариант без размера
size-required-each = Укажите размер у каждой строки
size-not-in-scale = Размер не из шкалы категории
barcode-pool-empty = закончились внутренние штрихкоды
audit-size-place = Место размера { $size }: { $was } → { $now }
none = нет
products-choose-range = Выберите от 1 до 1000 товаров
audit-all-sizes-place = Место всех размеров: { $place }
draft-product-removed-empty = Черновой товар убран из приёмки — строк не осталось
draft-product-deleted = Черновой товар удалён вместе с черновиком приёмки
draft-product-replaced = Черновой товар заменён исправленной карточкой
location-unused-choose = Место не используется — выберите другое
location-not-found = Место не найдено
audit-field-name = название
audit-field-article = артикул
audit-field-factory-article = заводской артикул
audit-field-category = категория
audit-field-type = тип
audit-field-gender = пол
audit-field-season = сезон
audit-field-color = цвет
audit-field-material = материал
audit-field-brand = бренд
audit-field-country = страна
audit-field-attributes = характеристики
audit-field-description = описание
audit-field-place = место
photo = фото
product-in-draft-receipt = Товар ещё в черновике приёмки — его меняют в приёмке
product-changed-elsewhere = Товар уже изменили на другом устройстве — обновите карточку
unit-unknown = Такой единицы измерения нет
product-size-not-found = Размер не найден у этого товара
product-size-exists = Такой размер у товара уже есть
draft-size-removed = Размер, добавленный черновиком, убран вместе с черновиком

## catalog/suppliers.rs

supplier-delay-negative = Отсрочка платежа — не меньше 0 дней
supplier-delivery-length = Условия доставки — до 500 символов
supplier-name = Название поставщика
phone = Телефон
supplier-bin-suffix = , БИН { $t }
supplier-similar = Похожий поставщик уже есть: «{ $name }»{ $bin }. Выберите его или, если это другой поставщик, — «Создать всё равно»
supplier-in-use = Поставщик есть в приёмках или товарах — удалить нельзя

## core/changes.rs

changes-title = Обновление программы
changes-version = Версия { $version }
changes-other-language = Қазақша

## core/company.rs

store-name-length = Название магазина — от 1 до 120 символов
timezone-choose = Выберите часовой пояс из списка
address-length = Адрес — до 200 символов
default-gender-values = Пол новых товаров: женский, мужской или не заполнять
settings-store-region = Магазин и регион

## core/country.rs

bin-length = БИН или ИИН — 12 цифр
bin-zeros = БИН из одних нулей не бывает — проверьте по документам
bin-check-digit = БИН с ошибкой: не сходится контрольная цифра — проверьте по документам
country-kz = Казахстан
currency-kzt = тенге
currency-kzt-minor = тиын

## core/devices.rs

device-name-length = Название устройства — от 1 до 60 символов
device-platform-unknown = Неизвестная платформа устройства
device-series-exhausted = Закончились серии чеков для касс магазина
device-unlinked = Компьютер отвязан от магазина
device-personal = Это личное устройство другого сотрудника. Войти на нём может только он
device-owner-shift = На этом устройстве открыта смена. Закройте её, потом меняйте, чьё это устройство
device-till-own = Отдельная
device-till-shared = Общая
device-made-personal = Устройство стало личным
device-made-shared = Устройство стало общим
face-shared-device = Face ID и отпечаток включаются только на личном устройстве. Назначить его можно в «Настройках», раздел «Устройства»
push-shared-device = Уведомления на заблокированном экране приходят только на личное устройство

## core/files.rs

photo-format = Загрузите фото в формате JPEG, PNG или WebP
photo-size = Фото — до 2 МБ

## core/prefs.rs

pref-key-length = Ключ настройки — от 1 до { $max } символов
pref-too-big = Настройка слишком большая

## core/settings.rs

percent-decimals = Знаков у процента — 0, 1 или 2
price-decimals = Знаков у цены — 0, 1 или 2
price-rounding = Округление цены — до 1, 10 или 100 ₸
receipt-footer-length = Текст внизу чека — до 200 знаков
receipt-text-size = Размер текста — мелкий, обычный или крупный
print-settings-unknown = Неизвестное значение в настройках печати
date-time-format = %d.%m в %H:%M

## core/support.rs

journal-too-big = Журнал больше 512 КБ

## notify/services.rs

shift-shortage = Недостача
shift-surplus = Излишек
notify-shift-diff = { $kind } { $sum }, смена № { $number }
notify-closed-by = Закрыта: { $n }
notify-reason = причина: «{ $w }»
date-iso-format = { $what }: дата ГГГГ-ММ-ДД
period-from = Период с
period-to = Период по
notify-return = Возврат № { $no }‑В на { $sum }
notify-return-reason = причина: «{ $r }»
notify-manual-discount = Ручная скидка { $sum } в чеке № { $no }
notify-receipt-sum = сумма чека { $sum }
notify-negative = Остаток в минусе: { $what }
notify-after-sale = { $qty } после продажи по чеку № { $no }
notify-low = Размер заканчивается: { $what }
notify-low-product = Товар заканчивается: { $what }
notify-left = остаток: { $qty }
notify-wrong-pin = { $count ->
        [one] { $count } неверный PIN-код
        [few] { $count } неверных PIN-кода
       *[other] { $count } неверных PIN-кодов
    } подряд: { $first }
notify-login-paused = Вход по PIN-коду приостановлен
notify-not-from-pc = Это событие программа на компьютере не передаёт
notify-empty = Пустое уведомление
notify-shift-opened = открыта { $time }
notify-offline-hours = Нет связи дольше { $hours } ч
notify-offline-minutes = Нет связи дольше { $minutes } мин
notify-offline-text = Продажи сохраняются на компьютере и уйдут на сервер, когда связь вернётся
notify-backup-failed = Не создана резервная копия базы на компьютере
notify-backup-text = Проверьте свободное место на диске компьютера
notify-update = Вышла новая версия программы: { $version }
notify-update-text = Нажмите значок загрузки в верхней строке программы на компьютере
notify-sync-held = Часть данных не принята сервером
notify-sync-held-text = Записи сохранены на компьютере «{ $name }», программа отправит их снова. Повторится — отправьте журнал в поддержку

## notify/settings.rs

quiet-hours-format = Тихие часы: время от 00:00 до 23:59
event-unknown = Нет такого события: { $code }
event-bad-threshold = { $event }: неверный порог

## notify/telegram.rs

telegram-not-configured = Telegram на сервере не настроен
push-not-configured = Уведомления на заблокированный экран на этом сервере не настроены
push-bad-subscription = Телефон не выдал адрес для уведомлений. Выключите и включите их ещё раз
telegram-linked = Готово: уведомления магазина будут приходить сюда ({ $who }). Отвязать — в программе: Настройки › Уведомления
telegram-code-invalid = Код не найден или устарел. Получите новый в программе: Настройки › Уведомления › Telegram › Подключить
telegram-send-code = Пришлите код привязки из программы: Настройки › Уведомления › Telegram › Подключить
telegram-digest = Уведомлений: { $count }
push-digests = Сводка событий
push-several = Новые уведомления
push-more = и ещё { $count }

## pos/lists.rs

month-format = Месяц — ГГГГ-ММ

## pos/mod.rs

receipt-empty = В чеке нет товаров
qty-above-zero = Количество — больше нуля
price-below-zero = Цена не может быть меньше нуля
discount-line-range = Скидка — от 0 до суммы строки
payments-mismatch = Сумма оплат не равна итогу чека
received-less = Получено меньше, чем наличными к оплате
payment-above-zero = Сумма оплаты — больше нуля
shift-moved-away = Смену № { $number } продолжили на устройстве «{ $name }». Продолжите её здесь или откройте новую
shift-close-own-first = На этом устройстве уже открыта смена. Сначала закройте её
shift-take-closed = Эта смена уже закрыта
shift-take-other = Смену уже продолжили на устройстве «{ $name }»
shift-take-offline = Нет связи с сервером. Продолжить смену другого устройства можно, когда связь появится; без связи откройте новую смену
shift-not-open = Смена не открыта — откройте смену
shift-overdue = Смена № { $number } от { $day } не закрыта. Посчитайте наличные и закройте её, затем откройте сегодняшнюю
shift-start-cash = Наличные на начало — не меньше нуля
shift-already-open = Смена на этой кассе уже открыта
shift-closed-meanwhile = Смену только что закрыли на другом устройстве
shift-close-offline = Нет связи. Общую смену без связи закрывают на устройстве, на котором её открыли
shift-cash-changed = Пока считали, в смене прошли продажи с другого устройства: по программе наличных { $sum }. Проверьте итоги и посчитайте снова
held-taken = Этот чек уже продолжили или удалили на другом устройстве
seller-on-other-pos = Сотрудник уже на смене на другой кассе
seller-already-on = Сотрудник уже на смене
seller-not-on = Сотрудника нет на смене
staff-end-not-self = Со смены сотрудник уходит сам, своим PIN-кодом или бейджем. Снять другого может только тот, у кого есть это право
staff-end-last = На смене больше никого нет: работа последнего сотрудника заканчивается вместе со сменой. Закройте смену с пересчётом наличных
staff-end-last-elsewhere = Сотрудник последний в кассе «{ $name }». Сначала закройте смену на этом устройстве
receipt-lines-max = В чеке — не больше { $max } строк
product-not-found = Товар не найден
discount-percent-range = Скидка — от 0 до 100 %
discount-above-limit = Скидка больше разрешённой этому сотруднику: до { $percent } %
return-above-limit = Возврат больше разрешённого этому сотруднику: до { $sum }
discount-again = Скидка стала больше разрешённой: пар в чеке меньше, чем при подтверждении. Подтвердите скидку ещё раз
cash-part-range = Наличными — от 0 до суммы чека
fiscal-no-length = № фискального чека — до 60 символов
seller-from-shift = Продавец — только из тех, кто на смене
seller-choose = Выберите продавца: на смене несколько сотрудников
shared-sale = Общая продажа
shared-sales-title = Общие продажи
share-by-unknown = Выберите, как делить общие продажи: за день или за месяц
cashier-not-on-shift = Отметьтесь на смене, чтобы продавать: «Начать работу» — бейджем или PIN-кодом
approval-kind = Подтверждение — для скидки или продажи без остатка
name-with-size = { $name }, размер { $size }
stock-missing-confirm = Нет на складе: { $items }. Продать всё равно?
payment-method-values = Способ оплаты — наличные или карта
sale-receipt-not-found = Чек продажи не найден
check-already-posted = Чек № { $no } на { $sum } уже проведён: связь прервалась, но оплата прошла. Изменённое после оплаты в него не вошло
return-already-posted = Возврат № { $no } на { $sum } уже проведён: связь прервалась, но возврат прошёл. Изменённое после этого в него не вошло
cash-in-already-posted = Внесение { $sum } уже проведено: связь прервалась, но операция прошла. Закройте окно и проверьте наличные в кассе
cash-out-already-posted = Изъятие { $sum } уже проведено: связь прервалась, но операция прошла. Закройте окно и проверьте наличные в кассе
return-reason-required = Выберите причину возврата
reason-own-words = Напишите причину своими словами
return-choose-lines = Выберите, что возвращают
return-line-missing = Строки нет в чеке продажи
return-line-max = «{ $name }», размер { $size }: вернуть можно не больше { $left }
return-no-cash = В кассе { $have }, вернуть наличными нужно { $need }. Внесите наличные и повторите возврат
cash-move-kind = Внесение или изъятие
sum-above-zero = Сумма — больше нуля
note-length = Примечание — до 300 символов
reason-required = Выберите причину
reason-other-note = Причина «Другое» — напишите её в примечании
cash-out-max = Изъять можно не больше, чем в кассе: { $sum }
cash-fix-changed = Пока считали, наличные в кассе изменились: по программе { $sum }. Закройте окно и посчитайте снова
cash-fix-same = Посчитанная сумма сходится с программой, исправлять нечего
sums-not-negative = Суммы — не меньше нуля
shift-held-receipts = Отложенных чеков: { $count } — удалить их и закрыть смену?
shift-tomorrow-cash = Размен на завтра — не больше, чем посчитано
shift-diff-reason = Расхождение — укажите причину
reason-other-words = Причина «Другое» — напишите её своими словами
z-number-length = Номер Z-отчёта — до 40 символов
fiscal-date-format = Дата чека — ДД.ММ.ГГГГ
z-sum-negative = Сумма Z-отчёта — не меньше нуля
z-closed-shift-only = Z-отчёт дописывается в закрытой смене

## stock/repo/documents.rs

mixed = Разные

## stock/routes/mod.rs

bad-size = Неверный размер

## stock/drafts.rs

audit-doc-date = дата документа
audit-supplier = поставщик
audit-supplier-doc-no = № накладной
audit-supplier-doc-date = дата накладной
audit-comment = комментарий
audit-was = { $line } (было { $was })
audit-new-product = { $name } (новый товар)
receipt-catalog-product-locked = Этот товар уже в базе: откройте его в приёмке и нажмите «Изменить»
unit-owner-chooses = Единицу измерения выбирает только владелец
cost-who-sets = Закупочную цену указывает сотрудник с правом видеть закупочную цену
cost-price = Закупочная цена
sale-price = Цена продажи
cost-above-zero = Закупочная цена — больше нуля
documents-max = Выберите не больше 1000 документов
document-posted-locked = Проведённый документ не изменяется — сначала отмените проведение
document-changed-elsewhere = Документ изменили на другом устройстве. Откройте его заново
document-elsewhere = Документ последним меняли на устройстве «{ $name }». Без связи провести, отменить или удалить его здесь нельзя
document-busy = Документ сейчас проводят или удаляют на устройстве «{ $name }»
document-unsent = «{ $name }» не на связи с { $at }: последние правки этого документа могли остаться на нём. Продолжить без них?
take-owner-silent = Компьютер «{ $name }» без связи, его последние изменения могли не дойти. Включите его и повторите
return-other-register = Чек пробит на другом устройстве. Без связи возврат можно сделать только по чекам этого устройства
notify-shift-moved = Смену № { $number } продолжили на устройстве «{ $name }»
notify-shift-moved-text = Была на «{ $from }», наличные при пересчёте: { $diff } · продолжает { $who }
notify-shift-late = Чеки после закрытия, смена № { $number }
notify-shift-late-text = Наличные при закрытии: { $old }, с этими чеками: { $new }
notify-return-twice = Товар вернули дважды: { $name }
notify-return-twice-text = Чек № { $no }: продано { $sold }, возвращено { $back }
notify-price-conflict = Цену изменили на двух устройствах: { $name }
notify-price-conflict-text = Действует последняя: { $now }. Другая: { $other }
notify-after-sync = Осталось: { $qty }. Товар продали на двух устройствах, пока не было связи
comment = Комментарий
supplier-doc-no = № накладной поставщика
supplier-doc-date = Дата накладной
supplier-doc-date-future = Дата накладной не может быть позже сегодняшней
document-lines-max = В документе — не больше { $max } строк
product-in-other-receipt = «{ $name }» заведён в другой приёмке, которая ещё не проведена
document-line-duplicate = «{ $name }»{ $size } уже есть в документе — измените количество в строке
document-price-by-size = У «{ $name }» разные цены продажи по размерам — цена одна на товар
line-number = номер строки
line-comment = Комментарий строки
line-qty-above-zero = «{ $name }»{ $size }: количество — больше нуля
line-cost-above-zero = «{ $name }»: закупочная цена — больше нуля
line-writeoff-reason = «{ $name }»: укажите причину списания
reason-wrong-document = Причина не подходит для этого документа
defect-photo = фото брака
line-reason-words = «{ $name }»: напишите причину своими словами
reason = Причина
line-new-price = «{ $name }»: укажите новую цену
line-new-price-above-zero = «{ $name }»: новая цена — больше нуля
new-price = Новая цена
line-photo-max = «{ $name }»: { $what } — не больше 4
price-negative = Цена не может быть отрицательной
reduction-below-100 = Снижение должно быть меньше 100 %
new-price-above-zero = Новая цена должна быть больше нуля
new-price-or-percent = Укажите новую цену или процент
size-suffix = , размер { $s }

## stock/import.rs

import-save-xlsx = Сохраните файл в формате .xlsx
import-not-xlsx = Файл не похож на .xlsx или .csv — сохраните его как .xlsx
import-no-sheets = В файле нет листов
import-sheet-unreadable = Не удалось прочитать первый лист файла
import-empty = Файл пустой — в нём нет строк
import-headers-only = В файле только заголовки — нет ни одного товара
import-too-many = В файле { $rows } строк — можно не больше { $max }. Разделите файл на части
audit-import-filled = Дополнено из Excel при проведении приёмки{ $no }
rows-max = Не больше { $max } строк
import-duplicate = Дубль строки { $first } — объединить?
import-duplicate-price = Цены продажи разные: { $kept } и { $other }. Останется { $kept } — из строки { $line }.
import-duplicate-cost = Закупочные цены разные: { $kept } и { $other }. Останется { $kept } — из строки { $line }.
import-article-in-draft = Артикул уже заведён в черновике другой приёмки
import-factory-exists = Заводской артикул уже есть у товара с арт. { $article }
import-factory-in-draft = Товар с таким заводским артикулом заведён в черновике другой приёмки
import-factory-differs = В карточке другой заводской артикул: { $article }
import-no-name = Нет названия
import-name-length = Название — до 120 символов
import-no-category = Нет категории
import-category-unknown = Нет такой категории: «{ $name }»
import-from-catalog = В каталоге — «{ $name }»: товар берётся из каталога
import-gender-values = Пол «{ $value }» — женское, мужское, унисекс или детское
import-season-values = Сезон «{ $value }» — зима, осень-весна, лето или всесезон
color = Цвет
brand = Бренд
material = Материал
country = Страна
import-field-length = { $title } — не длиннее 60 знаков
import-attribute-length = Характеристика «{ $name }» — название до 60 знаков, значение до 200
import-no-size = без размера ×{ $n }
import-category-no-sizes = У этой категории нет размеров — укажите количество: «3»
import-size-qty-range = Размер { $label }: количество от 1 до { $max }
import-size-unknown = Размера «{ $label }» нет в сетке «{ $scale_name }»
import-cost-not-number = Закупочная цена «{ $value }» — не число
import-cost-above-zero = Закупочная цена должна быть больше нуля — или оставьте поле пустым
import-cost-max = Закупочная цена — не больше 100 000 000 ₸
import-price-not-number = Цена продажи «{ $value }» — не число
import-no-price = Нет цены продажи
import-price-above-zero = Цена продажи должна быть больше нуля
import-price-max = Цена продажи — не больше 100 000 000 ₸
import-price-below-cost = Цена продажи ниже закупочной
import-barcode-one-size = Штрихкод — только для одного размера: остальные получат свой
import-barcode-bad = Штрихкод «{ $code }»: { $error }
import-barcode-taken = Штрихкод { $code } уже у товара «{ $name }»
import-barcode-repeated = Штрихкод { $code } уже в строке { $first }
import-nothing-ready = Нет готовых строк — исправьте ошибки или загрузите другой файл
import-receipt-too-many = В приёмке слишком много строк
import-line-message = Строка { $line }: { $m }

## stock/lookup.rs

audit-header = шапка: { $list }
audit-added = добавлено: { $list }
audit-removed = убрано: { $list }
audit-qty = количество: { $list }
audit-line-fields = строки: { $list }
audit-line-unit-cost = закупочная цена
audit-line-sale-price = цена продажи
audit-line-new-price = новая цена
audit-line-reason = причина
audit-line-comment = примечание
audit-line-photos = фото
audit-document-taken = Продолжено на другом устройстве
audit-late = Не вошло: документ раньше изменили на другом устройстве
audit-draft-changed = изменён черновик
labels-by-document = Этикетки печатаются по приёмке или переоценке
labels-after-posting = Этикетки печатаются после проведения
labels-max = Не больше 500 размеров за раз
label-kind-unknown = Нет такого вида этикетки
label-field-unknown = Нет такого поля этикетки: { $bad }

## stock/mod.rs

doc-receipt = Приёмка
doc-writeoff = Списание
doc-revaluation = Переоценка
doc-any = Документ
text-max = { $what } — до { $max } символов
date-unknown = { $what }: такой даты нет
date-year-range = { $what }: год — от 2000 до 2100
doc-date = Дата документа
doc-date-future = Дата документа не может быть позже сегодняшней
money-whole-tenge = { $what } — в целых тенге, без тиынов
money-one-decimal = { $what } — не больше 1 знака после запятой
value-negative = { $what } не может быть отрицательной
unit-price-max = { $what } — не больше 100 000 000 ₸ за единицу

## stock/posting.rs

document-already-posted = Документ уже проведён
document-no-lines = В документе нет строк
line-revaluation-reason = { $name }укажите причину переоценки
unpost-this-revaluation = этой переоценки
unpost-this-receipt = этой приёмки
unpost-price-back = Цена «{ $name }» вернётся: { $now } → { $old }
price-edited-in-card = правка цены в карточке
unpost-price-stays = Цену «{ $name }» после { $what } меняли ({ $by }) — останется { $price }
unpost-receipt-spent = Товар из этой приёмки уже продан или списан — отменить проведение нельзя
document-not-posted = Документ не проведён
unpost-reason-required = Укажите причину отмены проведения (до 500 символов)
qty-too-big = Слишком большое количество
writeoff-short = Не хватает остатка: { $name } — есть { $available }, списывается { $requested }

## stock/product_card.rs

category-change-locked = По товару уже были приёмки или продажи — категорию можно сменить только на категорию с той же размерной сеткой
unit-owner-only = Единицу измерения меняет только владелец
size-remove-locked = Размер { $size } не убрать: по нему уже были приёмки или продажи
history-unposted = Отмена проведения
history-price-changed = Изменение цены
audit-sizes-added = добавлено размеров
audit-sizes-removed = убрано размеров
audit-changed = изменено: { $list }
audit-size-removed = убран размер { $z }: по нему не было приёмок и продаж
audit-size-removed-none = убран пустой размер: по нему не было приёмок и продаж
history-product-created = Создание товара
history-product-changed = Изменение товара
system-user = Система
doc-inventory = Инвентаризация
doc-sale = Продажа
doc-return = Возврат
document = Документ

## stock/products.rs

days-without-sales = Дней без продаж — больше нуля
price-from-above-to = Цена «от» больше цены «до»

## stock/sales.rs

sale-short = Нет на складе: есть { $available }, продаётся { $requested }

## sync/central.rs

sync-rows-max = В пакете — не больше { $max } строк
sync-table-rejected = Таблица { $table } не принимается с ПК
sync-bad-row = Неверная строка пакета

## sync/local.rs

sync-other-store = База этого компьютера уже связана с другим магазином
accounts-offline = Нет связи с сервером. Сотрудников, роли, PIN-коды и то, чьё это устройство, можно изменить, когда связь появится
accounts-sign-in-again = Чтобы изменить сотрудников, роли или PIN-код, заблокируйте программу и войдите снова: при входе не было связи с сервером
accounts-pin-free = Пока включена «Проверка без PIN-кодов», сотрудников, роли и PIN-коды изменить нельзя. Выключите её и войдите в программу снова

## platform/error.rs

error-unauthorized = требуется вход
error-device-unknown = устройство не зарегистрировано
error-forbidden = Недостаточно прав
error-not-found = не найдено
error-wrong-pin = Неверный PIN-код
error-locked = Вход приостановлен: слишком много неверных PIN-кодов. Повторите через { $minutes } мин
error-server-old = Сервер магазина ещё не обновлён. Данные сохранены на компьютере и отправятся после его обновления.
error-no-number = Компьютер ещё не получил номер от сервера, поэтому операция не проведена. Подключите интернет, подождите минуту и повторите.
error-data-restored = Данные магазина восстановлены из копии — программа загружает их заново, подождите
error-confirm-required = Подтвердите действие бейджем или PIN-кодом
error-internal = Внутренняя ошибка сервера. Повторите позже

## Числа и слова

qty-pairs = { $n } { $n ->
        [one] пара
        [few] пары
       *[other] пар
    }
import-loaded = Загружено из Excel: { $rows } { $rows ->
        [one] строка
        [few] строки
       *[other] строк
    }
notify-shift-open = Смена № { $number } не закрыта к { $time }
telegram-more = и ещё { $count } — в программе
type-none = Без типа
output-unknown = Неизвестный вид вывода

## stock/inventory

inventory-title = Инвентаризация № { $n }
inventory-state-changed = Инвентаризацию уже изменили на другом устройстве — откройте её заново
inventory-whole = Весь склад
inventory-full-running = Идёт полная инвентаризация № { $n } — сначала проведите её или отмените счёт
inventory-other-running = Не закончена инвентаризация № { $n } — полную можно начать после неё
inventory-offline-here = Нет связи: неизвестно, продают ли другие кассы. Полную инвентаризацию можно начать, когда связь появится, частичную — сейчас
inventory-registers-offline = Нет связи с кассой: { $names }. На ней открыта смена, и она не узнает, что продажи остановлены. Восстановите связь и начните снова
inventory-post-offline = Нет связи: неизвестно, всё ли продали другие кассы. Проведите инвентаризацию, когда связь появится
inventory-sales-unsent = Переданы не все продажи: { $names }. Восстановите связь с этой кассой и проведите инвентаризацию снова
inventory-full-already = Остатки уже исправила полная инвентаризация № { $n }. Отмените этот счёт
inventory-full-second = Идёт ещё одна полная инвентаризация № { $n }. Проведите одну из них, счёт в другой отмените
inventory-audit-posted-without = Проведена без продаж кассы: { $names } — решение владельца
inventory-sales-setting = Продажи при полной инвентаризации
inventory-force-owner = Продолжить без связи с кассой может только владелец
inventory-audit-forced = Начата без связи с кассой: { $names } — решение владельца
inventory-full-elsewhere = На другом устройстве идёт полная инвентаризация № { $n } — сначала проведите её или отмените счёт
inventory-no-places = Нет мест хранения — сначала добавьте их в разделе «Места хранения»
inventory-kind-unknown = Выберите вид инвентаризации: полная или частичная
inventory-audit-started = Начат счёт
inventory-audit-cancelled = Счёт отменён, документ — черновик
inventory-audit-counted = Счёт завершён: { $who }
inventory-audit-back = Возврат к счёту
inventory-audit-recount = Отправлено на пересчёт: { $places }
inventory-audit-reviews = Подтверждены строки «На проверке»: { $n }
inventory-audit-reviews-rejected = Отклонены строки «На проверке»: { $n }, остаток не изменён
inventory-badge-first = Сначала отсканируйте свой бейдж или введите PIN-код
inventory-place-first = Сначала отсканируйте метку места
inventory-place-busy = Место { $place } уже считает { $name }
inventory-finish-place = Сначала нажмите «Место готово» на месте { $place }
inventory-code-unknown = Код { $code } не найден — отсканируйте ещё раз или найдите товар по названию
inventory-nothing-undo = Отменять нечего: на этом месте ещё ничего не отсканировано
inventory-place-open = Место { $place } ещё считает { $name } — нажмите на нём «Место готово» или освободите место
inventory-place-not-busy = Этот сотрудник уже не считает это место — посмотрите, что изменилось
inventory-audit-released = Передача места: место { $place } освобождено, раньше его считал сотрудник { $name }
inventory-nothing-counted = Ещё ни одно место не посчитано
inventory-places-left = Полная инвентаризация завершается после подсчёта всех мест. Осталось мест: { $n }
inventory-recount-none = Выберите строки для пересчёта
inventory-review-running = Идёт счёт в инвентаризации № { $n } — подтвердите строки после её проведения
inventory-review-changed = Список «На проверке» изменился — выберите строки заново
unpost-writeoff-inventory = Списание создано инвентаризацией — отменить его нельзя
sale-inventory-running = Идёт инвентаризация № { $n } — продажи и возвраты остановлены до её проведения

## search

search-check = Чек
search-order = Заказ
search-receipt-former = Приход
search-inventory = Инвентаризация

## assistant

ai-source-products = Склад › Товары
ai-source-receipts = Склад › Приёмка
ai-source-writeoffs = Склад › Списание
ai-source-revaluations = Склад › Переоценка
ai-source-suppliers = Контрагенты › Поставщики
ai-source-checks = Продажи › Чеки
ai-source-shifts = Финансы › Касса
ai-card-receipt = Приёмка № { $number }
ai-card-writeoff = Списание № { $number }
ai-card-products = товаров: { $count }
ai-card-units = единиц: { $count }
ai-receipt-title = Новая приёмка · { $at }
ai-photo-title = Вопрос по фото
ai-photo-file = Фото накладной
ai-supplier-comment = Поставщик из накладной: { $name } — добавьте его в список поставщиков
ai-bad-price = Цена — число больше нуля, до двух знаков после запятой
ai-bad-markup = Наценка для расчёта закупочной цены — от 1 до 1000 %
ai-estimated-cost = Закупочная цена примерная: рассчитана от цены продажи, наценка { $percent } %
ai-partly-read = Прочитано не всё: в черновике только часть строк. Сверьте последнюю строку черновика с фото и пришлите остальные отдельным снимком
ai-no-lines = Нет ни одной строки
ai-no-type = Типа «{ $name }» нет в справочнике
ai-no-category = Категории «{ $name }» нет в справочнике
ai-no-supplier = Поставщик «{ $name }» не найден или подходит несколько
ai-no-product = Товар «{ $article }» не найден или подходит несколько
ai-no-size = У товара { $article } нет размера { $size }
ai-no-reason = Причины списания «{ $name }» нет в справочнике
ai-settings-invalid = Проверьте настройки Помощника: вопросов в день — от 1 до 1000, порог — от 1 до 100 %
ai-title-length = Название диалога — от 1 до 120 знаков
ai-message-size = Сообщение — до 4 000 знаков и до 10 файлов
ai-still-answering = Помощник ещё отвечает на прошлый вопрос
ai-day-limit = Дневной лимит вопросов исчерпан: { $limit }. Новые вопросы — со следующего дня
ai-failed = Ответ не получился. Повторите вопрос
ai-interrupted = Ответ прервался: программу закрыли раньше, чем он был готов. Повторите вопрос
ai-not-ready = Помощник ещё не подключён на сервере
ai-month-over = Месячный предел расхода на Помощника исчерпан. Инструкции в «Базе знаний» работают как прежде
ai-busy = Помощник сейчас перегружен. Повторите вопрос через минуту
ai-offline = Нет связи с сервером: Помощник отвечает только при связи
ai-refused = На этот вопрос Помощник ответить не может. Переформулируйте его или позовите человека
ai-cut = Ответ получился слишком длинным и показан не весь — задайте вопрос по частям
ai-too-many-steps = Вопрос оказался слишком большим. Разделите его на части

## свой ИИ владельца (ADR-0130)

ai-link-mark = Подготовил ИИ: { $name }
ai-link-draft = { $title } — черновик. Где открыть в программе: { $section }. Остатки и деньги изменятся, только когда сотрудник проверит и проведёт документ
ai-link-server = Учёт магазина
ai-link-title = Подключение ИИ к магазину
ai-link-off = Подключение своего ИИ на этом сервере выключено
ai-link-bad = Подключить не получилось: запрос пришёл от неизвестной службы или устарел. Начните подключение заново в своём ИИ
ai-link-again = Время вышло. Войдите ещё раз
ai-link-whom = Доступ к магазину получит { $name }. Ответ уйдёт на { $host }
ai-link-email = E-mail владельца
ai-link-password = Пароль владельца
ai-link-next = Продолжить
ai-link-store = Магазин
ai-link-can = Разрешить
ai-link-can-read = Смотреть товары, остатки, закупочные цены, поставщиков, документы склада, чеки, смены и прибыль. В них есть имена сотрудников
ai-link-can-draft = Готовить черновики приёмки и списания
ai-link-cannot = Недоступно
ai-link-cannot-post = Проводить документы, менять цены и настройки, принимать и выплачивать деньги
ai-link-cannot-people = Имена и телефоны покупателей
ai-link-abroad = Данные из ответов программы получит компания, которой принадлежит { $name }: её серверы за пределами Казахстана. Отключить доступ можно в «Настройки › Помощник»
ai-link-allow = Разрешить
ai-link-deny = Отмена
ai-table-title = Файл с товарами
ai-table-note = Файл получит программа учёта и подготовит черновик приёмки, который попросил { $name }. Подходят .xlsx и .csv, до { $rows } строк
ai-table-file = Файл
ai-table-send = Отправить
ai-table-done = Файл принят, строк: { $rows }. Вернитесь в { $name } и напишите: «Файл отправлен»
ai-table-expired = Ссылка больше не действует. Попросите у своего ИИ новую
ai-table-used = По этой ссылке файл уже отправлен. Нужен ещё один — попросите у своего ИИ новую ссылку
ai-table-no-file = Файл не получен: он пустой или больше 2 МБ. Уберите из него картинки и отправьте ещё раз
ai-table-gone = Таблица не найдена: она хранится сутки. Загрузите её заново
ai-table-nothing = Нужна таблица: table_id или text
ai-table-no-field = Неизвестное поле: { $name }
attachment-format = Подходят фото (JPEG, PNG, WebP) и PDF
speech-format = Запись не распознана: нужен звук с микрофона
speech-too-long = Запись — до одной минуты
speech-empty = Речь не расслышана. Повторите ближе к микрофону
import-photo-loaded = Загружено Помощником по фото накладной, строк: { $rows }
kb-section-start = Начало работы
kb-section-start-sub = Первый день, вход, работа без связи
kb-section-sales = Продажи и касса
kb-section-sales-sub = Смена, чек, скидка, возврат
kb-section-stock = Склад
kb-section-stock-sub = Приёмка, этикетки, списание, инвентаризация
kb-section-money = Финансы
kb-section-money-sub = Наличные в кассе, внесения и изъятия
kb-section-staff = Персонал
kb-section-staff-sub = Сотрудники, PIN-коды, бейджи, роли
kb-section-settings = Настройки
kb-section-settings-sub = Печать, уведомления, числа
kb-section-kkm = Касса и ОФД
kb-section-kkm-sub = Фискальный чек и Z-отчёт
kb-section-news = Что нового
kb-section-news-sub = Что изменилось в программе
kb-article-fields = Заполните раздел, название (до 160 знаков) и текст статьи (до 20 000 знаков)
kb-video-link = Ссылка на видео начинается с https://
ticket-kind-question = Вопрос
ticket-kind-bug = Ошибка
ticket-kind-idea = Идея
ticket-status-new = Новое
ticket-status-in-progress = В работе
ticket-status-planned = В плане
ticket-status-resolved = Решено
ticket-support = Поддержка
ticket-file = Файл { $number }
ticket-screen = Экран
ticket-platform = Компьютер
ticket-body-length = Опишите обращение: до 5 000 знаков и до 10 файлов
support-new = Обращение № { $number } · { $kind }: { $subject }
support-more = Обращение № { $number }, продолжение: { $subject }
support-files = Вложений: { $count } — они пока остаются на компьютере магазина
support-linked = Чат поддержки привязан. Обращения магазинов придут сюда. Чтобы ответить сотруднику, ответьте на сообщение с обращением
support-reply-sent = Ответ на обращение № { $number } отправлен сотруднику
notify-ai-month-over = Исчерпан месячный предел расхода на Помощника
notify-ai-month-over-text = До начала следующего месяца Помощник не отвечает; база знаний и обращения работают
notify-ai-budget = Помощник израсходовал { $percent } % месячного предела
notify-ai-budget-text = Расход — в «Настройки › Помощник»
notify-ai-asks = { $name }: дневной лимит вопросов Помощнику исчерпан ({ $limit })
notify-ai-asks-text = Увеличить число вопросов можно в «Настройки › Помощник»
notify-ticket-status = Обращение № { $number }: { $status }
notify-ticket-reply = Поддержка ответила на обращение № { $number }
## customers

customer-phone-short = Для поиска по телефону введите не меньше четырёх последних цифр
customer-phone-required = Введите номер телефона
customer-phone-taken = Покупатель с таким номером телефона уже есть
customer-birth-range = Проверьте дату рождения
customer-size-unknown = Выберите размер из списка
customer-city-length = Город — не длиннее 60 знаков
customer-email-invalid = Проверьте e-mail: нужен адрес вида name@mail.kz
customer-preferences-length = Пожелания — не длиннее 500 знаков
customer-marketing-self = Согласие на рассылку даёт только сам покупатель на странице регистрации
customer-erased = Данные удалены
customers-rules-length = Введите текст правил, не длиннее 20 000 знаков
customers-retention-values = Выберите срок хранения из списка
customers-message-link = В сообщении должно остаться слово [ссылка], а длина — не больше 500 знаков
customers-invite-message = Здравствуйте! Это [магазин]. Зарегистрируйтесь по ссылке — будут доступны персональные скидки: [ссылка]
signup-closed = Регистрация пока не открыта. Обратитесь к продавцу
signup-agree = Для регистрации нужно согласие с правилами и на обработку данных
signup-rules-changed = Правила изменились. Откройте страницу заново и прочитайте их
signup-robot = Не удалось отправить анкету. Откройте страницу заново
signup-required = Заполните все обязательные поля
signup-age = Зарегистрироваться можно с { $age } лет
signup-already = Вы уже зарегистрированы. Назовите номер телефона на кассе
signup-too-many = Слишком много попыток. Попробуйте через час
reg-title = Регистрация покупателя
reg-lead = Заполните форму один раз. На кассе назовите номер телефона — вам будут доступны персональные скидки и предложения магазина.
reg-phone = Номер телефона
reg-last-name = Фамилия
reg-first-name = Имя
reg-birth-date = Дата рождения
reg-birth-hint = Дату нельзя будет изменить самостоятельно
reg-city = Город
reg-email = E-mail
reg-preferences = Пожелания: любимые марки, цвета, модели
reg-size = Размер
reg-choose = Не выбрано
reg-optional = необязательно
reg-rules = Правила программы
reg-operator = Оператор данных
reg-version = Версия правил
reg-agree = С правилами программы ознакомлен(а) и согласен(на) на обработку моих персональных данных
reg-agree-needed = Для регистрации отметьте согласие с правилами
reg-marketing = Согласен(на) получать сообщения об акциях и скидках на мой номер телефона
reg-submit = Зарегистрироваться
reg-done = Готово!
reg-done-text = Вы зарегистрированы. Назовите продавцу номер телефона — он найдёт вас в программе.
reg-closed = Регистрация пока не открыта. Обратитесь к продавцу.
reg-not-found = Страница не найдена. Попросите продавца показать QR-код ещё раз.
reg-offline = Нет связи. Проверьте интернет и попробуйте ещё раз.
reg-test = Это проверочная страница. Не вводите настоящие имя, телефон и дату рождения.

## promos

promo-name = Название акции — от 1 до 80 символов
promo-percent = Скидка — от 0,01 до 100 %
promo-money = Введите сумму больше нуля
promo-check-from = Укажите, от какой суммы чека действует скидка
promo-birthday-days = Дни до и после дня рождения — от 0 до 30, после регистрации — от 0 до 365
promo-dates = Проверьте период: «По» не раньше «С»
promo-ended = Период акции уже прошёл — выберите дату не раньше сегодняшней
promo-goods = Выберите товары для акции или включите «Все товары»
promo-finished = Акция уже завершена
promo-kind-fixed = Вид акции не меняется — завершите её и создайте новую
promo-changed = Акцию уже изменили — откройте её заново
notify-order-new = Новый заказ № { $no }
notify-order-goods = Товаров: { $qty }, на { $sum }
notify-promo-new = Новая акция: { $name }
notify-promo-discount = Скидка { $size }
notify-promo-price = Цена по акции { $size }
notify-promo-by = создал сотрудник: { $n }
notify-order-short = Заказ № { $no }, не хватает товара
notify-order-short-text = Товар продали или списали. Проверьте остаток и предупредите покупателя
notify-order-waiting = Заказ № { $no } ожидает выдачи { $days } { $days ->
        [one] день
        [few] дня
       *[other] дней
    }
notify-order-waiting-text = Товар остаётся отложенным. Свяжитесь с покупателем или отмените заказ
order-not-found = Заказ не найден
order-already-issued = Заказ № { $no } уже выдан
order-is-cancelled = Заказ № { $no } отменён
order-closed-meanwhile = Заказ № { $no } уже выдали или отменили на другой кассе
order-changed-elsewhere = Заказ уже изменили — откройте его заново
order-channel = Выберите канал заказа
order-delivery = Выберите способ получения
order-name-required = Введите имя покупателя
order-phone-required = Введите телефон покупателя
order-address-required = Введите адрес доставки
order-address-length = Адрес — до 300 символов
order-comment-length = Комментарий — до 300 символов
order-reason-length = Причина — до 200 символов
order-empty = Добавьте товар в заказ
order-too-big = В заказе — до { $lines } строк, до { $qty } штук в строке
order-free-left = { $name }, { $size } — свободно { $have }
order-not-enough = Свободного товара не хватает: { $items }
order-line-missing = Этого товара в заказе нет
order-line-over = { $name }, { $size }: в заказе только { $qty }, лишнее не добавлено
order-code-unknown = Штрихкод { $code } не найден
order-wrong-box = Размер не из этого заказа: { $name }, { $size }
order-picked-already = { $name }, { $size } — уже собрано полностью
order-not-picked = Сначала соберите весь товар заказа
order-status = Неизвестный статус заказа
order-paid-complete = Заказ № { $no } оплачен: в чеке должен быть весь его товар
order-paid-card = Заказ № { $no } уже оплачен безналично: в чеке нужна оплата картой не меньше { $sum }
order-paid-discount = Заказ уже оплачен: скидка на его товары не действует
customer-has-order = У покупателя есть невыданный заказ № { $no }. Сначала выдайте или отмените его
order-no-goods = В чеке нет товара заказа № { $no }. Уберите заказ из чека или добавьте его товар

## money

month-closed-document = Месяц { $month } закрыт: документы этого месяца не проводятся и не отменяются
month-closed-expense = Месяц { $month } закрыт — его расходы изменить нельзя
unpost-receipt-delivery = К этой приёмке привязана доставка — сначала уберите её в «Финансы › Расходы»
unpost-writeoff-delivery = После этого списания к приёмке привязали доставку — сначала уберите её в «Финансы › Расходы»
delivery-receipt-posted = Доставку можно привязать только к проведённой приёмке
delivery-no-cost = В этой приёмке не указана закупочная цена — распределить доставку не на что
expense-category-name = Название статьи
expense-category-system = Это системная статья — её нельзя изменить
expense-category-required = Выберите статью расхода
expense-amount-max = Сумма расхода — не больше 100 000 000
expense-method = Выберите источник оплаты
expense-comment-length = Комментарий — не длиннее 500 символов
expense-date = Укажите дату расхода
expense-date-future = Дата расхода — не позже сегодняшней
expense-cash-today = Из кассы можно оплатить только сегодня — для другой даты выберите «Наличные не из кассы»
expense-month-range = Месяц расхода слишком далеко от даты оплаты — проверьте год
expense-receipt-delivery = К приёмке привязывают только статью «Доставка»
expense-photo-missing = Фото не найдено — добавьте его ещё раз
expense-cash-note = Расход из раздела «Финансы»
expense-plan-answered = Этот расход за месяц уже внесли или пропустили
expense-repeat-receipt = Доставка по приёмке не повторяется каждый месяц
expense-conflict = Расход уже изменили на другом устройстве — откройте его заново
expense-locked-source = Этот расход создан другим документом — исправьте его там
expense-locked-shift = Смена, из которой выданы деньги, закрыта. Исправить или удалить расход может владелец
expense-locked-elsewhere = Смена, из которой выданы деньги, открыта на другом устройстве. Исправьте расход на нём
payout-locked-shift = Смена, из которой выданы деньги, закрыта: выплату отменить нельзя
shift-move-start = Начало смены
shift-move-sales = Продажи наличными · { $n } { $n ->
        [one] чек
        [few] чека
       *[other] чеков
    }
shift-move-return = Возврат наличными · чек № { $number }‑В
shift-move-expected = Должно быть в кассе
shift-move-counted = Посчитано при закрытии
shift-move-match = сходится
shift-move-shortage = недостача { $sum }
shift-move-surplus = излишек { $sum }
shift-moved-to = Смена продолжена на «{ $name }»
shift-moved-cash = по программе { $sum }, { $diff }
shift-late-checks = Чеки, пришедшие после закрытия
shift-late-diff = при закрытии: { $old }, с этими чеками: { $new }
shift-expense = Расход: { $category }
shift-expense-corrected = Расход исправлен после закрытия
shift-expense-corrected-from = { $what }: было { $old }. Итоги смены не изменены
expense-locked-delivery = Товар из этой приёмки уже продавали или списывали после привязки доставки — изменить её нельзя
month-close-online = Закрыть или открыть месяц можно только при связи с сервером, когда все данные переданы и получены
month-close-other = Компьютер «{ $name }» передал не все данные за этот месяц. Включите его и дождитесь связи. Компьютер, которого нет на связи больше 30 дней, не учитывается
month-close-not-ended = Месяц ещё не закончился
month-close-already = Этот месяц уже закрыт
month-close-order = Сначала закройте { $month }: месяцы закрываются по порядку
month-close-empty = В этом месяце ещё не было ни продаж, ни расходов
month-close-shift = Сначала закройте смену № { $n }: она открыта с этого месяца
month-reopen-reason = Укажите причину, почему открываете месяц
month-reopen-last = Открыть можно только последний закрытый месяц
bad-period = Неверный период
bad-channel = Неизвестный канал продажи

## payroll

cash-out-payee = Выберите сотрудника, которому выдали деньги
payroll-month-closed = Месяц { $month } закрыт: табель, премии и удержания за него не меняются
payroll-own-scheme = Свою схему оплаты меняет только владелец
payroll-amount = Сумма — больше нуля и не больше 100 000 000
payroll-percent = Процент — больше 0 и не больше 100
payroll-scheme-empty = Заполните хотя бы одну оплату: за смену, за час, оклад, процент или план
payroll-scheme-date = Дата начала схемы — не позже чем через год
payroll-plan-required = Для оплаты за выполнение плана укажите план продаж
payroll-plan-percent = Процент сверх плана должен быть больше обычного
payroll-goods = Для бонуса за сопутствующие товары укажите и процент, и категории
payroll-comment = Комментарий — не длиннее 200 символов
payroll-reason = Укажите причину
payroll-future = Этот месяц ещё не начался
payroll-kind = Выберите: выплата, премия или удержание
payroll-till = Деньги выданы изъятием в кассе, отмена здесь недоступна
payroll-close-empty = За этот месяц начислений не было
timesheet-future = Этот день ещё не наступил
timesheet-still-working = Сотрудник ещё на смене — исправить время можно после её окончания
timesheet-time = Укажите начало и окончание, например 10:00 и 20:00
timesheet-order = Окончание должно быть позже начала
timesheet-reason = Укажите причину исправления, до 300 символов
timesheet-kind = Выберите: работал, больничный или отгул

# Резервные копии (ADR-0068)
notify-backup-server-failed = Не создана резервная копия данных магазина
notify-backup-server-text = Сервер попробует ещё раз через час. Повторится завтра — напишите в поддержку
backup-unknown-file = Это не резервная копия программы или файл повреждён
backup-foreign = Эта копия другого магазина
backup-newer = Копия сделана более новой версией программы: сначала обновите программу
backup-blocked = Восстановить нельзя: сначала закройте смены и дождитесь отправки данных со всех устройств
backup-too-large = Файл больше 1 ГБ
backup-no-link = Нет связи с сервером: копии хранятся на нём

# Выгрузка всех данных в Excel (ADR-0068)
export-book-products = Товары и остатки
export-book-suppliers = Поставщики
export-book-customers = Покупатели
export-book-promotions = Акции
export-book-staff = Сотрудники
export-book-locations = Места хранения
export-book-receipts = Приёмки
export-book-writeoffs = Списания
export-book-revaluations = Переоценки
export-book-inventories = Инвентаризации
export-book-checks = Чеки
export-book-orders = Заказы онлайн
export-book-payments = Оплаты
export-book-shifts = Смены
export-book-cash = Внесения и изъятия
export-book-moves = Движение товаров
export-book-prices = История цен
export-book-journal = Журнал действий
export-col-article = Артикул
export-col-factory-article = Заводской артикул
export-col-product = Товар
export-col-category = Категория
export-col-type = Тип
export-col-gender = Пол
export-col-season = Сезон
export-col-brand = Бренд
export-col-color = Цвет
export-col-material = Материал
export-col-country = Страна
export-col-size = Размер
export-col-barcode = Штрихкод
export-col-price = Цена продажи
export-col-new-price = Новая цена
export-col-old-price = Прежняя цена
export-col-stock = Остаток
export-col-stock-cost = Себестоимость остатка
export-col-location = Место
export-col-zone = Зона
export-col-supplier = Поставщик
export-col-customer = Покупатель
export-col-promotion = Акция
export-col-promo-kind = Вид акции
export-col-percent = Скидка, %
export-col-promo-money = Скидка или новая цена
export-col-check-from = Чек от суммы
export-col-starts-on = Действует с
export-col-ends-on = Действует по
export-col-finished-at = Завершена досрочно
export-col-scope = Товары
export-col-articles = Артикулы
export-col-marketing = Сообщения об акциях
export-col-registered-at = Зарегистрирован
export-col-supplier-doc = Накладная поставщика
export-col-archived-at = В архиве с
export-col-tax-id = БИН / ИИН
export-col-personal-tax-id = ИИН
export-col-contact = Контактное лицо
export-col-phone = Телефон
export-col-whatsapp = WhatsApp
export-col-email = Почта
export-col-city = Город
export-col-address = Адрес
export-col-payment-delay = Отсрочка, дней
export-col-delivery = Условия доставки
export-col-employee = Сотрудник
export-col-role = Роль
export-col-position = Должность
export-col-birth-date = Дата рождения
export-col-hired-at = Принят
export-col-access-closed-at = Доступ закрыт
export-col-comment = Комментарий
export-col-counted-at = Последний пересчёт
export-col-disabled-at = Не используется с
export-col-number = Номер
export-col-date = Дата
export-col-at = Дата и время
export-col-status = Статус
export-col-qty = Количество
export-col-cost = Закупочная цена
export-col-cost-total = Себестоимость
export-col-reason = Причина
export-col-posted-at = Проведён
export-col-inventory-kind = Вид
export-col-result = Результат
export-col-qty-book = По учёту
export-col-qty-fact = По факту
export-col-qty-diff = Разница
export-col-cost-diff = Разница, сумма
export-col-check-kind = Вид
export-col-channel = Канал
export-col-order-status = Статус заказа
export-col-receiving = Получение
export-col-paid-at = Оплачен
export-col-issued-at = Выдан
export-col-cancelled-at = Отменён
export-col-check = Номер чека
export-col-shift = Смена
export-col-cashier = Кассир
export-col-seller = Продавец
export-col-discount = Скидка
export-col-amount = Сумма
export-col-fiscal-number = Фискальный номер
export-col-method = Оплата
export-col-opened-at = Открыта
export-col-opened-by = Открыл
export-col-closed-at = Закрыта
export-col-closed-by = Закрыл
export-col-cash-start = Размен на начало
export-col-cash-expected = Наличных по программе
export-col-cash-counted = Наличных пересчитано
export-col-cash-diff = Расхождение
export-col-cash-next = Оставлено на размен
export-col-z-number = Номер Z-отчёта
export-col-z-sum = Сумма Z-отчёта
export-col-cash-kind = Операция
export-col-source = Основание
export-col-document = Номер документа
export-col-reversal = Отмена
export-col-entity = Раздел
export-col-action = Действие
export-col-confirmed = Подтверждено
export-gender-female = Женский
export-gender-male = Мужской
export-gender-unisex = Унисекс
export-gender-kids = Детский
export-promo-percent = Скидка в процентах
export-promo-amount = Скидка суммой
export-promo-fixed-price = Новая цена
export-promo-second-item = Скидка на второй товар
export-promo-check-sum = Скидка от суммы чека
export-promo-birthday = День рождения
export-scope-items = Выбранные
export-scope-all = Все товары
export-season-winter = Зима
export-season-demi = Осень-весна
export-season-summer = Лето
export-season-all = Всесезон
export-status-draft = Черновик
export-status-counting = Идёт подсчёт
export-status-review = На проверке
export-status-posted = Проведён
export-inventory-full = Полная
export-inventory-partial = Частичная
export-result-shortage = Недостача
export-result-surplus = Излишек
export-result-regrade = Пересортица
export-result-moved = Другое место
export-check-sale = Продажа
export-channel-phone = Телефон
export-channel-whatsapp = WhatsApp
export-channel-instagram = Instagram
export-channel-kaspi = Kaspi
export-channel-other = Другой
export-channel-site = Сайт
export-order-new = Новый
export-order-assembling = Собирается
export-order-assembled = Готов к выдаче
export-order-issued = Выдан
export-order-cancelled = Отменён
export-receiving-pickup = Самовывоз
export-receiving-courier = Курьер
export-receiving-post = Почта
export-check-return = Возврат
export-method-cash = Наличные
export-method-card = Карта
export-cash-in = Внесение
export-cash-out = Изъятие
export-cash-fix = Исправление остатка
export-cash-surplus = Исправление остатка: излишек
export-cash-shortage = Исправление остатка: недостача
export-source-receipt = Приёмка
export-source-receipt-doc = Приёмка
export-source-writeoff = Списание
export-source-inventory = Инвентаризация
export-source-revalue = Переоценка
export-source-product-edit = Карточка товара
export-source-pos-sale = Продажа
export-source-pos-return = Возврат
export-source-order = Заказ
export-reversal-yes = Да
export-consent-yes = Согласен
export-consent-no = Не согласен
export-entity-backup = Резервная копия
export-entity-devices = Компьютер
export-entity-documents = Документ
export-entity-notify-settings = Уведомления
export-entity-output = Печать
export-entity-products = Товар
export-entity-roles = Роль
export-entity-stores = Магазин
export-entity-suppliers = Поставщик
export-entity-customers = Покупатель
export-entity-promotions = Акция
export-entity-orders = Заказ онлайн
export-entity-users = Сотрудник
export-action-create = Создание
export-action-update = Изменение
export-action-post = Проведение
export-action-unpost = Отмена проведения
export-action-delete = Удаление
export-action-login = Вход
export-action-print = Печать
export-action-export = Выгрузка
export-action-view-pd = Просмотр личных данных
export-confirmed-badge = Бейдж
export-confirmed-pin = PIN-код
export-confirmed-face = Face ID
export-confirmed-none = Не требовалось

# «PIN и защита» (ADR-0068)
security-unknown = Такого значения в «Конфиденциальности и безопасности» нет
security-confirms-in-roles = Подтверждения теперь в «Ролях и правах». Обновите программу
security-title = Конфиденциальность и безопасность

# «Компания»: контакты и реквизиты (ADR-0068)
work-hours-format = Часы работы: время открытия и закрытия, например 10:00 и 20:00
text-too-long = { $what } — до { $max } символов
instagram-format = Instagram — имя аккаунта латиницей, например my_shop
legal-form-choose = Выберите форму: ИП или ТОО
vat-rate-required = Укажите ставку НДС — от 0 до 100 %
iban-format = Номер счёта с ошибкой: проверьте, что он введён полностью
bic-format = БИК банка — 8 или 11 латинских букв и цифр
city-required = Укажите город
city = Город
phone-own-country = Телефон магазина — номер Казахстана: +7 701 123 45 67
iban-own-country = Счёт казахстанского банка начинается с «KZ»
vat-rate-max = Ставка НДС — не больше { $max } %
legal-name-required = Укажите наименование организации
legal-name = Наименование
bank-name = Банк
settings-company-details = Контакты и реквизиты
settings-start-look = Запуск программы
start-look-invalid = Выберите анимацию и шрифт из списка
settings-company-logo = Логотип компании
logo-invalid = Логотип не сохранён: нужна картинка PNG, JPG или WebP

## notify: операции, сводки, даты (ADR-0084)

event-bad-freq = { $event }: такой периодичности нет
event-no-recipient = { $event }: выберите хотя бы одного получателя
event-other-roles = { $event }: среди получателей есть роли, уведомления которых вы не меняете
notify-bad-category = Неизвестная категория уведомлений
event-error-off = { $event }: ошибку должна получать хотя бы одна роль
digest-bad-time = Укажите время сводок: часы 00–23, минуты 00–59
notify-my-sale = Продажа: чек № { $no }
notify-my-return = Возврат: чек № { $no }‑В
notify-my-order = Оформлен заказ № { $no }
notify-sum = сумма { $sum }
notify-below-cost = Продажа ниже закупочной цены: чек № { $no }
notify-by = провёл сотрудник: { $n }
notify-and-more = { $list } и ещё { $n }
notify-shift-start = Смена № { $number } открыта
notify-cash-start = в кассе { $sum }
notify-shift-total = Смена № { $number } закрыта
notify-shift-total-text = Выручка { $sum }, продаж: { $checks }
notify-cash-in = Внесение наличных: { $sum }
notify-cash-out = Изъятие наличных: { $sum }
notify-cash-fix = Остаток в кассе исправлен: { $kind } { $sum }, смена № { $number }
cash-surplus = излишек
cash-shortage = недостача
notify-cash-both = внесено { $put }, изъято { $taken }
notify-cash-put = внесено { $sum }
notify-cash-taken = изъято { $sum }
notify-order-cancel = Заказ № { $no } отменён
notify-my-receipt = Приёмка № { $no } проведена
notify-my-writeoff = Списание № { $no } проведено
notify-my-revalue = Переоценка № { $no } проведена
notify-my-inventory = Инвентаризация № { $no } проведена
notify-writeoff = Крупное списание № { $no }
notify-shortage = Недостача при инвентаризации № { $no }
notify-prices-receipt = Изменены цены: приёмка № { $no }
notify-prices-revalue = Изменены цены: переоценка № { $no }
notify-price = Изменена цена: { $name }
notify-price-text = Было { $old }, стало { $new }
notify-my-expense = Записан расход: { $name }
notify-my-salary = Выплачена зарплата: { $name }
notify-role-of = Изменена роль сотрудника: { $name }
notify-role-now = новая роль: { $role }
notify-rights = Изменены права роли: { $role }
notify-rights-added = добавлено: { $list }
notify-rights-removed = снято: { $list }
notify-rights-own = только свои: { $list }
notify-rights-all = все записи: { $list }
notify-role-new = Новая роль: { $role }
notify-employee-new = Новый сотрудник: { $name }
notify-employee-role = роль: { $role }
notify-computer = Компьютер: { $name }
qty-pcs = { $n } шт
qty-sets = { $n } { $n ->
        [one] комплект
        [few] комплекта
       *[other] комплектов
    }
notify-device = Подключено устройство: { $name }
notify-device-text = Вход по e-mail и паролю владельца
notify-device-text-code = Личный телефон, подключён по коду из карточки
phone-code-wrong = Код неверный
phone-code-old = Код устарел, попросите новый
phone-code-wider = У этого сотрудника прав больше. Код для его телефона выдаёт владелец магазина
notify-digest = { $event }: { $n }
notify-birthday = День рождения: { $name }
notify-birthday-today = Сегодня
notify-birthday-soon = Через 3 дня, { $day }
notify-expense-due = Срок ежемесячного расхода: { $name }
notify-expense-due-text = { $sum }, до { $day }. Запишите или пропустите расход в разделе «Финансы»
notify-restored-unsent = Магазин восстановлен из копии: не вошло изменений { $rows }
notify-restored-unsent-text = Компьютер «{ $name }» не успел их отправить. Они сохранены файлом на этом компьютере: { $file }. Проверьте последние чеки и документы, нужна помощь — напишите в поддержку
notify-document-late = Правки не вошли: { $document }
notify-document-late-posted = На компьютере «{ $name }» документ изменили без связи, а на другом устройстве его уже провели. Действует проведённый. Проверьте его, и если нужно — отмените проведение и внесите правки
notify-document-late-deleted = На компьютере «{ $name }» документ изменили без связи, а на другом устройстве его удалили
notify-document-late-changed = На компьютере «{ $name }» документ изменили без связи, а на другом устройстве с ним уже продолжили работу. Действует то, что сделано там. Проверьте документ
device-unlink-shift = На этом компьютере открыта смена. Закройте её, потом отвязывайте компьютер
device-unlink-offline = Компьютер отвязывается только при связи с сервером: сначала он передаст свои последние данные
device-unlink-unsent = Не все данные этого компьютера переданы на сервер. Подождите минуту и повторите
role-user-closed = { $name } (доступ закрыт)
event-stock-draft-waiting-name = Черновик ждёт проведения
notify-draft-receipt = Приёмка № { $no } ждёт проведения
notify-draft-writeoff = Списание № { $no } ждёт проведения
notify-draft-revalue = Переоценка № { $no } ждёт проведения
notify-draft-text = Черновик готовит { $n }, провести документ сотрудник не может
export-book-expenses = Расходы
export-book-timesheet = Табель
export-book-payroll = Зарплата
export-col-expense-category = Статья расхода
export-col-for-month = За месяц
export-col-day-kind = День
export-col-from = Начало
export-col-to = Окончание
export-col-hours = Отработано, ч
export-col-pay-kind = Начисление или выплата
export-spent-cash = Из кассы
export-spent-own = Наличные не из кассы
export-spent-bank = Безналичный
export-day-work = Работал
export-day-sick = Больничный
export-day-off = Не работал
export-pay-shifts = За смены
export-pay-hours = За часы
export-pay-salary = Оклад
export-pay-sales-percent = Процент с продаж
export-pay-plan-percent = Процент сверх плана
export-pay-plan-bonus = Премия за план
export-pay-goods-percent = Процент за сопутствующие товары
export-pay-bonus = Премия
export-pay-deduction = Удержание
export-pay-advance = Аванс
export-pay-payout = Выплата

# «Конфиденциальность и безопасность» (ADR-0109)
device-unlink-here = На этом устройстве работаете вы. Отвязать его: «Конфиденциальность и безопасность», «Устройства», «Отключение компьютера», на телефоне — «Этот телефон»
device-unlink-of-owner = Устройство владельца магазина отвязывает только владелец
device-unlinked-remotely = Устройство отвязано с другого устройства
password-same = Новый пароль совпадает со старым
password-wrong = Старый пароль неверен
password-changed = Пароль владельца изменён

## Создание магазина и восстановление пароля (ADR-0110)

store-signup-closed = Создание магазинов сейчас закрыто
store-city-length = Город — от 1 до 60 символов
store-email-taken = С этим e-mail магазин уже есть. Войдите с паролем владельца
register-choose-store = У вас несколько магазинов. Обновите программу, чтобы выбрать, какой подключить
email-wrong = Проверьте e-mail: адрес написан неверно
email-off = Этот сервер не отправляет письма. Обратитесь в поддержку
email-not-sent = Письмо не отправлено. Проверьте e-mail и повторите
email-code-wait = Письмо уже отправлено. Новое можно запросить через минуту
email-code-wrong = Неверный код
email-code-old = Код больше не действует. Запросите новый
email-signup-subject = Код для создания магазина
email-signup-text = Код: { $code }. Введите его в программе, чтобы создать магазин. Код действует { $minutes } минут. Если вы не создавали магазин, ничего не делайте.
email-password-subject = Код для нового пароля
email-password-text = Код: { $code }. Введите его в программе, чтобы задать новый пароль владельца. Код действует { $minutes } минут. Никому его не сообщайте. Если вы не меняли пароль, ничего не делайте.
password-restored = Пароль владельца восстановлен по коду из письма
notify-ask = { $who } просит разрешение: { $what }
notify-ask-text = { $device }. Ответьте на телефоне в течение { $minutes } минут
ask-not-found = Запрос не найден. Отправьте новый
ask-answered = На запрос уже ответили: { $name }
ask-expired = Время запроса вышло. Отправьте новый
ask-cancelled = Запрос отменён
ask-less = Разрешено меньше. Отправьте новый запрос
ask-kind = Это действие разрешают только в кассе
ask-nobody = Сейчас некому разрешить это действие
ask-no-right = У вас нет права разрешить это действие
ask-offline = Разрешение отправляют и получают только при связи с сервером

# «История» разделов (ADR-0135): подразделы, операции, заголовки, содержание, поля.
hist-part-sales = Продажи
hist-part-stock = Склад
hist-part-partners = Контрагенты
hist-part-money = Финансы
hist-part-staff = Персонал
hist-part-settings = Настройки
hist-sec-checks = Чеки
hist-sec-promos = Акции
hist-sec-customers = Покупатели
hist-sec-orders = Заказы онлайн
hist-sec-products = Товары
hist-sec-receipts = Приёмка
hist-sec-writeoffs = Списание
hist-sec-inventory = Инвентаризация
hist-sec-places = Места хранения
hist-sec-revalue = Переоценка
hist-sec-suppliers = Поставщики
hist-sec-cash = Касса
hist-sec-expenses = Расходы
hist-sec-profit = Прибыль
hist-sec-employees = Сотрудники
hist-sec-pay = Табель и зарплата
hist-sec-company = Профиль компании
hist-sec-look = Внешний вид
hist-sec-general = Общие
hist-sec-custset = Контрагенты
hist-sec-roles = Роли и права
hist-sec-security = Конфиденциальность и безопасность
hist-sec-notify = Уведомления
hist-sec-print = Печать
hist-sec-assistant = Помощник
hist-sec-backup = Связь и копии
hist-group-sales = Продажи и возвраты
hist-group-docs = Создание и изменение
hist-group-files = Печать и файлы
hist-group-files-pd = Просмотр, печать, файлы
hist-group-posting = Проведение
hist-group-count = Ход инвентаризации
hist-group-shift = Смена
hist-group-cash = Наличные в кассе
hist-group-expenses = Расходы
hist-group-month = Месяц
hist-group-login = Вход и выход
hist-group-duty = Работа на смене
hist-group-employees = Сотрудники
hist-group-pay = Зарплата
hist-group-settings = Изменение настроек
hist-group-devices = Устройства
hist-group-notify = Уведомления
hist-group-copies = Копии
hist-op-sale = Продажа
hist-op-refund = Возврат
hist-op-removed = Товар убран из чека
hist-op-hold = Чек отложен
hist-op-ask = Запрос разрешения
hist-op-create = Создание
hist-op-update = Изменение
hist-op-delete = Удаление
hist-op-cancel = Отмена и завершение
hist-op-view-pd = Просмотр данных
hist-op-print = Печать
hist-op-export = Выгрузка в файл
hist-op-reprice = Цена в черновике
hist-op-load = Загрузка файла
hist-op-check = Проверка строк с фото
hist-op-move = Другое устройство
hist-op-post = Проведение
hist-op-unpost = Отмена проведения
hist-op-count = Начало и конец счёта
hist-op-place = Место выбрано, готово
hist-op-manual = Товар вручную
hist-op-regrade = Пересорт
hist-op-resp = Смена ответственного
hist-op-review = Строки «На проверке»
hist-op-open = Открытие смены
hist-op-close = Закрытие смены
hist-op-zreport = Z-отчёт
hist-op-in = Внесение
hist-op-out = Изъятие
hist-op-fix = Исправление остатка
hist-op-month = Закрытие месяца
hist-op-reopen = Открытие месяца
hist-op-login = Вход
hist-op-logout = Выход, блокировка
hist-op-badpin = Неверный PIN-код
hist-op-pause = Вход приостановлен
hist-op-duty-on = Начало работы
hist-op-duty-off = Окончание работы
hist-op-pin = Сброс PIN-кода
hist-op-phone = Код для телефона
hist-op-pay = Выплаты и удержания
hist-op-scheme = Табель и схема оплаты
hist-op-bind = Подключение, отвязка
hist-op-tg = Telegram
hist-op-push = Экран телефона
hist-op-copy = Создание копии
hist-op-upload = Загрузка файла копии
hist-op-restore = Восстановление
hist-o-check = чек { $n }
hist-o-order = заказ { $n }
hist-o-shift = смена { $n }
hist-o-receipt = приёмка { $n }
hist-o-writeoff = списание { $n }
hist-o-revalue = переоценка { $n }
hist-o-inventory = инвентаризация { $n }
hist-o-promo = акция { $n }
hist-o-role = роль { $n }
hist-o-expense = расход { $n }
hist-o-customer-gone = покупатель (имя удалено)
hist-t-sale = Продажа, { $o }
hist-t-sale-discount = Продажа со скидкой, { $o }
hist-t-refund = Возврат, { $o }
hist-t-removed = Товар убран из чека
hist-t-hold = Чек отложен
hist-t-held-deleted = Удалён отложенный чек
hist-t-check-print = Печать копии чека, { $o }
hist-t-check-fiscal = Записан номер фискального чека, { $o }
hist-t-approved-discount = Разрешена ручная скидка
hist-t-approved-no-stock = Разрешена продажа без остатка
hist-t-ask = Запрос разрешения на телефон
hist-t-ask-cancel = Запрос разрешения отозван
hist-t-ask-allow = Разрешено по запросу
hist-t-ask-refuse = Запрос разрешения отклонён
hist-t-promo-create = Создана { $o }
hist-t-promo-update = Изменена { $o }
hist-t-promo-finish = Завершена досрочно { $o }
hist-t-customer-create = Зарегистрирован покупатель
hist-t-customer-update = Изменены данные покупателя
hist-t-customer-erase = Удалены данные покупателя
hist-t-customer-expired = Удалены данные покупателя, истёк срок хранения
hist-t-customer-view = Просмотр карточки покупателя
hist-t-order-create = Создан { $o }
hist-t-order-edit = Изменён { $o }
hist-t-order-assembling = Начата сборка, { $o }
hist-t-order-assembled = Собран { $o }
hist-t-order-paid = Отмечен оплаченным { $o }
hist-t-order-unpaid = Снята отметка об оплате, { $o }
hist-t-order-issued = Выдан { $o }
hist-t-order-cancel = Отменён { $o }
hist-t-receipt-create = Создан черновик, { $o }
hist-t-receipt-update = Изменён черновик, { $o }
hist-t-receipt-delete = Удалён черновик, { $o }
hist-t-receipt-post = Проведена { $o }
hist-t-receipt-unpost = Отменено проведение, { $o }
hist-t-writeoff-post = Проведено { $o }
hist-t-reprice = Изменена цена в черновике, { $o }
hist-t-load = Загружен файл, { $o }
hist-t-load-photo = Загружено фото накладной, { $o }
hist-t-checked = Проверены строки с фото, { $o }
hist-t-taken = Продолжено на другом устройстве, { $o }
hist-t-new-product = Заведён новый товар, { $o }
hist-t-count-start = Начат счёт, { $o }
hist-t-count-cancel = Счёт отменён, { $o }
hist-t-count-end = Счёт завершён, { $o }
hist-t-recount = Отправлено на пересчёт, { $o }
hist-t-place = Место выбрано, { $o }
hist-t-place-done = Место готово, { $o }
hist-t-manual = Количество изменено вручную, { $o }
hist-t-regrade = Пересорт зачтён, { $o }
hist-t-regrade-off = Зачёт пересорта снят, { $o }
hist-t-counter = Сменён ответственный, { $o }
hist-t-released = Место передано другому сотруднику, { $o }
hist-t-review-confirm = Подтверждены строки «На проверке», { $o }
hist-t-review-reject = Отклонены строки «На проверке», { $o }
hist-t-labels = Напечатаны этикетки, { $o }
hist-t-print = Печать
hist-t-export = Выгрузка в файл
hist-t-product-create = Создан товар { $o }
hist-t-product-update = Изменён товар { $o }
hist-t-product-delete = Удалён товар { $o }
hist-t-product-place = Изменено место товара { $o }
hist-t-place-create = Создано место { $o }
hist-t-place-update = Изменено место { $o }
hist-t-place-off = Место { $o } не используется
hist-t-place-on = Место { $o } снова используется
hist-t-zone-create = Создана зона { $o }
hist-t-rack = Добавлен стеллаж, зона { $o }
hist-t-place-labels = Напечатаны метки мест
hist-t-supplier-create = Создан поставщик { $o }
hist-t-supplier-update = Изменён поставщик { $o }
hist-t-supplier-delete = Удалён поставщик { $o }
hist-t-shift-open = Открыта { $o }
hist-t-shift-close = Закрыта { $o }
hist-t-shift-moved = Продолжена на другом устройстве { $o }
hist-t-zreport = Записан Z-отчёт, { $o }
hist-t-cash-in = Внесение наличных
hist-t-cash-out = Изъятие наличных
hist-t-cash-fix = Исправлен остаток в кассе
hist-t-expense-create = Создан { $o }
hist-t-expense-update = Изменён { $o }
hist-t-expense-delete = Удалён { $o }
hist-t-plan-skip = Повторяющийся { $o } пропущен в этом месяце
hist-t-plan-stop = Прекращён повторяющийся { $o }
hist-t-category-create = Создана статья расходов { $o }
hist-t-category-hide = Скрыта статья расходов { $o }
hist-t-category-show = Возвращена статья расходов { $o }
hist-t-month-close = Закрыт месяц: { $o }
hist-t-month-reopen = Открыт месяц: { $o }
hist-t-duty-on = Начата работа на смене
hist-t-duty-off = Закончена работа на смене
hist-t-login = Вход в программу
hist-t-pause = Вход приостановлен
hist-t-lock = Программа заблокирована
hist-t-switch = Выход, сменён сотрудник
hist-t-badpin = Неверный PIN-код
hist-t-employee-create = Добавлен сотрудник { $o }
hist-t-employee-update = Изменены данные сотрудника { $o }
hist-t-employee-close = Закрыт доступ сотруднику { $o }
hist-t-employee-open = Открыт доступ сотруднику { $o }
hist-t-pin-reset = Сброшен PIN-код сотрудника { $o }
hist-t-badge = Напечатан бейдж сотрудника { $o }
hist-t-phone-code = Создан код для телефона, { $o }
hist-t-phone-code-cancel = Отменён код для телефона, { $o }
hist-t-phone-connected = Подключён телефон сотрудника { $o }
hist-t-pay-payout = Выплата зарплаты, { $o }
hist-t-pay-advance = Аванс, { $o }
hist-t-pay-bonus = Премия, { $o }
hist-t-pay-deduction = Удержание, { $o }
hist-t-pay-cancel = Отменена выплата, { $o }
hist-t-scheme = Изменена схема оплаты, { $o }
hist-t-scheme-delete = Удалена схема оплаты, { $o }
hist-t-timesheet = Исправлен табель, { $o }
hist-t-payroll-close = Закрыт месяц зарплаты: { $o }
hist-t-payroll-reopen = Открыт месяц зарплаты: { $o }
hist-t-set-store = Изменены название и регион магазина
hist-t-set-details = Изменены реквизиты и контакты
hist-t-set-look = Изменён запуск программы
hist-t-set-logo = Изменён логотип
hist-t-set-numbers = Изменены числа и округление
hist-t-set-print = Изменены настройки печати
hist-t-set-receipt = Изменён вид чека
hist-t-set-labels = Изменены поля этикетки
hist-t-set-inventory = Изменена настройка «Продажи при полной инвентаризации»
hist-t-set-sales = Изменены «Продажи сотрудников»
hist-t-set-security = Изменена блокировка и вход
hist-t-set-customers = Изменены правила для покупателей
hist-t-set-ai = Изменены настройки Помощника
hist-t-set-other = Изменены настройки магазина
hist-t-role-create = Создана { $o }
hist-t-role-update = Изменена { $o }
hist-t-role-delete = Удалена { $o }
hist-t-device-create = Подключено устройство { $o }
hist-t-device-unlink = Отвязано устройство { $o }
hist-t-device-owner = Изменено, чьё устройство { $o }
hist-t-device-till = Изменена касса на устройстве { $o }
hist-t-pin-free-on = Включена проверка без PIN-кодов
hist-t-pin-free-off = Выключена проверка без PIN-кодов
hist-t-notify = Изменены настройки уведомлений
hist-t-tg-on = Telegram подключён
hist-t-tg-off = Telegram отключён
hist-t-push-on = Включены уведомления на экране телефона
hist-t-push-off = Выключены уведомления на экране телефона
hist-t-copy = Создана копия вручную
hist-t-copy-upload = Загружен файл копии
hist-t-copy-export = Скачана резервная копия
hist-t-copy-restore = Магазин восстановлен из копии
hist-t-kb-create = Добавлена статья { $o }
hist-t-kb-update = Изменена статья { $o }
hist-t-kb-delete = Удалена статья { $o }
hist-t-ai-link = Подключён свой ИИ: { $o }
hist-t-ai-unlink = Отключён свой ИИ: { $o }
hist-x-sum = Сумма
hist-x-period = Период
hist-x-sum-sale = Сумма в ценах продажи
hist-x-discount = Скидка
hist-x-method = Оплата
hist-x-qty = Количество
hist-x-qty-n = { $n } шт.
hist-x-what = Что разрешить
hist-x-asked-by = Кто запросил
hist-x-was-held = Чек был отложен
hist-x-no-stock = Товаров без остатка
hist-x-original = Чек продажи
hist-x-cash-start = Наличные в кассе
hist-x-expected = По программе
hist-x-counted = Посчитано
hist-x-short = Недостача
hist-x-surplus = Излишек
hist-x-even = Сошлось
hist-x-cash-next = Оставлено на завтра
hist-x-shift = Смена
hist-x-comment = Комментарий
hist-x-lines = Строк
hist-x-file = Файл
hist-x-skipped = Пропущено строк
hist-x-places = Места
hist-x-labels = Количество этикеток
hist-x-printer = Принтер
hist-x-form = Документ
hist-x-how = Действие
hist-x-from = Откуда
hist-x-to = Куда
hist-x-attempt = Неверных PIN-кодов подряд
hist-x-who = Кому
hist-x-net = Чистая прибыль
hist-x-data-at = Данные на
hist-x-all = Все копии
hist-x-permissions = Прав
hist-x-status = Статус
hist-x-right = Право
hist-v-yes = Да
hist-v-no = Нет
hist-v-edited = Изменён
hist-v-has = Есть
hist-v-draft = Черновик
hist-v-posted = Проведён
hist-v-deleted = Удалён
hist-v-opened = Открыта
hist-v-closed = Закрыта
hist-v-month-open = Открыт
hist-v-month-closed = Закрыт
hist-v-all = Все
hist-v-own = Только свои
hist-v-allow = Разрешено
hist-v-ask = С разрешением
hist-v-deny = Запрещено
hist-f-discount-free = Скидка без PIN-кода, до
hist-v-pin-on = С PIN-кодом
hist-v-pin-off = Без PIN-кода
hist-v-share-by-day = Поровну за день
hist-v-share-by-month = Поровну за месяц
hist-v-cash = Наличными
hist-v-card = Безналичными
hist-v-female = Женский
hist-v-male = Мужской
hist-v-unisex = Унисекс
hist-v-kids = Детский
hist-v-pickup = Самовывоз
hist-v-courier = Курьер
hist-v-post = Почта
hist-v-off = Выключено
hist-v-on = Включено
hist-v-optional = Необязательно
hist-v-required = Обязательно
hist-v-hidden = Не показывать
hist-v-sick = Больничный
hist-v-dayoff = Выходной
hist-v-save = Сохранение в файл
hist-v-share = Отправка файла
hist-v-winter = Зима
hist-v-summer = Лето
hist-v-demi = Демисезон
hist-v-any = Любой
hist-v-instant = Сразу
hist-v-daily = В сводке за день
hist-v-weekly = В сводке за неделю
hist-none-new = Новая запись, прежних значений нет
hist-none-same = Данные не менялись
hist-f-product-name = Название
hist-f-name = Название
hist-f-article = Артикул
hist-f-factory-article = Заводской артикул
hist-f-category = Категория
hist-f-type = Тип
hist-f-gender = Пол
hist-f-season = Сезон
hist-f-color = Цвет
hist-f-material = Материал
hist-f-brand = Бренд
hist-f-country = Страна
hist-f-attributes = Характеристики
hist-f-description = Описание
hist-f-place = Место
hist-f-photos = Фото
hist-f-photo = Фото
hist-f-photo-new = Фото заменено
hist-f-sale-price = Цена продажи
hist-f-new-price = Новая цена
hist-f-unit-cost = Закупочная цена
hist-f-unit = Единица
hist-f-sizes-added = Добавлены размеры
hist-f-sizes-removed = Убраны размеры
hist-f-qty = Количество
hist-f-added = Товар добавлен
hist-f-removed = Товар убран
hist-f-counted = Насчитано
hist-f-reason = Причина
hist-f-line-comment = Примечание
hist-f-comment = Комментарий
hist-f-doc-date = Дата документа
hist-f-supplier = Поставщик
hist-f-supplier-doc-no = № накладной
hist-f-supplier-doc-date = Дата накладной
hist-f-code = Код места
hist-f-counter = Ответственный
hist-f-device = Устройство
hist-f-device-owner = Чьё устройство
hist-f-device-till = Касса на устройстве
hist-f-tax-id = БИН / ИИН
hist-f-contact-name = Контактное лицо
hist-f-contact-phone = Телефон
hist-f-phone = Телефон
hist-f-whatsapp = WhatsApp
hist-f-instagram = Instagram
hist-f-city = Город
hist-f-address = Адрес
hist-f-payment-delay-days = Отсрочка, дней
hist-f-delivery-terms = Условия поставки
hist-f-fiscal-number = № фискального чека
hist-f-z-sum = Сумма Z-отчёта
hist-f-z-number = № Z-отчёта
hist-f-amount = Сумма
hist-f-total = Сумма
hist-f-date = Дата
hist-f-month = Месяц
hist-f-method = Оплата
hist-f-receipt = Приёмка
hist-f-percent-bp = Процент
hist-f-money = Сумма или цена
hist-f-check-from = Чек от
hist-f-window-days = Дней до и после дня рождения
hist-f-signup-days = Дней после регистрации
hist-f-scope = Товары
hist-f-goods = Товары
hist-f-starts-on = Начало
hist-f-ends-on = Окончание
hist-f-channel = Откуда заказ
hist-f-delivery-kind = Доставка
hist-f-delivery-address = Адрес доставки
hist-f-order-comment = Комментарий
hist-f-first-name = Имя
hist-f-last-name = Фамилия
hist-f-role = Роль
hist-f-position = Должность
hist-f-hired-at = Работает с
hist-f-note = Комментарий
hist-f-discount = Ручная скидка
hist-f-personal = Дата рождения и ИИН
hist-f-birth-date = Дата рождения
hist-f-sizes = Размеры
hist-f-email = E-mail
hist-f-preferences = Предпочтения
hist-f-marketing = Согласие на сообщения
hist-f-valid-from = Действует с
hist-f-day = День
hist-f-work = Время работы
hist-f-shift-rate = За смену
hist-f-hour-rate = За час
hist-f-monthly-salary = Оклад
hist-f-percent-base = С каких продаж
hist-f-plan-amount = План продаж
hist-f-plan-bonus = Премия за план
hist-f-plan-percent-bp = Процент при плане
hist-f-goods-percent-bp = Процент за сопутствующие
hist-f-goods-categories = Сопутствующие товары
hist-f-store = Название магазина
hist-f-store-name = Название магазина
hist-f-country-code = Страна
hist-f-currency = Валюта
hist-f-timezone = Часовой пояс
hist-f-lang = Язык
hist-f-tiyn = Тиыны в ценах
hist-f-price-decimals = Знаков в ценах
hist-f-percent-decimals = Знаков в процентах
hist-f-revalue-step = Округление цены
hist-f-footer = Текст внизу чека
hist-f-text-size = Размер текста
hist-f-logo-file-id = Логотип
hist-f-return-copy = Вторая копия при возврате
hist-f-label-kind = Вид этикетки
hist-f-after-receipt = После проведения приёмки
hist-f-label-price = Цена на этикетке
hist-f-label-shop = Название магазина на этикетке
hist-f-place-kind = Вид метки места
hist-f-place-desc = Описание на метке
hist-f-place-barcode = Штрихкод на метке
hist-f-logo = Логотип в документах
hist-f-signatures = Строки подписей
hist-f-margins = Поля листа
hist-f-a4-forms = Форма документа
hist-f-label-fields = Поля этикетки
hist-f-stop-sales = Продажи остановлены
hist-f-share-by = Общие продажи
hist-f-autolock-min = Блокировать через, минут
hist-f-phone-lock-min = Блокировать на телефоне при сворачивании, минут
hist-v-phone-lock-min-0 = сразу
hist-v-phone-lock-min--1 = не блокировать
hist-f-lock-after-shift = Блокировать после закрытия смены
hist-f-pin-attempts = Неверных PIN-кодов до паузы
hist-f-pin-pause-min = Пауза, минут
hist-f-confirm = Подтверждения
hist-f-animation = Анимация запуска
hist-f-font = Шрифт названия
hist-f-legal-form = Форма собственности
hist-f-legal-name = Наименование
hist-f-vat-payer = Плательщик НДС
hist-f-vat-rate-bp = Ставка НДС
hist-f-bank-name = Банк
hist-f-iban = Счёт
hist-f-bic = БИК
hist-f-hours = Часы работы
hist-f-rules-text = Правила
hist-f-rules-version = Версия правил
hist-f-retention-months = Срок хранения, месяцев
hist-f-signup-message = Текст приглашения
hist-f-signup-sizes = Размеры в анкете
hist-f-limit-per-user-day = Вопросов сотрудника в день
hist-f-on-limit = Когда предел исчерпан
hist-f-notify-at-pct = Предупредить при, %
hist-f-drafts-enabled = Готовить черновики
hist-f-data-enabled = Отвечать о данных магазина
hist-f-answer-lang = Язык ответов
hist-f-dialog-retention-days = Хранить диалоги, дней
hist-f-digest-time = Время сводок
hist-f-digest-weekday = День недельной сводки
hist-f-own-levels = Мои уведомления
hist-f-own-sound = Звук
hist-f-own-differ = Свои настройки устройства
hist-f-own-quiet = Тихие часы
hist-f-own-telegram = Уведомления в Telegram
hist-f-freq = Когда
hist-f-threshold = Порог
hist-f-everyone = Всем
hist-f-roles = Роли
hist-f-users = Сотрудники
hist-f-home-blocks = Блоки «Главной»
hist-f-notify = Уведомления роли
hist-f-confirm-personal = Подтверждать на личном устройстве
hist-f-title = Название
hist-f-section = Раздел
hist-f-video-url = Видео
hist-f-body = Текст
hist-f-status = Статус
hist-v-method-cash = Из кассы
hist-v-method-own = Наличные не из кассы
hist-v-method-bank = Банковский счёт
hist-v-text-size-s = Мелкий
hist-v-text-size-m = Обычный
hist-v-text-size-l = Крупный
hist-v-after-receipt-ask = Спрашивать
hist-v-after-receipt-print = Печатать сразу
hist-v-after-receipt-skip = Не печатать
hist-v-label-price-sale = С учётом акции
hist-v-label-price-normal = Обычная
hist-v-margins-normal = Обычные, 20 мм
hist-v-margins-narrow = Узкие, 10 мм
hist-v-margins-binding = Для подшивки, слева 30 мм
hist-v-legal-form-kz-ip = ИП
hist-v-legal-form-kz-too = ТОО
hist-v-label-kind-classic = Классика
hist-v-label-kind-bigprice = Крупная цена
hist-v-label-kind-box = На коробку
hist-v-label-kind-promo = Акция
hist-v-label-kind-showcase = Образец на витрину
hist-v-label-kind-shop = С названием магазина
hist-v-label-kind-compact = Компактная
hist-v-label-kind-mini = Мини
hist-v-channel-phone = Заказ по телефону
hist-v-channel-whatsapp = Заказ из WhatsApp
hist-v-channel-instagram = Заказ из Instagram
hist-v-channel-kaspi = Заказ из Kaspi
hist-v-channel-other = Заказ из другого канала
hist-v-delivery-kind-pickup = Самовывоз
hist-v-delivery-kind-courier = Курьер
hist-v-delivery-kind-post = Почта
hist-v-freq-lead = За 3 дня и в сам день
hist-v-freq-now = Сразу
hist-v-freq-day = Раз в день
hist-v-freq-week = Раз в неделю
hist-v-animation-stroke = Росчерк
hist-v-animation-firework = Фейерверк
hist-v-animation-lace = Кружево
hist-v-animation-ribbon = Шёлковая лента
hist-v-animation-flight = Полёт сквозь буквы
hist-v-animation-flower = Цветок
hist-v-animation-neon = Неоновая вывеска
hist-v-animation-curtain = Цветные шторы
hist-v-animation-box = Коробка
hist-v-animation-pulse = Пульсация
hist-v-animation-medal = Медаль
hist-v-on-limit-block = Ограничить до следующего дня
hist-v-on-limit-ask-owner = Отправить уведомление
hist-v-answer-lang-app = Как в программе
hist-v-answer-lang-ru = Русский
hist-v-answer-lang-kk = Қазақша
hist-v-percent-base-own = Личные продажи
hist-v-percent-base-store = Продажи магазина
hist-v-scope-all = Все товары
hist-v-scope-items = Выбранные товары
hist-v-weekday-1 = Понедельник
hist-v-weekday-2 = Вторник
hist-v-weekday-3 = Среда
hist-v-weekday-4 = Четверг
hist-v-weekday-5 = Пятница
hist-v-weekday-6 = Суббота
hist-v-weekday-7 = Воскресенье
ask-sign-in-again = Чтобы ответить на запрос, заблокируйте программу и войдите снова: при входе не было связи с сервером
ask-pin-free = Пока включена «Проверка без PIN-кодов», на запрос отвечают с телефона
