import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import DateTimePicker, {
  type DateTimePickerEvent,
} from "@react-native-community/datetimepicker";
import {
  Bike,
  CalendarDays,
  Car,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  ListOrdered,
  Share2,
  X,
} from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { captureRef } from "react-native-view-shot";

import { getSupervisorOrdersExport } from "../../api/orderApi";
import { getDriverStats, getSupervisorRangeStats } from "../../api/statsApi";
import { useLanguage } from "../../context/LanguageContext";
import type { Driver } from "../../types/driver";
import { getErrorMessage } from "../../utils";
import {
  buildReport,
  exportOrdersExcel,
  exportReportExcel,
  getPeriodDateRange,
  getReportFileName,
  getRiyadhMonthStartISO,
  getRiyadhTodayISO,
  isoToPickerDate,
  loadTargets,
  pickerDateToISO,
  saveTargets,
  shareFile,
  validateRange,
  DEFAULT_TARGETS,
  type DailyTargets,
  type DateRange,
  type DateRangeError,
  type ExportFormat,
  type ExportPeriod,
  type ReportData,
  type ReportLang,
} from "../../utils/statsExport";
import { ReportImageView } from "./ReportImageView";

const COLORS = {
  primary: "#07393C",
  secondary: "#2C666E",
  light: "#F0EDEE",
  white: "#FFFFFF",
  border: "#CAD4D4",
  muted: "#667577",
  hint: "#8A989A",
  selectedBg: "#EAF4F4",
  error: "#B91C1C",
  errorBackground: "#FDECEC",
};

type Props = {
  visible: boolean;
  drivers: Driver[];
  onClose: () => void;
};

/*
 * Mirrors tosh-web StatsExportModal: performance report as image or
 * Excel, or a detailed per-order Excel. Files open the share sheet.
 */
