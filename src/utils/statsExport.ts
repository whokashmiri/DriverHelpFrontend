// utils/statsExport.ts
//
// Performance report + detailed orders export for the mobile app.
// Mirrors tosh-web/src/utils/statsExport.ts so both produce the same report.
// Image export is rendered by components/stats/ReportImageView and captured
// with react-native-view-shot; this module builds the data and the Excel files.

import AsyncStorage from "@react-native-async-storage/async-storage";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import XLSX from "xlsx-js-style";

import type { VehicleType } from "../types/driver";
import type { OrderCancellationReason, OrderStatus } from "../types/order";
import type { StatsPeriod } from "../types/stats";

/* =========================================================
   TYPES
========================================================= */

/** image / excel = performance report; orders = detailed order list. */
export type ExportFormat = "image" | "excel" | "orders";

/** Preset periods plus a supervisor-picked date range. */
export type ExportPeriod = StatsPeriod | "custom";

/** Inclusive date range, both ends as YYYY-MM-DD (Riyadh). */
export interface DateRange {
  from: string;
  to: string;
}

export type ReportLang = "ar" | "en";
export type RowStatus = "superior" | "met" | "low" | "absent";

export interface ReportDriverInput {
  name: string;
  vehicleType?: VehicleType | null;
  delivered: number;
}

export interface ReportRow {
  name: string;
  vehicleType: VehicleType | null;
  target: number;
  achieved: number;
  diff: number;
  status: RowStatus;
}

export interface ReportData {
  lang: ReportLang;
  period: ExportPeriod;
  bikeTarget: number;
  carTarget: number;
  dateLabel: string;
  singleDay: boolean;
  fileTag: string;
  rows: ReportRow[];
}

export interface DailyTargets {
  bike: number;
  car: number;
}

export interface ExportOrderRider {
  _id: string;
  name?: string;
  shortName?: string | null;
  vehicleType?: VehicleType | null;
}

export interface ExportOrder {
  _id: string;
  orderId: number | null;
  rider: ExportOrderRider | string | null;
  status: OrderStatus;
  pickupTime: string;
  deliveryTime: string | null;
  actualDeliveryTime?: string | null;
  durationSeconds: number | null;
  pickupPhoto?: { url: string } | null;
  deliveryPhoto?: { url: string } | null;
  cancellationReason: OrderCancellationReason | null;
  cancellationNotes?: string;
  cancellationPhotos?: { url: string }[];
  cancelledAt: string | null;
  notes?: string;
  createdAt: string;
}

export interface SupervisorOrdersExportResponse {
  success: boolean;
  timezone: string;
  range: { from: string; to: string };
  total: number;
  truncated: boolean;
  orders: ExportOrder[];
}

/* =========================================================
   CONSTANTS
========================================================= */

/** Saudi Arabia is UTC+3 all year (no DST). */
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

const TARGETS_STORAGE_KEY = "statsExportTargets";

export const DEFAULT_TARGETS: DailyTargets = {
  bike: 15,
  car: 17,
};

export const REPORT_COLORS = {
  titleBg: "#222D3B",
  titleText: "#FFFFFF",
  infoBg: "#DCE3EC",
  infoText: "#1F2A37",
  headerBg: "#3A4A5E",
  headerText: "#FFFFFF",
  grid: "#B7C2CE",
  rowText: "#000000",
  rows: {
    superior: { bg: "#00FF00", status: "#2F6B1F", achieved: "#2F6B1F" },
    met: { bg: "#00FF00", status: "#2F6B1F", achieved: "#2F6B1F" },
    low: { bg: "#FF9900", status: "#4A3000", achieved: "#7A3E00" },
    absent: { bg: "#FF0000", status: "#5C0000", achieved: "#5C0000" },
  } satisfies Record<
    RowStatus,
    { bg: string; status: string; achieved: string }
  >,
};

