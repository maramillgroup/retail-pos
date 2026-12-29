# Сервер мен ДК бағдарламасының мәтіндері (ADR-0048). Аударма — нобай, терминдер — docs/strings/terms.md.


## app_window.rs

app-help-support = Қолдау қызметіне жазу — «Анықтама › Қолдау қызметіне жазу»
app-name = Дүкен есебі
menu-about = «Дүкен есебі» бағдарламасы туралы
menu-hide = «Дүкен есебін» жасыру
menu-hide-others = Қалғандарын жасыру
menu-show-all = Барлығын көрсету
menu-quit = «Дүкен есебін» аяқтау
menu-edit = Түзету
menu-undo = Болдырмау
menu-redo = Қайталау
menu-cut = Қиып алу
menu-copy = Көшіру
menu-paste = Қою
menu-select-all = Барлығын таңдау
menu-view = Көрініс
menu-fullscreen = Толық экран
menu-window = Терезе
menu-minimize = Жию
menu-zoom = Масштабты өзгерту
menu-close-window = Терезені жабу
menu-help = Анықтама
menu-version = { $version } нұсқасы
menu-send-journal = Журналды қолдау қызметіне жіберу
menu-write-support = Қолдау қызметіне жазу

## journal.rs

support-bad-number = қолдау қызметінің нөмірі қате
share-bad-phone = телефон нөмірі қате
os-notify-no-bundle = бағдарлама macOS пакетінсіз іске қосылған
os-notify-no-answer = жүйе хабарландыруларға рұқсат бермеді
os-notify-timeout = жүйе 10 секунд ішінде жауап бермеді
share-receipt-too-long = чек мәтіні тым ұзын

## local_server.rs

pc-server-start-failed = ДК сервері іске қосылмады: { $e }
pc-server-no-output = ДК серверінен жауап жоқ
pc-server-stopped = ДК сервері іске қосылу кезінде тоқтады (код { $code }): { $text }
pc-server-timeout = ДК сервері 2 минут ішінде жауап бермеді

## printing.rs

print-no-answer = Басып шығару жауап бермеді — қайталап көріңіз
print-printer-not-found = «{ $name }» принтері табылмады — басқасын таңдаңыз
print-window-not-found = Бағдарлама терезесі табылмады
print-printer-unavailable = Принтер қолжетімсіз — қосулы әрі жалғанғанын тексеріңіз
print-job-rejected = Принтер тапсырманы қабылдамады
print-failed = Басып шығару мүмкін болмады: { $e }
pdf-not-saved = PDF сақталмады — қайталап көріңіз
pdf-not-saved-because = PDF сақталмады: { $e }
pdf-unsupported = Бұл жүйеде PDF сақтау мүмкін емес

## secret.rs

secret-no-store = ОЖ қоймасы жоқ

## share.rs

share-unsupported = «Бөлісу» Mac және Windows бағдарламасында бар

## contracts/api.rs

receipt-thanks = Сатып алғаныңызға рақмет!

## contracts/menu.rs

section-pos = Касса
section-home = Басты бет
section-sales = Сату
section-stock = Қойма
section-money = Қаржы
section-analytics = Аналитика
section-staff = Персонал
section-assistant = Көмекші
section-settings = Баптаулар

## contracts/notify

event-pos-shift-diff-name = Ауысымды жабудағы айырмашылық
event-pos-shift-open-name = Жабылмаған ауысым
event-pos-return-twice-name = Бір тауарды қайта қайтару
event-pos-return-name = Ірі қайтару
event-pos-manual-discount-name = Қолмен берілген ірі жеңілдік
event-pos-below-cost-name = Сатып алу бағасынан төмен сату
event-pos-cash-name = Қолма-қол ақша салу және алу
event-promos-new-name = Жаңа акция
event-pos-shift-moved-name = Ауысымды басқа құрылғыға көшіру
event-pos-shift-late-name = Ауысым жабылғаннан кейінгі чектер
event-pos-shift-start-name = Ауысымды ашу
event-pos-shift-total-name = Жабылған ауысым қорытындысы
event-my-sale-name = Сату
event-my-return-name = Қайтару
event-orders-short-name = Тапсырысқа тауар жетіспеуі
event-orders-waiting-name = Берілмеген тапсырыс
event-orders-new-name = Жаңа тапсырыс
event-orders-cancel-name = Тапсырыстың күшін жою
event-my-order-name = Тапсырысты рәсімдеу
event-stock-negative-name = Теріс қалдық
event-stock-price-conflict-name = Екі компьютердегі әртүрлі баға
event-stock-writeoff-name = Ірі есептен шығару
event-stock-shortage-name = Түгендеудегі кем шығу
event-stock-price-name = Тауар бағасының өзгеруі
event-stock-low-name = Өлшемнің аз қалдығы
event-my-receipt-name = Қабылдау
event-my-writeoff-name = Есептен шығару
event-my-revalue-name = Қайта бағалау
event-my-inventory-name = Түгендеу
event-staff-wrong-pin-name = Қате PIN-код
event-money-expense-due-name = Ай сайынғы шығыс мерзімі
event-staff-rights-name = Қолжетімділік құқықтарының өзгеруі
event-staff-birthday-name = Қызметкердің туған күні
event-my-expense-name = Шығыс
event-my-salary-name = Жалақы төлеу
event-system-offline-name = Сервермен байланыс жоқ
event-system-backup-failed-name = Сақтық көшірме жасалмады
event-system-sync-held-name = Деректерді сервер қабылдамады
event-system-pc-server-name = Байланыссыз жұмыс қолжетімсіз
event-system-printer-name = Принтер қолжетімсіз
event-assistant-budget-name = Көмекші шығысының шегі
event-system-update-name = Бағдарламаның жаңа нұсқасы
event-auth-ask-name = Рұқсат сұрау
event-system-device-name = Құрылғыны қосу
event-assistant-asks-limit-name = Көмекшіге сұрақтар шегі
event-assistant-ticket-reply-name = Қолдау қызметінің жауабы
event-system-export-ready-name = Жүктеп шығару дайын

## contracts/permissions.rs

perm-home-view = Басты бетті ашу
perm-home-profit = пайда мен маржаны көру
perm-pos-sell = сату
perm-pos-shift-open-close = ауысымды ашу және жабу, Z-есеп
perm-pos-shift-staff-end = басқа қызметкерді ауысымнан шығару
perm-pos-return = қайтаруды рәсімдеу
perm-pos-cash-in-out = қолма-қол ақшаны кіргізу
perm-pos-cash-out = қолма-қол ақшаны алу
perm-pos-discount-manual = қолмен жеңілдік
perm-pos-sell-no-stock = қалдықсыз сату
perm-pos-line-remove = тауарды чектен өшіру
perm-pos-discount-birthday = туған күн жеңілдігі
perm-pos-customer-find = сатып алушыны телефоны бойынша тауып, чекке байланыстыру
perm-sales-receipts-view = чектер тізімі мен карточкасы
perm-sales-promos-manage = акцияларды құру және өзгерту
perm-sales-customers-view = сатып алушылар тізімі мен карточкасы
perm-sales-customers-edit = сатып алушының атын, өлшемдерін және ескертпесін өзгерту
perm-sales-customers-delete = сатып алушының өтініші бойынша деректерін жою
perm-sales-customers-edit-birthdate = сатып алушының телефоны мен туған күнін өзгерту
perm-sales-orders-manage = онлайн тапсырыстар: құру, жинау, беру
perm-stock-products-view = тауарлар мен қалдықтар
perm-stock-products-view-cost = сатып алу бағасы мен өзіндік құнын көру
perm-stock-products-edit = тауар карточкасын оның қабылдауында өзгерту
perm-stock-receipt-draft = қабылдау нобайын құру және түзету
perm-stock-receipt-post = қабылдауды өткізу
perm-stock-writeoff-draft = есептен шығару нобайы
perm-stock-writeoff-post = есептен шығаруды өткізу
perm-stock-inventory-count = түгендеуді орындау: тауарды санау
perm-stock-inventory-post = түгендеуді бастау және өткізу, «Тексеруде» жолдарын шешу
perm-stock-revalue-draft = қайта бағалау нобайын құру және түзету
perm-stock-revalue-post = қайта бағалауды өткізу
perm-stock-unpost = кез келген құжаттың өткізілуін болдырмау
perm-stock-places-manage = сақтау орындарын өзгерту
perm-stock-suppliers-manage = жеткізушілерді өзгерту
perm-stock-labels-print = заттаңба басып шығару
perm-money-cash-view = касса ауысымдары және Z-есептер
perm-money-expenses-manage = шығыстарды енгізу және түзету
perm-money-profit-view = пайда мен шығын
perm-money-month-close = айды жабу және ашу
perm-analytics-view = есептер
perm-analytics-view-cost = өзіндік құны мен маржасы бар есептер
perm-staff-view = қызметкерлер тізімі
perm-staff-edit = қызметкерлерді, төлем схемаларын қосу және өзгерту
perm-staff-badges = бейдж басып шығару, PIN-кодты қалпына келтіру
perm-staff-access-close = қызметкердің кіруін жабу
perm-staff-personal-view = қызметкерлердің жеке деректерін көру: туған күні және ЖСН
perm-staff-timesheet-view = табель мен жалақыны көру
perm-staff-payroll-pay = жалақы төлеу, табельді түзету, оның айын жабу
perm-ai-chat = чатты пайдалану, нобайларды тапсыру
perm-ai-dialogs-all = қызметкерлердің диалогтарын көру
perm-ai-kb-edit = білім базасының мақалаларын қосу және өзгерту
perm-ai-tickets-all = қызметкерлердің өтініштерін көру
perm-settings-company = Компания, Басып шығару, Сатып алушылар, Байланыс және көшірмелер
perm-settings-roles = Рөлдер мен құқықтар
perm-settings-security = Құпиялылық және қауіпсіздік
perm-settings-devices = Құрылғылар: жеке және ортақ
perm-settings-notify = Хабарлама баптаулары
perm-settings-assistant = Көмекші
perm-settings-backup-restore = көшірмені жүктеп алу және қалпына келтіру, барлық деректі шығарып алу
perm-settings-modules = дүкен модульдерін қосу және өшіру
section-personal = Жеке
perm-self-pin-change = өз PIN-кодын ауыстыру
perm-self-look = Сыртқы көрініс (жеке баптаулар)

## domain/barcode.rs

barcode-charset = Штрихкод — латын әріптері, цифрлар және «-», бос орынсыз
barcode-own-ean = «2»-ден басталатын код — 13 цифрлы өз EAN-13 коды
barcode-check-digit = Штрихкодта қате: бақылау цифры сәйкес емес — қайта сканерлеңіз
barcode-length = Штрихкод — 4-тен 32 таңбаға дейін

## domain/money.rs

domain-currency-unknown = белгісіз валюта коды: { $code }
domain-currency-mismatch = әртүрлі валюта: { $a } және { $b }
domain-money-overflow = сома шектен асып кетті
domain-division-by-zero = нөлге бөлу

## domain/pos.rs

domain-receipt-empty = чекте тауар жоқ
domain-qty-above-zero = саны нөлден көп болуы керек
domain-price-negative = баға нөлден төмен бола алмайды
domain-discount-range = жеңілдік нөлден төмен немесе жол сомасынан көп бола алмайды
domain-payments-mismatch = төлемдер сомасы чек қорытындысына тең емес
domain-received-less = қолма-қол төленетін сомадан аз алынды
domain-payment-above-zero = төлем сомасы нөлден көп болуы керек

## domain/pricing.rs

domain-discount-percent = жеңілдік пайызы 0-ден 100-ге дейін болуы керек
domain-discount-above-line = жеңілдік жол сомасынан көп
domain-qty-must-be-positive = саны нөлден көп болуы керек
domain-price-change-range = бағаны ең көбі 100 %-ға төмендетуге және ең көбі 1000 %-ға көтеруге болады

## domain/sizes.rs

sizes-none = Өлшем жоқ
sizes-bad-size = «{ $s }» өлшемі түсініксіз
sizes-bad-qty = «{ $s }» ішіндегі сан түсініксіз
sizes-qty-range = «{ $s }»: саны 1-ден 999-ға дейін

## domain/stock.rs

