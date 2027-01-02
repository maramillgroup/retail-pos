// Клиент API сервера учёта. Типы — из crates/contracts (ts-rs), не пишутся вручную (ТЗ 3.2).
import { journal, pathOf } from "../app/journal";
import { askingUnsent } from "../app/unsent";
import { markOffline, markOnline, setLinkBase, watchLocalSync } from "./link";
import { withForms, withSecurity, type ServerMe } from "./older";
import type { AskInput } from "./generated/AskInput";
import type { AskView } from "./generated/AskView";
import type { Customer } from "./generated/Customer";
import type { CustomerErase } from "./generated/CustomerErase";
import type { CustomerFound } from "./generated/CustomerFound";
import type { CustomerInput } from "./generated/CustomerInput";
import type { CustomerList } from "./generated/CustomerList";
import type { CustomerPurchase } from "./generated/CustomerPurchase";
import type { CustomerEvent } from "./generated/CustomerEvent";
import type { CustomerQuery } from "./generated/CustomerQuery";
import type { CustomerScale } from "./generated/CustomerScale";
import type { CustomerSettings } from "./generated/CustomerSettings";
import type { CustomerSettingsInput } from "./generated/CustomerSettingsInput";
import type { CustomerSettingsView } from "./generated/CustomerSettingsView";
import type { CustomerSize } from "./generated/CustomerSize";
import type { CustomerView } from "./generated/CustomerView";
import type { CheckOrder } from "./generated/CheckOrder";
import type { OrderCancelInput } from "./generated/OrderCancelInput";
import type { OrderGoods } from "./generated/OrderGoods";
import type { OrderInput } from "./generated/OrderInput";
import type { OrderLineView } from "./generated/OrderLineView";
import type { OrderPaidInput } from "./generated/OrderPaidInput";
import type { OrderPick } from "./generated/OrderPick";
import type { OrderQuery } from "./generated/OrderQuery";
import type { OrderQuote } from "./generated/OrderQuote";
import type { OrderQuoteInput } from "./generated/OrderQuoteInput";
import type { ReceiptQuery } from "./generated/ReceiptQuery";
import type { ShiftQuery } from "./generated/ShiftQuery";
import type { OrderRow } from "./generated/OrderRow";
import type { OrderStatusInput } from "./generated/OrderStatusInput";
import type { OrderView } from "./generated/OrderView";
import type { FormField } from "./generated/FormField";
import type { PhoneLink } from "./generated/PhoneLink";
import type { SignupInvite } from "./generated/SignupInvite";
import type { ApiError } from "./generated/ApiError";
import type { CashPayees } from "./generated/CashPayees";
import type { PayEntry } from "./generated/PayEntry";
import type { PayInput } from "./generated/PayInput";
import type { PayLine } from "./generated/PayLine";
import type { PayScheme } from "./generated/PayScheme";
import type { PayrollReopen } from "./generated/PayrollReopen";
import type { Timesheet } from "./generated/Timesheet";
import type { TimesheetDay } from "./generated/TimesheetDay";
import type { TimesheetDayView } from "./generated/TimesheetDayView";
import type { TimesheetFixInput } from "./generated/TimesheetFixInput";
import type { TimesheetRow } from "./generated/TimesheetRow";
import type { NumberSettings } from "./generated/NumberSettings";
import type { OutputInput } from "./generated/OutputInput";
import type { PrintSettings } from "./generated/PrintSettings";
import type { ReceiptSettings } from "./generated/ReceiptSettings";
import type { BackupBlocker } from "./generated/BackupBlocker";
import type { BackupList } from "./generated/BackupList";
import type { BackupView } from "./generated/BackupView";
import type { CompanyDetails } from "./generated/CompanyDetails";
import type { CompanyLogo } from "./generated/CompanyLogo";
import type { StoreLook } from "./generated/StoreLook";
import type { RemoveLineInput } from "./generated/RemoveLineInput";
import type { RestoreInput } from "./generated/RestoreInput";
import type { InventorySettings } from "./generated/InventorySettings";
import type { SalesSettings } from "./generated/SalesSettings";
import type { SecuritySettings } from "./generated/SecuritySettings";
import type { CompanyInput } from "./generated/CompanyInput";
import type { CompanyView } from "./generated/CompanyView";
import type { SupportInfo } from "./generated/SupportInfo";
import type { SupportLogInput } from "./generated/SupportLogInput";
import type { UserPref } from "./generated/UserPref";
import type { UserPrefInput } from "./generated/UserPrefInput";
import type { LocationInput } from "./generated/LocationInput";
import type { LocationView } from "./generated/LocationView";
import type { NewRack } from "./generated/NewRack";
import type { NewZone } from "./generated/NewZone";
import type { PlaceFilter } from "./generated/PlaceFilter";
import type { PlaceGoods } from "./generated/PlaceGoods";
import type { PlaceList } from "./generated/PlaceList";
import type { UnpostCheck } from "./generated/UnpostCheck";
import type { PlaceRow } from "./generated/PlaceRow";
import type { ProductEditInput } from "./generated/ProductEditInput";
import type { ProductEvent } from "./generated/ProductEvent";
import type { ProductFilter } from "./generated/ProductFilter";
import type { ProductScreen } from "./generated/ProductScreen";
import type { ProductSizeView } from "./generated/ProductSizeView";
import type { ProductList } from "./generated/ProductList";
import type { OtherShift } from "./generated/OtherShift";
import type { DutyPerson } from "./generated/DutyPerson";
import type { DutyState } from "./generated/DutyState";
import type { PosState } from "./generated/PosState";
import type { TakeShiftInput } from "./generated/TakeShiftInput";
import type { ShiftView } from "./generated/ShiftView";
import type { StaffOnShift } from "./generated/StaffOnShift";
import type { PromoInput } from "./generated/PromoInput";
import type { PromoKind } from "./generated/PromoKind";
import type { PromoRow } from "./generated/PromoRow";
import type { PromoView } from "./generated/PromoView";
import type { PromoEvent } from "./generated/PromoEvent";
import type { PromoGoods } from "./generated/PromoGoods";
import type { PromoPreview } from "./generated/PromoPreview";
import type { PromoPrice } from "./generated/PromoPrice";
import type { PromoSales } from "./generated/PromoSales";
import type { PromoSalesView } from "./generated/PromoSalesView";
import type { QuoteView } from "./generated/QuoteView";
import type { CartLineView } from "./generated/CartLineView";
import type { Shortage } from "./generated/Shortage";
import type { ApproveInput } from "./generated/ApproveInput";
import type { CheckInput } from "./generated/CheckInput";
import type { CheckView } from "./generated/CheckView";
import type { CheckEvent } from "./generated/CheckEvent";
import type { CheckLineView } from "./generated/CheckLineView";
import type { CheckSummary } from "./generated/CheckSummary";
import type { ReturnInput } from "./generated/ReturnInput";
import type { ReturnQuote } from "./generated/ReturnQuote";
import type { ReturnQuoteInput } from "./generated/ReturnQuoteInput";
import type { CashFixInput } from "./generated/CashFixInput";
import type { CashOpInput } from "./generated/CashOpInput";
import type { CloseShiftInput } from "./generated/CloseShiftInput";
import type { ShiftReport } from "./generated/ShiftReport";
import type { LocalStatus } from "./generated/LocalStatus";
import type { OfflineTest } from "./generated/OfflineTest";
import type { NotificationList } from "./generated/NotificationList";
import type { NotificationView } from "./generated/NotificationView";
import type { NotifyEventSetting } from "./generated/NotifyEventSetting";
import type { NotifySettings } from "./generated/NotifySettings";
import type { NotifyDevice } from "./generated/NotifyDevice";
import type { NotifyDigest } from "./generated/NotifyDigest";
import type { NotifyMine } from "./generated/NotifyMine";
import type { NotifyRoleOption } from "./generated/NotifyRoleOption";
import type { NotifyScope } from "./generated/NotifyScope";
import type { SaveNotifySettings } from "./generated/SaveNotifySettings";
import type { PushInput } from "./generated/PushInput";
import type { PushShown } from "./generated/PushShown";
import type { TelegramCode } from "./generated/TelegramCode";
import type { ReceiptList } from "./generated/ReceiptList";
import type { ReceiptRow } from "./generated/ReceiptRow";
import type { HistoryCard } from "./generated/HistoryCard";
import type { HistoryList } from "./generated/HistoryList";
import type { HistoryLink } from "./generated/HistoryLink";
import type { HistoryOptions } from "./generated/HistoryOptions";
import type { HistoryQuery } from "./generated/HistoryQuery";
import type { HistoryRow } from "./generated/HistoryRow";
import type { ShiftList } from "./generated/ShiftList";
import type { ShiftRowView } from "./generated/ShiftRowView";
import type { ShiftDetail } from "./generated/ShiftDetail";
import type { ExpenseCategory } from "./generated/ExpenseCategory";
import type { ExpenseDue } from "./generated/ExpenseDue";
import type { ExpenseEvent } from "./generated/ExpenseEvent";
import type { ExpenseInput } from "./generated/ExpenseInput";
import type { ExpenseList } from "./generated/ExpenseList";
import type { ExpenseReceipt } from "./generated/ExpenseReceipt";
import type { ExpenseRow } from "./generated/ExpenseRow";
import type { ExpenseView } from "./generated/ExpenseView";
import type { PlanMonth } from "./generated/PlanMonth";
import type { AnalyticsQuery } from "./generated/AnalyticsQuery";
import type { GoodsReport } from "./generated/GoodsReport";
import type { GoodsRow } from "./generated/GoodsRow";
import type { HomeEvent } from "./generated/HomeEvent";
import type { HomeBlock } from "./generated/HomeBlock";
import type { HomeView } from "./generated/HomeView";
import type { IdleRow } from "./generated/IdleRow";
import type { Metric } from "./generated/Metric";
import type { OverviewReport } from "./generated/OverviewReport";
import type { ProfitKpi } from "./generated/ProfitKpi";
import type { SalesKpi } from "./generated/SalesKpi";
import type { SellerRow } from "./generated/SellerRow";
import type { SellersReport } from "./generated/SellersReport";
import type { ShareRow } from "./generated/ShareRow";
import type { SizesReport } from "./generated/SizesReport";
import type { Span } from "./generated/Span";
import type { StockReport } from "./generated/StockReport";
import type { ChartPoint } from "./generated/ChartPoint";
import type { ProfitMonth } from "./generated/ProfitMonth";
import type { ProfitReport } from "./generated/ProfitReport";
import type { CashMove } from "./generated/CashMove";
import type { StaffPerson } from "./generated/StaffPerson";
import type { LinkedCheck } from "./generated/LinkedCheck";
import type { CartLineInput } from "./generated/CartLineInput";
import type { PaymentInput } from "./generated/PaymentInput";
import type { DocumentTotals } from "./generated/DocumentTotals";
import type { MarkupView } from "./generated/MarkupView";
import type { ProductTotals } from "./generated/ProductTotals";
import type { ProductRow } from "./generated/ProductRow";
import type { ProductSizeQty } from "./generated/ProductSizeQty";
import type { BarcodeLookup } from "./generated/BarcodeLookup";
import type { FileRef } from "./generated/FileRef";
import type { ProductCard } from "./generated/ProductCard";
import type { SizeRange } from "./generated/SizeRange";
import type { Suggestions } from "./generated/Suggestions";
import type { ConfirmPerson } from "./generated/ConfirmPerson";
import type { LockScreenUser } from "./generated/LockScreenUser";
import type { FaceEnableRequest } from "./generated/FaceEnableRequest";
import type { FaceLoginRequest } from "./generated/FaceLoginRequest";
import type { FaceConfirm } from "./generated/FaceConfirm";
import type { FaceLoginStart } from "./generated/FaceLoginStart";
import type { FaceStart } from "./generated/FaceStart";
import type { FaceStatus } from "./generated/FaceStatus";
import type { OwnerStore } from "./generated/OwnerStore";
import type { RegisterPeopleRequest } from "./generated/RegisterPeopleRequest";
import type { PhoneCode } from "./generated/PhoneCode";
import type { PhoneCodeCheck } from "./generated/PhoneCodeCheck";
import type { PhoneCodeConnect } from "./generated/PhoneCodeConnect";
import type { PhoneCodeFor } from "./generated/PhoneCodeFor";
import type { PhoneConnected } from "./generated/PhoneConnected";
import type { StoreDevice } from "./generated/StoreDevice";
import type { SecurityOverview } from "./generated/SecurityOverview";
import type { LoginResponse } from "./generated/LoginResponse";
import type { Me } from "./generated/Me";
import type { CreateStoreRequest } from "./generated/CreateStoreRequest";
import type { CreateStoreResponse } from "./generated/CreateStoreResponse";
import type { EmailCodeRequest } from "./generated/EmailCodeRequest";
import type { ResetPasswordRequest } from "./generated/ResetPasswordRequest";
import type { SignupInfo } from "./generated/SignupInfo";
import type { RegisterDeviceRequest } from "./generated/RegisterDeviceRequest";
import type { RegisterDeviceResponse } from "./generated/RegisterDeviceResponse";
import type { RoleSummary } from "./generated/RoleSummary";
import type { RoleDetail } from "./generated/RoleDetail";
import type { SaveRoleRequest } from "./generated/SaveRoleRequest";
import type { DocumentInput } from "./generated/DocumentInput";
import type { DocumentFilter } from "./generated/DocumentFilter";
import type { DocumentList } from "./generated/DocumentList";
import type { DocumentSummary } from "./generated/DocumentSummary";
import type { DocumentView } from "./generated/DocumentView";
import type { HistoryEntry } from "./generated/HistoryEntry";
import type { ImportApplyInput } from "./generated/ImportApplyInput";
import type { ImportCheck } from "./generated/ImportCheck";
import type { ImportFile } from "./generated/ImportFile";
import type { ImportRowInput } from "./generated/ImportRowInput";
import type { ImportRowView } from "./generated/ImportRowView";
import type { SimilarInput } from "./generated/SimilarInput";
import type { SimilarProduct } from "./generated/SimilarProduct";
import type { LabelFields } from "./generated/LabelFields";
import type { LabelItem } from "./generated/LabelItem";
import type { LineInput } from "./generated/LineInput";
import type { LineView } from "./generated/LineView";
import type { NewProductInput } from "./generated/NewProductInput";
import type { NewProductSize } from "./generated/NewProductSize";
import type { CategoryView } from "./generated/CategoryView";
import type { SizeScaleView } from "./generated/SizeScaleView";
import type { References } from "./generated/References";
import type { ReasonView } from "./generated/ReasonView";
import type { RevaluePrice } from "./generated/RevaluePrice";
import type { RevaluePriceInput } from "./generated/RevaluePriceInput";
import type { StockProduct } from "./generated/StockProduct";
import type { StockSku } from "./generated/StockSku";
import type { SupplierView } from "./generated/SupplierView";
import type { SupplierFilter } from "./generated/SupplierFilter";
import type { SupplierInput } from "./generated/SupplierInput";
import type { SupplierList } from "./generated/SupplierList";
import type { SupplierRow } from "./generated/SupplierRow";
import type { UnitView } from "./generated/UnitView";
import type { ZoneView } from "./generated/ZoneView";
import type { Confirmation } from "./generated/Confirmation";
import type { Employee } from "./generated/Employee";
import type { StaffRole } from "./generated/StaffRole";
import type { EmployeeList } from "./generated/EmployeeList";
import type { EmployeeRight } from "./generated/EmployeeRight";
import type { EmployeeView } from "./generated/EmployeeView";
import type { EmployeeShift } from "./generated/EmployeeShift";
import type { EmployeeEvent } from "./generated/EmployeeEvent";
import type { EmployeeChange } from "./generated/EmployeeChange";
import type { EmployeeInput } from "./generated/EmployeeInput";
import type { NewEmployee } from "./generated/NewEmployee";
import type { TemporaryPin } from "./generated/TemporaryPin";
import type { StaffConfirm } from "./generated/StaffConfirm";
import type { CloseAccess } from "./generated/CloseAccess";
import type { BadgesRequest } from "./generated/BadgesRequest";
import type { Badge } from "./generated/Badge";
import type { SearchHit } from "./generated/SearchHit";
import type { SearchResult } from "./generated/SearchResult";
import type { InventoryAdd } from "./generated/InventoryAdd";
import type { InventoryCurrent } from "./generated/InventoryCurrent";
import type { InventoryDiff } from "./generated/InventoryDiff";
import type { InventoryFilter } from "./generated/InventoryFilter";
import type { InventoryBlock } from "./generated/InventoryBlock";
import type { InventoryFound } from "./generated/InventoryFound";
import type { InventoryLine } from "./generated/InventoryLine";
import type { InventoryList } from "./generated/InventoryList";
import type { InventoryMoved } from "./generated/InventoryMoved";
import type { InventoryPlace } from "./generated/InventoryPlace";
import type { InventoryReview } from "./generated/InventoryReview";
import type { InventoryReviewConfirm } from "./generated/InventoryReviewConfirm";
import type { InventoryReviewList } from "./generated/InventoryReviewList";
import type { InventoryReviewRow } from "./generated/InventoryReviewRow";
import type { InventoryRow } from "./generated/InventoryRow";
import type { InventorySheetRow } from "./generated/InventorySheetRow";
import type { InventoryStart } from "./generated/InventoryStart";
import type { InventoryTurn } from "./generated/InventoryTurn";
import type { InventoryView } from "./generated/InventoryView";
import type { AiDialogEdit } from "./generated/AiDialogEdit";
import type { AiDialogRow } from "./generated/AiDialogRow";
import type { AiDialogView } from "./generated/AiDialogView";
import type { AiFile } from "./generated/AiFile";
import type { AiMessageInput } from "./generated/AiMessageInput";
import type { AiMessageView } from "./generated/AiMessageView";
import type { AiSource } from "./generated/AiSource";
import type { AssistantSettings } from "./generated/AssistantSettings";
import type { AiLinks } from "./generated/AiLinks";
import type { AssistantSettingsView } from "./generated/AssistantSettingsView";
import type { AssistantState } from "./generated/AssistantState";
import type { KbArticle } from "./generated/KbArticle";
import type { KbArticleInput } from "./generated/KbArticleInput";
import type { KbList } from "./generated/KbList";
import type { SaveSecuritySettings } from "./generated/SaveSecuritySettings";
import type { NewTicket } from "./generated/NewTicket";
import type { SpeechText } from "./generated/SpeechText";
import type { TicketFilter } from "./generated/TicketFilter";
import type { TicketList } from "./generated/TicketList";
import type { TicketReply } from "./generated/TicketReply";
import type { TicketRow } from "./generated/TicketRow";
import type { TicketView } from "./generated/TicketView";
import { lang, tr } from "../i18n";

