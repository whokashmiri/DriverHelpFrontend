import { useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useTranslation } from "react-i18next";

import { updateIdleSettings } from "../api/locationApi";
import type { IdleSettings } from "../types/location";
import { formatIdle, getErrorMessage, IDLE_LIMITS } from "../utils";

export interface IdleDriver {
  id: string;
  name: string;
  phone: string | null;
  idleMs: number;
  longitude: number;
  latitude: number;
}

// Arabic keyboards type Arabic digits, and some use a comma for decimals.
function parseNumber(value: string): number {
  const normalized = value
    .trim()
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[,٫]/g, ".");

  return normalized ? Number(normalized) : NaN;
}
function inRange(value: number, limits: { min: number; max: number }) {
  return value >= limits.min && value <= limits.max;
}

/*
 * Drivers who are not moving + the rule that decides it.
 */
export function IdleDriversModal({
  drivers,
  settings,
  onSaved,
  onSelect,
  onClose,
}: {
  drivers: IdleDriver[];
  settings: IdleSettings;
  onSaved: (settings: IdleSettings) => void;
  onSelect: (driver: IdleDriver) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [hours, setHours] = useState(String(settings.hours));
  const [radius, setRadius] = useState(String(settings.radiusMeters));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSave() {
    const next = {
      hours: parseNumber(hours),
      radiusMeters: parseNumber(radius),
    };

    if (
      !inRange(next.hours, IDLE_LIMITS.hours) ||
      !inRange(next.radiusMeters, IDLE_LIMITS.radiusMeters)
    ) {
      setError(
        t("idle.invalid", {
          minHours: IDLE_LIMITS.hours.min,
          maxHours: IDLE_LIMITS.hours.max,
          minRadius: IDLE_LIMITS.radiusMeters.min,
          maxRadius: IDLE_LIMITS.radiusMeters.max,
        }),
      );
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const response = await updateIdleSettings(next);
      onSaved(response.idleSettings);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, t("idle.saveFailed")));
      setSaving(false);
    }
  }

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>
              {t("idle.notMoving")} ({drivers.length})
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("common.close", "Close")}
              onPress={onClose}
              hitSlop={12}
            >
              <Text style={styles.close}>×</Text>
            </Pressable>
          </View>

          <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
            {drivers.length === 0 ? (
              <Text style={styles.muted}>{t("idle.none")}</Text>
            ) : (
              drivers.map((driver) => (
                <Pressable
                  key={driver.id}
                  onPress={() => onSelect(driver)}
                  style={({ pressed }) => [
                    styles.row,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.rowInfo}>
                    <Text numberOfLines={1} style={styles.name}>
                      {driver.name}
                    </Text>
                    <Text style={styles.muted}>{driver.phone ?? "-"}</Text>
                  </View>
                  <Text style={styles.duration}>
                    {formatIdle(driver.idleMs)}
                  </Text>
                </Pressable>
              ))
            )}
          </ScrollView>

          <View style={styles.settings}>
            <Text style={styles.name}>{t("idle.settings")}</Text>
            <Text style={styles.muted}>{t("idle.hint")}</Text>

            <View style={styles.fields}>
              <View style={styles.field}>
                <Text style={styles.muted}>{t("idle.hours")}</Text>
                <TextInput
                  value={hours}
                  onChangeText={setHours}
                  keyboardType="decimal-pad"
                  accessibilityLabel={t("idle.hours")}
                  style={styles.input}
                />
              </View>
              <View style={styles.field}>
                <Text style={styles.muted}>{t("idle.radius")}</Text>
                <TextInput
                  value={radius}
                  onChangeText={setRadius}
                  keyboardType="decimal-pad"
                  accessibilityLabel={t("idle.radius")}
                  style={styles.input}
                />
              </View>
            </View>

            {!!error && <Text style={styles.error}>{error}</Text>}

            <Pressable
              disabled={saving}
              onPress={() => void handleSave()}
              style={({ pressed }) => [
                styles.save,
                (pressed || saving) && styles.pressed,
              ]}
            >
              <Text style={styles.saveText}>{t("common.save")}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Aligned to the top so the keyboard does not cover the inputs.
  backdrop: {
    flex: 1,
    paddingTop: 60,
    paddingHorizontal: 16,
    backgroundColor: "rgba(10,9,12,0.45)",
  },
  card: {
    padding: 14,
    borderRadius: 14,
    backgroundColor: "#FFFFFF",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: "#07393C",
  },
  close: {
    fontSize: 24,
    color: "#667577",
  },
  list: {
    maxHeight: 220,
    marginTop: 8,
  },
  row: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#CAD4D4",
  },
  rowInfo: {
    flex: 1,
  },
  name: {
    fontSize: 14,
    fontWeight: "700",
    color: "#07393C",
  },
  muted: {
    fontSize: 13,
    color: "#667577",
  },
  duration: {
    fontSize: 14,
    fontWeight: "700",
    color: "#B91C1C",
    fontVariant: ["tabular-nums"],
  },
  settings: {
    marginTop: 12,
    padding: 10,
    gap: 4,
    borderRadius: 10,
    backgroundColor: "#F0EDEE",
  },
  fields: {
    marginTop: 6,
    flexDirection: "row",
    gap: 10,
  },
  field: {
    flex: 1,
  },
  input: {
    height: 46,
    marginTop: 3,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#CAD4D4",
    backgroundColor: "#FFFFFF",
    fontSize: 15,
    color: "#0A090C",
  },
  error: {
    marginTop: 4,
    fontSize: 13,
    color: "#B91C1C",
  },
  save: {
    height: 46,
    marginTop: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: "#07393C",
  },
  saveText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#FFFFFF",
  },
  pressed: {
    opacity: 0.65,
  },
});