domain-cost-negative = сатып алу бағасы теріс бола алмайды
domain-stock-short = қалдық жеткіліксіз: бары { $available }, керегі { $requested }
domain-batch-not-found = партия табылмады
domain-batch-spent = қабылдау партиясы жұмсалып қойған — өткізуді болдырмау мүмкін емес
domain-no-batches = өзіндік құнын бағалау үшін партия жоқ
domain-issue-not-found = бұл құжат бойынша шығару табылмады
domain-return-too-many = сатылғаннан көп қайтарылып жатыр: сатылғаны { $sold }, қайтарылғаны { $returned }, қайтару { $requested }
domain-delivery-no-lines = жеткізу құнын бөлетін жол жоқ

## auth/pin.rs

pin-four-digits = PIN-код — дәл 4 цифр
pin-too-simple = PIN-код тым қарапайым: бірдей немесе қатар келетін цифрларды қолданбаңыз

## auth/routes/mod.rs

device-unlink-owner-only = Компьютерді тек иесі өз PIN-кодымен ажырата алады
pin-free-owner-only = PIN-кодсыз тексеруді тек иесі өз PIN-кодымен қоса алады

## auth/confirm.rs

confirm-own-pin = Өз PIN-кодыңызбен растаңыз
confirm-badge-foreign = Бейдж табылмады немесе басқа қызметкерге тиесілі
confirm-no-right = Бұл қызметкердің әрекетті растауға құқығы жоқ
confirm-denied = Бұл әрекет сізге тыйым салынған
confirm-employee-not-found = Қызметкер табылмады
confirm-pin-temporary = PIN-код уақытша. Өз атыңызбен кіріп, жаңасын орнатыңыз
badge-invalid = Бейдж табылмады немесе жарамсыз

## auth/login.rs

login-too-many = Әрекет тым көп. Бір минуттан кейін қайталаңыз
login-too-many-wrong = Қате әрекет тым көп. { $minutes } мин кейін қайталаңыз
login-wrong-password = E-mail немесе құпиясөз қате
pin-free-on = Осы компьютерде «PIN-кодсыз тексеру» қосылды
pin-free-off = Осы компьютерде «PIN-кодсыз тексеру» өшірілді
login-paused = Кіру { $minutes } минутқа тоқтатылды: PIN-код қатарынан { $count } рет қате енгізілді
pin-same-as-current = Жаңа PIN-код ағымдағымен бірдей
pin-changed-own = Өз PIN-кодын ауыстыру

## auth/face.rs

face-login = Face ID арқылы кіру
face-login-failed = Face ID арқылы кіру орындалмады. PIN-кодты енгізіңіз
face-confirm-failed = Face ID арқылы растау қабылданбады. Қайталаңыз немесе PIN-кодты енгізіңіз
face-on = Телефонда Face ID арқылы кіру қосылды
face-off = Телефонда Face ID арқылы кіру өшірілді

## auth/roles.rs

role-name-length = Рөл атауы — 1-ден 40 таңбаға дейін
role-exists = «{ $name }» рөлі бұрыннан бар
role-owner-names = владелец, иесі, дүкен иесі
role-name-of-owner = «{ $name }» — дүкен иесі рөлінің атауы. Басқасын таңдаңыз
confirm-own-pin-or-badge = Өз PIN-кодыңызбен немесе бейджіңізбен растаңыз
role-unknown-permission = Белгісіз құқық «{ $code }»
role-unknown-block = Басты беттің белгісіз блогы «{ $b }»
role-owner-all = Иесінде барлық құқық бар — оларды алып тастауға болмайды
role-owner-name = «Иесі» рөлінің атауын тек иесі өзгерте алады
role-own-roles-right = Өз рөліңізден «Рөлдер мен құқықтар» құқығын алып тастауға болмайды — әйтпесе рөлдерді өзгертетін ешкім қалмайды
role-right-needs = «{ $right }» құқығы тек «{ $needs }» құқығымен бірге жұмыс істейді. Екеуін де белгілеңіз
role-right-needs-all = «{ $right }» құқығы үшін «{ $needs }» құқығының аясы «барлығы» болуы керек
role-notify-beyond = Өзіңіз өзгертпейтін рөлдердің хабарландыруларын беруге болмайды
role-notify-empty = Хабарландыруларын өзгертуге болатын кемінде бір рөлді таңдаңыз
role-right-beyond = «{ $right }» құқығын беруге болмайды: ол сізде жоқ
role-right-beyond-all = «{ $right }» құқығын барлық қызметкер бойынша беруге болмайды: сізде ол тек өз жазбаларыңызға берілген
role-wider = «{ $name }» рөлі сіздікінен кең: онда «{ $right }» құқығы бар. Оны тек сол құқығы бар қызметкер тағайындайды немесе одан құқық көшіреді
role-builtin-delete = Кіріктірілген рөл жойылмайды — оның атын өзгертуге болады
role-in-use = Рөл тағайындалған: { $users }. Алдымен «Персонал» бөлімінде олардың рөлін ауыстырыңыз

## auth/staff.rs

staff-name-length = Аты — 1-ден 60 таңбаға дейін
staff-email-with-password = E-mail мен құпиясөз бірге беріледі
staff-email-owner-only = E-mail және құпиясөзбен кіру — тек иесінде
staff-password-length = Иесінің құпиясөзі — кемінде 10 таңба
staff-phone-taken = Мұндай телефоны бар қызметкер бұрыннан бар. Оның рұқсаты жабық болса, карточкасынан ашыңыз
staff-last-name-length = Тегі — 60 таңбаға дейін
staff-position-length = Лауазымы — 60 таңбаға дейін
staff-note-length = Түсініктеме — 500 таңбаға дейін
staff-date-format = Күні — КК.АА.ЖЖЖЖ пішімінде
staff-birth-future = Туған күні болашақта бола алмайды
staff-role-choose = Рөлді таңдаңыз
staff-owner-by-owner = Иесінің карточкасын және «Иесі» рөлін тек иесі өзгертеді
staff-owner-one = Дүкеннің иесі біреу. Басқа рөлді таңдаңыз
staff-owner-fixed = Дүкенді тіркеген иесінің рөлі мен рұқсаты өзгертілмейді
staff-own-role = Өз рөліңізді өзгертуге болмайды
staff-own-discount = Өз жеңілдігін тек иесі өзгертеді
staff-discount-range = Жеңілдік — 0,01-ден 100 %-ға дейін
staff-return-range = Қайтару шегі нөлден көп және 100 000 000 дейін
staff-right-unknown = Мұндай әрекет немесе мән жоқ
staff-right-owner = Иесіне барлық әрекет рұқсат етілген
staff-right-self = Өз әрекеттерін тек иесі өзгертеді
staff-right-beyond = Өзіңізге рұқсат етілгеннен артық рұқсат беруге болмайды
staff-owner-secret = Иесінің PIN-коды мен бейджін тек иесінің өзі өзгертеді
staff-access-by-owner = Рұқсатты тек иесі жабады және ашады
staff-own-access = Өз рұқсатыңызды жабуға болмайды
staff-close-reason = Себебін таңдаңыз
staff-closed = Қызметкердің рұқсаты жабық. Алдымен рұқсатты ашыңыз
staff-already-closed = Қызметкердің рұқсаты бұрыннан жабық
staff-already-open = Қызметкердің рұқсаты бұрыннан ашық
staff-badges-empty = Бейдж басып шығару үшін қызметкерлерді таңдаңыз
staff-field-phone = Телефон
staff-field-whatsapp = WhatsApp

## catalog/locations.rs

zone-name = Аймақ атауы
zone-exists = { $l } аймағы бұрыннан бар
zone-letter = Аймақ әрпі — бір латын әрпі A–Z
zone-letters-taken = Аймақ әріптерінің бәрі бос емес
rack-number-range = Стеллаж нөмірі — 1-ден 999-ға дейін
shelf-count-range = Сөре саны — 0-ден 99-ға дейін
location-note-length = Орын сипаттамасы — 60 таңбаға дейін
location-exists = { $code } орны бұрыннан бар
shelf-range = Сөре — 1-ден 99-ға дейін немесе бос
location-unused-edit = Орын пайдаланылмайды — оны өзгертуге болмайды
location-has-goods = Орында тауар жатыр — алдымен көшіріңіз
location-already-unused = Орын енді пайдаланылмайды

## catalog/mod.rs

text-length-range = { $what } — 1-ден { $max } таңбаға дейін
phone-format = { $what }: +7 701 123 45 67 пішіміндегі нөмір

## catalog/products.rs

gender-values = Жынысы: әйелдерге, ерлерге, унисекс немесе балаларға
season-values = Маусым: қыс, күз-көктем, жаз немесе барлық маусым
type-length = Түрі — 60 таңбаға дейін
field-name = Атауы
field-article = Артикул
sale-price-negative = Сату бағасы теріс бола алмайды
description-length = Сипаттама — 4000 таңбаға дейін
sizes-required = Кемінде бір өлшем қосыңыз
photo-max = Фото — ең көбі 4
photo-not-found = Фото табылмады — қайта жүктеңіз
category-not-found = Санат табылмады
article-exists = «{ $article }» артикулды тауар бұрыннан бар
factory-article-length = Зауыт артикулы — 100 таңбаға дейін
article-length = Артикул — 40 таңбаға дейін
factory-article-exists = Мұндай зауыт артикулы бар тауар бар: арт. { $article }, «{ $name }». Санын соған қосыңыз немесе жаңа карточка жасаңыз
barcode-taken = { $code } штрихкоды басқа тауарға байланған
nkt-format = ҰТК коды: NTIN — 13–14 цифр, GTIN — 8, 13 немесе 14 цифр
size-repeated = Өлшем қайталанады
category-no-sizes = Бұл санаттағы тауарда өлшем жоқ — өлшемсіз бір нұсқа
size-required-each = Әр жолда өлшемді көрсетіңіз
size-not-in-scale = Өлшем санаттың өлшем торынан емес
barcode-pool-empty = ішкі штрихкодтар таусылды
audit-size-place = { $size } өлшемінің орны: { $was } → { $now }
none = жоқ
products-choose-range = 1-ден 1000-ға дейін тауар таңдаңыз
audit-all-sizes-place = Барлық өлшемнің орны: { $place }
draft-product-removed-empty = Нобай тауар қабылдаудан алынды — жол қалмады
draft-product-deleted = Нобай тауар қабылдау нобайымен бірге жойылды
draft-product-replaced = Нобай тауар түзетілген карточкамен ауыстырылды
location-unused-choose = Орын пайдаланылмайды — басқасын таңдаңыз
location-not-found = Орын табылмады
audit-field-name = атауы
audit-field-article = артикул
audit-field-factory-article = зауыт артикулы
audit-field-category = санаты
audit-field-type = түрі
audit-field-gender = жынысы
audit-field-season = маусымы
audit-field-color = түсі
audit-field-material = материалы
audit-field-brand = бренд
audit-field-country = елі
audit-field-attributes = сипаттары
audit-field-description = сипаттамасы
audit-field-place = орны
photo = фото
product-in-draft-receipt = Тауар әлі қабылдау нобайында — ол қабылдауда өзгертіледі
product-changed-elsewhere = Тауар басқа құрылғыда өзгертілген — карточканы жаңартыңыз
unit-unknown = Мұндай өлшем бірлігі жоқ
product-size-not-found = Бұл тауарда өлшем табылмады
product-size-exists = Тауарда мұндай өлшем бұрыннан бар
draft-size-removed = Нобай қосқан өлшем нобаймен бірге алынды

## catalog/suppliers.rs

supplier-delay-negative = Төлемді кейінге қалдыру — кемінде 0 күн
supplier-delivery-length = Жеткізу шарттары — 500 таңбаға дейін
supplier-name = Жеткізуші атауы
phone = Телефон
supplier-bin-suffix = , БСН { $t }
supplier-similar = Ұқсас жеткізуші бұрыннан бар: «{ $name }»{ $bin }. Соны таңдаңыз немесе басқа жеткізуші болса — «Бәрібір құру»
supplier-in-use = Жеткізуші қабылдауларда немесе тауарларда бар — жоюға болмайды

## core/company.rs

store-name-length = Дүкен атауы — 1-ден 120 таңбаға дейін
timezone-choose = Уақыт белдеуін тізімнен таңдаңыз
address-length = Мекенжай — 200 таңбаға дейін
default-gender-values = Жаңа тауарлардың жынысы: әйелдерге, ерлерге немесе толтырмау
settings-store-region = Дүкен және өңір