export type { AskInput, AskView, FaceStatus, PhoneCode, StoreDevice, SecurityOverview, BackupBlocker, BackupList, BackupView, CompanyDetails, CompanyLogo, StoreLook, InventorySettings, SalesSettings, SecuritySettings, CompanyInput, CompanyView, LockScreenUser, LoginResponse, Me, PrintSettings, ReceiptSettings, RoleDetail, RoleSummary, SaveRoleRequest };
export type {
  AiDialogRow,
  AiDialogView,
  AiFile,
  AiMessageView,
  AiSource,
  AssistantSettings,
  AiLinks,
  AssistantSettingsView,
  AssistantState,
  KbArticle,
  KbArticleInput,
  KbList,
  NewTicket,
  TicketFilter,
  TicketList,
  TicketRow,
  TicketView,
  PromoInput,
  PromoKind,
  PromoRow,
  PromoView,
  PromoEvent,
  PromoGoods,
  PromoPreview,
  PromoPrice,
  PromoSales,
  PromoSalesView,
  Customer,
  CustomerErase,
  CustomerFound,
  CustomerInput,
  CustomerList,
  CustomerPurchase,
  CustomerEvent,
  CustomerQuery,
  CustomerScale,
  CustomerSettings,
  CustomerSettingsView,
  CustomerSize,
  CustomerView,
  CheckOrder,
  OrderCancelInput,
  OrderGoods,
  OrderInput,
  OrderLineView,
  OrderPaidInput,
  OrderPick,
  OrderQuery,
  OrderQuote,
  OrderQuoteInput,
  OrderRow,
  OrderStatusInput,
  OrderView,
  FormField,
  SignupInvite,
  SearchHit,
  SearchResult,
  Employee,
  StaffRole,
  EmployeeList,
  EmployeeRight,
  EmployeeView,
  EmployeeShift,
  EmployeeEvent,
  EmployeeChange,
  EmployeeInput,
  CashPayees,
  PayEntry,
  PayLine,
  PayScheme,
  Timesheet,
  TimesheetDay,
  TimesheetDayView,
  TimesheetRow,
  NewEmployee,
  TemporaryPin,
  StaffConfirm,
  CloseAccess,
  BadgesRequest,
  Badge,
  Confirmation,
  DocumentInput,
  BarcodeLookup,
  DocumentFilter,
  LocationInput,
  LocationView,
  PlaceFilter,
  PlaceGoods,
  PlaceList,
  UnpostCheck,
  PlaceRow,
  ProductEditInput,
  ProductEvent,
  ProductFilter,
  ProductList,
  OtherShift,
  DutyPerson,
  DutyState,
  PosState,
  ShiftView,
  StaffOnShift,
  QuoteView,
  CartLineView,
  Shortage,
  CheckInput,
  CheckView,
  CheckEvent,
  CheckLineView,
  CheckSummary,
  ReturnInput,
  ReturnQuote,
  CashFixInput,
  CashOpInput,
  CloseShiftInput,
  ShiftReport,
  LocalStatus,
  OfflineTest,
  NotificationList,
  NotificationView,
  NotifyEventSetting,
  NotifySettings,
  NotifyDevice,
  NotifyDigest,
  NotifyMine,
  NotifyRoleOption,
  NotifyScope,
  SaveNotifySettings,
  TelegramCode,
  ReceiptList,
  ReceiptRow,
  HistoryCard,
  HistoryLink,
  HistoryList,
  HistoryOptions,
  HistoryQuery,
  HistoryRow,
  ShiftList,
  ShiftRowView,
  ShiftDetail,
  CashMove,
  ExpenseCategory,
  ExpenseDue,
  ExpenseEvent,
  ExpenseInput,
  ExpenseList,
  ExpenseReceipt,
  ExpenseRow,
  ExpenseView,
  PlanMonth,
  AnalyticsQuery,
  GoodsReport,
  GoodsRow,
  HomeEvent,
  HomeBlock,
  HomeView,
  IdleRow,
  Metric,
  OverviewReport,
  ProfitKpi,
  SalesKpi,
  SellerRow,
  SellersReport,
  ShareRow,
  SizesReport,
  Span,
  StockReport,
  ChartPoint,
  ProfitMonth,
  ProfitReport,
  StaffPerson,
  LinkedCheck,
  CartLineInput,
  PaymentInput,
  DocumentTotals,
  MarkupView,
  ProductTotals,
  ProductScreen,
  ProductSizeView,
  ProductRow,
  ProductSizeQty,
  DocumentList,
  DocumentSummary,
  DocumentView,
  HistoryEntry,
  ImportApplyInput,
  ImportCheck,
  ImportFile,
  ImportRowInput,
  ImportRowView,
  SimilarInput,
  SimilarProduct,
  LabelFields,
  LabelItem,
  LineInput,
  LineView,
  NewProductInput,
  NewProductSize,
  CategoryView,
  SizeScaleView,
  ReasonView,
  References,
  RevaluePrice,
  RevaluePriceInput,
  StockProduct,
  StockSku,
  ProductCard,
  SizeRange,
  Suggestions,
  SupplierFilter,
  SupplierInput,
  SupplierList,
  SupplierRow,
  SupplierView,
  UnitView,
  ZoneView,
  InventoryAdd,
  InventoryCurrent,
  InventoryDiff,
  InventoryFilter,
  InventoryBlock,
  InventoryFound,
  InventoryLine,
  InventoryList,
  InventoryMoved,
  InventoryPlace,
  InventoryReview,
  InventoryReviewList,
  InventoryReviewRow,
  InventoryRow,
  InventorySheetRow,
  InventoryTurn,
  InventoryView,
};