export const REPORT_TEXT = {
  ar: {
    title: {
      today: "تقرير الأداء اليومي للمناديب",
      week: "تقرير الأداء الأسبوعي للمناديب",
      month: "تقرير الأداء الشهري للمناديب",
      custom: "تقرير أداء المناديب",
    },
    bikeTarget: "تارقت الدباب",
    carTarget: "تارقت السيارة",
    orders: "طلب",
    date: "التاريخ",
    perDay: "يومياً",
    headers: [
      "#",
      "اسم المندوب",
      "المركبة",
      "التارقت",
      "المنجز",
      "التقييم والحالة",
    ],
    bike: "دباب",
    car: "سيارة",
    superior: "أداء متفوق",
    met: "تم تحقيق الهدف",
    low: "الهدف منخفض",
    absent: "غياب / غير نشط",
    sheet: "تقرير الأداء",
  },
  en: {
    title: {
      today: "Daily Driver Performance Report",
      week: "Weekly Driver Performance Report",
      month: "Monthly Driver Performance Report",
      custom: "Driver Performance Report",
    },
    bikeTarget: "Bike Target",
    carTarget: "Car Target",
    orders: "orders",
    date: "Date",
    perDay: "per day",
    headers: [
      "#",
      "Driver Name",
      "Vehicle",
      "Target",
      "Achieved",
      "Evaluation & Status",
    ],
    bike: "Bike",
    car: "Car",
    superior: "Outstanding",
    met: "Target Met",
    low: "Below Target",
    absent: "Absent / Inactive",
    sheet: "Performance Report",
  },
} as const;

const STATUS_ICON: Record<RowStatus, string> = {
  superior: "🏆",
  met: "✅",
  low: "⚠️",
  absent: "⛔",
};

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/* =========================================================
   TARGETS (persisted)
========================================================= */

export async function loadTargets(): Promise<DailyTargets> {
  try {
    const raw = await AsyncStorage.getItem(TARGETS_STORAGE_KEY);

    if (!raw) {
      return DEFAULT_TARGETS;
    }

    const parsed = JSON.parse(raw) as Partial<DailyTargets>;

    return {
      bike: sanitizeTarget(parsed.bike, DEFAULT_TARGETS.bike),
      car: sanitizeTarget(parsed.car, DEFAULT_TARGETS.car),
    };
  } catch {
    return DEFAULT_TARGETS;
  }
}

export async function saveTargets(targets: DailyTargets) {
  try {
    await AsyncStorage.setItem(TARGETS_STORAGE_KEY, JSON.stringify(targets));
  } catch {
    // Non-critical.
  }
}

function sanitizeTarget(value: unknown, fallback: number) {
  const number = Number(value);

  return Number.isFinite(number) && number >= 0 ? Math.round(number) : fallback;
}

/* =========================================================
   DATES (Riyadh, matches backend periods)
========================================================= */

interface SimpleDate {
  year: number;
  month: number;
  day: number;
}

function getRiyadhToday(): SimpleDate {
  return fromUtcDate(new Date(Date.now() + RIYADH_OFFSET_MS));
}

export function getRiyadhTodayISO() {
  return formatFileDate(getRiyadhToday());
}

export function getRiyadhMonthStartISO() {
  return formatFileDate({ ...getRiyadhToday(), day: 1 });
}

/** YYYY-MM-DD -> local Date at noon (safe for date pickers). */
export function isoToPickerDate(value: string) {
  const parsed = parseISODate(value);

  return parsed
    ? new Date(parsed.year, parsed.month - 1, parsed.day, 12)
    : new Date();
}

/** Date picker value -> YYYY-MM-DD (uses the picked calendar day). */
export function pickerDateToISO(date: Date) {
  return formatFileDate({
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
  });
}

function parseISODate(value: string): SimpleDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

  if (!match) return null;

  const date = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };

  const roundTrip = fromUtcDate(toUtcDate(date));

  return roundTrip.year === date.year &&
    roundTrip.month === date.month &&
    roundTrip.day === date.day
    ? date
    : null;
}

export type DateRangeError = "invalid" | "reversed" | "future";

export function validateRange(range: DateRange): DateRangeError | null {
  const from = parseISODate(range.from);
  const to = parseISODate(range.to);

  if (!from || !to) return "invalid";
  if (toUtcDate(to) < toUtcDate(from)) return "reversed";
  if (toUtcDate(to) > toUtcDate(getRiyadhToday())) return "future";

  return null;
}

function toUtcDate(date: SimpleDate) {
  return new Date(Date.UTC(date.year, date.month - 1, date.day));
}

