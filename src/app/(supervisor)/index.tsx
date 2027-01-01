import { useCallback, useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SafeAreaProvider } from "react-native-safe-area-context";

import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { router, useFocusEffect } from "expo-router";
import { useTranslation } from "react-i18next";
import { getActiveShift } from "../../api/shiftApi";
import { getSupervisorDriversDashboard } from "../../api/statsApi";
import { AppScreen } from "../../components/AppScreen";
import { useAuth } from "../../hooks/useAuth";

import {
  connectSocket,
  onDriverLocationUpdate,
  onDriverOrderUpdate,
  onDriverShiftUpdate,
  onSocketConnect,
} from "../../socket/socket";

import type { SupervisorDashboardDriverItem } from "../../types/stats";
import { getErrorMessage } from "../../utils";

const COLORS = {
  black: "#0A090C",
  light: "#F0EDEE",
  primary: "#07393C",
  secondary: "#2C666E",
  white: "#FFFFFF",
  border: "#D6DEDE",
  muted: "#617174",
  success: "#166534",
  successLight: "#EAF7EE",
  error: "#B91C1C",
  errorLight: "#FDECEC",
};

type DriverStatFilter = "all" | "working" | "break" | "notStarted";

type DashboardDriverRow = {
  _id: string;

  name: string;

  profilePictureUrl?: string | null;

  shortName?: string | null;

  iqamaId: string;

  phone?: string | null;

  isActive: boolean;

  role: "driver" | "supervisor";

  isSupervisorSelf?: boolean;

  workingNow: boolean;

  orders: {
    deliveredToday: number;

    deliveredThisMonth: number;
  };

  todayWork: {
    firstShiftStartedAt: string | null;

    lastShiftEndedAt: string | null;

    totalSeconds: number;

    totalHours: number;

    workingNow: boolean;

    onBreak?: boolean;
  };
};

function formatTime(value: string | null | undefined) {
  if (!value) {
    return "--";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "--";
  }

  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",

    timeZone: "Asia/Riyadh",
  }).format(date);
}

function formatDuration(seconds: number | null | undefined) {
  const safeSeconds = Math.max(0, Number(seconds) || 0);

  const totalMinutes = Math.floor(safeSeconds / 60);

  const hours = Math.floor(totalMinutes / 60);

  const minutes = totalMinutes % 60;

  if (hours === 0 && minutes === 0) {
    return "0m";
  }

  if (hours === 0) {
    return `${minutes}m`;
  }

  if (minutes === 0) {
    return `${hours}h`;
  }

  return `${hours}h ${minutes}m`;
}

const DASHBOARD_POLL_MS = 30 * 1000;

const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