/** Шаги инвентаризации: счёт, сверка, проведение. */
export type InventoryStep = "counter" | "place" | "clear" | "release" | "scan" | "add" | "remove" | "undo" | "done" | "finish" | "recount" | "regrade" | "start" | "cancel" | "post";

/** Вид складского документа и его путь в API. */
export type DocKind = "receipts" | "writeoffs" | "revaluations";

// Адрес сервера задаётся при сборке (VITE_API_BASE; установщики — из переменной Actions API_BASE, ADR-0024);
// без него — локальный сервер разработки.
export const API_BASE = (import.meta.env.VITE_API_BASE === "" ? window.location.origin : (import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8080")).replace(/\/$/, "");
setLinkBase(API_BASE);

/** Куда идут запросы: сервер учёта или сервер на ПК (ADR-0044 п. 1). */
let base = API_BASE;
let local = false;

/** Программа работает со своим сервером на ПК: все запросы — к нему; регистрация компьютера — на сервере учёта. */
export function connectLocalServer(url: string) {
  base = url.replace(/\/$/, "");
  local = true;
  setLinkBase(base);
  watchLocalSync(() => api.localStatus());
}

export function isLocalServer() {
  return local;
}

/** Ошибка запроса: код сервера или `offline`, если сервер недоступен. */
export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Через сколько секунд можно повторить: пауза после неверных PIN-кодов. */
    readonly retryAfter: number | null = null,
  ) {
    super(message);
  }
  get offline() {
    return this.code === "offline";
  }
}

/** Программа что-то изменила на сервере. */
export const CHANGED_EVENT = "retail:changed";

const PUSH_SHOWN = "/notify/push/shown";

/** `fresh` — только ответ сервера: без связи последний прочитанный не подставляется. */
type Auth = { device?: string; session?: string; fresh?: boolean };

/** Провести, отменить или удалить документ: на вопрос сервера отвечает сотрудник (ADR-0137). */
async function closing<T>(id: string, send: (query: string) => Promise<T>): Promise<T> {
  const done = await askingUnsent(id, async (q) => ({ value: await send(q) }), (e) => (e instanceof RequestError && e.code === "unsent" ? e.message : null));
  if (!done) throw new RequestError(409, "cancelled", tr("unsent.stopped"));
  return done.value;
}