## core/country.rs

bin-length = БСН немесе ЖСН — 12 цифр
bin-zeros = БСН тек нөлдерден тұрмайды — құжаттардан тексеріңіз
bin-check-digit = БСН қате: бақылау цифры сәйкес емес — құжаттардан тексеріңіз
country-kz = Қазақстан
currency-kzt = теңге
currency-kzt-minor = тиын

## core/devices.rs

device-name-length = Құрылғы атауы — 1-ден 60 таңбаға дейін
device-platform-unknown = Құрылғының платформасы белгісіз
device-series-exhausted = Дүкен кассаларына арналған чек сериялары таусылды
device-unlinked = Компьютер дүкеннен ажыратылды
device-personal = Бұл — басқа қызметкердің жеке құрылғысы. Оған тек сол кіре алады
device-owner-shift = Бұл құрылғыда ауысым ашық. Алдымен оны жабыңыз, содан кейін құрылғы кімдікі екенін өзгертіңіз
device-made-personal = Құрылғы жеке болды
device-made-shared = Құрылғы ортақ болды
face-shared-device = Face ID мен саусақ ізі тек жеке құрылғыда қосылады. Оны дүкен иесі «Баптауларда» белгілейді
push-shared-device = Құлыпталған экрандағы хабарламалар тек жеке құрылғыға келеді

## core/files.rs

photo-format = Фотоны JPEG, PNG немесе WebP пішімінде жүктеңіз
photo-size = Фото — 2 МБ дейін

## core/prefs.rs

pref-key-length = Баптау кілті — 1-ден { $max } таңбаға дейін
pref-too-big = Баптау тым үлкен

## core/settings.rs

percent-decimals = Пайыздағы үтірден кейінгі таңба — 0, 1 немесе 2
price-decimals = Бағадағы үтірден кейінгі таңба — 0, 1 немесе 2
price-rounding = Бағаны дөңгелектеу — 1, 10 немесе 100 ₸ дейін
receipt-footer-length = Чектің төменгі мәтіні — 200 таңбаға дейін
receipt-text-size = Мәтін өлшемі — ұсақ, қалыпты немесе ірі
print-settings-unknown = Басып шығару баптауларында белгісіз мән
date-time-format = %d.%m, %H:%M

## core/support.rs

journal-too-big = Журнал 512 КБ-тан үлкен

## notify/services.rs

shift-shortage = Кем шықты
shift-surplus = Артық шықты
notify-shift-diff = { $kind } { $sum }, № { $number } ауысым
notify-closed-by = Жапқан: { $n }
notify-reason = себебі: «{ $w }»
date-iso-format = { $what }: күні ЖЖЖЖ-АА-КК
period-from = Кезең, басталуы
period-to = Кезең, аяқталуы
notify-return = № { $no }‑В қайтару, сомасы { $sum }
notify-return-reason = себебі: «{ $r }»
notify-manual-discount = № { $no } чекте қолмен жеңілдік { $sum }
notify-receipt-sum = чек сомасы { $sum }
notify-negative = Қалдық минуста: { $what }
notify-after-sale = № { $no } чек бойынша сатудан кейін { $qty }
notify-low = Өлшем таусылып жатыр: { $what }
notify-low-product = Тауар таусылып жатыр: { $what }
notify-left = қалдық: { $qty }
notify-wrong-pin = Қатарынан { $count } қате PIN-код: { $first }
notify-login-paused = PIN-кодпен кіру тоқтатылды
notify-not-from-pc = Бұл оқиғаны компьютердегі бағдарлама жібермейді
notify-empty = Бос хабарлама
notify-shift-opened = ашылған уақыты { $time }
notify-offline-hours = Байланыс { $hours } сағаттан ұзақ жоқ
notify-offline-minutes = Байланыс { $minutes } минуттан ұзақ жоқ
notify-offline-text = Сатулар компьютерде сақталып жатыр, байланыс қалпына келгенде серверге жіберіледі
notify-backup-failed = Компьютердегі базаның сақтық көшірмесі жасалмады
notify-backup-text = Компьютер дискісіндегі бос орынды тексеріңіз
notify-update = Бағдарламаның жаңа нұсқасы шықты: { $version }
notify-update-text = Компьютердегі бағдарламаның жоғарғы жолындағы жүктеу белгішесін басыңыз
notify-sync-held = Деректердің бір бөлігін сервер қабылдамады
notify-sync-held-text = Жазбалар «{ $name }» компьютерінде сақталды, бағдарлама оларды қайта жібереді. Қайталанса — журналды қолдау қызметіне жіберіңіз

## notify/settings.rs

quiet-hours-format = Тыныш сағаттар: уақыты 00:00-ден 23:59-ға дейін
event-unknown = Мұндай оқиға жоқ: { $code }
event-bad-threshold = { $event }: шегі қате

## notify/telegram.rs

telegram-not-configured = Серверде Telegram бапталмаған
push-not-configured = Бұл серверде құлыпталған экранға хабарлама бапталмаған
push-bad-subscription = Телефон хабарлама мекенжайын бермеді. Оларды өшіріп, қайта қосыңыз
telegram-linked = Дайын: дүкен хабарламалары осында келеді ({ $who }). Ажырату — бағдарламада: Баптаулар › Хабарламалар
telegram-code-invalid = Код табылмады немесе ескірген. Бағдарламадан жаңасын алыңыз: Баптаулар › Хабарламалар › Telegram › Қосу
telegram-send-code = Бағдарламадағы байланыстыру кодын жіберіңіз: Баптаулар › Хабарламалар › Telegram › Қосу
telegram-digest = Хабарламалар: { $count }
push-digests = Оқиғалар жиынтығы
push-several = Жаңа хабарламалар
push-more = тағы { $count }

## pos/lists.rs

month-format = Ай — ЖЖЖЖ-АА

## pos/mod.rs

receipt-empty = Чекте тауар жоқ
qty-above-zero = Саны нөлден көп болуы керек
price-below-zero = Баға нөлден төмен бола алмайды
discount-line-range = Жеңілдік — 0-ден жол сомасына дейін
payments-mismatch = Төлемдер сомасы чек қорытындысына тең емес
received-less = Қолма-қол төленетін сомадан аз алынды
payment-above-zero = Төлем сомасы нөлден көп болуы керек
shift-moved-away = № { $number } ауысым «{ $name }» құрылғысында жалғастырылды. Оны осы жерде жалғастырыңыз немесе жаңасын ашыңыз
shift-close-own-first = Бұл құрылғыда ауысым ашық тұр. Алдымен оны жабыңыз
shift-take-closed = Бұл ауысым жабылған
shift-take-other = Ауысым «{ $name }» құрылғысында жалғастырылған
shift-take-offline = Сервермен байланыс жоқ. Басқа құрылғының ауысымын байланыс пайда болғанда жалғастыруға болады; байланыссыз жаңа ауысым ашыңыз
shift-not-open = Ауысым ашылмаған — ауысымды ашыңыз
shift-overdue = { $day } күнгі № { $number } ауысым жабылмаған. Қолма-қол ақшаны санап, оны жабыңыз, содан кейін бүгінгісін ашыңыз
shift-start-cash = Бастапқы қолма-қол ақша нөлден кем болмауы керек
shift-already-open = Бұл кассада ауысым ашық тұр
seller-on-other-pos = Қызметкер басқа кассада ауысымда
seller-already-on = Қызметкер ауысымда тұр
seller-not-on = Қызметкер ауысымда жоқ
staff-end-not-self = Қызметкер ауысымнан өз PIN-кодымен немесе бейджімен өзі шығады. Басқаны тек осы құқығы бар қызметкер шығара алады
staff-end-last = Ауысымда басқа ешкім жоқ: соңғы қызметкердің жұмысы ауысыммен бірге аяқталады. Қолма-қол ақшаны санап, ауысымды жабыңыз
staff-end-last-elsewhere = «{ $name }» кассасында басқа ешкім жоқ. Алдымен сол құрылғыда ауысымды жабыңыз
receipt-lines-max = Чекте ең көбі { $max } жол болады
product-not-found = Тауар табылмады
discount-percent-range = Жеңілдік — 0-ден 100 %-ға дейін
discount-above-limit = Жеңілдік осы қызметкерге рұқсат етілгеннен көп: { $percent } %-ға дейін
return-above-limit = Қайтару осы қызметкерге рұқсат етілгеннен көп: { $sum } дейін
discount-again = Жеңілдік рұқсат етілгеннен асып кетті: чектегі жұп саны растаған кездегіден аз. Жеңілдікті қайта енгізіңіз
cash-part-range = Қолма-қол — 0-ден чек сомасына дейін
fiscal-no-length = Фискалды чек № — 60 таңбаға дейін
seller-from-shift = Сатушы — тек ауысымдағылардың бірі
seller-choose = Сатушыны таңдаңыз: ауысымда бірнеше қызметкер бар
shared-sale = Ортақ сату
shared-sales-title = Ортақ сатулар
share-by-unknown = Ортақ сатуларды қалай бөлуді таңдаңыз: күнге немесе айға
cashier-not-on-shift = Сату үшін ауысымда тіркеліңіз: «Жұмысты бастау» — бейджбен немесе PIN-кодпен
approval-kind = Растау — жеңілдік немесе қалдықсыз сату үшін
name-with-size = { $name }, өлшем { $size }
stock-missing-confirm = Қоймада жоқ: { $items }. Бәрібір сату керек пе?
payment-method-values = Төлем тәсілі — қолма-қол немесе карта
sale-receipt-not-found = Сату чегі табылмады
check-already-posted = № { $no } чек { $sum } сомаға өткізілген: байланыс үзілді, бірақ төлем өтті. Төлемнен кейінгі өзгерістер оған кірмеді
return-already-posted = № { $no } қайтару { $sum } сомаға өткізілген: байланыс үзілді, бірақ қайтару өтті. Кейінгі өзгерістер оған кірмеді
cash-in-already-posted = { $sum } енгізу өткізілген: байланыс үзілді, бірақ операция өтті. Терезені жауып, кассадағы қолма-қол ақшаны тексеріңіз
cash-out-already-posted = { $sum } алу өткізілген: байланыс үзілді, бірақ операция өтті. Терезені жауып, кассадағы қолма-қол ақшаны тексеріңіз
return-reason-required = Қайтару себебін таңдаңыз
reason-own-words = Себебін өз сөзіңізбен жазыңыз
return-choose-lines = Қайтарылатынын таңдаңыз
return-line-missing = Бұл жол сату чегінде жоқ
return-line-max = «{ $name }», өлшем { $size }: ең көбі { $left } қайтаруға болады
return-no-cash = Кассада { $have }, қолма-қол { $need } қайтару керек. Қолма-қол ақша салып, қайтаруды қайталаңыз
cash-move-kind = Кіргізу немесе алу
sum-above-zero = Сома нөлден көп болуы керек
note-length = Ескертпе — 300 таңбаға дейін
reason-required = Себебін таңдаңыз
reason-other-note = «Басқа» себебі — оны ескертпеде жазыңыз
cash-out-max = Кассада барынан көп алуға болмайды: { $sum }
cash-fix-changed = Санап жатқанда кассадағы қолма-қол ақша өзгерді: бағдарлама бойынша { $sum }. Терезені жауып, қайта санаңыз
cash-fix-same = Саналған сома бағдарламамен сәйкес келеді, түзететін ештеңе жоқ
sums-not-negative = Сомалар нөлден кем болмауы керек
shift-held-receipts = Кейінге қалдырылған чектер: { $count } — оларды жойып, ауысымды жабу керек пе?
shift-tomorrow-cash = Ертеңге қалатын ұсақ ақша саналғаннан көп болмауы керек
shift-diff-reason = Айырмашылық — себебін көрсетіңіз
reason-other-words = «Басқа» себебі — оны өз сөзіңізбен жазыңыз
z-number-length = Z-есеп нөмірі — 40 таңбаға дейін
fiscal-date-format = Чек күні — КК.АА.ЖЖЖЖ
z-sum-negative = Z-есеп сомасы нөлден кем болмауы керек
z-closed-shift-only = Z-есеп жабылған ауысымға жазылады

## stock/repo/documents.rs

