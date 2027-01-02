// ui-kit (ТЗ 3.8, 8.2–8.4): токены, компоненты, таблица. Данных и запросов здесь нет.
import "./tokens.css";
import "./themes.css";
import "./ui-kit.css";
import "./screens.css";
import "./variants.css";
import "./look.css";
import { installTips } from "./tips";

installTips();

export { Banner, Button, Dialog, EmptyState, ErrorBanner, IconButton, KpiCards, Select, SelectBox, Skeleton, TextField, Toast, type ButtonVariant, type KpiItem } from "./components";
export { BarChart, CardLink, CardRow, ChartCard, ChartLegend, ChartNote, FactRows, FeedList, HeatMap, ReportBar, ShareBars, SizeTiles, type Bar, type FeedItem, type HeatCell, type ShareItem } from "./charts";
export { COLUMN_SKIP, ColumnMapDialog, type ColumnMapField } from "./columnmap";
export { Icon, type IconName } from "./icons";
export { PIN_FREE, PIN_LENGTH, PinBox, PinEntry, PinKeys, initPinPad, pinGoesOn, pinOnPhone, pinPush, pinRound, setPinFree, usePinFree } from "./pin";
export { usePinDone } from "./pin-done";
export { EmployeeLine, EmployeePick, type Employee } from "./employee-pick";
export { FormSteps, PasswordField } from "./form-steps";
export { CoveredContext, ScanBuffer, sendBadge, sendScan, useScanner, useScanTarget, type ScanTarget } from "./scanner";
export { latinText, otherLayout } from "./i18n/layout";
export { SuggestInput } from "./suggest";
export { ProductResult, ProductSearch } from "./search";
export { TopBarSearch, type SearchRow, type SearchSection } from "./topsearch";
export { PeriodPick, RangeCalendar, monthOf, periodDates, periodOf, periodTerms, periodText, type PeriodValue } from "./period-pick";
export { DateField, PeriodField, dateError, dmy, maskDate, normalizeDate, parseDmy, periodError, quickPeriods } from "./period";
export { keepFullScreen } from "./escape";
export { GroupList, GroupPick, groupsText, type OptionGroup } from "./grouppick";
export { ChangeTable, ItemTable, RecordLinks, type ChangeLine, type ItemLine, type RecordLink } from "./history";
export { PhoneContext, usePhone, type PhoneGoods, type PhoneKit } from "./phone";
export { DataTable, Pager, alignOfTitle, nextSort, sortRows, type Align, type Column, type SortDir, type SortState } from "./table";
export { DutyIcon, DutyList, type DutyRow } from "./duty";
export { BadgeCameraContext, ConfirmDialog, ConfirmPeopleContext, FaceButton, FaceConfirmContext, PinCorner, type ConfirmBy, type ConfirmPeople, type FaceConfirm, useFaceAtOnce } from "./confirm";
export { Code128, Ean13, code128Modules, ean13CheckDigit, ean13Modules } from "./barcode";
export { QrCode, QrPoster, qrModules } from "./qr";
export { PHONE_PLACEHOLDER, currencySign, fold, formatDate, formatDateTime, formatCount, formatMoney, formatPhone, formatPercentBp, formatQty, localDay, parseMoney, phoneError, phoneText, plural, setCurrencySign, signedPercentBp, todayIso } from "./format";
export { DisclosureRow, FormPanel, MoreFields, PanelCancel, PanelRow, PanelSection, PanelTable, PanelValue, ProductSummary, PanelFields, SidePanel, type PanelAction, type PanelPlace } from "./panel";
export { setPageHost, usePageForm } from "./page-form";
export { AppFrame, LinkDot, SectionTabs, Sidebar, TopBar, type Crumb, type MenuMode, type SectionTab, type SidebarItem, type StoreMenuItem } from "./frame";
export {
  ColumnsMenu,
  FilterChips,
  FilterField,
  FilterPanel, filtersDiffer,
  FoundLine,
  ListToolbar,
  MoreMenu,
  DocActions,
  useNarrow,
  PageLead,
  HeadButton, HeadIcon,
  PlusButton,
  Popover,
  StatusPill,
  DocStatus,
  ToolButton,
  type ColumnChoice,
  type MoreItem,
  type PlusItem,
} from "./list";
export { DocHeader, DocSection, DocTotals, DocumentScreen, DoneBanner, LineDoubt, ProductCell, ScreenLoading, StatTiles } from "./document";
export { CardTabsView, type CardTabsBar } from "./card-tabs";
export { CardFields, CardScreen, MoreButton, type CardPhotos } from "./card-screen";
export { BUTTON_KINDS, Checkbox, ChoiceTile, DisclosureHead, Pill, PillRow, RadioList, Segmented } from "./buttons";
export { KitShowcase } from "./kit-showcase";
export { SettingChips, SettingField, SettingHead, SettingHint, SettingLine, SettingOrder, SettingPick, SettingRange, SettingSwitch, SettingText, SettingsColumns, SettingsEntry, SettingsGroup, SettingsName, SettingsPages, type SaveSetting, type SettingOption, type SettingsPager } from "./setting-lines";
export { EntryScreen, SettingsCard, SettingsDock, SettingsFoot, SettingsNote, SettingsRow, SettingsScreen } from "./settings-screen";
export { ExcelSheet, LANDSCAPE_FROM, PrintExportDialog, SheetPages, sheetOrientation, type PrintChoice, type PrintFormOption, type PrintPartOption, type ShareFile, type ShareOutput, type SheetDoc, type SheetSettings } from "./share";
export { DateValue, MoneyValue, PercentValue, SumValue, XLSX_MIME, buildXlsx, buildXlsxBook, cellText, downloadFile, sheetRows, tableSheet, type Cell, type XlsxSheet } from "./xlsx";
export { PhotoPicker, PhotoViewer, SizePills, SizeTable, Stepper, type SizeRow } from "./sizes";
export { setAppIcon } from "./app-icon";
export { BrandMark, LogoEditor, ProfileHead, logoData, prepareLogo } from "./logo";
export { packCrop, unpackCrop, type LogoCrop } from "./logo-crop";
export { labelPaper, listPrinters, localApi, localRetry, logRead, logWrite, openSupportChat, onPrintFailure, openWhatsApp, osNotify, osNotifyAllowed, osSecretGet, osSecretSet, outputFile, outputSheet, shareBytes, shareOnPhone, sharePdf, type AskShare, setSupportMenu, setWindowTitle, printNoFile, printPage, saveBytes, saveFile, savePdf, sheetPaper, type OsNotified, type PrintPaper, type PrintResult, type SystemPrinter, copyText, checkUpdate, downloadUpdate, installUpdate, openUpdatePage, updateState, type AppUpdate } from "./native";
export { CountedInput, MoneyInput, PercentInput, QtyInput, QtyStepper, scrollToFirstError } from "./fields";
export { DEFAULT_NUMBERS, NumberField, NumbersContext, QTY_RULES, moneyRules, numberError, numberField, numberText, parseMoneyField, parseNumber, percentRules, priceDecimals, useNumbers, type NumberRules, type NumberSettings } from "./number";
export { PickList } from "./picklist";
export { ListScreen } from "./list-screen";
export { CurrentPlace, GuideCards, NextStep, PlaceTiles, ProgressBar, SectionBar, StepFoot, StepNav, type GuideStep, type PlaceTile, type StepItem } from "./inventory";
export { LeaveGuardHost, confirmLeave, hasUnsaved, useLeaveGuard } from "./leave";
export { barcodeError, isValidGtin, notFoundText, taxIdError, taxIdForm } from "./codes";
export { PaperBox, PaperGrid } from "./paper";
export { PayLayout, PaySlip, TimesheetGrid, type TimesheetCell } from "./timesheet";
export {
  CheckReceipt,
  PosAsk,
  PosBack,
  PosBills,
  PosConfirm,
  PosCrew,
  PosFill,
  PosItem,
  PosMeta,
  PosNotice,
  PosQty,
  PosShiftText,
  PosToast,
  PosBarButton,
  PosButton,
  PosCard,
  PosChoice,
  PosError,
  PosSlot,
  PosDateField, PosField, PosFold,
  PosFoot,
  PosKey,
  PosLabel,
  PosLines,
  PosLink,
  PosFrameContext,
  type PosFrame,
  PosModal,
  PosNote,
  PosPad,
  PosPay,
  PosPromo,
  PosChecks,
  PosPayMethods,
  PosResult,
  PosResults,
  PosSearchState,
  PosLoading,
  PosMenu,
  PosBarIcon,
  type PosMenuItem,
  PosRow,
  PosScan,
  PosScreen,
  PosSize,
  PosStaff,
  PosStat,
  PosTotal,
  type PosLine,
  type ReceiptLine,
} from "./pos";
export { DEFAULT_THEME, THEMES, ThemePicker, themeOf, type ThemeId } from "./theme";
export { UpdateButton } from "./update";
export { NOTIFY_LEVELS, NOTIFY_SECTIONS, NotifyBanner, NotifyBell, NotifyCenter, NotifyHomeBlock, NotifyLevel, NotifyRow, NotifyText, PosAlert, PosBell, type NotifyItem, type NotifySection } from "./notify";
export { ManyList, type ManyOption } from "./manylist";
export { NOTIFY_CATEGORIES, NOTIFY_TYPES, NotifyChips, NotifyField, AreaTabs, SETTINGS_AREAS, notifyArea, type RoleArea, type SettingsArea, NotifyTypeCard } from "./notify-settings";
export { ChatAnswer, ChatDay, ChatDoc, ChatFeed, ChatFoot, ChatFrame, ChatHello, ChatRate, ChatSources, ChatUser, Composer, FileTiles, KbArticle, KbList, RemovableNote, RichText, TicketMessage, type ChatFile, type ChatRow } from "./assistant";
export { KIT_STRINGS, lang, translator, type KitKey, type Lang, type Vars } from "./i18n";
export { NoBreak } from "./nobreak";
export { ActionRow, CountStepper, EmptyPart, FindField, FormTabs, PickAll, PickHead, QuickPercents, useRowPick } from "./phone-parts";