function fromUtcDate(date: Date): SimpleDate {
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

function formatDate(date: SimpleDate) {
  const dd = String(date.day).padStart(2, "0");
  const mm = String(date.month).padStart(2, "0");

  return `${dd} / ${mm} / ${date.year}`;
}

function formatFileDate(date: SimpleDate) {
  const dd = String(date.day).padStart(2, "0");
  const mm = String(date.month).padStart(2, "0");

  return `${date.year}-${mm}-${dd}`;
}

function getPeriodInfo(period: ExportPeriod, range?: DateRange) {
  if (period === "custom") {
    const start = range ? parseISODate(range.from) : null;
    const end = range ? parseISODate(range.to) : null;

    if (!start || !end) {
      throw new Error("Invalid date range");
    }

    const days =
      Math.round(
        (toUtcDate(end).getTime() - toUtcDate(start).getTime()) / 86_400_000,
      ) + 1;

    return { start, end, days };
  }

  const today = getRiyadhToday();
  const todayUtc = toUtcDate(today);

  let start: SimpleDate = today;

  if (period === "week") {
    const weekday = (todayUtc.getUTCDay() + 6) % 7; // Monday = 0
    const startUtc = new Date(todayUtc);

    startUtc.setUTCDate(startUtc.getUTCDate() - weekday);
    start = fromUtcDate(startUtc);
  }

  if (period === "month") {
    start = { ...today, day: 1 };
  }

  const days =
    Math.round((todayUtc.getTime() - toUtcDate(start).getTime()) / 86_400_000) +
    1;

  return { start, end: today, days };
}

export function getPeriodDateRange(
  period: ExportPeriod,
  range?: DateRange,
): DateRange {
  const { start, end } = getPeriodInfo(period, range);

  return { from: formatFileDate(start), to: formatFileDate(end) };
}

/* =========================================================
   BUILD REPORT
========================================================= */

const STATUS_ORDER: Record<RowStatus, number> = {
  superior: 0,
  met: 1,
  low: 2,
  absent: 3,
};

export function buildReport({
  drivers,
  period,
  targets,
  lang,
  range,
}: {
  drivers: ReportDriverInput[];
  period: ExportPeriod;
  targets: DailyTargets;
  lang: ReportLang;
  /** Required when period is "custom". */
  range?: DateRange;
}): ReportData {
  const { start, end, days } = getPeriodInfo(period, range);

  const rows: ReportRow[] = drivers.map((driver) => {
    const vehicleType = driver.vehicleType ?? null;
    const dailyTarget = vehicleType === "bike" ? targets.bike : targets.car;
    const target = dailyTarget * days;
    const achieved = Math.max(0, driver.delivered || 0);
    const diff = achieved - target;

    let status: RowStatus;

    if (achieved === 0) {
      status = "absent";
    } else if (diff > 0) {
      status = "superior";
    } else if (diff === 0) {
      status = "met";
    } else {
      status = "low";
    }

    return { name: driver.name, vehicleType, target, achieved, diff, status };
  });

  rows.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      b.diff - a.diff ||
      b.achieved - a.achieved ||
      a.name.localeCompare(b.name, lang),
  );

  const singleDay = days === 1 && period !== "week" && period !== "month";

  const dateLabel = singleDay
    ? formatDate(end)
    : `${formatDate(start)}  —  ${formatDate(end)}`;

  const fileTag =
    period === "custom" && !singleDay
      ? `${formatFileDate(start)}_to_${formatFileDate(end)}`
      : formatFileDate(end);

  return {
    lang,
    period,
    bikeTarget: targets.bike,
    carTarget: targets.car,
    dateLabel,
    singleDay,
    fileTag,
    rows,
  };
}

/* =========================================================
   LABELS
========================================================= */

export function getVehicleLabel(
  lang: ReportLang,
  vehicleType: VehicleType | null,
) {
  const text = REPORT_TEXT[lang];

  if (vehicleType === "bike") return text.bike;
  if (vehicleType === "car") return text.car;
  return "—";
}

export function getStatusLabel(
  data: ReportData,
  row: ReportRow,
  options: { icon: boolean; isolate: boolean },
) {
  const text = REPORT_TEXT[data.lang];

  let label: string = text[row.status];

  if (row.status === "superior" || row.status === "low") {
    const diff = row.diff > 0 ? `+${row.diff}` : String(row.diff);
    const amount = `(${diff})`;

    // Keep "(+7)" readable inside RTL text.
    label += ` ${options.isolate ? `⁦${amount}⁩` : amount}`;
  }

  return options.icon ? `${STATUS_ICON[row.status]} ${label}` : label;
}