mixed = Әртүрлі

## stock/routes/mod.rs

bad-size = Өлшем қате

## stock/drafts.rs

audit-doc-date = құжат күні
audit-supplier = жеткізуші
audit-supplier-doc-no = Жүкқұжат №
audit-supplier-doc-date = жүкқұжат күні
audit-comment = түсініктеме
audit-was = { $line } (бұрын { $was })
audit-new-product = { $name } (жаңа тауар)
receipt-catalog-product-locked = Бұл тауар базада бар: оны қабылдауда ашып, «Өзгерту» түймесін басыңыз
unit-owner-chooses = Өлшем бірлігін тек иесі таңдайды
cost-who-sets = Сатып алу бағасын оны көруге құқығы бар қызметкер көрсетеді
cost-price = Сатып алу бағасы
sale-price = Сату бағасы
cost-above-zero = Сатып алу бағасы нөлден жоғары болуы керек
documents-max = Ең көбі 1000 құжат таңдаңыз
document-posted-locked = Өткізілген құжат өзгертілмейді — алдымен өткізуді болдырмаңыз
document-changed-elsewhere = Құжат басқа құрылғыда өзгертілген. Оны қайта ашыңыз
document-elsewhere = Құжат «{ $name }» құрылғысында басталған. Оны сонда өзгертіңіз немесе «Осында жалғастыру» түймесін басыңыз
take-offline = Сервермен байланыс жоқ. Құжатты байланыс пайда болғанда алуға болады
take-owner-silent = «{ $name }» компьютерінде байланыс жоқ, оның соңғы өзгерістері жетпеген болуы мүмкін. Оны қосып, қайталаңыз
return-other-register = Чек басқа құрылғыда соғылған. Байланыссыз тек осы құрылғының чектері бойынша қайтаруға болады
notify-shift-moved = № { $number } ауысым «{ $name }» құрылғысында жалғастырылды
notify-shift-moved-text = Бұрын «{ $from }» құрылғысында болған, санағандағы қолма-қол ақша: { $diff } · жалғастырушы { $who }
notify-shift-late = Жабылғаннан кейінгі чектер, № { $number } ауысым
notify-shift-late-text = Жабу кезіндегі қолма-қол ақша: { $old }, осы чектермен: { $new }
notify-return-twice = Тауар екі рет қайтарылды: { $name }
notify-return-twice-text = № { $no } чек: сатылғаны { $sold }, қайтарылғаны { $back }
notify-price-conflict = Баға екі құрылғыда өзгертілді: { $name }
notify-price-conflict-text = Соңғысы қолданылады: { $now }. Басқасы: { $other }
notify-after-sync = Қалғаны: { $qty }. Тауар байланыс болмаған кезде екі құрылғыда сатылды
comment = Түсініктеме
supplier-doc-no = Жеткізушінің жүкқұжат №
supplier-doc-date = Жүкқұжат күні
supplier-doc-date-future = Жүкқұжат күні бүгінгіден кеш бола алмайды
document-lines-max = Құжатта ең көбі { $max } жол болады
product-in-other-receipt = «{ $name }» әлі өткізілмеген басқа қабылдауда енгізілген
document-line-duplicate = «{ $name }»{ $size } құжатта бар — жолдағы санын өзгертіңіз
document-price-by-size = «{ $name }» өлшемдерінің сату бағасы әртүрлі — тауарға бір баға болады
line-number = жол нөмірі
line-comment = Жол түсініктемесі
line-qty-above-zero = «{ $name }»{ $size }: саны нөлден көп болуы керек
line-cost-above-zero = «{ $name }»: сатып алу бағасы нөлден жоғары болуы керек
line-writeoff-reason = «{ $name }»: есептен шығару себебін көрсетіңіз
reason-wrong-document = Себеп бұл құжатқа сәйкес емес
defect-photo = ақау фотосы
line-reason-words = «{ $name }»: себебін өз сөзіңізбен жазыңыз
reason = Себебі
line-new-price = «{ $name }»: жаңа бағасын көрсетіңіз
line-new-price-above-zero = «{ $name }»: жаңа баға нөлден жоғары болуы керек
new-price = Жаңа баға
line-photo-max = «{ $name }»: { $what } — ең көбі 4
price-negative = Баға теріс бола алмайды
reduction-below-100 = Төмендету 100 %-дан аз болуы керек
new-price-above-zero = Жаңа баға нөлден жоғары болуы керек
new-price-or-percent = Жаңа бағаны немесе пайызды көрсетіңіз
size-suffix = , өлшем { $s }

## stock/import.rs

import-save-xlsx = Файлды .xlsx пішімінде сақтаңыз
import-not-xlsx = Файл .xlsx немесе .csv пішіміне ұқсамайды — оны .xlsx етіп сақтаңыз
import-no-sheets = Файлда парақ жоқ
import-sheet-unreadable = Файлдың бірінші парағын оқу мүмкін болмады
import-empty = Файл бос — онда жол жоқ
import-headers-only = Файлда тек тақырыптар бар — бірде-бір тауар жоқ
import-too-many = Файлда { $rows } жол — ең көбі { $max } болады. Файлды бөліктерге бөліңіз
audit-import-filled = Қабылдауды{ $no } өткізу кезінде Excel-ден толықтырылды
rows-max = Ең көбі { $max } жол
import-duplicate = { $first }-жолдың көшірмесі — біріктіру керек пе?
import-duplicate-price = Сату бағалары әртүрлі: { $kept } және { $other }. { $line }-жолдағы { $kept } қалады.
import-duplicate-cost = Сатып алу бағалары әртүрлі: { $kept } және { $other }. { $line }-жолдағы { $kept } қалады.
import-article-in-draft = Артикул басқа қабылдаудың нобайында енгізілген
import-factory-exists = Зауыт артикулы арт. { $article } тауарында бар
import-factory-in-draft = Мұндай зауыт артикулы бар тауар басқа қабылдаудың жобасына енгізілген
import-factory-differs = Карточкада басқа зауыт артикулы: { $article }
import-no-name = Атауы жоқ
import-name-length = Атауы — 120 таңбаға дейін
import-no-category = Санаты жоқ
import-category-unknown = Мұндай санат жоқ: «{ $name }»
import-from-catalog = Каталогта — «{ $name }»: тауар каталогтан алынады
import-gender-values = Жынысы «{ $value }» — әйелдерге, ерлерге, унисекс немесе балаларға
import-season-values = Маусымы «{ $value }» — қыс, күз-көктем, жаз немесе барлық маусым
color = Түсі
brand = Бренд
material = Материалы
country = Елі
import-field-length = { $title } — 60 таңбадан ұзын болмауы керек
import-attribute-length = «{ $name }» сипаты — атауы 60 таңбаға, мәні 200 таңбаға дейін
import-no-size = өлшемсіз ×{ $n }
import-category-no-sizes = Бұл санатта өлшем жоқ — санын көрсетіңіз: «3»
import-size-qty-range = { $label } өлшемі: саны 1-ден { $max } дейін
import-size-unknown = «{ $label }» өлшемі «{ $scale_name }» торында жоқ
import-cost-not-number = Сатып алу бағасы «{ $value }» — сан емес
import-cost-above-zero = Сатып алу бағасы нөлден жоғары болуы керек — немесе өрісті бос қалдырыңыз
import-cost-max = Сатып алу бағасы — ең көбі 100 000 000 ₸
import-price-not-number = Сату бағасы «{ $value }» — сан емес
import-no-price = Сату бағасы жоқ
import-price-above-zero = Сату бағасы нөлден жоғары болуы керек
import-price-max = Сату бағасы — ең көбі 100 000 000 ₸
import-price-below-cost = Сату бағасы сатып алу бағасынан төмен
import-barcode-one-size = Штрихкод — тек бір өлшемге: қалғандары өз штрихкодын алады
import-barcode-bad = «{ $code }» штрихкоды: { $error }
import-barcode-taken = { $code } штрихкоды «{ $name }» тауарында бар
import-barcode-repeated = { $code } штрихкоды { $first }-жолда бар
import-nothing-ready = Дайын жол жоқ — қателерді түзетіңіз немесе басқа файл жүктеңіз
import-receipt-too-many = Қабылдауда жол тым көп
import-line-message = { $line }-жол: { $m }

## stock/lookup.rs

audit-header = тақырып: { $list }
audit-added = қосылды: { $list }
audit-removed = алынды: { $list }
audit-qty = саны: { $list }
audit-draft-changed = нобай өзгертілді
labels-by-document = Заттаңбалар қабылдау немесе қайта бағалау бойынша басылады
labels-after-posting = Заттаңбалар өткізілгеннен кейін басылады
labels-max = Бір жолда ең көбі 500 өлшем
label-kind-unknown = Мұндай заттаңба түрі жоқ
label-field-unknown = Заттаңбада мұндай өріс жоқ: { $bad }

## stock/mod.rs

doc-receipt = Қабылдау
doc-writeoff = Есептен шығару
doc-revaluation = Қайта бағалау
text-max = { $what } — { $max } таңбаға дейін
date-unknown = { $what }: мұндай күн жоқ
date-year-range = { $what }: жылы — 2000-нан 2100-ге дейін
doc-date = Құжат күні
doc-date-future = Құжат күні бүгінгіден кеш бола алмайды
money-whole-tenge = { $what } — бүтін теңгемен, тиынсыз
money-one-decimal = { $what } — үтірден кейін ең көбі 1 таңба
value-negative = { $what } теріс бола алмайды
unit-price-max = { $what } — бірлігіне ең көбі 100 000 000 ₸

## stock/posting.rs

document-already-posted = Құжат өткізіліп қойған
document-no-lines = Құжатта жол жоқ
line-revaluation-reason = { $name }қайта бағалау себебін көрсетіңіз
unpost-this-revaluation = осы қайта бағалаудан
unpost-this-receipt = осы қабылдаудан
unpost-price-back = «{ $name }» бағасы қайтады: { $now } → { $old }
price-edited-in-card = бағасы карточкада түзетілген
unpost-price-stays = «{ $name }» бағасы { $what } кейін өзгертілген ({ $by }) — { $price } қалады
unpost-receipt-spent = Осы қабылдаудағы тауар сатылған немесе есептен шығарылған — өткізуді болдырмауға болмайды
document-not-posted = Құжат өткізілмеген
unpost-reason-required = Өткізуді болдырмау себебін көрсетіңіз (500 таңбаға дейін)
qty-too-big = Саны тым көп
writeoff-short = Қалдық жетпейді: { $name } — бары { $available }, есептен шығарылатыны { $requested }

## stock/product_card.rs

category-change-locked = Тауар бойынша қабылдау немесе сату болған — санатты тек өлшем торы бірдей санатқа ауыстыруға болады
unit-owner-only = Өлшем бірлігін тек иесі өзгертеді
size-remove-locked = { $size } өлшемін алып тастауға болмайды: ол бойынша қабылдау немесе сату болған
history-unposted = Өткізуді болдырмау
history-price-changed = Бағаның өзгеруі
audit-sizes-added = қосылған өлшемдер
audit-sizes-removed = алынған өлшемдер
audit-changed = өзгертілді: { $list }
audit-size-removed = { $z } өлшемі алынды: ол бойынша қабылдау пен сату болмаған
audit-size-removed-none = бос өлшем алынды: ол бойынша қабылдау пен сату болмаған
history-product-created = Тауар құру
history-product-changed = Тауарды өзгерту
system-user = Жүйе
doc-inventory = Түгендеу
doc-sale = Сату
doc-return = Қайтару
document = Құжат

## stock/products.rs

days-without-sales = Сатусыз күндер нөлден көп болуы керек
price-from-above-to = «Бастап» бағасы «дейін» бағасынан жоғары

## stock/sales.rs

sale-short = Қоймада жоқ: бары { $available }, сатылатыны { $requested }

## sync/central.rs

sync-rows-max = Пакетте ең көбі { $max } жол болады
sync-table-rejected = { $table } кестесі ДК-ден қабылданбайды
sync-bad-row = Пакет жолы қате

## sync/local.rs

