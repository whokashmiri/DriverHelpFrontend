import { forwardRef } from "react";
import { StyleSheet, Text, View, type TextStyle } from "react-native";

import {
  getInfoCells,
  getStatusLabel,
  getVehicleLabel,
  REPORT_COLORS,
  REPORT_TEXT,
  type ReportData,
} from "../../utils/statsExport";

// Logical column widths: #, name, vehicle, target, achieved, status
// (same as the web canvas export).
const COLUMNS = [70, 320, 150, 130, 130, 230];
const TABLE_WIDTH = COLUMNS.reduce((sum, width) => sum + width, 0);
const PADDING = 16;

export const REPORT_IMAGE_WIDTH = TABLE_WIDTH + PADDING * 2;

/*
 * Native rendering of the performance report. Captured to PNG with
 * react-native-view-shot, so Arabic text is shaped by the OS.
 */
export const ReportImageView = forwardRef<View, { data: ReportData }>(
  function ReportImageView({ data }, ref) {
    const rtl = data.lang === "ar";
    const text = REPORT_TEXT[data.lang];
    const rowDirection = rtl ? "row-reverse" : "row";
    const writing: TextStyle = { writingDirection: rtl ? "rtl" : "ltr" };

    return (
      <View ref={ref} collapsable={false} style={styles.root}>
        {/* Title */}
        <View style={[styles.title, { width: TABLE_WIDTH }]}>
          <Text style={[styles.titleText, writing]} numberOfLines={1}>
            {text.title[data.period]}
          </Text>
        </View>

        {/* Info row */}
        <View style={{ flexDirection: rowDirection }}>
          {getInfoCells(data).map((value) => (
            <View
              key={value}
              style={[styles.cell, styles.info, { width: TABLE_WIDTH / 3 }]}
            >
              <Text
                style={[styles.infoText, writing]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {value}
              </Text>
            </View>
          ))}
        </View>

        <View style={styles.gap} />

        {/* Header */}
        <View style={{ flexDirection: rowDirection }}>
          {text.headers.map((header, index) => (
            <View
              key={header}
              style={[styles.cell, styles.header, { width: COLUMNS[index] }]}
            >
              <Text style={[styles.headerText, writing]} numberOfLines={1}>
                {header}
              </Text>
            </View>
          ))}
        </View>

        {/* Rows */}
        {data.rows.map((row, rowIndex) => {
          const palette = REPORT_COLORS.rows[row.status];

          const cells: { value: string; style: TextStyle }[] = [
            { value: String(rowIndex + 1), style: { fontSize: 15 } },
            { value: row.name, style: { fontSize: 19, fontWeight: "bold" } },
            {
              value: getVehicleLabel(data.lang, row.vehicleType),
              style: { fontSize: 15 },
            },
            { value: String(row.target), style: { fontSize: 16 } },
            {
              value: String(row.achieved),
              style: {
                fontSize: 16,
                fontWeight: "bold",
                color: palette.achieved,
              },
            },
            {
              value: getStatusLabel(data, row, { icon: true, isolate: true }),
              style: { fontSize: 15, fontWeight: "bold", color: palette.status },
            },
          ];

          return (
            <View
              key={`${row.name}-${rowIndex}`}
              style={{ flexDirection: rowDirection }}
            >
              {cells.map((cell, index) => (
                <View
                  key={index}
                  style={[
                    styles.cell,
                    styles.row,
                    { width: COLUMNS[index], backgroundColor: palette.bg },
                  ]}
                >
                  <Text
                    style={[styles.rowText, cell.style, writing]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.5}
                  >
                    {cell.value}
                  </Text>
                </View>
              ))}
            </View>
          );
        })}

        {data.rows.length === 0 && (
          <View style={[styles.cell, styles.row, { width: TABLE_WIDTH }]}>
            <Text style={styles.rowText}>—</Text>
          </View>
        )}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  root: {
    width: REPORT_IMAGE_WIDTH,
    padding: PADDING,
    backgroundColor: "#FFFFFF",
    direction: "ltr",
  },

  title: {
    height: 52,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    backgroundColor: REPORT_COLORS.titleBg,
  },

  titleText: {
    fontSize: 24,
    fontWeight: "bold",
    color: REPORT_COLORS.titleText,
    textAlign: "center",
  },

  cell: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 7,
    borderWidth: 0.5,
    borderColor: REPORT_COLORS.grid,
  },

  info: {
    height: 38,
    backgroundColor: REPORT_COLORS.infoBg,
  },

  infoText: {
    fontSize: 15,
    fontWeight: "bold",
    color: REPORT_COLORS.infoText,
    textAlign: "center",
  },

  gap: {
    height: 22,
  },

  header: {
    height: 38,
    backgroundColor: REPORT_COLORS.headerBg,
  },

  headerText: {
    fontSize: 16,
    fontWeight: "bold",
    color: REPORT_COLORS.headerText,
    textAlign: "center",
  },

  row: {
    height: 42,
  },

  rowText: {
    fontSize: 15,
    color: REPORT_COLORS.rowText,
    textAlign: "center",
  },
});