export function getInfoCells(data: ReportData) {
  const text = REPORT_TEXT[data.lang];
  const suffix = data.singleDay ? "" : ` ${text.perDay}`;

  // Logical order: start -> end (right -> left in Arabic).
  return [
    `${text.bikeTarget}: ${data.bikeTarget} ${text.orders}${suffix}`,
    `${text.carTarget}: ${data.carTarget} ${text.orders}${suffix}`,
    `${text.date}: ${data.dateLabel}`,
  ];
}

export function getReportFileName(data: ReportData, extension: string) {
  return `performance-report-${data.period}-${data.fileTag}.${extension}`;
}

/* =========================================================
   SHARE
========================================================= */

async function ensureSharingAvailable() {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("Sharing is not available on this device");
  }
}

/** Shares an existing file (e.g. a captured PNG) under a friendly name. */
export async function shareFile(
  sourceUri: string,
  fileName: string,
  mimeType: string,
) {
  await ensureSharingAvailable();

  const target = `${FileSystem.cacheDirectory}${fileName}`;

  await FileSystem.deleteAsync(target, { idempotent: true });
  await FileSystem.copyAsync({ from: sourceUri, to: target });

  await Sharing.shareAsync(target, {
    mimeType,
    dialogTitle: fileName,
    UTI: mimeType === "image/png" ? "public.png" : undefined,
  });
}

async function shareBase64File(base64: string, fileName: string) {
  await ensureSharingAvailable();

  const target = `${FileSystem.cacheDirectory}${fileName}`;

  await FileSystem.writeAsStringAsync(target, base64, {
    encoding: FileSystem.EncodingType.Base64,
  });

  await Sharing.shareAsync(target, {
    mimeType: XLSX_MIME,
    dialogTitle: fileName,
    UTI: "org.openxmlformats.spreadsheetml.sheet",
  });
}

/* =========================================================
   EXCEL HELPERS (xlsx-js-style)
========================================================= */

type CellStyle = Record<string, unknown>;

function rgb(hex: string) {
  return hex.replace("#", "").toUpperCase();
}

const thinBorder = (() => {
  const side = { style: "thin", color: { rgb: rgb(REPORT_COLORS.grid) } };
  return { top: side, left: side, bottom: side, right: side };
})();

function cellStyle({
  bg,
  color = REPORT_COLORS.rowText,
  size = 11,
  bold = false,
  horizontal = "center",
  rtl,
  wrap = false,
  border = true,
  underline = false,
}: {
  bg?: string;
  color?: string;
  size?: number;
  bold?: boolean;
  horizontal?: "center" | "left" | "right";
  rtl: boolean;
  wrap?: boolean;
  border?: boolean;
  underline?: boolean;
}): CellStyle {
  return {
    font: { name: "Tahoma", sz: size, bold, underline, color: { rgb: rgb(color) } },
    alignment: {
      vertical: "center",
      horizontal,
      wrapText: wrap,
      readingOrder: rtl ? 2 : 1,
    },
    ...(bg ? { fill: { patternType: "solid", fgColor: { rgb: rgb(bg) } } } : {}),
    ...(border ? { border: thinBorder } : {}),
  };
}

function setCell(
  sheet: XLSX.WorkSheet,
  row: number,
  col: number,
  value: string | number,
  style: CellStyle,
  extra: Partial<XLSX.CellObject> = {},
) {
  const address = XLSX.utils.encode_cell({ r: row, c: col });

  sheet[address] = {
    t: typeof value === "number" ? "n" : "s",
    v: value,
    s: style,
    ...extra,
  } as XLSX.CellObject;
}

function finalizeSheet(
  sheet: XLSX.WorkSheet,
  lastRow: number,
  lastCol: number,
) {
  sheet["!ref"] = XLSX.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: lastRow, c: lastCol },
  });
}

function writeWorkbook(
  sheet: XLSX.WorkSheet,
  sheetName: string,
  rtl: boolean,
) {
  const workbook = XLSX.utils.book_new();

  XLSX.utils.book_append_sheet(workbook, sheet, sheetName);

  // Right-to-left sheet view for Arabic.
  workbook.Workbook = {
    ...(workbook.Workbook ?? {}),
    Views: [{ RTL: rtl }],
  };

  return XLSX.write(workbook, { type: "base64", bookType: "xlsx" }) as string;
}

/* =========================================================
   PERFORMANCE REPORT EXCEL
========================================================= */