sync-other-store = Осы компьютердің базасы басқа дүкенге байланысып қойған
accounts-offline = Сервермен байланыс жоқ. Қызметкерлерді, рөлдерді, PIN-кодтарды және құрылғы иелерін байланыс пайда болғанда өзгертуге болады
accounts-sign-in-again = Қызметкерлерді, рөлдерді немесе PIN-кодты өзгерту үшін бағдарламаны құлыптап, қайта кіріңіз: кірген кезде сервермен байланыс болмады
accounts-pin-free = «PIN-кодсыз тексеру» қосулы кезде қызметкерлерді, рөлдерді және PIN-кодтарды өзгертуге болмайды. Оны өшіріп, бағдарламаға қайта кіріңіз

## platform/error.rs

error-unauthorized = кіру керек
error-device-unknown = компьютер тіркелмеген
error-forbidden = Құқық жеткіліксіз
error-not-found = табылмады
error-wrong-pin = PIN-код қате
error-locked = Кіру тоқтатылды: PIN-код тым көп рет қате енгізілді. { $minutes } мин кейін қайталаңыз
error-server-old = Дүкен сервері әлі жаңартылмаған. Деректер компьютерде сақталды және сервер жаңартылғаннан кейін жіберіледі.
error-no-number = Компьютер серверден нөмірін әлі алған жоқ, сондықтан операция орындалмады. Интернетке қосылып, бір минут күтіп, қайталап көріңіз.
error-data-restored = Дүкен деректері көшірмеден қалпына келтірілді — бағдарлама оларды қайта жүктеп жатыр, күте тұрыңыз
error-confirm-required = Әрекетті бейджбен немесе PIN-кодпен растаңыз
error-internal = Сервердің ішкі қатесі. Кейінірек қайталаңыз

## Сандар мен сөздер

qty-pairs = { $n } жұп
import-loaded = Excel-ден жүктелді: { $rows } жол
notify-shift-open = № { $number } ауысым { $time } дейін жабылмаған
telegram-more = тағы { $count } — бағдарламада
type-none = Түрі жоқ
output-unknown = Шығару түрі белгісіз

## stock/inventory

inventory-title = Түгендеу № { $n }
inventory-state-changed = Түгендеу басқа құрылғыда өзгертілді — қайта ашыңыз
inventory-whole = Бүкіл қойма
inventory-full-running = № { $n } толық түгендеу жүріп жатыр — алдымен оны өткізіңіз немесе санауды болдырмаңыз
inventory-other-running = № { $n } түгендеу аяқталмаған — толық түгендеуді содан кейін бастауға болады
inventory-offline-here = Байланыс жоқ: басқа кассалар сатып жатқаны белгісіз. Толық түгендеуді байланыс пайда болғанда, ішінара түгендеуді қазір бастауға болады
inventory-registers-offline = Кассамен байланыс жоқ: { $names }. Онда ауысым ашық, сату тоқтатылғанын ол білмейді. Байланысты қалпына келтіріп, қайта бастаңыз
inventory-force-owner = Кассамен байланыссыз бастай алатын тек иесі
inventory-audit-forced = Кассамен байланыссыз басталды: { $names } — иесінің шешімі
inventory-full-elsewhere = Басқа компьютерде № { $n } толық түгендеу жүріп жатыр — алдымен оны өткізіңіз немесе санауды болдырмаңыз
inventory-no-places = Сақтау орындары жоқ — алдымен оларды «Сақтау орындары» бөлімінде қосыңыз
inventory-kind-unknown = Түгендеу түрін таңдаңыз: толық немесе ішінара
inventory-audit-started = Санау басталды
inventory-audit-cancelled = Санау болдырылмады, құжат — нобай
inventory-audit-counted = Санау аяқталды: { $who }
inventory-audit-back = Санауға қайтарылды
inventory-audit-recount = Қайта санауға жіберілді: { $places }
inventory-audit-reviews = «Тексеруде» жолдары расталды: { $n }
inventory-audit-reviews-rejected = «Тексеруде» жолдары қабылданбады: { $n }, қалдық өзгерген жоқ
inventory-badge-first = Алдымен бейджіңізді сканерлеңіз немесе PIN-код енгізіңіз
inventory-place-first = Алдымен орын белгісін сканерлеңіз
inventory-place-busy = { $place } орнын { $name } санап жатыр
inventory-finish-place = Алдымен { $place } орнында «Орын дайын» түймесін басыңыз
inventory-code-unknown = { $code } коды табылмады — қайта сканерлеңіз немесе тауарды атауы бойынша табыңыз
inventory-nothing-undo = Болдырмайтын ештеңе жоқ: бұл орында әлі ештеңе сканерленбеген
inventory-place-open = { $place } орнын { $name } әлі санап жатыр — онда «Орын дайын» түймесін басыңыз немесе орынды босатыңыз
inventory-place-not-busy = Бұл қызметкер бұл орынды енді санап жатқан жоқ — не өзгергенін қараңыз
inventory-audit-released = Орын берілді: { $place } орны босатылды, бұрын оны { $name } санаған
inventory-nothing-counted = Әлі бірде-бір орын саналмаған
inventory-places-left = Толық түгендеу барлық орын саналғаннан кейін аяқталады. Қалған орын: { $n }
inventory-recount-none = Қайта санайтын жолдарды таңдаңыз
inventory-review-running = № { $n } түгендеуде санау жүріп жатыр — жолдарды ол өткізілгеннен кейін растаңыз
inventory-review-changed = «Тексеруде» тізімі өзгерді — жолдарды қайта таңдаңыз
unpost-writeoff-inventory = Есептен шығаруды түгендеу жасаған — оны болдырмауға болмайды
sale-inventory-running = № { $n } түгендеу жүріп жатыр — ол өткізілгенше сату мен қайтару тоқтатылды

## search

search-check = Чек
search-order = Тапсырыс
search-receipt-former = Кіріс
search-inventory = Түгендеу

## assistant

ai-source-products = Қойма › Тауарлар
ai-source-receipts = Қойма › Қабылдау
ai-source-writeoffs = Қойма › Есептен шығару
ai-source-revaluations = Қойма › Қайта бағалау
ai-source-suppliers = Қойма › Жеткізушілер
ai-source-checks = Сату › Чектер
ai-source-shifts = Қаржы › Касса
ai-card-receipt = Қабылдау № { $number }
ai-card-writeoff = Есептен шығару № { $number }
ai-card-products = тауар: { $count }
ai-card-units = бірлік: { $count }
ai-receipt-title = Жаңа қабылдау · { $at }
ai-photo-title = Фото бойынша сұрақ
ai-photo-file = Жүкқұжат фотосы
ai-supplier-comment = Жүкқұжаттағы жеткізуші: { $name } — оны жеткізушілер тізіміне қосыңыз
ai-bad-price = Баға — нөлден үлкен сан, үтірден кейін екі таңбаға дейін
ai-bad-markup = Сатып алу бағасын есептеуге арналған үстеме — 1-ден 1000 %-ға дейін
ai-estimated-cost = Сатып алу бағасы шамамен: сату бағасынан есептелді, үстеме { $percent } %
ai-partly-read = Бәрі оқылған жоқ: нобайда жолдардың бір бөлігі ғана бар. Нобайдың соңғы жолын фотомен салыстырып, қалғанын бөлек суретпен жіберіңіз
ai-no-lines = Бірде-бір жол жоқ
ai-no-type = Анықтамалықта «{ $name }» түрі жоқ
ai-no-category = Анықтамалықта «{ $name }» санаты жоқ
ai-no-supplier = «{ $name }» жеткізушісі табылмады немесе бірнешеуі сәйкес келеді
ai-no-product = «{ $article }» тауары табылмады немесе бірнешеуі сәйкес келеді
ai-no-size = { $article } тауарында { $size } өлшемі жоқ
ai-no-reason = Анықтамалықта «{ $name }» есептен шығару себебі жоқ
ai-settings-invalid = Көмекші баптауларын тексеріңіз: күніне 1–1000 сұрақ, шек — 1–100 %
ai-title-length = Диалог атауы — 1–120 таңба
ai-message-size = Хабарлама — 4 000 таңбаға және 10 файлға дейін
ai-still-answering = Көмекші алдыңғы сұраққа әлі жауап беріп жатыр
ai-day-limit = Сұрақтардың күндік шегі бітті: { $limit }. Жаңа сұрақтар — келесі күннен бастап
ai-failed = Жауап дайындалмады. Сұрақты қайталаңыз
ai-interrupted = Жауап үзілді: бағдарлама ол дайын болғанша жабылды. Сұрақты қайталаңыз
ai-not-ready = Көмекші серверде әлі қосылмаған
ai-month-over = Көмекшіге арналған айлық шығын шегі таусылды. «Білім базасындағы» нұсқаулықтар бұрынғыдай жұмыс істейді
ai-busy = Көмекші қазір бос емес. Сұрақты бір минуттан кейін қайталаңыз
ai-offline = Сервермен байланыс жоқ: Көмекші тек байланыс кезінде жауап береді
ai-refused = Бұл сұраққа Көмекші жауап бере алмайды. Басқаша сұраңыз немесе адамды шақырыңыз
ai-cut = Жауап тым ұзын болып, толық көрсетілмеді — сұрақты бөліп қойыңыз
ai-too-many-steps = Сұрақ тым үлкен болды. Оны бөліктерге бөліңіз

## иесінің өз ЖИ-і (ADR-0130)

ai-link-mark = ЖИ дайындады: { $name }
ai-link-draft = { $title } — жоба. Бағдарламада қайдан ашылады: { $section }. Қалдық пен ақша қызметкер құжатты тексеріп, өткізгенде ғана өзгереді
ai-link-server = Дүкен есебі
ai-link-title = ЖИ-ді дүкенге қосу
ai-link-off = Бұл серверде өз ЖИ-іңізді қосу өшірілген
ai-link-bad = Қосылмады: сұрау белгісіз қызметтен келді немесе ескірді. Қосуды өз ЖИ-іңізде қайта бастаңыз
ai-link-again = Уақыт бітті. Қайта кіріңіз
ai-link-whom = Дүкенге { $name } қол жеткізеді. Жауап { $host } мекенжайына жіберіледі
ai-link-email = Иесінің e-mail-і
ai-link-password = Иесінің құпиясөзі
ai-link-next = Жалғастыру
ai-link-store = Дүкен
ai-link-can = Рұқсат етіледі
ai-link-can-read = Тауарларды, қалдықтарды, сатып алу бағаларын, жеткізушілерді, қойма құжаттарын, чектерді, ауысымдарды және пайданы көру. Оларда қызметкерлердің аттары бар
ai-link-can-draft = Қабылдау мен есептен шығару жобаларын дайындау
ai-link-cannot = Қолжетімсіз
ai-link-cannot-post = Құжаттарды өткізу, бағалар мен баптауларды өзгерту, ақша қабылдау және төлеу
ai-link-cannot-people = Сатып алушылардың аттары мен телефондары
ai-link-abroad = Бағдарлама жауаптарындағы деректерді { $name } иесі болып табылатын компания алады: оның серверлері Қазақстаннан тыс жерде. Қолжетімділікті «Баптаулар › Көмекші» бөлімінде өшіруге болады
ai-link-allow = Рұқсат ету
ai-link-deny = Бас тарту
attachment-format = Фото (JPEG, PNG, WebP) және PDF жарайды
speech-format = Жазба танылмады: микрофоннан жазылған дыбыс керек
speech-too-long = Жазба — бір минутқа дейін
speech-empty = Сөз естілмеді. Микрофонға жақынырақ қайталаңыз
import-photo-loaded = Көмекші жүкқұжат фотосы бойынша жүктеді, жолдар: { $rows }
kb-section-start = Жұмысты бастау
kb-section-start-sub = Алғашқы күн, кіру, байланыссыз жұмыс
kb-section-sales = Сату және касса
kb-section-sales-sub = Ауысым, чек, жеңілдік, қайтару
kb-section-stock = Қойма
kb-section-stock-sub = Қабылдау, заттаңбалар, есептен шығару, түгендеу
kb-section-money = Қаржы
kb-section-money-sub = Кассадағы қолма-қол ақша, енгізу және алу
kb-section-staff = Персонал
kb-section-staff-sub = Қызметкерлер, PIN-кодтар, бейджтер, рөлдер
kb-section-settings = Баптаулар
kb-section-settings-sub = Басып шығару, хабарландырулар, сандар
kb-section-kkm = Касса және ФДО
kb-section-kkm-sub = Фискалдық чек және Z-есеп
kb-section-news = Не жаңалық
kb-section-news-sub = Бағдарламада не өзгерді
kb-article-fields = Бөлімді, атауды (160 таңбаға дейін) және мақала мәтінін (20 000 таңбаға дейін) толтырыңыз
kb-video-link = Видео сілтемесі https:// деп басталады
ticket-kind-question = Сұрақ
ticket-kind-bug = Қате
ticket-kind-idea = Идея
ticket-status-new = Жаңа
ticket-status-in-progress = Жұмыста
ticket-status-planned = Жоспарда
ticket-status-resolved = Шешілді
ticket-support = Қолдау қызметі
ticket-file = Файл { $number }
ticket-screen = Экран
ticket-platform = Компьютер
ticket-body-length = Өтінішті сипаттаңыз: 5 000 таңбаға және 10 файлға дейін
support-new = Өтініш № { $number } · { $kind }: { $subject }
support-more = Өтініш № { $number }, жалғасы: { $subject }
support-files = Тіркемелер: { $count } — олар әзірге дүкен компьютерінде қалады
support-linked = Қолдау чаты байланыстырылды. Дүкендердің өтініштері осында келеді. Қызметкерге жауап беру үшін өтініш хабарламасына жауап жазыңыз
support-reply-sent = № { $number } өтінішке жауап қызметкерге жіберілді
notify-ai-month-over = Көмекшіге арналған айлық шығын шегі таусылды
notify-ai-month-over-text = Келесі айдың басына дейін Көмекші жауап бермейді; білім базасы мен өтініштер жұмыс істейді
notify-ai-budget = Көмекші айлық шектің { $percent } %-ын жұмсады
notify-ai-budget-text = Шығын — «Баптаулар › Көмекші» бөлімінде
notify-ai-asks = { $name }: Көмекшіге сұрақтардың күндік шегі бітті ({ $limit })
notify-ai-asks-text = Сұрақ санын «Баптаулар › Көмекші» бөлімінде көбейтуге болады
notify-ticket-status = Өтініш № { $number }: { $status }
notify-ticket-reply = Қолдау қызметі № { $number } өтінішке жауап берді
## customers