function riyadhDayKey(ms: number) {
  return new Date(ms + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

function riyadhMonthKey(ms: number) {
  return new Date(ms + RIYADH_OFFSET_MS).toISOString().slice(0, 7);
}

export default function SupervisorHomeScreen() {
  const { t } = useTranslation();

  const { user } = useAuth();
  const insets = useSafeAreaInsets();

  const [dashboardDrivers, setDashboardDrivers] = useState<
    SupervisorDashboardDriverItem[]
  >([]);

  const [supervisorIsWorking, setSupervisorIsWorking] = useState(false);

  const [selectedStat, setSelectedStat] = useState<DriverStatFilter>("all");

  const [isLoading, setIsLoading] = useState(true);

  const [error, setError] = useState<string | null>(null);

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Orders already counted optimistically (avoid double counting
  // if the same event arrives twice).
  const countedDeliveriesRef = useRef<Set<string>>(new Set());

  const loadData = useCallback(async () => {
    try {
      setError(null);

      const [dashboardResponse, activeShiftResponse] = await Promise.all([
        getSupervisorDriversDashboard(),

        getActiveShift(),
      ]);

      setDashboardDrivers(dashboardResponse.drivers ?? []);

      setSupervisorIsWorking(Boolean(activeShiftResponse?.shift));
    } catch (err) {
      setError(
        getErrorMessage(
          err,

          t("supervisor.dashboardLoadFailed", "Unable to load dashboard"),
        ),
      );
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void loadData();
    }, [loadData]),
  );

  useFocusEffect(
    useCallback(() => {
      let focused = true;

      const scheduleRefresh = (delayMs = 800) => {
        if (refreshTimerRef.current) {
          clearTimeout(refreshTimerRef.current);
        }

        refreshTimerRef.current = setTimeout(() => {
          refreshTimerRef.current = null;

          if (focused) {
            void loadData();
          }
        }, delayMs);
      };

      const setDriverWorking = (
        driverId: string,
        isWorking: boolean,
        onBreakUpdate?: boolean,
      ) => {
        setDashboardDrivers((current) =>
          current.map((item) => {
            if (item.driver._id !== driverId) {
              return item;
            }

            // Unknown break state (e.g. a GPS ping) keeps the current one.
            const onBreak = !isWorking
              ? false
              : (onBreakUpdate ?? Boolean(item.todayWork.onBreak));

            if (
              item.todayWork.workingNow === isWorking &&
              Boolean(item.todayWork.onBreak) === onBreak
            ) {
              return item;
            }

            return {
              ...item,
              todayWork: {
                ...item.todayWork,
                workingNow: isWorking,
                onBreak,
              },
            };
          }),
        );
      };

      const removeShift = onDriverShiftUpdate((update) => {
        if (!focused || !update.driverId) return;

        if (update.driverId === user?.id) {
          setSupervisorIsWorking(update.isWorking);
        } else {
          setDriverWorking(
            update.driverId,
            update.isWorking,
            update.isWorking && update.isOnBreak === true,
          );
        }

        scheduleRefresh();
      });

      const removeOrder = onDriverOrderUpdate((update) => {
        if (!focused || !update.driverId) return;

        // Bump the delivered counters instantly; the refetch below
        // then reconciles with the server's numbers.
        if (
          update.status === "delivered" &&
          !countedDeliveriesRef.current.has(update.orderId)
        ) {
          countedDeliveriesRef.current.add(update.orderId);

          const deliveredAt = update.deliveryTime
            ? new Date(update.deliveryTime).getTime()
            : Date.now();
          const nowMs = Date.now();

          const isToday = riyadhDayKey(deliveredAt) === riyadhDayKey(nowMs);
          const isThisMonth =
            riyadhMonthKey(deliveredAt) === riyadhMonthKey(nowMs);

          if (isToday || isThisMonth) {
            setDashboardDrivers((current) =>
              current.map((item) =>
                item.driver._id !== update.driverId
                  ? item
                  : {
                      ...item,
                      orders: {
                        ...item.orders,
                        deliveredToday:
                          item.orders.deliveredToday + (isToday ? 1 : 0),
                        deliveredThisMonth:
                          item.orders.deliveredThisMonth +
                          (isThisMonth ? 1 : 0),
                      },
                    },
              ),
            );
          }
        }

        if (update.status !== "picked_up") {
          scheduleRefresh(300);
        }
      });

      const pollTimer = setInterval(() => {
        if (focused) void loadData();
      }, DASHBOARD_POLL_MS);

      const removeLocation = onDriverLocationUpdate((update) => {
        if (!focused || !update.driverId || !update.isWorking) return;

        if (update.driverId !== user?.id) {
          setDriverWorking(update.driverId, true);
        }
      });

      const removeConnect = onSocketConnect(() => {
        if (focused) scheduleRefresh(0);
      });

      void connectSocket().catch((err) => {
        console.warn("[Dashboard] Socket connection failed:", err);
      });

      return () => {
        focused = false;

        if (refreshTimerRef.current) {
          clearTimeout(refreshTimerRef.current);
          refreshTimerRef.current = null;
        }

        clearInterval(pollTimer);

        removeShift();
        removeOrder();
        removeLocation();
        removeConnect();

        // Shared socket: do not disconnect here.
      };
    }, [loadData, user?.id]),
  );

  const driverRows: DashboardDriverRow[] = dashboardDrivers.map((item) => ({
    _id: item.driver._id,

    name: item.driver.name,
    profilePictureUrl: item.driver?.profilePicture?.url ?? null,

    shortName: item.driver.shortName,

    iqamaId: item.driver.iqamaId,

    phone: item.driver.phone ?? null,

    isActive: item.driver.isActive,

    role: "driver",

    workingNow: item.todayWork.workingNow,

    orders: item.orders,

    todayWork: item.todayWork,
  }));

  const supervisorWorkingRow: DashboardDriverRow | null =
    supervisorIsWorking && user
      ? {
          _id: user.id,

          name: user.name,

          shortName: user.name,

          iqamaId: user.iqamaId,

          phone: user.phone ?? null,

          isActive: user.isActive,

          role: "supervisor",

          isSupervisorSelf: true,

          workingNow: true,

          orders: {
            deliveredToday: 0,

            deliveredThisMonth: 0,
          },

          todayWork: {
            firstShiftStartedAt: null,

            lastShiftEndedAt: null,

            totalSeconds: 0,

            totalHours: 0,

            workingNow: true,
          },
        }
      : null;

  const totalDrivers = driverRows.length;

  // On-break drivers are still in their shift but grouped under "Break".
  const isOnBreak = (driver: DashboardDriverRow) =>
    driver.workingNow && driver.todayWork.onBreak === true;

  const breakDrivers = driverRows.filter(isOnBreak);

  const actualWorkingDrivers = driverRows.filter(
    (driver) => driver.workingNow && !isOnBreak(driver),
  );

  const notWorkingDrivers = driverRows.filter((driver) => !driver.workingNow);

  const workingDrivers: DashboardDriverRow[] = supervisorWorkingRow
    ? [supervisorWorkingRow, ...actualWorkingDrivers]
    : actualWorkingDrivers;

  const allVisibleRows: DashboardDriverRow[] = supervisorWorkingRow
    ? [supervisorWorkingRow, ...driverRows]
    : driverRows;

  const workingCount = actualWorkingDrivers.length;

  const notWorkingCount = notWorkingDrivers.length;

  const breakCount = breakDrivers.length;

  const visibleDrivers =
    selectedStat === "working"
      ? workingDrivers
      : selectedStat === "break"
        ? breakDrivers
        : selectedStat === "notStarted"
          ? notWorkingDrivers
          : allVisibleRows;

  const sectionTitle =
    selectedStat === "working"
      ? t("supervisor.workingNow", "Working")
      : selectedStat === "break"
        ? t("supervisor.break", "Break")
        : selectedStat === "notStarted"
          ? t("supervisor.notWorking", "Not Working")
          : t("supervisor.drivers", "Drivers");

  return (
    <SafeAreaProvider>
      <AppScreen>
        <View style={styles.screen}>
          <View style={styles.content}>
            <View style={styles.heading}>
              <Text style={styles.title}>
                {t("supervisor.dashboard", "Supervisor Dashboard")}
              </Text>

              {!!user?.name && <Text style={styles.subtitle}>{user.name}</Text>}
            </View>

            {isLoading ? (
              <View style={styles.center}>
                <ActivityIndicator color={COLORS.primary} />
              </View>
            ) : error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : (
              <>
                <View style={styles.statsRow}>
                  <StatCard
                    label={t("supervisor.totalDrivers", "Drivers")}
                    value={String(totalDrivers)}
                    active={selectedStat === "all"}
                    onPress={() => setSelectedStat("all")}
                  />

                  <StatCard
                    label={t("supervisor.workingNow", "Working")}
                    value={String(workingCount)}
                    active={selectedStat === "working"}
                    onPress={() => setSelectedStat("working")}
                  />

                  <StatCard
                    label={t("supervisor.break", "Break")}
                    value={String(breakCount)}
                    active={selectedStat === "break"}
                    onPress={() => setSelectedStat("break")}
                  />

                  <StatCard
                    label={t("supervisor.notWorking", "Not Working")}
                    value={String(notWorkingCount)}
                    active={selectedStat === "notStarted"}
                    onPress={() => setSelectedStat("notStarted")}
                  />
                </View>

                <View style={styles.section}>
                  <View style={styles.sectionHeader}>
                    <View style={styles.sectionTitleRow}>
                      <Text style={styles.sectionTitle}>{sectionTitle}</Text>

                      <View style={styles.countBadge}>
                        <Text style={styles.countText}>
                          {visibleDrivers.length}
                        </Text>
                      </View>
                    </View>

                    <Pressable
                      onPress={() => router.push("/(supervisor)/drivers")}
                      style={({ pressed }) => [
                        styles.createDriverButton,

                        pressed && styles.createDriverButtonPressed,
                      ]}
                    >
                      <Text style={styles.createDriverButtonText}>
                        + {t("drivers.createDriver", "Create Driver")}
                      </Text>
                    </Pressable>
                  </View>

                  {visibleDrivers.length === 0 ? (
                    <View style={styles.emptyState}>
                      <Text style={styles.emptyText}>
                        {selectedStat === "working"
                          ? t(
                              "supervisor.noWorkingDrivers",
                              "No drivers are working",
                            )
                          : selectedStat === "break"
                            ? t(
                                "supervisor.noBreakDrivers",
                                "No drivers are on break",
                              )
                            : selectedStat === "notStarted"
                              ? t(
                                  "supervisor.allDriversStarted",
                                  "All drivers are working",
                                )
                              : t("supervisor.noDrivers", "No drivers found")}
                      </Text>
                    </View>
                  ) : (
                    <ScrollView
                      style={styles.driverList}
                      contentContainerStyle={styles.driverListContent}
                      nestedScrollEnabled
                      showsVerticalScrollIndicator
                    >
                      {visibleDrivers.map((driver) => (
                        <DriverRow key={driver._id} driver={driver} />
                      ))}
                    </ScrollView>
                  )}
                </View>

                <View
                  style={[
                    styles.quickActionsContainer,
                    { paddingBottom: insets.bottom - 10 },
                  ]}
                >
                  <View style={styles.actions}>
                    <DashboardButton
                      title={t("supervisor.allDrivers", "Drivers")}
                      onPress={() => router.push("/(supervisor)/drivers")}
                    />

                    <DashboardButton
                      title={t("supervisor.liveMap", "Live Map")}
                      onPress={() => router.push("/(supervisor)/live-map")}
                    />

                    <DashboardButton
                      title={t("stats.title", "Stats")}
                      onPress={() => router.push("/(supervisor)/stats")}
                    />

                    <DashboardButton
                      title={t("orders.title", "Orders")}
                      onPress={() => router.push("/(supervisor)/orders")}
                    />

                    <DashboardButton
                      title={t("issues.title", "Issues")}
                      onPress={() => router.push("/(supervisor)/issues")}
                    />
                  </View>
                </View>
              </>
            )}
          </View>
        </View>
      </AppScreen>
    </SafeAreaProvider>
  );
}

function DriverRow({ driver }: { driver: DashboardDriverRow }) {
  const { t } = useTranslation();

  const driverId = driver._id;

  const isSupervisor = driver.isSupervisorSelf === true;

  const hasStarted = driver.workingNow;
  const onBreak = hasStarted && driver.todayWork.onBreak === true;

  return (
    <Pressable
      disabled={!driverId || isSupervisor}
      onPress={() => {
        if (!driverId || isSupervisor) {
          return;
        }

        router.push({
          pathname: "/(supervisor)/driver-details",

          params: {
            driverId,
          },
        });
      }}
      style={({ pressed }) => [
        styles.driverRow,

        pressed && styles.driverRowPressed,
      ]}
    >
      <View style={styles.driverTopRow}>
        <View style={styles.driverAvatar}>
          {driver.profilePictureUrl ? (
            <Image
              source={{
                uri: driver.profilePictureUrl,
              }}
              style={styles.driverAvatarImage}
              resizeMode="cover"
            />
          ) : (
            <Text style={styles.driverAvatarText}>
              {driver.shortName?.trim().charAt(0).toUpperCase() ||
                driver.name?.trim().charAt(0).toUpperCase() ||
                "D"}
            </Text>
          )}
        </View>

        <View style={styles.driverInfo}>
          <Text style={styles.driverName} numberOfLines={1}>
            {driver.shortName || driver.name}

            {isSupervisor ? ` • ${t("common.you", "You")}` : ""}
          </Text>

          <Text style={styles.driverIqama} numberOfLines={1}>
            {driver.iqamaId}
          </Text>
        </View>

        {!isSupervisor && (
          <View style={styles.driverInfoCount}>
            <DriverMetric
              label={t("supervisor.deliveredToday", "Today")}
              value={String(driver.orders.deliveredToday)}
            />

            <DriverMetric
              label={t("supervisor.deliveredMonth", "Month")}
              value={String(driver.orders.deliveredThisMonth)}
            />
          </View>
        )}

        <View
          style={[
            styles.workBadge,

            onBreak
              ? styles.onBreakBadge
              : hasStarted
                ? styles.workingBadge
                : styles.notStartedBadge,
          ]}
        >
          <Text
            style={[
              styles.workBadgeText,

              onBreak
                ? styles.onBreakText
                : hasStarted
                  ? styles.workingText
                  : styles.notStartedText,
            ]}
          >
            {onBreak
              ? t("supervisor.break", "Break")
              : hasStarted
                ? t("supervisor.workingNow", "Working")
                : t("supervisor.notWorking", "Not Working")}
          </Text>
        </View>

        {!driver.isActive && (
          <View style={styles.inactiveAccountBadge}>
            <Text style={styles.inactiveAccountText}>
              {t("common.inactive", "Inactive")}
            </Text>
          </View>
        )}
      </View>

      {!isSupervisor && (
        <View style={styles.driverMetrics}>
          <DriverMetric
            label={t("supervisor.firstShift", "Start")}
            value={formatTime(driver.todayWork.firstShiftStartedAt)}
          />

          <DriverMetric
            label={t("supervisor.lastShift", "Finish")}
            value={formatTime(driver.todayWork.lastShiftEndedAt)}
          />

          <DriverMetric
            label={t("supervisor.totalTime", "Total")}
            value={formatDuration(driver.todayWork.totalSeconds)}
          />
        </View>
      )}
    </Pressable>
  );
}

function DriverMetric({
  label,
  value,
}: {
  label: string;

  value: string;
}) {
  return (
    <View style={styles.driverMetric}>
      <Text style={styles.driverMetricLabel} numberOfLines={1}>
        {label} :
      </Text>
      <Text style={styles.driverMetricValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function StatCard({
  label,
  value,
  active,
  onPress,
}: {
  label: string;

  value: string;

  active: boolean;

  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.statCard,

        active && styles.statCardActive,

        pressed && styles.statCardPressed,
      ]}
    >
      <Text style={[styles.statValue, active && styles.statValueActive]}>
        {value}
      </Text>

      <Text
        numberOfLines={1}
        style={[styles.statLabel, active && styles.statLabelActive]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function DashboardButton({
  title,
  onPress,
}: {
  title: string;

  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionButton,

        pressed && styles.actionButtonPressed,
      ]}
    >
      <Text numberOfLines={1} style={styles.actionText}>
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.light,
  },

  content: {
    flex: 1,
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
  },

  heading: {
    marginBottom: 10,
  },

  title: {
    fontSize: 17,
    fontWeight: "800",
    color: COLORS.primary,
  },

  subtitle: {
    marginTop: 2,
    fontSize: 10,
    color: COLORS.secondary,
  },

  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  errorBox: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: COLORS.errorLight,
  },

  errorText: {
    fontSize: 10,
    color: COLORS.error,
  },

  statsRow: {
    flexDirection: "row",
    gap: 7,
    marginBottom: 10,
  },

  statCard: {
    flex: 1,
    minWidth: 0,
    height: 64,
    paddingHorizontal: 5,
    paddingVertical: 7,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },

  statCardActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },

  statCardPressed: {
    opacity: 0.75,
  },

  statValue: {
    fontSize: 17,
    fontWeight: "900",
    color: COLORS.primary,
  },

  statValueActive: {
    color: COLORS.white,
  },

  statLabel: {
    marginTop: 2,
    fontSize: 8,
    fontWeight: "700",
    color: COLORS.muted,
    textAlign: "center",
  },

  statLabelActive: {
    color: "#D9E6E7",
  },

  section: {
    flex: 1,
    minHeight: 0,
    paddingHorizontal: 10,
    paddingTop: 9,
    paddingBottom: 7,
    marginBottom: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },

  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 5,
  },

  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
  },

  sectionTitle: {
    fontSize: 12,
    fontWeight: "800",
    color: COLORS.primary,
  },

  countBadge: {
    minWidth: 20,
    height: 20,
    marginLeft: 6,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: COLORS.light,
  },

  countText: {
    fontSize: 8,
    fontWeight: "800",
    color: COLORS.secondary,
  },

  createDriverButton: {
    minHeight: 29,
    marginLeft: 8,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: COLORS.primary,
  },

  createDriverButtonPressed: {
    backgroundColor: COLORS.secondary,
  },

  createDriverButtonText: {
    fontSize: 8,
    fontWeight: "800",
    color: COLORS.white,
  },

  driverList: {
    flex: 1,
    minHeight: 0,
  },

  driverListContent: {
    flexGrow: 0,
  },

  driverRow: {
    minHeight: 82,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  driverRowPressed: {
    opacity: 0.65,
  },

  driverTopRow: {
    flexDirection: "row",

    alignItems: "center",
  },

  driverAvatar: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
    backgroundColor: COLORS.light,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 8,
  },

  driverAvatarText: {
    fontSize: 11,
    fontWeight: "900",
    color: COLORS.primary,
  },

  driverInfo: {
    flex: 0,
    minWidth: 0,
    paddingRight: 20,
  },

  driverInfoCount: {
    flex: 1,
    flexDirection: "row",
    minWidth: 0,
    paddingRight: 6,
  },
  driverName: {
    fontSize: 10,
    fontWeight: "700",
    color: COLORS.black,
  },

  driverIqama: {
    marginTop: 1,
    fontSize: 8,
    color: COLORS.muted,
  },

  workBadge: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 999,
  },

  workingBadge: {
    backgroundColor: COLORS.successLight,
  },

  notStartedBadge: {
    backgroundColor: COLORS.light,
  },

  onBreakBadge: {
    backgroundColor: "#FFF7E6",
  },

  onBreakText: {
    color: "#B45309",
  },

  workBadgeText: {
    fontSize: 7,
    fontWeight: "800",
  },

  workingText: {
    color: COLORS.success,
  },

  notStartedText: {
    color: COLORS.muted,
  },

  inactiveAccountBadge: {
    marginLeft: 4,
    paddingHorizontal: 5,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: COLORS.errorLight,
  },

  inactiveAccountText: {
    fontSize: 7,
    fontWeight: "800",
    color: COLORS.error,
  },

  driverMetrics: {
    flexDirection: "row",
    marginTop: 7,
    marginLeft: 5,
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
  },

  driverMetric: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
    flexDirection: "row",
    paddingHorizontal: 1,
  },

  driverMetricValue: {
    fontSize: 12,
    gap: 2,
    fontWeight: "800",
    color: COLORS.primary,
    textAlign: "center",
    marginLeft: 2,
  },

  driverMetricLabel: {
    marginTop: 2,
    fontSize: 8,
    fontWeight: "600",
    color: COLORS.muted,
    textAlign: "center",
  },

  emptyState: {
    flex: 1,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },

  emptyText: {
    fontSize: 9,
    color: COLORS.muted,
    textAlign: "center",
  },
  quickActionsContainer: {
    flexShrink: 0,
  },

  actions: {
    flexDirection: "row",
    gap: 6,
  },

  actionButton: {
    flex: 1,
    height: 34,
    minWidth: 0,
    paddingHorizontal: 3,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: COLORS.primary,
  },

  actionButtonPressed: {
    backgroundColor: COLORS.secondary,
  },

  actionText: {
    fontSize: 8,
    fontWeight: "800",
    color: COLORS.white,
    textAlign: "center",
  },
  driverAvatarImage: {
    width: "100%",
    height: "100%",
    borderRadius: 16,
  },
});