export async function exportReportExcel(data: ReportData) {
  const rtl = data.lang === "ar";
  const text = REPORT_TEXT[data.lang];
  const sheet: XLSX.WorkSheet = {};
  const lastCol = 5;

  sheet["!cols"] = [
    { wch: 7 },
    { wch: 38 },
    { wch: 14 },
    { wch: 12 },
    { wch: 12 },
    { wch: 26 },
  ];

  const rows: XLSX.RowInfo[] = [];
  const merges: XLSX.Range[] = [];

  // Title (row 0)
  setCell(
    sheet,
    0,
    0,
    text.title[data.period],
    cellStyle({
      bg: REPORT_COLORS.titleBg,
      color: REPORT_COLORS.titleText,
      size: 16,
      bold: true,
      rtl,
    }),
  );
  for (let c = 1; c <= lastCol; c += 1) {
    setCell(sheet, 0, c, "", cellStyle({ bg: REPORT_COLORS.titleBg, rtl }));
  }
  merges.push({ s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } });
  rows[0] = { hpt: 34 };

  // Info row (row 1): three merged pairs
  getInfoCells(data).forEach((value, index) => {
    const startCol = index * 2;
    const style = cellStyle({
      bg: REPORT_COLORS.infoBg,
      color: REPORT_COLORS.infoText,
      bold: true,
      rtl,
    });

    setCell(sheet, 1, startCol, value, style);
    setCell(sheet, 1, startCol + 1, "", style);
    merges.push({ s: { r: 1, c: startCol }, e: { r: 1, c: startCol + 1 } });
  });
  rows[1] = { hpt: 24 };
  rows[2] = { hpt: 12 };

  // Header (row 3)
  text.headers.forEach((header, col) => {
    setCell(
      sheet,
      3,
      col,
      header,
      cellStyle({
        bg: REPORT_COLORS.headerBg,
        color: REPORT_COLORS.headerText,
        size: 12,
        bold: true,
        rtl,
      }),
    );
  });
  rows[3] = { hpt: 26 };

  // Data rows
  data.rows.forEach((row, index) => {
    const r = 4 + index;
    const palette = REPORT_COLORS.rows[row.status];
    const values: (string | number)[] = [
      index + 1,
      row.name,
      getVehicleLabel(data.lang, row.vehicleType),
      row.target,
      row.achieved,
      getStatusLabel(data, row, { icon: true, isolate: false }),
    ];

    values.forEach((value, col) => {
      const isName = col === 1;
      const isAchieved = col === 4;
      const isStatus = col === 5;

      setCell(
        sheet,
        r,
        col,
        value,
        cellStyle({
          bg: palette.bg,
          color: isStatus
            ? palette.status
            : isAchieved
              ? palette.achieved
              : REPORT_COLORS.rowText,
          size: isName ? 13 : 11,
          bold: isName || isAchieved || isStatus,
          rtl,
        }),
      );
    });

    rows[r] = { hpt: 26 };
  });

  sheet["!merges"] = merges;
  sheet["!rows"] = rows;
  finalizeSheet(sheet, Math.max(3, 3 + data.rows.length), lastCol);

  const base64 = writeWorkbook(sheet, text.sheet, rtl);

  await shareBase64File(base64, getReportFileName(data, "xlsx"));
}

/* =========================================================
   DETAILED ORDERS EXCEL
========================================================= */