customer-phone-short = Телефон бойынша іздеу үшін кемінде соңғы төрт цифрды енгізіңіз
customer-phone-required = Телефон нөмірін енгізіңіз
customer-phone-taken = Мұндай телефон нөмірі бар сатып алушы бұрыннан бар
customer-birth-range = Туған күнін тексеріңіз
customer-size-unknown = Өлшемді тізімнен таңдаңыз
customer-city-length = Қала 60 таңбадан аспауы керек
customer-email-invalid = E-mail мекенжайын тексеріңіз: name@mail.kz түрінде болуы керек
customer-preferences-length = Тілектер 500 таңбадан аспауы керек
customer-marketing-self = Хабарламаларға келісімді тек сатып алушының өзі тіркеу бетінде береді
customer-erased = Деректер жойылды
customers-rules-length = Ереже мәтінін енгізіңіз, 20 000 таңбадан аспауы керек
customers-retention-values = Сақтау мерзімін тізімнен таңдаңыз
customers-message-link = Хабарламада [ссылка] сөзі қалуы керек, ұзындығы 500 таңбадан аспауы керек
customers-invite-message = Сәлеметсіз бе! Бұл [магазин]. Сілтеме арқылы тіркеліңіз — жеке жеңілдіктер қолжетімді болады: [ссылка]
signup-closed = Тіркеу әлі ашылған жоқ. Сатушыға жүгініңіз
signup-agree = Тіркелу үшін ережелермен және деректерді өңдеумен келісу керек
signup-rules-changed = Ережелер өзгерді. Бетті қайта ашып, оқып шығыңыз
signup-robot = Сауалнама жіберілмеді. Бетті қайта ашыңыз
signup-required = Барлық міндетті өрістерді толтырыңыз
signup-age = { $age } жастан бастап тіркелуге болады
signup-already = Сіз бұрын тіркелгенсіз. Кассада телефон нөміріңізді айтыңыз
signup-too-many = Әрекет тым көп. Бір сағаттан кейін қайталаңыз
reg-title = Сатып алушыны тіркеу
reg-lead = Нысанды бір рет толтырыңыз. Кассада телефон нөміріңізді айтыңыз — дүкеннің жеке жеңілдіктері мен ұсыныстары қолжетімді болады.
reg-phone = Телефон нөмірі
reg-last-name = Тегі
reg-first-name = Аты
reg-birth-date = Туған күні
reg-birth-hint = Күнді кейін өзіңіз өзгерте алмайсыз
reg-city = Қала
reg-email = E-mail
reg-preferences = Тілектер: ұнайтын маркалар, түстер, үлгілер
reg-size = Өлшем
reg-choose = Таңдалмаған
reg-optional = міндетті емес
reg-rules = Бағдарлама ережелері
reg-operator = Деректер операторы
reg-version = Ережелер нұсқасы
reg-agree = Бағдарлама ережелерімен таныстым және жеке деректерімді өңдеуге келісемін
reg-agree-needed = Тіркелу үшін ережелермен келісетініңізді белгілеңіз
reg-marketing = Акциялар мен жеңілдіктер туралы хабарламаларды телефон нөміріме алуға келісемін
reg-submit = Тіркелу
reg-done = Дайын!
reg-done-text = Сіз тіркелдіңіз. Сатушыға телефон нөміріңізді айтыңыз — ол сізді бағдарламадан табады.
reg-closed = Тіркеу әлі ашылған жоқ. Сатушыға жүгініңіз.
reg-not-found = Бет табылмады. Сатушыдан QR-кодты қайта көрсетуін сұраңыз.
reg-offline = Байланыс жоқ. Интернетті тексеріп, қайталап көріңіз.
reg-test = Бұл тексеру беті. Нақты атыңызды, телефоныңызды және туған күніңізді енгізбеңіз.

## promos

promo-name = Акция атауы — 1-ден 80 таңбаға дейін
promo-percent = Жеңілдік — 0,01-ден 100 %-ға дейін
promo-money = Нөлден үлкен соманы енгізіңіз
promo-check-from = Жеңілдік чектің қандай сомасынан басталатынын көрсетіңіз
promo-birthday-days = Туған күнге дейінгі және кейінгі күндер — 0-ден 30-ға дейін, тіркелгеннен кейін — 0-ден 365-ке дейін
promo-dates = Кезеңді тексеріңіз: аяқталу күні басталу күнінен ерте болмауы керек
promo-ended = Акция кезеңі өтіп кеткен — бүгінгі немесе кейінгі күнді таңдаңыз
promo-goods = Акция тауарларын таңдаңыз немесе «Барлық тауарларды» қосыңыз
promo-finished = Акция аяқталған
promo-kind-fixed = Акция түрі өзгермейді — оны аяқтап, жаңасын құрыңыз
promo-changed = Акция өзгертілген — оны қайта ашыңыз
notify-order-new = Жаңа тапсырыс № { $no }
notify-order-goods = Тауар саны: { $qty }, сомасы { $sum }
notify-promo-new = Жаңа акция: { $name }
notify-promo-discount = Жеңілдік { $size }
notify-promo-price = Акция бағасы { $size }
notify-promo-by = құрған қызметкер: { $n }
notify-order-short = № { $no } тапсырыс, тауар жетпейді
notify-order-short-text = Тауар сатылған немесе есептен шығарылған. Қалдықты тексеріп, сатып алушыға ескертіңіз
notify-order-waiting = № { $no } тапсырыс { $days } күн күтуде
notify-order-waiting-text = Тауар сақтаулы күйінде қалады. Сатып алушымен хабарласыңыз немесе тапсырысты болдырмаңыз
order-not-found = Тапсырыс табылмады
order-already-issued = № { $no } тапсырыс берілген
order-is-cancelled = № { $no } тапсырыс тоқтатылған
order-closed-meanwhile = № { $no } тапсырыс басқа кассада берілген немесе тоқтатылған
order-changed-elsewhere = Тапсырыс өзгертілген — оны қайта ашыңыз
order-channel = Тапсырыс арнасын таңдаңыз
order-delivery = Алу тәсілін таңдаңыз
order-name-required = Сатып алушының атын енгізіңіз
order-phone-required = Сатып алушының телефонын енгізіңіз
order-address-required = Жеткізу мекенжайын енгізіңіз
order-address-length = Мекенжай — 300 таңбаға дейін
order-comment-length = Түсініктеме — 300 таңбаға дейін
order-reason-length = Себеп — 200 таңбаға дейін
order-empty = Тапсырысқа тауар қосыңыз
order-too-big = Тапсырыста — { $lines } жолға дейін, жолда { $qty } данаға дейін
order-free-left = { $name }, { $size } — бос { $have }
order-not-enough = Бос тауар жетпейді: { $items }
order-line-missing = Тапсырыста бұл тауар жоқ
order-line-over = { $name }, { $size }: тапсырыста тек { $qty }, артығы қосылмады
order-code-unknown = { $code } штрихкоды табылмады
order-wrong-box = Бұл өлшем тапсырыста жоқ: { $name }, { $size }
order-picked-already = { $name }, { $size } — толық жиналған
order-not-picked = Алдымен тапсырыстың барлық тауарын жинаңыз
order-status = Тапсырыс күйі белгісіз
order-paid-complete = № { $no } тапсырыс төленген: чекте оның барлық тауары болуы керек
order-paid-card = № { $no } тапсырыс қолма-қолсыз төленген: чекте картамен кемінде { $sum } төлем керек
order-paid-discount = Тапсырыс төленген: оның тауарларына жеңілдік қолданылмайды
customer-has-order = Сатып алушының берілмеген № { $no } тапсырысы бар. Алдымен оны беріңіз немесе болдырмаңыз
order-no-goods = Чекте № { $no } тапсырыстың тауары жоқ. Тапсырысты чектен алып тастаңыз немесе тауарын қосыңыз

## money

month-closed-document = { $month } айы жабық: бұл айдың құжаттары өткізілмейді және болдырылмайды
month-closed-expense = { $month } айы жабық — оның шығыстарын өзгертуге болмайды
unpost-receipt-delivery = Бұл қабылдауға жеткізу байланған — алдымен оны «Қаржы › Шығыстар» бөлімінен алып тастаңыз
unpost-writeoff-delivery = Осы есептен шығарудан кейін қабылдауға жеткізу байланған — алдымен оны «Қаржы › Шығыстар» бөлімінен алып тастаңыз
delivery-receipt-posted = Жеткізуді тек өткізілген қабылдауға байлауға болады
delivery-no-cost = Бұл қабылдауда сатып алу бағасы көрсетілмеген — жеткізуді бөлетін ештеңе жоқ
expense-category-name = Бап атауы
expense-category-system = Бұл жүйелік бап — оны өзгертуге болмайды
expense-category-required = Шығыс бабын таңдаңыз
expense-amount-max = Шығыс сомасы — 100 000 000-нан аспауы керек
expense-method = Төлем көзін таңдаңыз
expense-comment-length = Түсініктеме — 500 таңбадан аспауы керек
expense-date = Шығыс күнін көрсетіңіз
expense-date-future = Шығыс күні бүгіннен кеш болмауы керек
expense-cash-today = Кассадан тек бүгін төлеуге болады — басқа күн үшін «Кассадан тыс қолма-қол ақша» таңдаңыз
expense-month-range = Шығыс айы төлем күнінен тым алыс — жылын тексеріңіз
expense-receipt-delivery = Қабылдауға тек «Доставка» бабы байланады
expense-photo-missing = Фото табылмады — оны қайта қосыңыз
expense-cash-note = «Қаржы» бөлімінен шығыс
expense-plan-answered = Бұл айдың шығысы енгізілген немесе өткізіп жіберілген
expense-repeat-receipt = Қабылдау бойынша жеткізу ай сайын қайталанбайды
expense-conflict = Шығысты басқа құрылғыда өзгертіп қойған — оны қайта ашыңыз
expense-locked-source = Бұл шығысты басқа құжат жасаған — сол жерде түзетіңіз
expense-locked-shift = Ақша берілген ауысым жабық. Шығысты иесі ғана түзете немесе жоя алады
expense-locked-elsewhere = Ақша берілген ауысым басқа құрылғыда ашық. Шығысты сол құрылғыда түзетіңіз
payout-locked-shift = Ақша берілген ауысым жабық: төлемнен бас тартуға болмайды
shift-move-start = Ауысымның басы
shift-move-sales = Қолма-қол сату · { $n } чек
shift-move-return = Қолма-қол қайтару · № { $number }‑В чек
shift-move-expected = Кассада болуы тиіс
shift-move-counted = Жабу кезінде саналды
shift-move-match = сәйкес келеді
shift-move-shortage = { $sum } кем шықты
shift-move-surplus = { $sum } артық шықты
shift-moved-to = Ауысым «{ $name }» құрылғысында жалғастырылды
shift-moved-cash = бағдарлама бойынша { $sum }, { $diff }
shift-late-checks = Жабылғаннан кейін келген чектер
shift-late-diff = жабу кезінде: { $old }, осы чектермен: { $new }
shift-expense = Шығыс: { $category }
shift-expense-corrected = Шығыс жабылғаннан кейін түзетілді
shift-expense-corrected-from = { $what }: бұрын { $old } болған. Ауысым қорытындысы өзгерген жоқ
expense-locked-delivery = Жеткізу байланғаннан кейін бұл қабылдаудың тауары сатылған немесе есептен шығарылған — оны өзгертуге болмайды
month-close-online = Айды тек сервермен байланыс болғанда, барлық деректер беріліп, алынғанда жабуға немесе ашуға болады
month-close-other = «{ $name }» компьютері осы айдың барлық деректерін бермеді. Оны қосып, байланысты күтіңіз. 30 күннен артық байланыста болмаған компьютер есепке алынбайды
month-close-not-ended = Ай әлі аяқталған жоқ
month-close-already = Бұл ай жабылған
month-close-order = Алдымен { $month } айын жабыңыз: айлар ретімен жабылады
month-close-empty = Бұл айда әлі сатылым да, шығыс та болған жоқ
month-close-shift = Алдымен № { $n } ауысымды жабыңыз: ол осы айдан бері ашық
month-reopen-reason = Айды не үшін ашатыныңызды жазыңыз
month-reopen-last = Тек соңғы жабылған айды ашуға болады
bad-period = Кезең дұрыс емес
bad-channel = Сату арнасы белгісіз