async function request<T>(method: "GET" | "POST", path: string, auth: Auth, body?: unknown, at = base): Promise<T> {
  // Ошибки, уведомления и названия сервер отдаёт на языке программы (ADR-0048).
  const headers: Record<string, string> = { "accept-language": lang() };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (auth.device) headers["x-device-token"] = auth.device;
  if (auth.session) headers["authorization"] = `Bearer ${auth.session}`;
  let resp: Response;
  try {
    // Мимо сервера ПК — сразу на сервер учёта: выход в сеть закрыт — запрос не уходит, как при обрыве (задача 442).
    if (at !== base && (await api.offlineTest()).on) throw new TypeError("offline");
    resp = await fetch(`${at}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      // Программу закрывают — запрос всё равно доходит.
      keepalive: path === PUSH_SHOWN,
    });
  } catch {
    journal("api", tr("app.offline_request", { method, path: pathOf(path) }));
    markOffline();
    // Нет связи — чтение отдаёт последний ответ сервера: список и карточка остаются на экране, плашка «Нет связи —
    // данные на 13:49» — в каркасе (замечание 142 к b1.6). Изменения не уходят.
    // Тот же список с другим поиском или фильтром, которого ещё не было, — последний ответ этого списка (замечание 192).
    // Общий поиск — только ответ на этот же запрос: чужие находки под набранным текстом — ошибка, а не данные.
    const alike = path.startsWith("/search?") ? undefined : lastGet.get(cacheKey(basePath(path), auth));
    const cached = method === "GET" ? (lastGet.get(cacheKey(path, auth)) ?? alike) : undefined;
    if (cached !== undefined && !auth.fresh) return cached as T;
    throw new RequestError(0, "offline", tr("app.offline_check_internet"));
  }
  markOnline();
  if (resp.status === 204) return undefined as T;
  const text = await resp.text();
  const data: unknown = text ? JSON.parse(text) : null;
  if (!resp.ok) {
    const e = (data ?? {}) as Partial<ApiError>;
    // В журнал — адрес, код и текст ошибки, без тела запроса (ПДн, PIN).
    journal("api", `${method} ${pathOf(path)} — ${resp.status} ${e.code ?? ""} ${e.message ?? ""}`);
    throw new RequestError(resp.status, e.code ?? "error", e.message ?? tr("app.server_error_status", { status: resp.status }), e.retry_after ?? null);
  }
  // Операция проведена — уведомления о ней появятся через пару секунд, не дожидаясь очередной проверки (ADR-0084).
  if (method === "POST" && !/^\/(notify|sync)\/|quote|search/.test(path)) window.dispatchEvent(new Event(CHANGED_EVENT));
  if (method === "GET") {
    const k = cacheKey(path, auth);
    lastGet.delete(k);
    lastGet.set(k, data);
    lastGet.set(cacheKey(basePath(path), auth), data);
    if (lastGet.size > 300) lastGet.delete(lastGet.keys().next().value as string);
  }
  return data as T;
}

/** Файл телом запроса: фото, PDF, Excel, запись голоса. */
async function sendBytes<T>(session: string, path: string, body: Blob, type: string): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(`${base}/api/v1${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${session}`, "accept-language": lang(), "content-type": type },
      body,
    });
  } catch {
    throw new RequestError(0, "offline", tr("app.offline_check_internet"));
  }
  const text = await resp.text();
  // Файл больше предела сервер отклоняет сам, без кода и текста ошибки.
  if (resp.status === 413) throw new RequestError(413, "error", tr("app.file_over_2mb"));
  const data: unknown = text ? JSON.parse(text) : null;
  if (!resp.ok) {
    const e = (data ?? {}) as Partial<ApiError>;
    throw new RequestError(resp.status, e.code ?? "error", e.message ?? tr("app.server_error_status", { status: resp.status }));
  }
  return data as T;
}

/** Последние ответы чтения — только в памяти, на время работы программы; у каждого сотрудника свои. */
const lastGet = new Map<string, unknown>();
const cacheKey = (path: string, auth: Auth) => `${auth.session ?? auth.device ?? ""} ${path}`;
const basePath = (path: string) => `${path.split("?")[0]}?*`;

/** Вкладка «Аналитики» → её отчёт. */
export interface AnalyticsReports {
  overview: OverviewReport;
  goods: GoodsReport;
  stock: StockReport;
  sizes: SizesReport;
  sellers: SellersReport;
}

/** Запрос с файлом в теле или в ответе: копии магазина и выгрузка в Excel. */
async function transfer(path: string, session: string, body: BodyInit, type: string): Promise<Response> {
  let resp: Response;
  try {
    resp = await fetch(`${base}/api/v1${path}`, { method: "POST", headers: { "accept-language": lang(), authorization: `Bearer ${session}`, "content-type": type }, body });
  } catch {
    markOffline();
    throw new RequestError(0, "offline", tr("app.offline_check_internet"));
  }
  markOnline();
  if (resp.ok) return resp;
  const e = (await resp.json().catch(() => ({}))) as Partial<ApiError>;
  journal("api", `POST ${pathOf(path)} — ${resp.status} ${e.code ?? ""} ${e.message ?? ""}`);
  throw new RequestError(resp.status, e.code ?? "error", e.message ?? tr("app.server_error_status", { status: resp.status }));
}

const fileOf = async (path: string, session: string, confirmation: Confirmation) =>
  new Uint8Array(await (await transfer(path, session, JSON.stringify({ confirmation }), "application/json")).arrayBuffer());

export const api = {
  /** Резервные копии магазина и выгрузка (ADR-0068). */
  backups: (session: string) => request<BackupList>("GET", "/backup/list", { session }),
  createBackup: (session: string) => request<BackupView>("POST", "/backup/create", { session }, {}),
  uploadBackup: async (session: string, file: File) => (await (await transfer("/backup/upload", session, file, "application/octet-stream")).json()) as BackupView,
  downloadBackup: (session: string, id: string, by: Confirmation) => fileOf(`/backup/${id}/download`, session, by),
  restoreReady: (session: string) => request<BackupBlocker[]>("GET", "/backup/ready", { session }),
  restoreBackup: (session: string, id: string, input: RestoreInput) => request<unknown>("POST", `/backup/${id}/restore`, { session }, input),
  exportAll: (session: string, by: Confirmation) => fileOf("/backup/export", session, by),
  // Регистрация — всегда на сервере учёта: компьютер связывает с магазином он (ADR-0044 п. 1).
  registerDevice: (req: RegisterDeviceRequest) => request<RegisterDeviceResponse>("POST", "/auth/devices/register", {}, req, API_BASE),
  /** Новый магазин и забытый пароль — до входа, тоже на сервере учёта (ADR-0110). */
  signupInfo: () => request<SignupInfo>("GET", "/owner/signup", {}, undefined, API_BASE),
  createStore: (req: CreateStoreRequest) => request<CreateStoreResponse>("POST", "/owner/signup", {}, req, API_BASE),
  emailCode: (req: EmailCodeRequest) => request<null>("POST", "/owner/code", {}, req, API_BASE),
  resetPassword: (req: ResetPasswordRequest) => request<null>("POST", "/owner/password", {}, req, API_BASE),
  /** Личный телефон сотрудника — одноразовым кодом из его карточки (ADR-0117). */
  phoneCheck: (req: PhoneCodeCheck) => request<PhoneCodeFor>("POST", "/phone/check", {}, req, API_BASE),
  phoneConnect: (req: PhoneCodeConnect) => request<PhoneConnected>("POST", "/phone/connect", {}, req, API_BASE),
  /** Магазины владельца по его e-mail и паролю: какой подключить (ADR-0110). */
  ownerStores: (req: RegisterPeopleRequest) => request<OwnerStore[]>("POST", "/auth/devices/register/stores", {}, req, API_BASE),
  /** Чьё это устройство — сотрудники магазина по e-mail и паролю владельца (ADR-0107). */
  registerPeople: (req: RegisterPeopleRequest) => request<LockScreenUser[]>("POST", "/auth/devices/register/people", {}, req, API_BASE),
  /** Связать базу ПК с сервером учёта: начальная копия данных магазина. */
  localBootstrap: (deviceToken: string) =>
    request<LocalStatus>("POST", "/sync/local/bootstrap", {}, { upstream: API_BASE, device_token: deviceToken }),
  localStatus: () => request<LocalStatus>("GET", "/sync/local/status", {}),
  /** «Имитация отсутствия связи» (задача 442): хранит и исполняет сервер ПК; включает только владелец. */
  offlineTest: () => request<OfflineTest>("GET", "/sync/local/offline-test", {}),
  startOfflineTest: (session: string) => request<OfflineTest>("POST", "/sync/local/offline-test/start", { session }, {}),
  /** «Проверка без PIN-кодов» (ADR-0079): включает владелец своим PIN-кодом, выключить можно без кода. */
  startPinFree: (session: string, by: Confirmation) => request<OfflineTest>("POST", "/sync/local/pin-free/start", { session }, { confirmation: by }),
  stopPinFree: (session: string) => request<OfflineTest>("POST", "/sync/local/pin-free/stop", { session }, {}),
  stopOfflineTest: () => request<OfflineTest>("POST", "/sync/local/offline-test/stop", {}, {}),
  /** Свои уведомления (ADR-0046): центр уведомлений и журнал. */
  notifications: (session: string, q: { unread?: boolean; news?: boolean; open?: boolean; till?: boolean; status?: string | null; section?: string | null; level?: string | null; event?: string | null; q?: string | null; days?: number | null; from?: string | null; to?: string | null; limit?: number } = {}) => {
    const p = new URLSearchParams();
    if (q.unread) p.set("unread", "true");
    if (q.news) p.set("news", "true");
    if (q.open) p.set("open", "true");
    if (q.till) p.set("till", "true");
    if (q.status) p.set("status", q.status);
    if (q.section) p.set("section", q.section);
    if (q.level) p.set("level", q.level);
    if (q.event) p.set("event", q.event);
    if (q.q) p.set("q", q.q);
    if (q.days) p.set("days", String(q.days));
    if (q.from) p.set("from", q.from);
    if (q.to) p.set("to", q.to);
    if (q.limit) p.set("limit", String(q.limit));
    const qs = p.toString();
    return request<NotificationList>("GET", `/notify/notifications${qs ? `?${qs}` : ""}`, { session });
  },
  readNotification: (session: string, id: string) => request<undefined>("POST", `/notify/notifications/${id}/read`, { session }, {}),
  readAllNotifications: (session: string, section: string | null = null, till = false) => request<undefined>("POST", "/notify/read-all", { session }, { section, till }),
  /** «Настройки › Уведомления»: события магазина — с правом «Настройки уведомлений», «Мои устройства» — у каждого. */
  notifySettings: (session: string) => request<NotifySettings>("GET", "/notify/settings", { session }),
  saveNotifySettings: (session: string, body: SaveNotifySettings) => request<NotifySettings>("POST", "/notify/settings", { session }, body),
  /** Telegram: одноразовый код привязки для бота (10 минут) и «Отвязать». */
  telegramCode: (session: string) => request<TelegramCode>("POST", "/notify/telegram/code", { session }, {}),
  telegramUnlink: (session: string) => request<undefined>("POST", "/notify/telegram/unlink", { session }, {}),
  /** Уведомления на заблокированный экран этого телефона (ADR-0104). */
  pushOn: (session: string, sub: PushInput) => request<undefined>("POST", "/notify/push", { session }, sub),
  pushOff: (session: string) => request<undefined>("POST", "/notify/push/off", { session }, {}),
  /** Программа на экране телефона показала уведомления сама (замечание 1117) или её закрыли. */
  pushShown: (session: string, shown: PushShown) => request<undefined>("POST", PUSH_SHOWN, { session }, shown),
  /** Событие, о котором сообщает программа на компьютере: «Принтер не отвечает», «Выгрузка готова». */
  clientNotify: (session: string, event: "system.printer" | "system.export_ready" | "system.pc_server", title: string, sub = "") =>
    request<undefined>("POST", "/notify/client-events", { session }, { event, title, sub }),
  /** «Финансы › Расходы» (ТЗ §9.5; ADR-0067). */
  expenses: (session: string, q: { from?: string; to?: string; month?: string; category?: string; method?: string; q?: string } = {}) => {
    const p = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => Boolean(e[1])));
    const qs = p.toString();
    return request<ExpenseList>("GET", `/money/expenses${qs ? `?${qs}` : ""}`, { session });
  },
  expense: (session: string, id: string) => request<ExpenseView>("GET", `/money/expenses/${id}`, { session }),
  expenseReceipts: (session: string) => request<ExpenseReceipt[]>("GET", "/money/expenses/receipts", { session }),
  /** Новый расход (`version` пуст) или исправление. */
  saveExpense: (session: string, body: ExpenseInput) =>
    request<ExpenseView>("POST", body.version === null ? "/money/expenses" : `/money/expenses/${body.id}`, { session }, body),
  deleteExpense: (session: string, id: string, confirmation: Confirmation | null) =>
    request<undefined>("POST", `/money/expenses/${id}/delete`, { session }, { confirmation }),
  skipExpense: (session: string, plan: PlanMonth) => request<undefined>("POST", "/money/expense-plans/skip", { session }, plan),
  stopExpense: (session: string, planId: string) => request<undefined>("POST", `/money/expense-plans/${planId}/stop`, { session }, {}),
  addExpenseCategory: (session: string, name: string) => request<ExpenseCategory[]>("POST", "/money/expense-categories", { session }, { name }),
  hideExpenseCategory: (session: string, id: string, hidden: boolean) =>
    request<ExpenseCategory[]>("POST", `/money/expense-categories/${id}`, { session }, { hidden }),
  /** «Финансы › Прибыль»; `period` — «ГГГГ-ММ», `quarter`, `year`. */
  profit: (session: string, period: string, compare: string) =>
    request<ProfitReport>("GET", `/money/profit?${new URLSearchParams({ period, compare }).toString()}`, { session }),
  closeMonth: (session: string, month: string, confirmation: Confirmation) =>
    request<ProfitReport>("POST", `/money/months/${month}/close`, { session }, { confirmation }),
  reopenMonth: (session: string, month: string, reason: string, confirmation: Confirmation) =>
    request<ProfitReport>("POST", `/money/months/${month}/reopen`, { session }, { reason, confirmation }),
  /** «Главная» (ТЗ §9.2; ADR-0071): блоки по роли и правам. */
  homeBlocks: (session: string) => request<HomeBlock[]>("GET", "/home/blocks", { session }),
  home: (session: string, period: "day" | "week" | "month") => request<HomeView>("GET", `/home?period=${period}`, { session }),
  /** Отчёты «Аналитики» (ТЗ §9.6). */
  analytics: <K extends keyof AnalyticsReports>(session: string, report: K, q: Partial<AnalyticsQuery>) => {
    const p = new URLSearchParams(Object.entries(q).filter((e): e is [string, string] => Boolean(e[1])));
    return request<AnalyticsReports[K]>("GET", `/analytics/${report}?${p.toString()}`, { session });
  },
  /** Смена целиком (макет ShiftView). */
  shiftDetail: (session: string, id: string) => request<ShiftDetail>("GET", `/pos/shifts/${id}`, { session }),
  /** «Финансы › Касса» — смены (замечания 274 / 324). */
  shifts: (session: string, q: Partial<ShiftQuery> = {}) => {
    const p = new URLSearchParams();
    if (q.from) p.set("from", q.from);
    if (q.to) p.set("to", q.to);
    if (q.q) p.set("q", q.q);
    const qs = p.toString();
    return request<ShiftList>("GET", `/pos/shifts${qs ? `?${qs}` : ""}`, { session });
  },
  /** «Продажи › Чеки» (замечания 274 / 324). */
  receipts: (session: string, q: Partial<ReceiptQuery> = {}) => {
    const p = new URLSearchParams();
    if (q.from) p.set("from", q.from);
    if (q.to) p.set("to", q.to);
    if (q.kind) p.set("kind", q.kind);
    if (q.seller) p.set("seller", q.seller);
    if (q.pay) p.set("pay", q.pay);
    if (q.q) p.set("q", q.q);
    if (q.offset) p.set("offset", String(q.offset));
    const qs = p.toString();
    return request<ReceiptList>("GET", `/pos/receipts${qs ? `?${qs}` : ""}`, { session });
  },
  /** «История» раздела (ADR-0135): `part` — `sales`, `stock`, `money`, `staff`, `settings`. */
  operations: (session: string, part: string, q: Partial<HistoryQuery> = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, String(v));
    const qs = p.toString();
    return request<HistoryList>("GET", `/history/${part}${qs ? `?${qs}` : ""}`, { session });
  },
  operation: (session: string, part: string, id: string) => request<HistoryCard>("GET", `/history/${part}/${id}`, { session }),
  /** «Заблокировать» и «Сменить сотрудника» — в историю; не записалось (нет связи с сервером) — выходу не мешает. */
  left: (session: string, kind: "lock" | "switch") => void request<undefined>("POST", `/auth/logout/${kind}`, { session }).catch(() => undefined),
  /** Общий поиск верхней полосы (ТЗ §9.10): группы — по правам роли. */
  search: (session: string, q: string) => request<SearchResult>("GET", `/search?q=${encodeURIComponent(q)}`, { session }),
  receipt: (session: string, id: string) => request<CheckView>("GET", `/pos/receipts/${id}`, { session }),
  lockScreenUsers: (device: string) => request<LockScreenUser[]>("GET", "/auth/lock-screen/users", { device }),
  loginPin: (device: string, userId: string, pin: string) =>
    request<LoginResponse>("POST", "/auth/login/pin", { device }, { user_id: userId, pin }),
  loginBadge: (device: string, code: string) => request<LoginResponse>("POST", "/auth/login/badge", { device }, { code }),
  /** Вход на телефоне по Face ID (ADR-0096). */
  faceLoginStart: (device: string) => request<FaceLoginStart>("POST", "/auth/login/face/start", { device }, {}),
  faceLogin: (device: string, answer: FaceLoginRequest) => request<LoginResponse>("POST", "/auth/login/face", { device }, answer),
  faceStatus: (session: string) => request<FaceStatus>("GET", "/auth/face", { session }),
  faceStart: (session: string, pin: string) => request<FaceStart>("POST", "/auth/face/start", { session }, { pin }),
  faceEnable: (session: string, key: FaceEnableRequest) => request<undefined>("POST", "/auth/face", { session }, key),
  /** Подтверждение операции по Face ID: ответ телефона меняется на код (ADR-0096). */
  faceConfirmStart: (session: string) => request<FaceLoginStart>("POST", "/auth/confirm/face/start", { session }, {}),
  faceConfirm: (session: string, answer: FaceLoginRequest) => request<FaceConfirm>("POST", "/auth/confirm/face", { session }, answer),
  faceDisable: (session: string) => request<undefined>("POST", "/auth/face/off", { session }, {}),
  me: (session: string) => request<ServerMe>("GET", "/auth/me", { session }).then(withSecurity),
  /** Личные настройки вида сотрудника (ТЗ 6.2 `user_prefs`). */
  prefs: (session: string) => request<UserPref[]>("GET", "/core/prefs", { session }),
  savePref: (session: string, input: UserPrefInput) => request<undefined>("POST", "/core/prefs", { session }, input),
  resetMyTables: (session: string) => request<undefined>("POST", "/core/prefs/reset-tables", { session }, {}),
  /** «Числа и округление» магазина (ADR-0033). */
  numbers: (session: string) => request<NumberSettings>("GET", "/core/settings/numbers", { session }),
  saveNumbers: (session: string, n: NumberSettings) => request<NumberSettings>("POST", "/core/settings/numbers", { session }, n),
  /** Чек магазина: текст внизу, размер текста, логотип (замечание 376). */
  inventorySettings: (session: string) => request<InventorySettings>("GET", "/core/settings/inventory", { session }),
  saveInventorySettings: (session: string, s: InventorySettings) => request<InventorySettings>("POST", "/core/settings/inventory", { session }, s),
  salesSettings: (session: string) => request<SalesSettings>("GET", "/core/settings/sales", { session }),
  saveSalesSettings: (session: string, s: SalesSettings) => request<SalesSettings>("POST", "/core/settings/sales", { session }, s),
  receiptSettings: (session: string) => request<ReceiptSettings>("GET", "/core/settings/receipt", { session }),
  saveReceiptSettings: (session: string, r: Partial<ReceiptSettings>) => request<ReceiptSettings>("POST", "/core/settings/receipt", { session }, r),
  /** Этикетки, метки и документы на А4 — для магазина (ADR-0049). */
  printSettings: (session: string) => request<PrintSettings>("GET", "/core/settings/print", { session }).then(withForms),
  savePrintSettings: (session: string, p: Partial<PrintSettings>) => request<PrintSettings>("POST", "/core/settings/print", { session }, p),
  /** Печать, файл, «Поделиться» — в журнал действий (ТЗ 10.1). */
  output: (session: string, o: OutputInput) => request<undefined>("POST", "/core/output", { session }, o),
  security: (session: string) => request<SecuritySettings>("GET", "/auth/security", { session }),
  saveSecurity: (session: string, s: Partial<SaveSecuritySettings>) => request<SecuritySettings>("POST", "/auth/security", { session }, s),
  securityOverview: (session: string) => request<SecurityOverview>("GET", "/auth/security/overview", { session }),
  changePassword: (session: string, current: string, next: string) =>
    request<undefined>("POST", "/auth/password/change", { session }, { current_password: current, new_password: next }),
  unlinkDevice: (session: string, id: string, confirmation: Confirmation) => request<undefined>("POST", `/auth/devices/${id}/unlink`, { session }, { confirmation }),
  companyDetails: (session: string) => request<CompanyDetails>("GET", "/core/company/details", { session }),
  /** Логотип магазина (ADR-0089). */
  companyLogo: (session: string) => request<CompanyLogo>("GET", "/core/company/logo", { session }),
  saveCompanyLogo: (session: string, l: CompanyLogo) => request<CompanyLogo>("POST", "/core/company/logo", { session }, l),
  /** Анимация и шрифт запуска программы (ADR-0089). */
  storeLook: (session: string) => request<StoreLook>("GET", "/core/company/look", { session }),
  saveStoreLook: (session: string, v: StoreLook) => request<StoreLook>("POST", "/core/company/look", { session }, v),
  saveCompanyDetails: (session: string, d: CompanyDetails) => request<CompanyDetails>("POST", "/core/company/details", { session }, d),
  company: (session: string) => request<CompanyView>("GET", "/core/company", { session }),
  saveCompany: (session: string, c: CompanyInput) => request<CompanyView>("POST", "/core/company", { session }, c),
  /** «Справка»: номер WhatsApp поддержки и отправка журнала (замечания 31, 74 к b1.2). */
  supportInfo: (device: string) => request<SupportInfo>("GET", "/core/support", { device }),
  sendJournal: (device: string, input: SupportLogInput) => request<undefined>("POST", "/core/support/logs", { device }, input),
  changePin: (session: string, currentPin: string, newPin: string) =>
    request<undefined>("POST", "/auth/pin/change", { session }, { current_pin: currentPin, new_pin: newPin }),
  roles: (session: string) => request<RoleSummary[]>("GET", "/auth/roles", { session }),
  /** Кто может подтвердить действие другого сотрудника (замечание 617). */
  confirmers: (session: string) => request<ConfirmPerson[]>("GET", "/auth/confirmers", { session }),
  /**
   * «Отвязать этот компьютер» — PIN-кодом владельца (замечание 5 к b1.5). Сервер на компьютере сначала передаёт серверу
   * учёта всё неотправленное и отключается на нём (замечание 623).
   */
  unlinkDeviceByOwner: (session: string, confirmation: Confirmation) =>
    request<undefined>("POST", isLocalServer() ? "/sync/local/unlink" : "/auth/devices/unlink", { session }, { confirmation }),
  /** Устройства магазина: личные и общие (ADR-0107). Владельца меняет сервер учёта — с компьютера только при связи. */
  devices: (session: string) => request<StoreDevice[]>("GET", "/auth/devices", { session }),
  /** Запрос разрешения на телефон (ADR-0121). */
  ask: (session: string, body: AskInput) => request<AskView>("POST", "/auth/asks", { session }, body),
  askView: (session: string, id: string) => request<AskView>("GET", `/auth/asks/${id}`, { session }),
  askCancel: (session: string, id: string) => request<undefined>("POST", `/auth/asks/${id}/cancel`, { session }, {}),
  askAnswer: (session: string, id: string, allow: boolean, confirmation: Confirmation | null) => request<AskView>("POST", `/auth/asks/${id}/answer`, { session }, { allow, confirmation }),
  phoneCode: (session: string, user: string, confirmation: Confirmation) => request<PhoneCode>("POST", "/auth/devices/codes", { session }, { user_id: user, confirmation }),
  cancelPhoneCode: (session: string, user: string) => request<undefined>("POST", `/auth/devices/codes/${user}/cancel`, { session }, {}),
  setDeviceOwner: (session: string, id: string, owner: string | null, confirmation: Confirmation) =>
    request<undefined>("POST", `/auth/devices/${id}/owner`, { session }, { owner_user_id: owner, confirmation }),
  /** Касса на устройстве: отдельная или общая с магазином (ADR-0141). Меняет сервер учёта — с компьютера только при связи. */
  setDeviceTill: (session: string, id: string, own: boolean, confirmation: Confirmation | null) =>
    request<undefined>("POST", `/auth/devices/${id}/till`, { session }, { own_till: own, confirmation }),
  deleteRole: (session: string, roleId: string, confirmation: Confirmation | null) =>
    request<undefined>("POST", `/auth/roles/${roleId}/delete`, { session }, { confirmation }),
  renameRole: (session: string, roleId: string, name: string) =>
    request<undefined>("POST", `/auth/roles/${roleId}/name`, { session }, { name }),
  role: (session: string, roleId: string) => request<RoleDetail>("GET", `/auth/roles/${roleId}`, { session }),
  createRole: (session: string, name: string, copyFrom: string | null) =>
    request<RoleDetail>("POST", "/auth/roles", { session }, { name, copy_from: copyFrom }),
  saveRole: (session: string, roleId: string, body: SaveRoleRequest) => request<RoleDetail>("POST", `/auth/roles/${roleId}`, { session }, body),

  references: (session: string) => request<References>("GET", "/catalog/references", { session }),
  suppliers: (session: string) => request<SupplierView[]>("GET", "/catalog/suppliers", { session }),
  supplierList: (session: string, f: Partial<SupplierFilter> = {}) => {
    const q = Object.entries(f)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join("&");
    return request<SupplierList>("GET", `/stock/suppliers${q ? `?${q}` : ""}`, { session });
  },
  createSupplier: (session: string, body: SupplierInput) => request<SupplierView>("POST", "/catalog/suppliers", { session }, body),
  updateSupplier: (session: string, id: string, body: SupplierInput) => request<SupplierView>("POST", `/catalog/suppliers/${id}`, { session }, body),
  deleteSupplier: (session: string, id: string) => request<undefined>("POST", `/catalog/suppliers/${id}/delete`, { session }, {}),
  locations: (session: string) => request<ZoneView[]>("GET", "/catalog/locations", { session }),
  placeList: (session: string, f: Partial<PlaceFilter> = {}) => {
    const q = Object.entries(f)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join("&");
    return request<PlaceList>("GET", `/stock/places${q ? `?${q}` : ""}`, { session });
  },
  /** Список товаров магазина: фильтры, «Заканчивается», «Без продаж» и итоги — на сервере (ADR-0026). */
  productList: (session: string, f: Partial<ProductFilter> = {}) => {
    const q = Object.entries(f)
      .filter(([, v]) => v !== null && v !== undefined && v !== "")
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join("&");
    return request<ProductList>("GET", `/stock/catalog${q ? `?${q}` : ""}`, { session });
  },
  // Касса (ADR-0038, ADR-0041) — расчёты и проверки на сервере.
  posState: (session: string) => request<PosState>("GET", "/pos/state", { session }),
  /** Состояние кассы только с сервера: прежний ответ мог быть ещё до открытия смены (замечание 1101). */
  posStateNow: (session: string) => request<PosState>("GET", "/pos/state", { session, fresh: true }),
  /** Наличные на начало сервер берёт сам — остаток прошлой смены этой кассы (ADR-0113). */
  openShift: (session: string, by: Confirmation | null) => request<PosState>("POST", "/pos/shifts/open", { session }, { confirmation: by }),
  /** Продолжить здесь смену, открытую на другом компьютере (ADR-0082). */
  takeShift: (session: string, body: TakeShiftInput) => request<undefined>("POST", isLocalServer() ? "/sync/local/take-shift" : "/sync/phone/take-shift", { session }, body),
  /** «Удаление товара из чека» с подтверждением — в журнал (ADR-0068). */
  removeLine: (session: string, body: RemoveLineInput) => request<undefined>("POST", "/pos/removed-lines", { session }, body),
  /** Кто это — бейдж или PIN сотрудника → имя; ничего не меняет (ADR-0041). */
  identifyStaff: (session: string, confirmation: Confirmation) => request<StaffPerson>("POST", "/pos/staff/identify", { session }, { confirmation }),
  shiftReport: (session: string, typed: { counted?: number | null; z_sum?: number | null } = {}) => {
    const q = [typed.counted != null ? `counted=${typed.counted}` : "", typed.z_sum != null ? `z_sum=${typed.z_sum}` : ""].filter(Boolean).join("&");
    return request<ShiftReport>("GET", `/pos/shifts/current/report${q ? `?${q}` : ""}`, { session });
  },
  setShiftZ: (session: string, shiftId: string, z: { z_sum: number | null; z_number: string | null }) =>
    request<ShiftReport>("POST", `/pos/shifts/${shiftId}/z`, { session }, z),
  searchChecks: (session: string, q: { number: number | null; date: string | null; phone: string | null }) => {
    const p = [q.number != null ? `number=${q.number}` : "", q.date ? `date=${q.date}` : "", q.phone ? `phone=${encodeURIComponent(q.phone)}` : ""].filter(Boolean).join("&");
    return request<CheckSummary[]>("GET", `/pos/checks/search${p ? `?${p}` : ""}`, { session });
  },
  checkByCode: (session: string, code: string) => request<CheckView>("GET", `/pos/checks/by-code/${encodeURIComponent(code)}`, { session }),
  closeShift: (session: string, body: CloseShiftInput) => request<ShiftReport>("POST", "/pos/shifts/current/close", { session }, body),
  /** Без подтверждения — отметить вошедшего (ADR-0113). */
  addStaff: (session: string, confirmation: Confirmation | null) => request<PosState>("POST", "/pos/staff", { session }, { confirmation }),
  /** «На смене» — все сотрудники магазина (ADR-0128); без подтверждения — о себе. */
  duty: (session: string) => request<DutyState>("GET", "/pos/duty", { session, fresh: true }),
  addDuty: (session: string, confirmation: Confirmation | null) => request<DutyState>("POST", "/pos/duty", { session }, { confirmation }),
  endDuty: (session: string, userId: string, confirmation: Confirmation | null) => request<DutyState>("POST", `/pos/duty/${userId}/end`, { session }, { confirmation }),
  quote: (session: string, lines: CartLineInput[], pay: { cash_given?: number | null; cash_part?: number | null; customer_id?: string | null; birthday?: boolean; order_id?: string | null; check_id?: string | null } = {}) =>
    request<QuoteView>("POST", "/pos/quote", { session }, { lines, cash_given: pay.cash_given ?? null, cash_part: pay.cash_part ?? null, customer_id: pay.customer_id ?? null, birthday: pay.birthday ?? false, order_id: pay.order_id ?? null, check_id: pay.check_id ?? null }),
  /** Акции (ТЗ §9.3; ADR-0065); продажи по акциям — касса. */
  promos: (session: string) => request<PromoRow[]>("GET", "/sales/promos", { session }),
  promo: (session: string, id: string) => request<PromoView>("GET", `/sales/promos/${id}`, { session }),
  createPromo: (session: string, body: PromoInput) => request<PromoView>("POST", "/sales/promos", { session }, body),
  updatePromo: (session: string, id: string, body: PromoInput) => request<PromoView>("POST", `/sales/promos/${id}`, { session }, body),
  previewPromo: (session: string, body: PromoInput) => request<PromoPreview>("POST", "/sales/promos/preview", { session }, body),
  finishPromo: (session: string, id: string, confirmation: Confirmation) => request<PromoView>("POST", `/sales/promos/${id}/finish`, { session }, { confirmation }),
  promoPrices: (session: string, products: string[]) => request<PromoPrice[]>("POST", "/sales/promo-prices", { session }, { products }),
  promoSales: (session: string) => request<PromoSales[]>("GET", "/pos/promos", { session }),
  promoSalesOf: (session: string, id: string) => request<PromoSalesView>("GET", `/pos/promos/${id}`, { session }),
  setFiscal: (session: string, id: string, fiscalNumber: string | null) =>
    request<CheckView>("POST", `/pos/checks/${id}/fiscal`, { session }, { fiscal_number: fiscalNumber }),
  /** Ручная скидка или продажа без остатка: бейдж или PIN-код и право проверяет сервер до применения (ADR-0054). */
  approve: (session: string, body: ApproveInput) => request<undefined>("POST", "/pos/approvals", { session }, body),
  createCheck: (session: string, body: CheckInput) => request<CheckView>("POST", "/pos/checks", { session }, body),
  shiftChecks: (session: string) => request<CheckSummary[]>("GET", "/pos/checks", { session }),
  posCheck: (session: string, id: string) => request<CheckView>("GET", `/pos/checks/${id}`, { session }),
  /** Проведён ли чек — прямо у сервера: прежний ответ здесь ввёл бы в заблуждение (замечание 1101). */
  posCheckNow: (session: string, id: string) => request<CheckView>("GET", `/pos/checks/${id}`, { session, fresh: true }),
  /** «Печать копии» — строкой в «Историю» чека: из кассы и из карточки чека (замечание 420). */
  checkPrinted: (session: string, id: string) => request<undefined>("POST", `/pos/checks/${id}/printed`, { session }, {}),
  receiptPrinted: (session: string, id: string) => request<undefined>("POST", `/pos/receipts/${id}/printed`, { session }, {}),
  /** «Продолжить» отложенный чек; отложен на другом устройстве — переходит сюда под новым id (ADR-0141). */
  resumeHeld: (session: string, id: string) => request<CheckView>("POST", `/pos/checks/${id}/resume`, { session }, {}),
  deleteHeld: (session: string, id: string, confirmation: Confirmation | null = null) =>
    request<undefined>("POST", `/pos/checks/${id}/delete-held`, { session }, { confirmation }),
  /** Сколько и чем вернуть — до подтверждения (замечание 417). */
  quoteReturn: (session: string, body: ReturnQuoteInput) => request<ReturnQuote>("POST", "/pos/returns/quote", { session }, body),
  returnCheck: (session: string, body: ReturnInput) => request<CheckView>("POST", "/pos/returns", { session }, body),
  /** Причины изъятия, у которых выбирают сотрудника, и сотрудники (ADR-0070). */
  cashPayees: (session: string) => request<CashPayees>("GET", "/pos/cash-ops/payees", { session }),
  cashFix: (session: string, body: CashFixInput) => request<PosState>("POST", "/pos/cash-fix", { session }, body),
  cashOp: (session: string, body: CashOpInput) => request<PosState>("POST", "/pos/cash-ops", { session }, body),
  /** Итоги выбранных товаров при тех же фильтрах — считает сервер (замечание 227). */
  productTotals: (session: string, f: Partial<ProductFilter>, ids: string[]) => {
    const q = Object.entries(f)
      .filter(([, v]) => v !== null && v !== undefined && v !== "")
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join("&");
    return request<ProductTotals>("POST", `/stock/catalog/totals${q ? `?${q}` : ""}`, { session }, { ids });
  },
  /** Итоги выбранных документов — считает сервер (замечание 227). */
  documentTotals: (session: string, kind: DocKind, ids: string[]) => request<DocumentTotals>("POST", `/stock/${kind}/totals`, { session }, { ids }),
  /** Наценка в окне товара — считает сервер (замечание 227). */
  markup: (session: string, unitCost: number, salePrice: number) =>
    request<MarkupView>("POST", "/stock/calc/markup", { session }, { unit_cost: unitCost, sale_price: salePrice }),
  /** Карточка товара для экрана: остатки, закупочная по праву, история (ADR-0027). */
  productScreen: (session: string, id: string) => request<ProductScreen>("GET", `/stock/products/${id}/card`, { session }),
  /** Место размера в карточке (ADR-0036 п. 7). */
  setSizeLocation: (session: string, id: string, sku: string, locationId: string | null) =>
    request<ProductScreen>("POST", `/stock/products/${id}/sizes/${sku}/location`, { session }, { location_id: locationId }),
  productHistory: (session: string, id: string) => request<ProductEvent[]>("GET", `/stock/products/${id}/history`, { session }),
  editProduct: (session: string, id: string, body: ProductEditInput) => request<ProductScreen>("POST", `/stock/products/${id}`, { session }, body),
  placeGoods: (session: string, id: string) => request<PlaceGoods[]>("GET", `/stock/places/${id}/goods`, { session }),
  createZone: (session: string, body: NewZone) => request<ZoneView>("POST", "/catalog/locations/zones", { session }, body),
  createRack: (session: string, body: NewRack) => request<LocationView[]>("POST", "/catalog/locations/racks", { session }, body),
  createPlace: (session: string, body: LocationInput) => request<LocationView>("POST", "/catalog/locations", { session }, body),
  updatePlace: (session: string, id: string, body: LocationInput) => request<undefined>("POST", `/catalog/locations/${id}`, { session }, body),
  disablePlace: (session: string, id: string) => request<undefined>("POST", `/catalog/locations/${id}/disable`, { session }, {}),
  placeLabelsPrinted: (session: string, ids: string[]) => request<undefined>("POST", "/catalog/locations/labels-printed", { session }, { ids }),
  // Персонал (ADR-0050): временный PIN-код и новые бейджи сервер отдаёт один раз.
  /** «Табель и зарплата» (ТЗ §9.7; ADR-0070); месяц «ГГГГ-ММ», пусто — текущий. */
  timesheet: (session: string, month: string) => request<Timesheet>("GET", `/staff/timesheet${month ? `?month=${month}` : ""}`, { session }),
  timesheetDay: (session: string, user: string, day: string) => request<TimesheetDayView>("GET", `/staff/timesheet/${user}/${day}`, { session }),
  fixTimesheetDay: (session: string, user: string, day: string, body: TimesheetFixInput) => request<undefined>("POST", `/staff/timesheet/${user}/${day}`, { session }, body),
  savePayScheme: (session: string, user: string, body: PayScheme) => request<undefined>("POST", `/staff/employees/${user}/schemes`, { session }, body),
  deletePayScheme: (session: string, user: string, id: string) => request<undefined>("POST", `/staff/employees/${user}/schemes/${id}/delete`, { session }, {}),
  /** Выплата, премия или удержание. */
  payEntry: (session: string, body: PayInput) => request<undefined>("POST", "/staff/payroll/entries", { session }, body),
  cancelPayEntry: (session: string, id: string, confirmation: Confirmation) =>
    request<undefined>("POST", `/staff/payroll/entries/${id}/cancel`, { session }, { confirmation } satisfies StaffConfirm),
  closePayroll: (session: string, month: string, confirmation: Confirmation) =>
    request<Timesheet>("POST", `/staff/payroll/months/${month}/close`, { session }, { confirmation } satisfies StaffConfirm),
  reopenPayroll: (session: string, month: string, reason: string, confirmation: Confirmation) =>
    request<Timesheet>("POST", `/staff/payroll/months/${month}/reopen`, { session }, { reason, confirmation } satisfies PayrollReopen),
  employees: (session: string) => request<EmployeeList>("GET", "/staff/employees", { session }),
  employee: (session: string, id: string) => request<EmployeeView>("GET", `/staff/employees/${id}`, { session }),
  createEmployee: (session: string, body: EmployeeInput) => request<NewEmployee>("POST", "/staff/employees", { session }, body),
  updateEmployee: (session: string, id: string, body: EmployeeInput) => request<undefined>("POST", `/staff/employees/${id}`, { session }, body),
  setEmployeeRight: (session: string, id: string, right: EmployeeRight) => request<EmployeeView>("POST", `/staff/employees/${id}/rights`, { session }, right),
  resetEmployeePin: (session: string, id: string, confirmation: Confirmation) =>
    request<TemporaryPin>("POST", `/staff/employees/${id}/pin`, { session }, { confirmation } satisfies StaffConfirm),
  closeAccess: (session: string, id: string, body: CloseAccess) => request<undefined>("POST", `/staff/employees/${id}/close`, { session }, body),
  openAccess: (session: string, id: string, confirmation: Confirmation) =>
    request<TemporaryPin>("POST", `/staff/employees/${id}/open`, { session }, { confirmation } satisfies StaffConfirm),
  issueBadges: (session: string, body: BadgesRequest) => request<Badge[]>("POST", "/staff/badges", { session }, body),
  // Покупатели (ADR-0066): список, карточка, поиск на кассе, приглашение и настройки.
  customers: (session: string, q: Partial<CustomerQuery> = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, String(v));
    const qs = p.toString();
    return request<CustomerList>("GET", `/sales/customers${qs ? `?${qs}` : ""}`, { session });
  },
  customer: (session: string, id: string) => request<CustomerView>("GET", `/sales/customers/${id}`, { session }),
  updateCustomer: (session: string, id: string, body: CustomerInput) => request<undefined>("POST", `/sales/customers/${id}`, { session }, body),
  eraseCustomer: (session: string, id: string, confirmation: Confirmation) =>
    request<undefined>("POST", `/sales/customers/${id}/erase`, { session }, { confirmation } satisfies CustomerErase),
  findCustomers: (session: string, phone: string) => request<CustomerFound[]>("GET", `/sales/customers/find?phone=${encodeURIComponent(phone)}`, { session }),
  foundCustomer: (session: string, id: string) => request<CustomerFound>("GET", `/sales/customers/find/${id}`, { session }),
  /** Страница программы для телефона со значком магазина (ADR-0111). */
  phoneLink: (device: string) => request<PhoneLink>("GET", "/sales/phone-page", { device }),
  signupInvite: (session: string) => request<SignupInvite>("GET", "/sales/customers/invite", { session }),
  customerSettings: (session: string) => request<CustomerSettingsView>("GET", "/sales/customers/settings", { session }),
  saveCustomerSettings: (session: string, body: Partial<CustomerSettingsInput>) => request<CustomerSettingsView>("POST", "/sales/customers/settings", { session }, body),
  // Заказы онлайн (ADR-0072).
  orders: (session: string, q: Partial<OrderQuery> = {}) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) p.set(k, v);
    const qs = p.toString();
    return request<OrderRow[]>("GET", `/sales/orders${qs ? `?${qs}` : ""}`, { session });
  },
  order: (session: string, id: string) => request<OrderView>("GET", `/sales/orders/${id}`, { session }),
  quoteOrder: (session: string, body: OrderQuoteInput) => request<OrderQuote>("POST", "/sales/orders/quote", { session }, body),
  createOrder: (session: string, body: OrderInput) => request<OrderView>("POST", "/sales/orders", { session }, body),
  updateOrder: (session: string, id: string, body: OrderInput) => request<OrderView>("POST", `/sales/orders/${id}`, { session }, body),
  setOrderStatus: (session: string, id: string, body: OrderStatusInput) => request<OrderView>("POST", `/sales/orders/${id}/status`, { session }, body),
  pickOrder: (session: string, id: string, body: OrderPick) => request<OrderView>("POST", `/sales/orders/${id}/pick`, { session }, body),
  setOrderPaid: (session: string, id: string, body: OrderPaidInput) => request<OrderView>("POST", `/sales/orders/${id}/paid`, { session }, body),
  cancelOrder: (session: string, id: string, body: OrderCancelInput) => request<OrderView>("POST", `/sales/orders/${id}/cancel`, { session }, body),
  searchProducts: (session: string, q: string) =>
    request<StockProduct[]>("GET", `/stock/products?q=${encodeURIComponent(q)}`, { session }),
  documents: (session: string, kind: DocKind, filter: Partial<DocumentFilter> = {}) => {
    const q = Object.entries(filter)
      .filter(([, v]) => v !== null && v !== undefined && v !== "")
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join("&");
    return request<DocumentList>("GET", `/stock/${kind}${q ? `?${q}` : ""}`, { session });
  },
  // Инвентаризация (ADR-0052): каждый шаг счёта возвращает документ целиком.
  inventories: (session: string, filter: Partial<InventoryFilter> = {}) => {
    const q = Object.entries(filter)
      .filter(([, v]) => v !== null && v !== undefined && v !== "")
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
      .join("&");
    return request<InventoryList>("GET", `/stock/inventories${q ? `?${q}` : ""}`, { session });
  },
  inventory: (session: string, id: string) => request<InventoryView>("GET", `/stock/inventories/${id}`, { session }),
  /** Что мешает начать счёт; `null` — ничего (замечание 480). */
  inventoryBlock: (session: string, kind: string, except?: string) => request<InventoryBlock | null>("GET", `/stock/inventories/can-start?kind=${kind}${except ? `&except=${except}` : ""}`, { session }),
  startInventory: (session: string, body: InventoryStart) => request<InventoryView>("POST", "/stock/inventories", { session }, body),
  /** «Продолжить здесь» (ADR-0063): забрать документ, начатый на другом компьютере. */
  inventoryStep: (session: string, id: string, step: InventoryStep, body: unknown = {}) =>
    closing(id, (q) => request<InventoryView>("POST", `/stock/inventories/${id}/${step}${q}`, { session }, body)),
  deleteInventory: (session: string, id: string) => closing(id, (q) => request<undefined>("POST", `/stock/inventories/${id}/delete${q}`, { session }, {})),
  inventoryGoods: (session: string, q: string) => request<InventoryFound[]>("GET", `/stock/inventories/goods?q=${encodeURIComponent(q)}`, { session }),
  /** Строки печатных форм: `sheet` — «Лист счёта» без количества, `act` — опись. */
  inventorySheet: (session: string, id: string, form: "sheet" | "act") => request<InventorySheetRow[]>("GET", `/stock/inventories/${id}/${form}`, { session }),
  inventoryReviews: (session: string) => request<InventoryReviewList>("GET", "/stock/inventory-reviews", { session }),
  confirmReviews: (session: string, body: InventoryReviewConfirm) => request<InventoryReviewList>("POST", "/stock/inventory-reviews/confirm", { session }, body),
  rejectReviews: (session: string, body: InventoryReviewConfirm) => request<InventoryReviewList>("POST", "/stock/inventory-reviews/reject", { session }, body),
  /** `fresh` — только ответ сервера: без связи — ошибка, а не прошлый ответ. */
  document: (session: string, id: string, fresh = false) => request<DocumentView>("GET", `/stock/documents/${id}`, { session, fresh }),
  createDocument: (session: string, kind: DocKind, body: DocumentInput) =>
    request<DocumentView>("POST", `/stock/${kind}`, { session }, body),
  saveDocument: (session: string, kind: DocKind, id: string, body: DocumentInput) =>
    request<DocumentView>("POST", `/stock/${kind}/${id}`, { session }, body),
  addNewProduct: (session: string, id: string, body: NewProductInput) =>
    request<DocumentView>("POST", `/stock/receipts/${id}/products`, { session }, body),
  deleteDocument: (session: string, kind: DocKind, id: string) =>
    closing(id, (q) => request<undefined>("POST", `/stock/${kind}/${id}/delete${q}`, { session }, {})),
  /** Пустой черновик, с которого ушли: сервер удалит его, только если он всё ещё пуст и начат этим сотрудником. */
  dropEmptyDraft: (session: string, kind: DocKind, id: string) => request<undefined>("POST", `/stock/${kind}/${id}/delete?empty=true`, { session }, {}),
  postDocument: (session: string, kind: DocKind, id: string, confirmation: Confirmation | null) =>
    closing(id, (q) => request<DocumentView>("POST", `/stock/${kind}/${id}/post${q}`, { session }, { confirmation })),
  /** Новая цена переоценки по проценту или процент по цене — считает сервер (ADR-0022 п. 3). */
  revaluePrice: (session: string, input: RevaluePriceInput) => request<RevaluePrice>("POST", "/stock/revaluations/price", { session }, input),
  unpostCheck: (session: string, id: string) => request<UnpostCheck>("GET", `/stock/documents/${id}/unpost-check`, { session }),
  unpostDocument: (session: string, id: string, confirmation: Confirmation | null, reason: string) =>
    closing(id, (q) => request<DocumentView>("POST", `/stock/documents/${id}/unpost${q}`, { session }, { confirmation, reason })),
  history: (session: string, id: string) => request<HistoryEntry[]>("GET", `/stock/documents/${id}/history`, { session }),
  labels: (session: string, id: string) => request<LabelItem[]>("GET", `/stock/documents/${id}/labels`, { session }),
  /** Этикетки выбранных размеров без документа. */
  labelsOf: (session: string, skuIds: string[], byStock = false) => request<LabelItem[]>("GET", `/stock/labels?skus=${skuIds.join(",")}${byStock ? "&by_stock=true" : ""}`, { session }),
  /** Поля видов этикеток, запомненные для магазина (ADR-0025 п. 5). */
  labelFields: (session: string) => request<LabelFields[]>("GET", "/stock/label-settings", { session }),
  saveLabelFields: (session: string, f: LabelFields) => request<LabelFields[]>("POST", "/stock/label-settings", { session }, f),
  labelsPrinted: (session: string, id: string, count: number, printer: string | null) =>
    request<undefined>("POST", `/stock/documents/${id}/labels-printed`, { session }, { count, printer }),

  product: (session: string, id: string) => request<ProductCard>("GET", `/catalog/products/${id}`, { session }),
  barcode: (session: string, code: string) => request<BarcodeLookup>("GET", `/catalog/barcodes/${encodeURIComponent(code)}`, { session }),
  suggestions: (session: string) => request<Suggestions>("GET", "/catalog/suggestions", { session }),
  sizeRange: (session: string, categoryId: string, typeName: string) =>
    request<SizeRange | null>(
      "GET",
      `/stock/size-range?category_id=${encodeURIComponent(categoryId)}&type_name=${encodeURIComponent(typeName)}`,
      { session },
    ),
  replaceNewProduct: (session: string, id: string, productId: string, body: NewProductInput) =>
    request<DocumentView>("POST", `/stock/receipts/${id}/products/${productId}`, { session }, body),

  /** Фото (ТЗ 9.4): тело — сам файл; ответ — id файла. */
  uploadFile: (session: string, file: Blob) => sendBytes<FileRef>(session, "/core/files", file, file.type || "application/octet-stream"),
  /** Загрузка прихода из Excel (ADR-0028): файл телом запроса — заголовки, поля по ним и строки как в файле. */
  importFile: (session: string, receiptId: string, file: File) =>
    sendBytes<ImportFile>(session, `/stock/receipts/${receiptId}/import/file?name=${encodeURIComponent(file.name)}`, file, "application/octet-stream"),
  /** Товары с тем же заводским артикулом (ADR-0083). */
  similarProducts: (session: string, receiptId: string, body: SimilarInput) =>
    request<SimilarProduct[]>("POST", `/stock/receipts/${receiptId}/similar`, { session }, body),
  importCheck: (session: string, receiptId: string, rows: ImportRowInput[]) =>
    request<ImportCheck>("POST", `/stock/receipts/${receiptId}/import/check`, { session }, { rows }),
  importApply: (session: string, receiptId: string, body: ImportApplyInput) =>
    request<DocumentView>("POST", `/stock/receipts/${receiptId}/import`, { session }, body),
  /** Фото для показа: файл просят с токеном сессии, поэтому — через адрес Blob. */
  fileUrl: async (session: string, id: string): Promise<string> => {
    const resp = await fetch(`${base}/api/v1/core/files/${id}`, { headers: { authorization: `Bearer ${session}` } });
    if (!resp.ok) throw new RequestError(resp.status, "error", tr("common.photo_not_loaded"));
    return URL.createObjectURL(await resp.blob());
  },

  /** Содержимое файла — для «Сохранить». */
  fileBytes: async (session: string, id: string): Promise<Uint8Array> => {
    const resp = await fetch(`${base}/api/v1/core/files/${id}`, { headers: { authorization: `Bearer ${session}` } });
    if (!resp.ok) throw new RequestError(resp.status, "error", tr("app.server_error_status", { status: resp.status }));
    return new Uint8Array(await resp.arrayBuffer());
  },
  /** Помощник (ТЗ §9.8; ADR-0069): диалоги, вложения, голос. */
  assistant: (session: string) => request<AssistantState>("GET", "/assistant/state", { session }),
  aiDialogs: (session: string, q: string) => request<AiDialogRow[]>("GET", `/assistant/dialogs${q ? `?q=${encodeURIComponent(q)}` : ""}`, { session }),
  aiDialog: (session: string, id: string) => request<AiDialogView>("GET", `/assistant/dialogs/${id}`, { session }),
  newAiDialog: (session: string, kind: "chat" | "receipt") => request<AiDialogView>("POST", "/assistant/dialogs", { session }, { kind }),
  editAiDialog: (session: string, id: string, edit: AiDialogEdit) => request<undefined>("POST", `/assistant/dialogs/${id}`, { session }, edit),
  deleteAiDialog: (session: string, id: string) => request<undefined>("POST", `/assistant/dialogs/${id}/delete`, { session }, {}),
  askAssistant: (session: string, id: string, body: AiMessageInput) => request<AiDialogView>("POST", `/assistant/dialogs/${id}/messages`, { session }, body),
  rateAnswer: (session: string, id: string, rating: number | null) => request<undefined>("POST", `/assistant/messages/${id}/rating`, { session }, { rating }),
  /** Файл к сообщению или обращению: фото или PDF до 2 МБ. */
  attachFile: (session: string, file: Blob, name: string) => sendBytes<AiFile>(session, `/assistant/files?q=${encodeURIComponent(name)}`, file, file.type),
  speechText: (session: string, wav: Blob) => sendBytes<SpeechText>(session, "/assistant/speech", wav, "audio/wav"),
  /** База знаний. */
  kb: (session: string, q: string) => request<KbList>("GET", `/assistant/kb${q ? `?q=${encodeURIComponent(q)}` : ""}`, { session }),
  kbArticle: (session: string, key: string) => request<KbArticle>("GET", `/assistant/kb/${key}`, { session }),
  saveKbArticle: (session: string, key: string | null, body: KbArticleInput) => request<KbArticle>("POST", `/assistant/kb${key ? `/${key}` : ""}`, { session }, body),
  /** Своя статья удаляется, изменённая статья программы — возвращается к исходной. */
  deleteKbArticle: (session: string, key: string) => request<undefined>("POST", `/assistant/kb/${key}/delete`, { session }, {}),
  voteKbArticle: (session: string, key: string, helpful: boolean | null) => request<undefined>("POST", `/assistant/kb/${key}/vote`, { session }, { helpful }),
  /** Обращения в поддержку. */
  tickets: (session: string, f: TicketFilter) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) p.set(k, String(v));
    const qs = p.toString();
    return request<TicketList>("GET", `/assistant/tickets${qs ? `?${qs}` : ""}`, { session });
  },
  ticket: (session: string, id: string) => request<TicketView>("GET", `/assistant/tickets/${id}`, { session }),
  newTicket: (session: string, body: NewTicket) => request<TicketView>("POST", "/assistant/tickets", { session }, body),
  replyTicket: (session: string, id: string, body: TicketReply) => request<TicketView>("POST", `/assistant/tickets/${id}/messages`, { session }, body),
  assistantSettings: (session: string) => request<AssistantSettingsView>("GET", "/assistant/settings", { session }),
  aiLinks: (session: string) => request<AiLinks>("GET", "/assistant/links", { session }),
  revokeAiLink: (session: string, id: string) => request<undefined>("POST", `/assistant/links/${id}/revoke`, { session }, {}),
  saveAssistantSettings: (session: string, body: AssistantSettings) => request<undefined>("POST", "/assistant/settings", { session }, body),
  /** Сомнительные строки прихода из накладной проверены — подсветка снимается. */
  linesChecked: (session: string, id: string, skuIds: string[]) => request<DocumentView>("POST", `/stock/receipts/${id}/checked`, { session }, { sku_ids: skuIds }),
};