const ORDERS_TEXT = {
  ar: {
    title: "تقرير الطلبات التفصيلي",
    sheet: "الطلبات",
    date: "التاريخ",
    total: "إجمالي الطلبات",
    truncated: "تم عرض أول {count} طلب فقط",
    headers: [
      "#",
      "رقم الطلب",
      "اسم المندوب",
      "المركبة",
      "الحالة",
      "وقت الاستلام",
      "وقت التوصيل",
      "مدة التوصيل",
      "صورة الاستلام",
      "صورة التوصيل",
      "سبب الإلغاء",
      "ملاحظات الإلغاء",
      "صور الإلغاء",
    ],
    status: {
      picked_up: "قيد التوصيل",
      delivered: "تم التوصيل",
      cancelled: "ملغي",
    } satisfies Record<OrderStatus, string>,
    reason: {
      customer_unavailable: "العميل غير متاح",
      wrong_address: "عنوان خاطئ",
      vehicle_issue: "مشكلة في المركبة",
      order_issue: "مشكلة في الطلب",
      emergency: "طارئ",
      other: "أخرى",
    } satisfies Record<OrderCancellationReason, string>,
  },
  en: {
    title: "Detailed Orders Report",
    sheet: "Orders",
    date: "Date",
    total: "Total orders",
    truncated: "Only the first {count} orders are shown",
    headers: [
      "#",
      "Order ID",
      "Driver Name",
      "Vehicle",
      "Status",
      "Pickup Time",
      "Delivery Time",
      "Pickup → Delivery",
      "Pickup Photo",
      "Delivery Photo",
      "Cancellation Reason",
      "Cancellation Notes",
      "Cancellation Photos",
    ],
    status: {
      picked_up: "In delivery",
      delivered: "Delivered",
      cancelled: "Cancelled",
    } satisfies Record<OrderStatus, string>,
    reason: {
      customer_unavailable: "Customer unavailable",
      wrong_address: "Wrong address",
      vehicle_issue: "Vehicle issue",
      order_issue: "Order issue",
      emergency: "Emergency",
      other: "Other",
    } satisfies Record<OrderCancellationReason, string>,
  },
} as const;

const ORDER_STATUS_COLORS: Record<OrderStatus, string> = {
  delivered: "#C6EFCE",
  picked_up: "#FFEB9C",
  cancelled: "#FFC7CE",
};

/** ISO timestamp -> Excel serial date in Riyadh wall-clock time. */
function toExcelRiyadhSerial(value: string | null | undefined) {
  if (!value) return null;

  const ms = new Date(value).getTime();

  if (!Number.isFinite(ms)) return null;

  return (ms + RIYADH_OFFSET_MS) / 86_400_000 + 25_569;
}

/** Real seconds from pickup to delivery (ignores the midnight cap). */
function getOrderDurationSeconds(order: ExportOrder) {
  const delivered = order.actualDeliveryTime ?? order.deliveryTime;

  if (delivered && order.pickupTime) {
    const seconds = Math.floor(
      (new Date(delivered).getTime() - new Date(order.pickupTime).getTime()) /
        1000,
    );
    if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  }
  return order.durationSeconds ?? null;
}