## payroll

cash-out-payee = Ақша берілген қызметкерді таңдаңыз
payroll-month-closed = { $month } айы жабық: оның табелі, сыйлықақылары мен ұстап қалулары өзгермейді
payroll-own-scheme = Өз төлем сызбаңызды тек иесі өзгертеді
payroll-amount = Сома — нөлден көп және 100 000 000-нан аспайды
payroll-percent = Пайыз — 0-ден көп және 100-ден аспайды
payroll-scheme-empty = Кемінде бір төлемді толтырыңыз: ауысым, сағат, айлық, пайыз немесе жоспар
payroll-scheme-date = Сызбаның басталу күні — бір жылдан кеш емес
payroll-plan-required = Жоспарды орындағаны үшін төлеу үшін сату жоспарын көрсетіңіз
payroll-plan-percent = Жоспардан жоғары пайыз әдеттегіден көп болуы керек
payroll-goods = Ілеспе тауарлар бонусы үшін пайызды да, санаттарды да көрсетіңіз
payroll-comment = Түсініктеме — 200 таңбадан аспайды
payroll-reason = Себебін көрсетіңіз
payroll-future = Бұл ай әлі басталған жоқ
payroll-kind = Таңдаңыз: төлем, сыйлықақы немесе ұстап қалу
payroll-till = Ақша кассадан алу арқылы берілген — мұнда болдырылмайды
payroll-close-empty = Бұл айда есептеулер болған жоқ
timesheet-future = Бұл күн әлі келген жоқ
timesheet-still-working = Қызметкер әлі ауысымда — уақытты ауысым аяқталған соң түзетуге болады
timesheet-time = Басталуы мен аяқталуын көрсетіңіз, мысалы 10:00 және 20:00
timesheet-order = Аяқталуы басталуынан кеш болуы керек
timesheet-reason = Түзету себебін көрсетіңіз, 300 таңбаға дейін
timesheet-kind = Таңдаңыз: жұмыс істеді, ауырды немесе демалыс

# Резервные копии (ADR-0068)
notify-backup-server-failed = Дүкен деректерінің сақтық көшірмесі жасалмады
notify-backup-server-text = Сервер бір сағаттан кейін қайта көреді. Ертең қайталанса, қолдау қызметіне жазыңыз
backup-unknown-file = Бұл бағдарламаның сақтық көшірмесі емес немесе файл бүлінген
backup-foreign = Бұл — басқа дүкеннің көшірмесі
backup-newer = Көшірме бағдарламаның жаңарақ нұсқасында жасалған: алдымен бағдарламаны жаңартыңыз
backup-blocked = Қалпына келтіру мүмкін емес: алдымен ауысымдарды жабыңыз және барлық құрылғыдан деректер жіберілуін күтіңіз
backup-too-large = Файл 1 ГБ-тан үлкен
backup-no-link = Сервермен байланыс жоқ: көшірмелер сонда сақталады

# Выгрузка всех данных в Excel (ADR-0068)
export-book-products = Тауарлар мен қалдықтар
export-book-suppliers = Жеткізушілер
export-book-customers = Сатып алушылар
export-book-promotions = Акциялар
export-book-staff = Қызметкерлер
export-book-locations = Сақтау орындары
export-book-receipts = Қабылдаулар
export-book-writeoffs = Есептен шығарулар
export-book-revaluations = Қайта бағалаулар
export-book-inventories = Түгендеулер
export-book-checks = Чектер
export-book-orders = Онлайн тапсырыстар
export-book-payments = Төлемдер
export-book-shifts = Ауысымдар
export-book-cash = Енгізулер мен алулар
export-book-moves = Тауар қозғалысы
export-book-prices = Баға тарихы
export-book-journal = Әрекеттер журналы
export-col-article = Артикул
export-col-factory-article = Зауыт артикулы
export-col-product = Тауар
export-col-category = Санат
export-col-type = Түрі
export-col-gender = Жынысы
export-col-season = Маусым
export-col-brand = Бренд
export-col-color = Түсі
export-col-material = Материалы
export-col-country = Ел
export-col-size = Өлшемі
export-col-barcode = Штрихкод
export-col-price = Сату бағасы
export-col-new-price = Жаңа баға
export-col-old-price = Бұрынғы баға
export-col-stock = Қалдық
export-col-stock-cost = Қалдықтың өзіндік құны
export-col-location = Орны
export-col-zone = Аймақ
export-col-supplier = Жеткізуші
export-col-customer = Сатып алушы
export-col-promotion = Акция
export-col-promo-kind = Акция түрі
export-col-percent = Жеңілдік, %
export-col-promo-money = Жеңілдік немесе жаңа баға
export-col-check-from = Чек сомасы
export-col-starts-on = Басталуы
export-col-ends-on = Аяқталуы
export-col-finished-at = Мерзімінен бұрын аяқталды
export-col-scope = Тауарлар
export-col-articles = Артикулдар
export-col-marketing = Акция хабарламалары
export-col-registered-at = Тіркелген
export-col-supplier-doc = Жеткізушінің жүкқұжаты
export-col-archived-at = Мұрағатта
export-col-tax-id = БСН / ЖСН
export-col-personal-tax-id = ЖСН
export-col-contact = Байланыс тұлғасы
export-col-phone = Телефон
export-col-whatsapp = WhatsApp
export-col-email = Пошта
export-col-city = Қала
export-col-address = Мекенжай
export-col-payment-delay = Кейінге қалдыру, күн
export-col-delivery = Жеткізу шарттары
export-col-employee = Қызметкер
export-col-role = Рөл
export-col-position = Лауазымы
export-col-birth-date = Туған күні
export-col-hired-at = Жұмысқа алынды
export-col-access-closed-at = Қолжетімділік жабылды
export-col-comment = Түсініктеме
export-col-counted-at = Соңғы санау
export-col-disabled-at = Пайдаланылмайды
export-col-number = Нөмір
export-col-date = Күні
export-col-at = Күні мен уақыты
export-col-status = Күйі
export-col-qty = Саны
export-col-cost = Сатып алу бағасы
export-col-cost-total = Өзіндік құны
export-col-reason = Себебі
export-col-posted-at = Өткізілді
export-col-inventory-kind = Түрі
export-col-result = Нәтиже
export-col-qty-book = Есеп бойынша
export-col-qty-fact = Нақты
export-col-qty-diff = Айырма
export-col-cost-diff = Айырма, сома
export-col-check-kind = Түрі
export-col-channel = Арна
export-col-order-status = Тапсырыс күйі
export-col-receiving = Алу тәсілі
export-col-paid-at = Төленген
export-col-issued-at = Берілген
export-col-cancelled-at = Тоқтатылған
export-col-check = Чек нөмірі
export-col-shift = Ауысым
export-col-cashier = Кассир
export-col-seller = Сатушы
export-col-discount = Жеңілдік
export-col-amount = Сома
export-col-fiscal-number = Фискалдық нөмір
export-col-method = Төлем
export-col-opened-at = Ашылды
export-col-opened-by = Ашқан
export-col-closed-at = Жабылды
export-col-closed-by = Жапқан
export-col-cash-start = Бастапқы ұсақ ақша
export-col-cash-expected = Бағдарлама бойынша қолма-қол
export-col-cash-counted = Саналған қолма-қол
export-col-cash-diff = Айырма
export-col-cash-next = Ұсақ ақшаға қалдырылды
export-col-z-number = Z-есеп нөмірі
export-col-z-sum = Z-есеп сомасы
export-col-cash-kind = Операция
export-col-source = Негіз
export-col-document = Құжат нөмірі
export-col-reversal = Бас тарту
export-col-entity = Бөлім
export-col-action = Әрекет
export-col-confirmed = Расталды
export-gender-female = Әйелдер
export-gender-male = Ерлер
export-gender-unisex = Унисекс
export-gender-kids = Балалар
export-promo-percent = Пайызбен жеңілдік
export-promo-amount = Сомамен жеңілдік
export-promo-fixed-price = Жаңа баға
export-promo-second-item = Екінші тауарға жеңілдік
export-promo-check-sum = Чек сомасына қарай жеңілдік
export-promo-birthday = Туған күн
export-scope-items = Таңдалған
export-scope-all = Барлық тауарлар
export-season-winter = Қыс
export-season-demi = Күз-көктем
export-season-summer = Жаз
export-season-all = Барлық маусым
export-status-draft = Жоба
export-status-counting = Саналып жатыр
export-status-review = Тексеруде
export-status-posted = Өткізілді
export-inventory-full = Толық
export-inventory-partial = Ішінара
export-result-shortage = Кем шығу
export-result-surplus = Артық шығу
export-result-regrade = Ауысып кету
export-result-moved = Басқа орын
export-check-sale = Сату
export-channel-phone = Телефон
export-channel-whatsapp = WhatsApp
export-channel-instagram = Instagram
export-channel-kaspi = Kaspi
export-channel-other = Басқа
export-channel-site = Сайт
export-order-new = Жаңа
export-order-assembling = Жиналуда
export-order-assembled = Беруге дайын
export-order-issued = Берілді
export-order-cancelled = Тоқтатылған
export-receiving-pickup = Өзі алып кету
export-receiving-courier = Курьер
export-receiving-post = Пошта
export-check-return = Қайтару
export-method-cash = Қолма-қол
export-method-card = Карта
export-cash-in = Енгізу
export-cash-out = Алу
export-cash-fix = Қалдықты түзету
export-cash-surplus = Қалдықты түзету: артық
export-cash-shortage = Қалдықты түзету: кем
export-source-receipt = Қабылдау
export-source-receipt-doc = Қабылдау
export-source-writeoff = Есептен шығару
export-source-inventory = Түгендеу
export-source-revalue = Қайта бағалау
export-source-product-edit = Тауар картасы
export-source-pos-sale = Сату
export-source-pos-return = Қайтару
export-source-order = Тапсырыс
export-reversal-yes = Иә
export-consent-yes = Келіседі
export-consent-no = Келіспейді
export-entity-backup = Сақтық көшірме
export-entity-devices = Компьютер
export-entity-documents = Құжат
export-entity-notify-settings = Хабарландырулар
export-entity-output = Басып шығару
export-entity-products = Тауар
export-entity-roles = Рөл
export-entity-stores = Дүкен
export-entity-suppliers = Жеткізуші
export-entity-customers = Сатып алушы
export-entity-promotions = Акция
export-entity-orders = Онлайн тапсырыс
export-entity-users = Қызметкер
export-action-create = Құру
export-action-update = Өзгерту
export-action-post = Өткізу
export-action-unpost = Өткізуден бас тарту
export-action-delete = Жою
export-action-login = Кіру
export-action-print = Басып шығару
export-action-export = Жүктеп алу
export-action-view-pd = Жеке деректерді қарау
export-confirmed-badge = Бейдж
export-confirmed-pin = PIN-код
export-confirmed-face = Face ID
export-confirmed-none = Қажет болмады