export function StatsExportModal({ visible, drivers, onClose }: Props) {
  const { t } = useTranslation();
  const { language } = useLanguage();

  const [period, setPeriod] = useState<ExportPeriod>("today");
  const [range, setRange] = useState<DateRange>(() => ({
    from: getRiyadhMonthStartISO(),
    to: getRiyadhTodayISO(),
  }));
  const [format, setFormat] = useState<ExportFormat>("image");
  const [targets, setTargets] = useState<DailyTargets>(DEFAULT_TARGETS);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picker, setPicker] = useState<"from" | "to" | null>(null);

  // Image preview step: report rendered natively, then captured.
  const [imageReport, setImageReport] = useState<ReportData | null>(null);
  const reportRef = useRef<View>(null);

  // Reset to defaults every time the modal opens (like the web modal).
  useEffect(() => {
    if (!visible) return;

    setPeriod("today");
    setRange({ from: getRiyadhMonthStartISO(), to: getRiyadhTodayISO() });
    setFormat("image");
    setError(null);
    setExporting(false);
    setImageReport(null);
    setPicker(null);

    let active = true;

    void loadTargets().then((saved) => {
      if (active) setTargets(saved);
    });

    return () => {
      active = false;
    };
  }, [visible]);

  const todayISO = getRiyadhTodayISO();
  const rangeError = period === "custom" ? validateRange(range) : null;

  const rangeErrorMessages: Record<DateRangeError, string> = {
    invalid: t("statsExport.rangeInvalid", "Choose both a start and an end date."),
    reversed: t(
      "statsExport.rangeReversed",
      "The end date cannot be before the start date.",
    ),
    future: t("statsExport.rangeFuture", "The end date cannot be in the future."),
  };

  const close = () => {
    if (!exporting) onClose();
  };

  const failMessage = (exportError: unknown) =>
    getErrorMessage(
      exportError,
      t("statsExport.failed", "Unable to export the report."),
    );

  async function handleExport() {
    if (rangeError) {
      setError(rangeErrorMessages[rangeError]);
      return;
    }

    const lang: ReportLang = language === "en" ? "en" : "ar";
    const customRange = period === "custom" ? range : undefined;

    if (format === "orders") {
      try {
        setExporting(true);
        setError(null);

        const { from, to } = getPeriodDateRange(period, customRange);
        const response = await getSupervisorOrdersExport(from, to);

        await exportOrdersExcel({
          orders: response.orders,
          lang,
          period,
          range: customRange,
          truncated: response.truncated,
        });

        onClose();
      } catch (exportError) {
        setError(failMessage(exportError));
      } finally {
        setExporting(false);
      }
      return;
    }

    const activeDrivers = drivers.filter(
      (driver) => driver.isActive && (driver._id ?? driver.id),
    );

    if (activeDrivers.length === 0) {
      setError(t("statsExport.noDrivers", "No active drivers to export."));
      return;
    }

    try {
      setExporting(true);
      setError(null);
      void saveTargets(targets);

      const results = await Promise.all(
        activeDrivers.map(async (driver) => {
          const driverId = (driver._id ?? driver.id) as string;

          const delivered =
            period === "custom"
              ? (await getSupervisorRangeStats(range.from, range.to, driverId))
                  .orders.delivered
              : (await getDriverStats(driverId, period)).orders.delivered;

          return {
            name: driver.name || driver.shortName || "—",
            vehicleType: driver.vehicleType ?? null,
            delivered,
          };
        }),
      );

      const report = buildReport({
        drivers: results,
        period,
        targets,
        lang,
        range: customRange,
      });

      if (format === "excel") {
        await exportReportExcel(report);
        onClose();
      } else {
        // Show the rendered report; the user shares it from the preview.
        setImageReport(report);
      }
    } catch (exportError) {
      setError(failMessage(exportError));
    } finally {
      setExporting(false);
    }
  }

  async function handleShareImage() {
    if (!imageReport || !reportRef.current) return;

    try {
      setExporting(true);
      setError(null);

      const uri = await captureRef(reportRef, {
        format: "png",
        quality: 1,
        result: "tmpfile",
      });

      await shareFile(uri, getReportFileName(imageReport, "png"), "image/png");

      onClose();
    } catch (exportError) {
      setError(failMessage(exportError));
    } finally {
      setExporting(false);
    }
  }

  const handlePickerChange = (
    which: "from" | "to",
    event: DateTimePickerEvent,
    date?: Date,
  ) => {
    // Android closes the dialog itself; iOS spinner stays until "Done".
    if (Platform.OS === "android") setPicker(null);
    if (event.type === "dismissed" || !date) return;

    setRange((current) => ({ ...current, [which]: pickerDateToISO(date) }));
    setError(null);
  };

  const periodOptions: { value: ExportPeriod; label: string }[] = [
    { value: "today", label: t("statsPage.today", "Today") },
    { value: "week", label: t("statsPage.week", "Week") },
    { value: "month", label: t("statsPage.month", "Month") },
    { value: "custom", label: t("statsExport.custom", "Custom") },
  ];

  const formatOptions: {
    value: ExportFormat;
    label: string;
    icon: (color: string) => ReactNode;
  }[] = [
    {
      value: "image",
      label: t("statsExport.image", "Image"),
      icon: (color) => <ImageIcon size={15} color={color} />,
    },
    {
      value: "excel",
      label: t("statsExport.excel", "Excel"),
      icon: (color) => <FileSpreadsheet size={15} color={color} />,
    },
    {
      value: "orders",
      label: t("statsExport.ordersExcel", "Detailed Excel"),
      icon: (color) => <ListOrdered size={15} color={color} />,
    },
  ];

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (imageReport && !exporting) {
          setImageReport(null);
        } else {
          close();
        }
      }}
    >
      <Pressable style={styles.overlay} onPress={close}>
        <Pressable
          style={[styles.card, imageReport && styles.cardPreview]}
          onPress={() => {}}
        >
          {/* HEADER */}
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <Download size={18} color={COLORS.primary} />
              <Text style={styles.headerTitle}>
                {imageReport
                  ? t("statsExport.preview", "Report Preview")
                  : t("statsExport.title", "Export Performance Report")}
              </Text>
            </View>

            <Pressable
              onPress={close}
              disabled={exporting}
              hitSlop={8}
              style={styles.closeButton}
            >
              <X size={16} color={COLORS.muted} />
            </Pressable>
          </View>

          {imageReport ? (
            /* IMAGE PREVIEW */
            <ScrollView style={styles.previewScroll}>
              <ScrollView horizontal showsHorizontalScrollIndicator>
                <ReportImageView ref={reportRef} data={imageReport} />
              </ScrollView>
            </ScrollView>
          ) : (
            <ScrollView
              style={styles.body}
              contentContainerStyle={styles.bodyContent}
              keyboardShouldPersistTaps="handled"
            >
              {/* PERIOD */}
              <View>
                <Label>{t("statsExport.period", "Period")}</Label>

                <View style={styles.segment}>
                  {periodOptions.map((option) => {
                    const selected = period === option.value;

                    return (
                      <Pressable
                        key={option.value}
                        onPress={() => {
                          setPeriod(option.value);
                          setError(null);
                        }}
                        style={[
                          styles.segmentItem,
                          selected && styles.segmentItemActive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.segmentText,
                            selected && styles.segmentTextActive,
                          ]}
                        >
                          {option.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {period === "custom" && (
                  <View style={styles.customRange}>
                    <View style={styles.row}>
                      <DateField
                        label={t("statsExport.from", "From")}
                        value={range.from}
                        onPress={() => setPicker("from")}
                      />
                      <DateField
                        label={t("statsExport.to", "To")}
                        value={range.to}
                        onPress={() => setPicker("to")}
                      />
                    </View>

                    {picker && (
                      <View>
                        <DateTimePicker
                          value={isoToPickerDate(
                            picker === "from" ? range.from : range.to,
                          )}
                          mode="date"
                          display={Platform.OS === "ios" ? "spinner" : "default"}
                          minimumDate={
                            picker === "to"
                              ? isoToPickerDate(range.from)
                              : undefined
                          }
                          maximumDate={isoToPickerDate(
                            picker === "from" ? range.to || todayISO : todayISO,
                          )}
                          onChange={(event, date) =>
                            handlePickerChange(picker, event, date)
                          }
                        />

                        {Platform.OS === "ios" && (
                          <Pressable
                            onPress={() => setPicker(null)}
                            style={styles.pickerDone}
                          >
                            <Text style={styles.pickerDoneText}>
                              {t("common.done", "Done")}
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    )}

                    {rangeError && (
                      <Text style={styles.fieldError}>
                        {rangeErrorMessages[rangeError]}
                      </Text>
                    )}
                  </View>
                )}
              </View>

              {/* FORMAT */}
              <View>
                <Label>{t("statsExport.format", "Format")}</Label>

                <View style={styles.row}>
                  {formatOptions.map((option) => {
                    const selected = format === option.value;
                    const color = selected ? COLORS.primary : COLORS.muted;

                    return (
                      <Pressable
                        key={option.value}
                        onPress={() => {
                          setFormat(option.value);
                          setError(null);
                        }}
                        style={[
                          styles.formatItem,
                          selected && styles.formatItemActive,
                        ]}
                      >
                        {option.icon(color)}
                        <Text
                          style={[styles.formatText, { color }]}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                        >
                          {option.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {format === "orders" && (
                  <Text style={styles.hint}>
                    {t(
                      "statsExport.ordersHint",
                      "One row per order: order ID, driver, pickup & delivery times, duration and photo links.",
                    )}
                  </Text>
                )}
              </View>

              {/* DAILY TARGETS (performance report only) */}
              {format !== "orders" && (
                <View>
                  <Label>
                    {t("statsExport.dailyTargets", "Daily Target (orders)")}
                  </Label>

                  <View style={styles.row}>
                    <TargetInput
                      icon={<Bike size={14} color={COLORS.muted} />}
                      label={t("statsExport.bike", "Bike")}
                      value={targets.bike}
                      onChange={(bike) =>
                        setTargets((current) => ({ ...current, bike }))
                      }
                    />
                    <TargetInput
                      icon={<Car size={14} color={COLORS.muted} />}
                      label={t("statsExport.car", "Car")}
                      value={targets.car}
                      onChange={(car) =>
                        setTargets((current) => ({ ...current, car }))
                      }
                    />
                  </View>

                  {period !== "today" && (
                    <Text style={styles.hint}>
                      {t(
                        "statsExport.targetHint",
                        "Target = daily target × number of days in the period.",
                      )}
                    </Text>
                  )}
                </View>
              )}
            </ScrollView>
          )}

          {!!error && (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}

          {/* FOOTER */}
          <View style={styles.footer}>
            <Pressable
              disabled={exporting || (!imageReport && Boolean(rangeError))}
              onPress={() =>
                void (imageReport ? handleShareImage() : handleExport())
              }
              style={({ pressed }) => [
                styles.primaryButton,
                pressed && styles.pressed,
                (exporting || (!imageReport && Boolean(rangeError))) &&
                  styles.disabled,
              ]}
            >
              {exporting ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : imageReport ? (
                <Share2 size={14} color={COLORS.white} />
              ) : (
                <Download size={14} color={COLORS.white} />
              )}
              <Text style={styles.primaryText}>
                {exporting
                  ? t("statsExport.exporting", "Exporting...")
                  : imageReport
                    ? t("statsExport.shareImage", "Share Image")
                    : t("statsExport.export", "Export")}
              </Text>
            </Pressable>

            <Pressable
              disabled={exporting}
              onPress={() => (imageReport ? setImageReport(null) : close())}
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed && styles.pressed,
                exporting && styles.disabled,
              ]}
            >
              <Text style={styles.secondaryText}>
                {imageReport
                  ? t("common.back", "Back")
                  : t("statsExport.cancel", "Cancel")}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Label({ children }: { children: ReactNode }) {
  return <Text style={styles.label}>{children}</Text>;
}

function DateField({
  label,
  value,
  onPress,
}: {
  label: string;
  value: string;
  onPress: () => void;
}) {
  return (
    <View style={styles.flex}>
      <View style={styles.dateLabelRow}>
        <CalendarDays size={12} color={COLORS.muted} />
        <Text style={styles.dateLabel}>{label}</Text>
      </View>
      <Pressable onPress={onPress} style={styles.inputBox}>
        <Text style={styles.inputText}>{value || "—"}</Text>
      </Pressable>
    </View>
  );
}

function TargetInput({
  icon,
  label,
  value,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <View style={[styles.inputBox, styles.targetBox]}>
      {icon}
      <Text style={styles.targetLabel}>{label}</Text>
      <TextInput
        value={String(value)}
        keyboardType="number-pad"
        onChangeText={(raw) => {
          const next = Number(raw.replace(/[^0-9]/g, ""));
          onChange(Number.isFinite(next) && next >= 0 ? Math.round(next) : 0);
        }}
        style={styles.targetInput}
        selectTextOnFocus
      />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    backgroundColor: "rgba(0,0,0,0.4)",
  },

  card: {
    width: "100%",
    maxWidth: 440,
    maxHeight: "90%",
    borderRadius: 18,
    backgroundColor: COLORS.white,
    overflow: "hidden",
  },

  cardPreview: {
    maxWidth: 720,
  },

  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#EDF0F0",
  },

  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },

  headerTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: COLORS.primary,
  },

  closeButton: {
    padding: 6,
    borderRadius: 8,
  },

  body: {
    flexGrow: 0,
  },

  bodyContent: {
    padding: 16,
    gap: 18,
  },

  previewScroll: {
    flexGrow: 0,
    backgroundColor: "#F4F6F6",
  },

  label: {
    marginBottom: 8,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 0.5,
    textTransform: "uppercase",
    color: COLORS.muted,
  },

  segment: {
    flexDirection: "row",
    gap: 4,
    padding: 4,
    borderRadius: 12,
    backgroundColor: COLORS.light,
  },

  segmentItem: {
    flex: 1,
    alignItems: "center",
    paddingVertical: 9,
    borderRadius: 9,
  },

  segmentItemActive: {
    backgroundColor: COLORS.primary,
  },

  segmentText: {
    fontSize: 12,
    fontWeight: "900",
    color: COLORS.muted,
  },

  segmentTextActive: {
    color: COLORS.white,
  },

  customRange: {
    marginTop: 12,
    gap: 8,
  },

  row: {
    flexDirection: "row",
    gap: 10,
  },

  flex: {
    flex: 1,
  },

  dateLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginBottom: 4,
  },

  dateLabel: {
    fontSize: 10,
    fontWeight: "700",
    color: COLORS.muted,
  },

  inputBox: {
    height: 42,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    backgroundColor: COLORS.white,
  },

  inputText: {
    fontSize: 12,
    fontWeight: "900",
    color: COLORS.primary,
  },

  pickerDone: {
    alignSelf: "flex-end",
    paddingHorizontal: 12,
    paddingVertical: 6,
  },

  pickerDoneText: {
    fontSize: 13,
    fontWeight: "900",
    color: COLORS.primary,
  },

  fieldError: {
    fontSize: 10,
    fontWeight: "600",
    color: COLORS.error,
  },

  formatItem: {
    flex: 1,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    backgroundColor: COLORS.white,
  },

  formatItemActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.selectedBg,
  },

  formatText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "900",
  },

  hint: {
    marginTop: 8,
    fontSize: 10,
    color: COLORS.hint,
  },

  targetBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },

  targetLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.muted,
  },

  targetInput: {
    flex: 1,
    minWidth: 0,
    padding: 0,
    textAlign: "right",
    fontSize: 13,
    fontWeight: "900",
    color: COLORS.primary,
  },

  errorBox: {
    marginHorizontal: 16,
    marginBottom: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#FECACA",
    borderRadius: 12,
    backgroundColor: COLORS.errorBackground,
  },

  errorText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.error,
  },

  footer: {
    flexDirection: "row",
    gap: 10,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: "#EDF0F0",
  },

  primaryButton: {
    flex: 1,
    height: 42,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 12,
    backgroundColor: COLORS.primary,
  },

  primaryText: {
    fontSize: 12,
    fontWeight: "900",
    color: COLORS.white,
  },

  secondaryButton: {
    height: 42,
    justifyContent: "center",
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    backgroundColor: COLORS.white,
  },

  secondaryText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.muted,
  },

  pressed: {
    opacity: 0.85,
  },

  disabled: {
    opacity: 0.5,
  },
});
