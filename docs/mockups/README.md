# Макеты экранов (ТЗ 14.1, 12.7) — эталон для сверки

Эталон внешнего вида — холст «Учёт магазина — дизайн экранов ПК»: https://claude.ai/artifact/TJhYfLJJJxWJNFXAhkSdra.

- `src/` — копия артбордов холста (`*.dc.html`) и `canvas.json` с их размерами. `src/support.js` — движок
  отрисовки артбордов холста (в него встроен React, лицензия MIT); нужен только для снимков, в приложение не входит.
- `<Экран>/NN-состояние.png` — снимки артборда, открытого в браузере, в размере холста (ширина 1440 px):
  `01-default` — как открывается; дальше — состояния, которые открываются нажатием: `filters` (панель фильтров),
  `plus-menu` (меню «+»), `add` (добавление товара), `columns` (⚙ столбцы), `share` («Поделиться»),
  `row-panel` (окно позиции по строке), `selected` (выбрана строка), `confirm-post` / `confirm-unpost`
  (окно подтверждения), `share-save` / `share-whatsapp` («Поделиться» › «Сохранить как» / WhatsApp),
  `store-menu` (меню магазина в верхней полосе, окно 420 px в высоту, чтобы меню поместилось).
- Снимки делает CI (`.github/workflows/mockups.yml`, `apps/desktop/ui/mockups/render.spec.ts`); при изменении
  холста копия в `src/` обновляется, снимки пересъёмываются. При расхождении действует холст.

## Снимки по экранам

| Экран | Название на холсте | Состояния |
| --- | --- | --- |
| `Analytics` | Аналитика (владелец) | default, filters, share, share-save |
| `AssistChat` | Помощник › Чат (новый диалог) | default |
| `AssistDialog` | Помощник › Диалог: приход по фото | default, columns |
| `AssistNew` | Помощник › Новый приход по фото | default |
| `CheckView` | Продажи › Чек | default, columns, share, share-save, share-whatsapp |
| `Company` | Настройки › Компания | default |
| `CustomerSignup` | Регистрация покупателя по QR (телефон) | default |
| `CustomerView` | Продажи › Клиент (карточка) | default, columns, share, share-save, share-whatsapp |
| `Customers` | Продажи › Клиенты | default, filters, plus-menu, columns, share, selected, share-save |
| `EmployeeView` | Персонал › Сотрудник (карточка) | default, columns, share, share-save |
| `ImportExcel` | Приход › Из Excel | default, columns |
| `Inventory` | Склад › Инвентаризация (список) | default, filters, columns, share, selected, share-save |
| `InventoryDoc` | Склад › Инвентаризация № 8 (документ) | default, columns, share, share-save |
| `InventoryReport` | Склад › Инвентаризация № 7 (проведена, отчёт) | default, columns, share, share-save |
| `Knowledge` | Помощник › База знаний (разделы) | default |
| `KnowledgeArticle` | Помощник › База знаний › Статья | default |
| `LockScreen` | Блокировка / смена пользователя | default |
| `Main` | Главная — сводка | default, columns |
| `Money` | Деньги › Расходы | default, filters, columns, share, row-panel, selected, share-save |
| `Notifications` | Центр уведомлений: строка, панель, пусто | снимков ещё нет |
| `NotifyLog` | Уведомления › Все уведомления (журнал) | снимков ещё нет |
| `OrderDetail` | Продажи › Заказ (страница) | default, columns, share, share-save, share-whatsapp |
| `Orders` | Продажи › Заказы онлайн | default, filters, columns, share, selected, share-save |
| `Pager` | Страницы (компонент для всех таблиц) | default |
| `People` | Персонал › Сотрудники | default, filters, columns, share, selected, share-save |
| `Places` | Склад › Места хранения | default, filters, plus-menu, columns, share, row-panel, selected, share-save |
| `Print` | Настройки › Печать | default, add |
| `Product` | Склад › Карточка товара | default, columns, share, share-save |
| `Products` | Склад | default, filters, columns, share, selected, share-save |
| `Profit` | Деньги › Прибыль | default, filters, columns, share, share-save |
| `PromoView` | Продажи › Акция (карточка) | default, columns, share, share-save |
| `Promos` | Продажи › Акции и скидки | default, filters, columns, share, selected, share-save |
| `RMK` | Касса — рабочее место кассира | default, columns |
| `Receipt` | Склад › Приход № 13 (черновик) | default, add, columns, share, row-panel, confirm-post, share-save, share-whatsapp |
| `ReceiptDone` | Склад › Приход № 12 (проведён) | default, columns, share, row-panel, confirm-unpost, share-save, share-whatsapp |
| `ReceiptList` | Склад › Приход (список) | default, filters, plus-menu, columns, share, selected, share-save |
| `RevalueDoc` | Склад › Переоценка № 3 (черновик) | default, add, columns, share, row-panel, confirm-post, share-save |
| `RevalueDone` | Склад › Переоценка № 2 (проведена) | default, columns, share, row-panel, confirm-unpost, share-save |
| `RevalueList` | Склад › Переоценка (список) | default, filters, columns, share, selected, share-save |
| `Roles` | Настройки › Роли и права | default |
| `SectionTabs` | Компонент: вкладки раздела | default |
| `Security` | Настройки › PIN и защита | default |
| `SetAssist` | Настройки › Помощник | default |
| `SetCustomers` | Настройки › Клиенты | default |
| `SetKassa` | Настройки › Касса | снимков ещё нет |
| `SetLook` | Настройки › Внешний вид | default |
| `SetNotify` | Настройки › Уведомления | снимков ещё нет |
| `SetSync` | Настройки › Связь и копии | default |
| `ShiftView` | Деньги › Касса › Смена | default, columns, share, share-save |
| `Shifts` | Деньги › Касса | default, filters, columns, share, selected, share-save |
| `Sidebar` | Меню (компонент) | default |
| `SiteMap` | Карта приложения | default |
| `Suppliers` | Склад › Поставщики | default, filters, columns, share, row-panel, selected, share-save |
| `Templates` | Шаблоны: документ и карточка (основа) | default, add, columns, share, row-panel, confirm-post, share-save, share-whatsapp |
| `Tickets` | Помощник › Обращения | default, filters, add, columns, share, selected, share-save |
| `Timesheet` | Персонал › Табель и зарплата | default, filters, columns, share, selected, share-save |
| `TopBar` | Компонент: верхняя полоса | default, store-menu |
| `Trade` | Продажи › Чеки | default, filters, columns, share, selected, share-save |
| `Writeoff` | Склад › Списание (список) | default, filters, columns, share, selected, share-save |
| `WriteoffDoc` | Склад › Списание № 7 (черновик) | default, add, columns, share, row-panel, confirm-post, share-save |
| `WriteoffDone` | Склад › Списание № 6 (проведено) | default, columns, share, row-panel, confirm-unpost, share-save |

**Чего на холсте нет:** пустой список и «ничего не найдено» нарисованы только текстом внутри документа (Receipt: «Позиций пока нет…»); состояния загрузки, ошибки, «нет связи», «нет прав», «конфликт версий» (ТЗ 8.6) — нет ни на одном артборде. Это вопрос заказчику до сборки экранов (ТЗ 12.7, шаг 3).