export async function exportOrdersExcel({
  orders,
  lang,
  period,
  range,
  truncated,
}: {
  orders: ExportOrder[];
  lang: ReportLang;
  period: ExportPeriod;
  range?: DateRange;
  truncated?: boolean;
}) {
  const rtl = lang === "ar";
  const text = ORDERS_TEXT[lang];
  const { start, end } = getPeriodInfo(period, range);
  const singleDay = formatFileDate(start) === formatFileDate(end);
  const sheet: XLSX.WorkSheet = {};
  const lastCol = text.headers.length - 1;

  sheet["!cols"] = [6, 11, 28, 10, 13, 19, 19, 14, 42, 42, 20, 28, 42].map(
    (wch) => ({ wch }),
  );

  const rows: XLSX.RowInfo[] = [];

  // Title
  setCell(
    sheet,
    0,
    0,
    text.title,
    cellStyle({
      bg: REPORT_COLORS.titleBg,
      color: REPORT_COLORS.titleText,
      size: 16,
      bold: true,
      rtl,
      border: false,
    }),
  );
  rows[0] = { hpt: 32 };

  // Info
  const dateLabel = singleDay
    ? formatDate(end)
    : `${formatDate(start)}  —  ${formatDate(end)}`;

  const info = [
    `${text.date}: ${dateLabel}`,
    `${text.total}: ${orders.length}`,
    truncated ? text.truncated.replace("{count}", String(orders.length)) : "",
  ]
    .filter(Boolean)
    .join("     |     ");

  setCell(
    sheet,
    1,
    0,
    info,
    cellStyle({
      bg: REPORT_COLORS.infoBg,
      color: REPORT_COLORS.infoText,
      bold: true,
      rtl,
      border: false,
    }),
  );
  rows[1] = { hpt: 22 };

  for (let c = 1; c <= lastCol; c += 1) {
    setCell(sheet, 0, c, "", cellStyle({ bg: REPORT_COLORS.titleBg, rtl, border: false }));
    setCell(sheet, 1, c, "", cellStyle({ bg: REPORT_COLORS.infoBg, rtl, border: false }));
  }

  sheet["!merges"] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: lastCol } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: lastCol } },
  ];

  // Header
  text.headers.forEach((header, col) => {
    setCell(
      sheet,
      2,
      col,
      header,
      cellStyle({
        bg: REPORT_COLORS.headerBg,
        color: REPORT_COLORS.headerText,
        bold: true,
        rtl,
      }),
    );
  });
  rows[2] = { hpt: 26 };

  // Rows
  orders.forEach((order, index) => {
    const r = 3 + index;
    const rider = typeof order.rider === "object" ? order.rider : null;
    const duration = getOrderDurationSeconds(order);
    const pickupSerial = toExcelRiyadhSerial(order.pickupTime);
    const deliverySerial = toExcelRiyadhSerial(
      order.actualDeliveryTime ?? order.deliveryTime,
    );
    const cancellationUrls = (order.cancellationPhotos ?? [])
      .map((photo) => photo.url)
      .filter(Boolean);

    const base = { rtl, size: 10 };

    setCell(sheet, r, 0, index + 1, cellStyle(base));
    setCell(sheet, r, 1, order.orderId ?? "—", cellStyle({ ...base, bold: true }));
    setCell(
      sheet,
      r,
      2,
      rider?.name || rider?.shortName || "—",
      cellStyle({ ...base, bold: true }),
    );
    setCell(
      sheet,
      r,
      3,
      rider ? getVehicleLabel(lang, rider.vehicleType ?? null) : "—",
      cellStyle(base),
    );
    setCell(
      sheet,
      r,
      4,
      text.status[order.status] ?? order.status,
      cellStyle({ ...base, bg: ORDER_STATUS_COLORS[order.status] ?? "#FFFFFF" }),
    );

    if (pickupSerial === null) {
      setCell(sheet, r, 5, "—", cellStyle(base));
    } else {
      setCell(sheet, r, 5, pickupSerial, cellStyle(base), { z: "yyyy-mm-dd hh:mm" });
    }

    if (deliverySerial === null) {
      setCell(sheet, r, 6, "—", cellStyle(base));
    } else {
      setCell(sheet, r, 6, deliverySerial, cellStyle(base), { z: "yyyy-mm-dd hh:mm" });
    }

    if (duration === null) {
      setCell(sheet, r, 7, "—", cellStyle(base));
    } else {
      setCell(sheet, r, 7, duration / 86_400, cellStyle(base), { z: "[h]:mm:ss" });
    }

    const linkStyle = cellStyle({
      ...base,
      horizontal: "left",
      color: "#0563C1",
      underline: true,
    });

    const setLink = (col: number, url: string | null | undefined) => {
      if (url) {
        setCell(sheet, r, col, url, linkStyle, { l: { Target: url } });
      } else {
        setCell(sheet, r, col, "", cellStyle(base));
      }
    };

    setLink(8, order.pickupPhoto?.url);
    setLink(9, order.deliveryPhoto?.url);

    setCell(
      sheet,
      r,
      10,
      order.cancellationReason ? text.reason[order.cancellationReason] : "",
      cellStyle(base),
    );
    setCell(
      sheet,
      r,
      11,
      order.cancellationNotes ?? "",
      cellStyle({ ...base, horizontal: "left", wrap: true }),
    );

    // One cell can hold one hyperlink; extra photos are listed as text.
    if (cancellationUrls.length === 1) {
      setLink(12, cancellationUrls[0]);
    } else {
      setCell(
        sheet,
        r,
        12,
        cancellationUrls.join("\n"),
        cellStyle({ ...base, horizontal: "left", wrap: true }),
      );
    }

    rows[r] = {
      hpt: cancellationUrls.length > 1 ? 15 * cancellationUrls.length + 6 : 20,
    };
  });

  sheet["!rows"] = rows;
  finalizeSheet(sheet, Math.max(2, 2 + orders.length), lastCol);

  if (orders.length > 0) {
    sheet["!autofilter"] = {
      ref: XLSX.utils.encode_range({
        s: { r: 2, c: 0 },
        e: { r: 2 + orders.length, c: lastCol },
      }),
    };
  }

  const base64 = writeWorkbook(sheet, text.sheet, rtl);
  const fileTag = singleDay
    ? formatFileDate(end)
    : `${formatFileDate(start)}_to_${formatFileDate(end)}`;

  await shareBase64File(base64, `orders-report-${period}-${fileTag}.xlsx`);
}