# «PIN и защита» (ADR-0068)
security-unknown = «Құпиялылық және қауіпсіздік» бөлімінде мұндай мән жоқ
security-confirms-in-roles = Растаулар енді «Рөлдер мен құқықтарда». Бағдарламаны жаңартыңыз
security-title = Құпиялылық және қауіпсіздік

# «Компания»: контакты и реквизиты (ADR-0068)
work-hours-format = Жұмыс уақыты: ашылу және жабылу уақыты, мысалы 10:00 және 20:00
text-too-long = { $what } — { $max } таңбаға дейін
instagram-format = Instagram — латынша аккаунт атауы, мысалы my_shop
legal-form-choose = Нысанын таңдаңыз: ЖК немесе ЖШС
vat-rate-required = ҚҚС мөлшерлемесін көрсетіңіз — 0-ден 100 %-ға дейін
iban-format = Шот нөмірінде қате бар: толық енгізілгенін тексеріңіз
bic-format = Банктің БСК-сі — 8 немесе 11 латын әрпі мен цифр
city-required = Қаланы көрсетіңіз
city = Қала
phone-own-country = Дүкен телефоны — Қазақстан нөмірі: +7 701 123 45 67
iban-own-country = Қазақстан банкінің шоты «KZ» әріптерінен басталады
vat-rate-max = ҚҚС мөлшерлемесі { $max } %-дан аспайды
legal-name-required = Ұйымның атауын көрсетіңіз
legal-name = Атауы
bank-name = Банк
settings-company-details = Байланыс және деректемелер
settings-start-look = Бағдарламаны іске қосу
start-look-invalid = Анимация мен қаріпті тізімнен таңдаңыз
settings-company-logo = Компания логотипі
logo-invalid = Логотип сақталмады: PNG, JPG немесе WebP суреті керек

## notify: операции, сводки, даты (ADR-0084)

event-bad-freq = { $event }: мұндай жиілік жоқ
event-no-recipient = { $event }: кемінде бір алушыны таңдаңыз
event-other-roles = { $event }: алушылар арасында хабарландыруларын сіз өзгертпейтін рөлдер бар
notify-bad-category = Хабарландырудың белгісіз санаты
event-error-off = { $event }: қатені кемінде бір рөл алуы керек
digest-bad-time = Жиынтық уақытын көрсетіңіз: сағат 00–23, минут 00–59
notify-my-sale = Сату: № { $no } чек
notify-my-return = Қайтару: № { $no }‑В чек
notify-my-order = № { $no } тапсырыс рәсімделді
notify-sum = сомасы { $sum }
notify-below-cost = Сатып алу бағасынан төмен сату: № { $no } чек
notify-by = өткізген қызметкер: { $n }
notify-and-more = { $list } және тағы { $n }
notify-shift-start = № { $number } ауысым ашылды
notify-cash-start = кассада { $sum }
notify-shift-total = № { $number } ауысым жабылды
notify-shift-total-text = Түсім { $sum }, сату: { $checks }
notify-cash-in = Қолма-қол ақша салу: { $sum }
notify-cash-out = Қолма-қол ақша алу: { $sum }
notify-cash-fix = Кассадағы қалдық түзетілді: { $kind } { $sum }, № { $number } ауысым
cash-surplus = артық
cash-shortage = кем
notify-cash-both = кіргізілді { $put }, алынды { $taken }
notify-cash-put = кіргізілді { $sum }
notify-cash-taken = алынды { $sum }
notify-order-cancel = № { $no } тапсырыстың күші жойылды
notify-my-receipt = № { $no } қабылдау өткізілді
notify-my-writeoff = № { $no } есептен шығару өткізілді
notify-my-revalue = № { $no } қайта бағалау өткізілді
notify-my-inventory = № { $no } түгендеу өткізілді
notify-writeoff = № { $no } ірі есептен шығару
notify-shortage = № { $no } түгендеудегі кем шығу
notify-prices-receipt = Бағалар өзгерді: № { $no } қабылдау
notify-prices-revalue = Бағалар өзгерді: № { $no } қайта бағалау
notify-price = Баға өзгерді: { $name }
notify-price-text = Бұрын { $old }, қазір { $new }
notify-my-expense = Шығыс жазылды: { $name }
notify-my-salary = Жалақы төленді: { $name }
notify-role-of = Қызметкердің рөлі өзгерді: { $name }
notify-role-now = жаңа рөлі: { $role }
notify-rights = Рөл құқықтары өзгерді: { $role }
notify-rights-added = қосылды: { $list }
notify-rights-removed = алынды: { $list }
notify-rights-own = тек өзінікі: { $list }
notify-rights-all = барлық жазбалар: { $list }
notify-role-new = Жаңа рөл: { $role }
notify-employee-new = Жаңа қызметкер: { $name }
notify-employee-role = рөлі: { $role }
notify-computer = Компьютер: { $name }
qty-pcs = { $n } дана
qty-sets = { $n } жиынтық
notify-device = Құрылғы қосылды: { $name }
notify-device-text = Иесінің e-mail мен құпиясөзі арқылы кіру
notify-device-text-code = Жеке телефон, карточкадағы код арқылы қосылды
phone-code-wrong = Код қате
phone-code-old = Код ескірді, жаңасын сұраңыз
phone-code-wider = Бұл қызметкердің құқықтары көбірек. Оның телефонына кодты дүкен иесі береді
notify-digest = { $event }: { $n }
notify-birthday = Туған күн: { $name }
notify-birthday-today = Бүгін
notify-birthday-soon = 3 күннен кейін, { $day }
notify-expense-due = Ай сайынғы шығыс мерзімі: { $name }
notify-expense-due-text = { $sum }, { $day } дейін. Шығысты «Қаржы» бөлімінде жазыңыз немесе өткізіп жіберіңіз
notify-restored-unsent = Дүкен көшірмеден қалпына келтірілді: енбеген өзгерістер { $rows }
notify-restored-unsent-text = «{ $name }» компьютері оларды жіберіп үлгермеді. Олар осы компьютерде файлда сақталды: { $file }. Соңғы чектер мен құжаттарды тексеріңіз, көмек керек болса — қолдау қызметіне жазыңыз
device-unlink-shift = Бұл компьютерде ауысым ашық. Алдымен оны жабыңыз, содан кейін компьютерді ажыратыңыз
device-unlink-offline = Компьютер сервермен байланыс болғанда ғана ажыратылады: алдымен ол соңғы деректерін жібереді
device-unlink-unsent = Бұл компьютердің барлық деректері серверге жіберілген жоқ. Бір минут күтіп, қайталаңыз
role-user-closed = { $name } (қолжетімділік жабық)
event-stock-draft-waiting-name = Нобай өткізуді күтуде
notify-draft-receipt = № { $no } қабылдау өткізуді күтуде
notify-draft-writeoff = № { $no } есептен шығару өткізуді күтуде
notify-draft-revalue = № { $no } қайта бағалау өткізуді күтуде
notify-draft-text = Нобайды { $n } дайындады, қызметкер құжатты өткізе алмайды
export-book-expenses = Шығындар
export-book-timesheet = Табель
export-book-payroll = Жалақы
export-col-expense-category = Шығын бабы
export-col-for-month = Қай ай үшін
export-col-day-kind = Күн
export-col-from = Басталуы
export-col-to = Аяқталуы
export-col-hours = Жұмыс істелді, сағ
export-col-pay-kind = Есептеу немесе төлем
export-spent-cash = Кассадан
export-spent-own = Кассадан тыс қолма-қол
export-spent-bank = Қолма-қолсыз
export-day-work = Жұмыс істеді
export-day-sick = Ауырып қалды
export-day-off = Жұмыс істемеді
export-pay-shifts = Ауысымдар үшін
export-pay-hours = Сағаттар үшін
export-pay-salary = Айлықақы
export-pay-sales-percent = Сатудан пайыз
export-pay-plan-percent = Жоспардан тыс пайыз
export-pay-plan-bonus = Жоспар үшін сыйлықақы
export-pay-goods-percent = Ілеспе тауарлар үшін пайыз
export-pay-bonus = Сыйлықақы
export-pay-deduction = Ұстап қалу
export-pay-advance = Аванс
export-pay-payout = Төлем

# «Конфиденциальность и безопасность» (ADR-0109)
device-unlink-here = Бұл құрылғыда өзіңіз жұмыс істеп отырсыз. Оны ажырату: «Құпиялылық және қауіпсіздік», «Құрылғылар», «Компьютерді ажырату», телефонда — «Осы телефон»
device-unlink-of-owner = Дүкен иесінің құрылғысын тек иесі ажыратады
device-unlinked-remotely = Құрылғы басқа құрылғыдан ажыратылды
password-same = Жаңа құпиясөз бұрынғысымен бірдей
password-wrong = Ескі құпиясөз қате
password-changed = Иесінің құпиясөзі өзгертілді

## Создание магазина и восстановление пароля (ADR-0110)

store-signup-closed = Дүкен құру қазір жабық
store-city-length = Қала — 1-ден 60 таңбаға дейін
store-email-taken = Бұл e-mail-мен дүкен бар. Иесінің құпиясөзімен кіріңіз
register-choose-store = Сізде бірнеше дүкен бар. Қайсысын қосатыныңызды таңдау үшін бағдарламаны жаңартыңыз
email-wrong = E-mail-ді тексеріңіз: мекенжай қате жазылған
email-off = Бұл сервер хат жібермейді. Қолдау қызметіне хабарласыңыз
email-not-sent = Хат жіберілмеді. E-mail-ді тексеріп, қайталаңыз
email-code-wait = Хат жіберілді. Жаңасын бір минуттан кейін сұрауға болады
email-code-wrong = Код қате
email-code-old = Код енді жарамсыз. Жаңасын сұраңыз
email-signup-subject = Дүкен құруға арналған код
email-signup-text = Код: { $code }. Дүкен құру үшін оны бағдарламаға енгізіңіз. Код { $minutes } минут жарамды. Дүкен құрмасаңыз, ештеңе істемеңіз.
email-password-subject = Жаңа құпиясөзге арналған код
email-password-text = Код: { $code }. Иесінің жаңа құпиясөзін орнату үшін оны бағдарламаға енгізіңіз. Код { $minutes } минут жарамды. Оны ешкімге айтпаңыз. Құпиясөзді ауыстырмасаңыз, ештеңе істемеңіз.
password-restored = Иесінің құпиясөзі хаттағы код арқылы қалпына келтірілді
notify-ask = { $who } рұқсат сұрайды: { $what }
notify-ask-text = { $device }. Телефонда { $minutes } минут ішінде жауап беріңіз
ask-not-found = Сұрау табылмады. Жаңасын жіберіңіз
ask-answered = Сұрауға жауап берілді: { $name }
ask-expired = Сұрау уақыты бітті. Жаңасын жіберіңіз
ask-cancelled = Сұрау болдырылмады
ask-less = Аз сомаға рұқсат берілген. Жаңа сұрау жіберіңіз
ask-kind = Бұл әрекетке тек кассада рұқсат беріледі
ask-nobody = Қазір бұл әрекетке рұқсат беретін адам жоқ
ask-no-right = Бұл әрекетке рұқсат беруге құқығыңыз жоқ
ask-offline = Рұқсат сервермен байланыс кезінде ғана жіберіледі және алынады
ask-sign-in-again = Сұрауға жауап беру үшін бағдарламаны құлыптап, қайта кіріңіз: кірген кезде сервермен байланыс болмады
ask-pin-free = «PIN-кодсыз тексеру» қосулы кезде сұрауға телефоннан жауап береді
