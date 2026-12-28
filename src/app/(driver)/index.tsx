import { useCallback, useEffect, useRef, useState } from "react";

import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import * as ImagePicker from "expo-image-picker";
import { Camera } from "expo-camera";
import { useFocusEffect } from "expo-router";
import { useTranslation } from "react-i18next";
import {
  Coffee,
  ImagePlus,
  Pencil,
  Play,
  Trash2,
  X,
} from "lucide-react-native";
import { AppScreen } from "../../components/AppScreen";
import DriverCamera, {
  type DriverCameraPhoto,
} from "../../components/DriverCamera";

import {
  cancelOrder,
  completeOrderDelivery,
  createPickupOrder,
  getActiveOrder,
  getMyOrders,
} from "../../api/orderApi";

import { getMyShifts } from "../../api/shiftApi";
import { getMyDashboardStats } from "../../api/statsApi";

import { useAuth } from "../../hooks/useAuth";
import { useLocationTracking } from "../../hooks/useLocationTracking";
import { useShift } from "../../hooks/useShift";

import { useLanguage } from "../../context/LanguageContext";

import {
  canRequestAlwaysLocationPermission,
  hasAlwaysLocationPermission,
  requestAlwaysLocationPermission,
} from "../../services/backgroundLocation";

import type {
  Order,
  OrderCancellationReason,
  OrderPhotoInput,
} from "../../types/order";
import type { DriverShift } from "../../types/shift";
import type { MyDashboardStatsResponse } from "../../types/stats";

import {
  compressOrderImages,
  formatDateTime,
  getErrorMessage,
} from "../../utils";

const BREAK_COLOR = "#B45309";

const COLORS = {
  black: "#0A090C",
  light: "#F0EDEE",
  primary: "#07393C",
  secondary: "#2C666E",
  white: "#FFFFFF",
  border: "#CAD4D4",
  muted: "#667577",
  error: "#B91C1C",
  errorBackground: "#FDECEC",
  success: "#166534",
  successLight: "#EAF7EE",
};

type DriverTabName = "home" | "orders" | "shifts" | "stats";
type DateFilter = "today" | "7days" | "30days" | "all";

type OrderStatusFilter = "all" | "delivered" | "cancelled";
function getFriendlyOrderError(error: unknown, fallback: string) {
  const raw = getErrorMessage(error, fallback);

  const normalized = raw.toLowerCase();

  if (
    normalized.includes("activityresultlauncher") ||
    normalized.includes("illegalstateexception") ||
    normalized.includes("launchcameraasync") ||
    normalized.includes("unregistered")
  ) {
    return "Camera could not open. Please wait a moment and try again.";
  }

  if (
    normalized.includes("network request failed") ||
    normalized.includes("network error")
  ) {
    return "No internet connection. Please check your connection and try again.";
  }

  if (normalized.includes("timeout")) {
    return "The request took too long. Please try again.";
  }

  if (normalized.includes("active order not found")) {
    return "This delivery is no longer active. The list has been refreshed.";
  }

  /*
   * Avoid exposing huge native stack /
   * implementation messages.
   */
  if (raw.length > 180) {
    return fallback;
  }

  return raw;
}

export default function DriverHomeScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const DAILY_DELIVERY_TARGET = user?.vehicleType === "car" ? 17 : 14;
  const { language } = useLanguage();

  const {
    isWorking,
    isShiftReady,
    timer,
    startShift,
    endShift,
    isStarting,
    isEnding,
    isOnBreak,
    breakTimer,
    startBreak,
    endBreak,
    isTogglingBreak,
  } = useShift(language);

  const { startTracking } = useLocationTracking({
    enabled: isWorking,
    ready: isShiftReady,
    intervalMs: 3000,
    distanceInterval: 0,
  });

  const locationPromptActiveRef = useRef(false);

  const requireAlwaysLocation = useCallback(async () => {
    if (await hasAlwaysLocationPermission()) {
      return true;
    }

    if (locationPromptActiveRef.current) {
      return false;
    }

    locationPromptActiveRef.current = true;

    const confirm = (message: string, confirmLabel: string) =>
      new Promise<boolean>((resolve) => {
        Alert.alert(
          t("location.alwaysRequiredTitle", "Allow location all the time"),
          message,
          [
            {
              text: t("location.notNow", "Not now"),
              style: "cancel",
              onPress: () => resolve(false),
            },
            {
              text: confirmLabel,
              onPress: () => resolve(true),
            },
          ],
          { cancelable: false },
        );
      });

    try {
      if (await canRequestAlwaysLocationPermission()) {
        const accepted = await confirm(
          t(
            "location.alwaysRequiredMessage",
            'Spark Go shares your live location with your supervisor during your shift, including when the app is closed or not in use. Choose "Allow all the time" on the next screen.',
          ),
          t("location.continue", "Continue"),
        );

        if (!accepted) {
          return false;
        }

        if (await requestAlwaysLocationPermission()) {
          return true;
        }
      }

      const openSettings = await confirm(
        t(
          "location.alwaysDeniedMessage",
          'Location is not set to "Allow all the time". Open Settings, go to Permissions > Location, and choose "Allow all the time".',
        ),
        t("location.openSettings", "Open Settings"),
      );

      if (openSettings) {
        await Linking.openSettings();
      }

      return false;
    } finally {
      locationPromptActiveRef.current = false;
    }
  }, [t]);

  useEffect(() => {
    if (!isWorking || !isShiftReady) {
      return;
    }

    const checkPermission = () => {
      void requireAlwaysLocation()
        .then((granted) => {
          if (granted) {
            void startTracking();
          }
        })
        .catch((error) => {
          console.warn("[Location] Permission check failed:", error);
        });
    };

    checkPermission();

    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        checkPermission();
      }
    });

    return () => {
      listener.remove();
    };
  }, [isWorking, isShiftReady, requireAlwaysLocation, startTracking]);

  const MIN_SHIFT_SECONDS = 30 * 60;

  const shiftElapsedSeconds = timer
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);

  const canEndShift =
    isWorking &&
    isShiftReady &&
    Number.isFinite(shiftElapsedSeconds) &&
    shiftElapsedSeconds >= MIN_SHIFT_SECONDS;

  const [activeOrders, setActiveOrders] = useState<Order[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [shifts, setShifts] = useState<DriverShift[]>([]);
  const [orderStatusFilter, setOrderStatusFilter] =
    useState<OrderStatusFilter>("all");

  const [stats, setStats] = useState<MyDashboardStatsResponse | null>(null);
  const [tab, setTab] = useState<DriverTabName>("home");
  const [cancelOrderVisible, setCancelOrderVisible] = useState(false);
  const [cancellationReason, setCancellationReason] =
    useState<OrderCancellationReason | null>(null);
  const [cancellationNotes, setCancellationNotes] = useState("");
  const [cancellationPhotos, setCancellationPhotos] = useState<
    OrderPhotoInput[]
  >([]);

  const [cancelOrderId, setCancelOrderId] = useState<string | null>(null);
  const [isCancellingOrder, setIsCancellingOrder] = useState(false);
  const [isPreparingCancellationPhotos, setIsPreparingCancellationPhotos] =
    useState(false);
  const [orderFilter, setOrderFilter] = useState<DateFilter>("today");
  const [shiftFilter, setShiftFilter] = useState<DateFilter>("today");
  // Pickup photo for the order currently being created.
  const [pickupPhoto, setPickupPhoto] = useState<OrderPhotoInput | null>(null);
  // Delivery photo being uploaded, and which order it belongs to.
  const [deliveryPhoto, setDeliveryPhoto] = useState<OrderPhotoInput | null>(
    null,
  );

  const [deliveringOrderId, setDeliveringOrderId] = useState<string | null>(
    null,
  );
  const [orderNotes, setOrderNotes] = useState("");
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [uploadingPickup, setUploadingPickup] = useState(false);
  const [uploadingDelivery, setUploadingDelivery] = useState(false);
  const [orderElapsedSeconds, setOrderElapsedSeconds] = useState(0);
  const [finishShiftVisible, setFinishShiftVisible] = useState(false);

  const [todayDelivered, setTodayDelivered] = useState<number | null>(null);
  const [checkingShiftEnd, setCheckingShiftEnd] = useState(false);
  const [isLoadingOrder, setIsLoadingOrder] = useState(true);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const cameraOpeningRef = useRef(false);
  const [isOpeningCamera, setIsOpeningCamera] = useState(false);
  const [cameraType, setCameraType] = useState<"pickup" | "delivery" | null>(
    null,
  );
  const [cameraOrderId, setCameraOrderId] = useState<string | null>(null);
  const [cameraPermissionGranted, setCameraPermissionGranted] = useState(false);

  /*
   * Fetch all active deliveries from the server.
   * Supports both the new `orders` array and the
   * legacy single `order` response.
   */
  const fetchActiveOrders = useCallback(async () => {
    const response = await getActiveOrder();
    const list = Array.isArray(response.orders)
      ? response.orders
      : response.order
        ? [response.order]
        : [];

    return list.filter((order) => order?._id && order.status === "picked_up");
  }, []);

  const recoverPickupOrder = useCallback(
    async (capturedPhoto: OrderPhotoInput) => {
      try {
        const list = await fetchActiveOrders();
        setActiveOrders(list);
        const capturedTime = capturedPhoto.time.getTime();
        return list.some((order) => {
          const pickupTime = new Date(order.pickupTime).getTime();
          return (
            Number.isFinite(pickupTime) &&
            Math.abs(pickupTime - capturedTime) < 1000
          );
        });
      } catch (error) {
        console.error("[ORDER] Failed to recover active order:", error);
        return false;
      }
    },
    [fetchActiveOrders],
  );

  const loadOrders = useCallback(async () => {
    setIsLoadingOrder(true);

    try {
      // Load active orders independently
      const list = await fetchActiveOrders();
      setActiveOrders(list);
      console.log("[ORDER] Active orders loaded:", list.length);
      setOrderError(null);
    } catch (error) {
      console.error("[ORDER] Active order loading failed:", error);

      setOrderError(
        getFriendlyOrderError(
          error,
          t("driver.activeOrderFailed", "Unable to load active delivery"),
        ),
      );
    }

    try {
      // Order history failure must not block delivery
      const ordersResponse = await getMyOrders();
      setOrders(ordersResponse.orders ?? []);
    } catch (error) {
      console.error("[ORDER] History loading failed:", error);
    } finally {
      setIsLoadingOrder(false);
    }
  }, [t, fetchActiveOrders]);

  const loadShifts = useCallback(async () => {
    try {
      const response = await getMyShifts();
      setShifts(response.shifts ?? []);
    } catch (error) {
      setOrderError(
        getErrorMessage(error, t("shifts.loadFailed", "Unable to load shifts")),
      );
    }
  }, [t]);

  const loadStats = useCallback(async () => {
    try {
      const response = await getMyDashboardStats();
      setStats(response);
    } catch (error) {
      setOrderError(
        getErrorMessage(
          error,
          t("stats.loadFailed", "Unable to load statistics"),
        ),
      );
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void loadOrders();
    }, [loadOrders]),
  );

  useEffect(() => {
    if (tab === "shifts") {
      void loadShifts();
    }

    if (tab === "stats") {
      void loadStats();
    }
  }, [tab, loadShifts, loadStats]);

  /*
   * Timer for the order being created (while
   * the pickup photo uploads). Active orders
   * run their own timers.
   */
  useEffect(() => {
    const pickupStart =
      uploadingPickup && pickupPhoto?.time ? pickupPhoto.time.getTime() : null;

    if (!pickupStart) {
      setOrderElapsedSeconds(0);

      return;
    }

    const updateTimer = () => {
      const elapsed = Math.max(
        0,
        Math.floor((Date.now() - pickupStart) / 1000),
      );
      setOrderElapsedSeconds(elapsed);
    };

    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => {
      clearInterval(interval);
    };
  }, [uploadingPickup, pickupPhoto?.time]);

  const handleToggleBreak = async () => {
    try {
      if (isOnBreak) {
        await endBreak();
      } else {
        await startBreak();
      }
    } catch (error) {
      Alert.alert(
        t("common.error", "Error"),
        getErrorMessage(
          error,
          isOnBreak
            ? t("shifts.endBreakFailed", "Unable to end break")
            : t("shifts.startBreakFailed", "Unable to start break"),
        ),
      );
    }
  };

  const handleStartShift = async () => {
    try {
      if (!(await requireAlwaysLocation())) {
        return;
      }

      await startShift();
    } catch {
      // handled by hook
    }
  };

  const pickCancellationPhotos = async () => {
    try {
      setOrderError(null);

      const remaining = 5 - cancellationPhotos.length;

      if (remaining <= 0) {
        return;
      }

      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          t("common.permissionRequired", "Permission Required"),
          t(
            "orders.galleryPermission",
            "Photo library permission is required.",
          ),
        );

        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        quality: 1,
      });

      if (result.canceled) {
        return;
      }

      const assets =
        result.assets?.filter((asset) => !!asset.uri).slice(0, remaining) ?? [];

      if (assets.length === 0) {
        return;
      }

      setIsPreparingCancellationPhotos(true);
      const captureTime = new Date();
      const compressedUris = await compressOrderImages(
        assets.map((asset) => asset.uri),
        "cancellation",
      );

      const newPhotos: OrderPhotoInput[] = compressedUris.map((uri) => ({
        uri,
        time: captureTime,
      }));

      setCancellationPhotos((current) =>
        [...current, ...newPhotos].slice(0, 5),
      );
    } catch (error) {
      setOrderError(
        getErrorMessage(
          error,
          t(
            "orders.cancelPhotoFailed",
            "Unable to prepare cancellation photos",
          ),
        ),
      );
    } finally {
      setIsPreparingCancellationPhotos(false);
    }
  };

  const handleEndShift = async () => {
    if (isEnding || checkingShiftEnd || !canEndShift) {
      return;
    }

    try {
      setCheckingShiftEnd(true);
      setTodayDelivered(null);
      const response = await getMyDashboardStats();
      const delivered = response.stats.today.orders.delivered;

      if (!Number.isFinite(delivered)) {
        throw new Error("Invalid delivery count");
      }

      setTodayDelivered(delivered);
      setFinishShiftVisible(true);
    } catch (error) {
      Alert.alert(
        t("common.error", "Error"),
        t(
          "shifts.deliveryCountFailed",
          "Unable to verify today's deliveries. Please try again.",
        ),
      );
    } finally {
      setCheckingShiftEnd(false);
    }
  };

  const confirmEndShift = async () => {
    if (isEnding || !canEndShift) {
      return;
    }

    try {
      setFinishShiftVisible(false);
      await endShift();
    } catch {
      // Handled by hook
    }
  };

  const takeOrderPhoto = async (
    type: "pickup" | "delivery",
    orderId?: string,
  ) => {
    if (
      cameraOpeningRef.current ||
      uploadingPickup ||
      uploadingDelivery ||
      cameraType !== null
    ) {
      return;
    }

    setOrderError(null);

    if (type === "pickup") {
      if (!isWorking) {
        setOrderError(t("driver.startShiftFirst", "Start your shift first"));
        return;
      }

      if (isOnBreak) {
        setOrderError(
          t("shifts.endBreakFirst", "End your break to create a new order"),
        );
        return;
      }
    } else if (
      !orderId ||
      !activeOrders.some((order) => order._id === orderId)
    ) {
      setOrderError(
        t("orders.noActiveOrder", "There is no active delivery to complete."),
      );
      return;
    }

    cameraOpeningRef.current = true;
    setIsOpeningCamera(true);
    try {
      // Request camera permission in index.tsx only, not in DriverCamera.
      let permission = await Camera.getCameraPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) {
        permission = await Camera.requestCameraPermissionsAsync();
      }
      setCameraPermissionGranted(permission.granted);
      if (!permission.granted) {
        Alert.alert(
          t("common.permissionRequired", "Permission Required"),
          t("orders.cameraPermission", "Camera permission is required."),
        );
        return;
      }
      setCameraOrderId(type === "delivery" ? (orderId ?? null) : null);
      setCameraType(type);
    } catch (error) {
      setOrderError(
        getFriendlyOrderError(error, "Unable to access the camera."),
      );
    } finally {
      cameraOpeningRef.current = false;
      setIsOpeningCamera(false);
    }
  };

  const closeOrderCamera = () => {
    if (uploadingPickup || uploadingDelivery) return;
    cameraOpeningRef.current = false;
    setCameraType(null);
    setCameraOrderId(null);
    setIsOpeningCamera(false);
  };

  const handleCameraPhotoReady = (photo: DriverCameraPhoto) => {
    const type = cameraType;
    const targetOrderId = cameraOrderId;
    if (!type) return;

    // A timestamp belongs to this captured/selected photo, not to upload completion.
    const capturedPhoto: OrderPhotoInput = {
      uri: photo.uri,
      time: new Date(photo.capturedAt),
    };

    cameraOpeningRef.current = false;
    setCameraType(null);
    setCameraOrderId(null);
    setIsOpeningCamera(false);

    if (type === "pickup") {
      if (!isWorking || uploadingPickup || uploadingDelivery) {
        return;
      }
      setPickupPhoto(capturedPhoto);
      setUploadingPickup(true);
      void processPickupInBackground(capturedPhoto);
      return;
    }

    if (
      !targetOrderId ||
      !activeOrders.some((order) => order._id === targetOrderId) ||
      uploadingPickup ||
      uploadingDelivery
    ) {
      return;
    }
    setDeliveryPhoto(capturedPhoto);
    setDeliveringOrderId(targetOrderId);
    setUploadingDelivery(true);
    void processDeliveryInBackground(targetOrderId, capturedPhoto);
  };

  const resetNewOrderForm = () => {
    setPickupPhoto(null);
    setOrderNotes("");
    setNotesExpanded(false);
    setOrderElapsedSeconds(0);
  };

  const processPickupInBackground = async (capturedPhoto: OrderPhotoInput) => {
    try {
      setOrderError(null);

      // Photo is already compressed by DriverCamera.
      const response = await createPickupOrder({
        pickupPhoto: capturedPhoto,
        notes: orderNotes.trim() || undefined,
      });

      const createdOrder = response.order;
      // Newest active delivery first.
      setActiveOrders((current) => [
        createdOrder,
        ...current.filter((order) => order._id !== createdOrder._id),
      ]);
      setOrders((current) => [
        createdOrder,
        ...current.filter((order) => order._id !== createdOrder._id),
      ]);

      // New Order card is ready for the next pickup.
      resetNewOrderForm();
    } catch (error) {
      console.error("[PICKUP] Upload failed:", error);

      const recovered = await recoverPickupOrder(capturedPhoto);

      if (recovered) {
        setOrderError(null);
        resetNewOrderForm();
        return;
      }

      setPickupPhoto(null);

      setOrderError(
        getFriendlyOrderError(
          error,
          t("orders.pickupUploadFailed", "Unable to save pickup photo"),
        ),
      );
    } finally {
      setUploadingPickup(false);
    }
  };

  const processDeliveryInBackground = async (
    orderId: string,
    capturedPhoto: OrderPhotoInput,
  ) => {
    try {
      setOrderError(null);

      // Photo is already compressed by DriverCamera.
      const response = await completeOrderDelivery({
        orderId,
        deliveryPhoto: capturedPhoto,
      });

      const completedOrder = response.order;

      setOrders((current) => [
        completedOrder,

        ...current.filter((order) => order._id !== completedOrder._id),
      ]);
      setActiveOrders((current) =>
        current.filter((order) => order._id !== orderId),
      );
    } catch (error) {
      setOrderError(
        getFriendlyOrderError(
          error,
          t("orders.deliveryUploadFailed", "Unable to complete delivery"),
        ),
      );

      // If the server says it's no longer active, resync.
      if (
        getErrorMessage(error, "")
          .toLowerCase()
          .includes("active order not found")
      ) {
        void fetchActiveOrders()
          .then(setActiveOrders)
          .catch(() => undefined);
      }
    } finally {
      setDeliveryPhoto(null);
      setDeliveringOrderId(null);
      setUploadingDelivery(false);
    }
  };

  const isArabic = language === "ar";
  const removeCancellationPhoto = (index: number) => {
    setCancellationPhotos((current) =>
      current.filter((_, photoIndex) => photoIndex !== index),
    );
  };

  const openCancelOrder = (orderId: string) => {
    if (!activeOrders.some((order) => order._id === orderId)) {
      return;
    }

    setCancelOrderId(orderId);
    setCancellationReason(null);
    setCancellationNotes("");
    setCancellationPhotos([]);
    setCancelOrderVisible(true);
  };

  const closeCancelOrder = () => {
    if (isCancellingOrder) {
      return;
    }

    setCancelOrderVisible(false);
  };

  const handleCancelOrder = async () => {
    const orderId = cancelOrderId;
    if (!orderId || !activeOrders.some((order) => order._id === orderId)) {
      return;
    }

    if (!cancellationReason) {
      setOrderError(
        t("orders.cancelReasonRequired", "Select a cancellation reason"),
      );
      return;
    }

    if (cancellationReason === "other" && !cancellationNotes.trim()) {
      setOrderError(
        t(
          "orders.cancelNotesRequired",
          "Please explain the cancellation reason",
        ),
      );

      return;
    }

    if (cancellationPhotos.length === 0) {
      setOrderError(
        t("orders.cancelPhotoRequired", "Add at least one cancellation photo"),
      );

      return;
    }

    try {
      setIsCancellingOrder(true);

      setOrderError(null);
      const response = await cancelOrder({
        orderId,
        cancellationReason,
        cancellationNotes: cancellationNotes.trim() || undefined,
        cancellationPhotos,
        cancelledAt: new Date(),
      });

      const cancelledOrder = response.order;
      setOrders((current) => [
        cancelledOrder,
        ...current.filter((order) => order._id !== cancelledOrder._id),
      ]);
      setActiveOrders((current) =>
        current.filter((order) => order._id !== orderId),
      );

      setCancelOrderId(null);
      setCancellationReason(null);
      setCancellationNotes("");
      setCancellationPhotos([]);
      setCancelOrderVisible(false);
    } catch (error) {
      setOrderError(
        getErrorMessage(
          error,
          t("orders.cancelFailed", "Unable to cancel order"),
        ),
      );
    } finally {
      setIsCancellingOrder(false);
    }
  };

  return (
    <AppScreen>
      <View style={styles.root}>
        <View style={styles.fixedHeader}>
          <Text
            style={[
              styles.greeting,

              {
                textAlign: isArabic ? "right" : "left",
              },
            ]}
          >
            {t("driver.welcome", "Welcome")}

            {user?.name ? `, ${user.name}` : ""}
          </Text>

          <DriverTabs activeTab={tab} onChange={setTab} />
        </View>

        <ScrollView
          style={styles.screen}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {tab === "home" && (
            <View style={styles.homeContent}>
              <RecentOrders
                orders={orders}
                language={language}
                expandedOrderId={expandedOrderId}
                setExpandedOrderId={setExpandedOrderId}
              />

              {/* NEW ORDER (always available while working) */}
              <InlineOrderCreator
                activeOrder={null}
                pickupPhoto={pickupPhoto}
                deliveryPhoto={null}
                elapsedSeconds={orderElapsedSeconds}
                notes={orderNotes}
                setNotes={setOrderNotes}
                notesExpanded={notesExpanded}
                setNotesExpanded={setNotesExpanded}
                uploadingPickup={uploadingPickup}
                isOpeningCamera={isOpeningCamera}
                uploadingDelivery={false}
                busy={uploadingDelivery}
                isWorking={isWorking && !isOnBreak}
                isOnBreak={isOnBreak}
                error={orderError}
                onPickup={() => void takeOrderPhoto("pickup")}
                onDelivery={() => undefined}
                onCancelOrder={() => undefined}
                onDismissError={() => setOrderError(null)}
              />

              {/* ACTIVE DELIVERIES */}
              {activeOrders.length > 0 && (
                <Text style={styles.sectionTitle}>
                  {t("driver.activeDeliveries", "Active Deliveries")} (
                  {activeOrders.length})
                </Text>
              )}

              {activeOrders.map((order) => (
                <ActiveOrderCard
                  key={order._id}
                  order={order}
                  deliveryPhoto={
                    deliveringOrderId === order._id ? deliveryPhoto : null
                  }
                  uploadingDelivery={deliveringOrderId === order._id}
                  busy={uploadingPickup || uploadingDelivery}
                  isOpeningCamera={isOpeningCamera}
                  isWorking={isWorking}
                  onDelivery={() => void takeOrderPhoto("delivery", order._id)}
                  onCancelOrder={() => openCancelOrder(order._id)}
                />
              ))}

              <ShiftControl
                isWorking={isWorking}
                timer={timer}
                isStarting={isStarting}
                isEnding={isEnding}
                onStart={handleStartShift}
                onEnd={handleEndShift}
                canEndShift={canEndShift}
                checkingShiftEnd={checkingShiftEnd}
                isOnBreak={isOnBreak}
                breakTimer={breakTimer}
                isTogglingBreak={isTogglingBreak}
                onToggleBreak={() => void handleToggleBreak()}
              />
            </View>
          )}

          {tab === "orders" && (
            <OrdersPanel
              orders={orders}
              activeOrderIds={activeOrders.map((order) => order._id)}
              language={language}
              expandedOrderId={expandedOrderId}
              setExpandedOrderId={setExpandedOrderId}
              isLoading={isLoadingOrder}
              filter={orderFilter}
              setFilter={setOrderFilter}
              statusFilter={orderStatusFilter}
              setStatusFilter={setOrderStatusFilter}
            />
          )}

          {tab === "shifts" && (
            <ShiftsPanel
              shifts={shifts}
              language={language}
              filter={shiftFilter}
              setFilter={setShiftFilter}
            />
          )}

          {tab === "stats" && <StatsPanel stats={stats} />}
        </ScrollView>
      </View>
      <DriverCamera
        visible={cameraType !== null}
        cameraPermissionGranted={cameraPermissionGranted}
        title={
          cameraType === "delivery"
            ? t("orders.deliveryPhoto", "Delivery Photo")
            : t("orders.pickup", "Pickup Photo")
        }
        onClose={closeOrderCamera}
        onPhotoReady={handleCameraPhotoReady}
        uploading={uploadingPickup || uploadingDelivery}
      />
      <FinishShiftModal
        visible={finishShiftVisible}
        timer={timer}
        isEnding={isEnding}
        todayDelivered={todayDelivered}
        dailyTarget={DAILY_DELIVERY_TARGET}
        onContinue={() => setFinishShiftVisible(false)}
        onFinish={() => void confirmEndShift()}
      />

      <CancelOrderModal
        visible={cancelOrderVisible}
        reason={cancellationReason}
        notes={cancellationNotes}
        photos={cancellationPhotos}
        isCancelling={isCancellingOrder}
        isPreparingPhotos={isPreparingCancellationPhotos}
        onReasonChange={setCancellationReason}
        onNotesChange={setCancellationNotes}
        onAddPhotos={() => void pickCancellationPhotos()}
        onRemovePhoto={removeCancellationPhoto}
        onClose={closeCancelOrder}
        onConfirm={() => void handleCancelOrder()}
      />
    </AppScreen>
  );
}

function filterByDate<T>(
  items: T[],

  getDate: (item: T) => string | Date | null | undefined,

  filter: DateFilter,
) {
  if (filter === "all") {
    return items;
  }
  const now = new Date();
  const start = new Date(now);
  if (filter === "today") {
    start.setHours(0, 0, 0, 0);
  }
  if (filter === "7days") {
    start.setDate(now.getDate() - 6);
    start.setHours(0, 0, 0, 0);
  }

  if (filter === "30days") {
    start.setDate(now.getDate() - 29);
    start.setHours(0, 0, 0, 0);
  }

  return items.filter((item) => {
    const rawDate = getDate(item);

    if (!rawDate) {
      return false;
    }
    const date = new Date(rawDate);
    if (Number.isNaN(date.getTime())) {
      return false;
    }
    return date >= start && date <= now;
  });
}

function DateFilterBar({
  value,
  onChange,
}: {
  value: DateFilter;
  onChange: (value: DateFilter) => void;
}) {
  const { t } = useTranslation();
  const options: {
    key: DateFilter;
    label: string;
  }[] = [
    {
      key: "today",
      label: t("filters.today", "Today"),
    },
    {
      key: "7days",
      label: t("filters.sevenDays", "7 Days"),
    },
    {
      key: "30days",
      label: t("filters.thirtyDays", "30 Days"),
    },
    {
      key: "all",
      label: t("filters.all", "All"),
    },
  ];

  return (
    <View style={styles.dateFilters}>
      {options.map((option) => {
        const active = value === option.key;

        return (
          <Pressable
            key={option.key}
            onPress={() => onChange(option.key)}
            style={({ pressed }) => [
              styles.dateFilterButton,
              active && styles.dateFilterButtonActive,
              pressed && styles.dateFilterButtonPressed,
            ]}
          >
            <Text
              style={[
                styles.dateFilterText,
                active && styles.dateFilterTextActive,
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function InlineOrderCreator({
  activeOrder,
  pickupPhoto,
  deliveryPhoto,
  elapsedSeconds,
  notes,
  setNotes,
  notesExpanded,
  setNotesExpanded,
  uploadingPickup,
  uploadingDelivery,
  isOpeningCamera,
  busy = false,
  isWorking,
  isOnBreak = false,
  error,
  onPickup,
  onDelivery,
  onCancelOrder,
  onDismissError,
}: {
  activeOrder: Order | null;
  onCancelOrder: () => void;

  /** Another order is uploading; lock this card's actions. */
  busy?: boolean;
  pickupPhoto: OrderPhotoInput | null;
  deliveryPhoto: OrderPhotoInput | null;
  elapsedSeconds: number;
  notes: string;
  setNotes: (value: string) => void;
  notesExpanded: boolean;
  setNotesExpanded: (value: boolean) => void;
  uploadingPickup: boolean;
  isOpeningCamera: boolean;
  onDismissError: () => void;
  uploadingDelivery: boolean;
  isWorking: boolean;
  isOnBreak?: boolean;
  error: string | null;
  onPickup: () => void;
  onDelivery: () => void;
}) {
  const { t } = useTranslation();

  const isBusy =
    busy || uploadingPickup || uploadingDelivery || isOpeningCamera;

  return (
    <View style={styles.inlineOrderCard}>
      <View style={styles.inlineOrderHeader}>
        <View
          style={{
            flex: 1,
          }}
        >
          <Text style={styles.inlineOrderTitle}>
            {activeOrder
              ? `${t(
                  "driver.activeDelivery",
                  "Active Delivery",
                )}${activeOrder.orderId ? ` #${activeOrder.orderId}` : ""}`
              : t("driver.newOrder", "New Order")}
          </Text>

          <Text style={styles.inlineOrderTimer}>
            {formatDuration(elapsedSeconds)}
          </Text>
        </View>

        <View style={styles.orderHeaderActions}>
          <Pressable
            onPress={() => setNotesExpanded(!notesExpanded)}
            style={({ pressed }) => [
              styles.noteButton,

              pressed && styles.buttonPressed,
            ]}
          >
            <Pencil size={15} color={COLORS.primary} />
          </Pressable>

          {activeOrder && (
            <Pressable
              onPress={onCancelOrder}
              disabled={isBusy}
              style={({ pressed }) => [
                styles.orderMenuButton,
                pressed && !isBusy && styles.buttonPressed,
                isBusy && styles.compactPhotoDisabled,
              ]}
            >
              <Text style={styles.cancelTitleInline}>
                {t("conmon.cancel", "Cancel")}
              </Text>
              {/* <MoreVertical size={17} color={COLORS.primary} /> */}
            </Pressable>
          )}
        </View>
      </View>

      <View style={styles.inlinePhotoRow}>
        <CompactPhotoButton
          title={t("orders.pickup", "Pickup")}
          photo={pickupPhoto}
          loading={uploadingPickup}
          disabled={!isWorking || !!activeOrder || isBusy}
          onPress={onPickup}
        />

        <View style={styles.photoConnector}>
          <View style={styles.photoConnectorLine} />
          <Text style={styles.photoConnectorText}>→</Text>
        </View>

        <CompactPhotoButton
          title={t("orders.deliveryPhoto", "Delivery")}
          photo={deliveryPhoto}
          loading={uploadingDelivery}
          disabled={!activeOrder?._id || isBusy}
          onPress={onDelivery}
        />
      </View>

      {notesExpanded && (
        <View style={styles.notesEditor}>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            editable={!activeOrder}
            placeholder={t("orders.notesPlaceholder", "Add notes")}
            placeholderTextColor={COLORS.muted}
            multiline
            maxLength={500}
            style={[styles.notesInput, activeOrder && styles.notesInputLocked]}
          />
          <View style={styles.notesFooter}>
            {activeOrder ? (
              <Text style={styles.notesLockedText}>
                {t("orders.notesSaved", "Saved with pickup")}
              </Text>
            ) : (
              <Text style={styles.notesHint}>
                {t(
                  "orders.notesBeforePickup",
                  "This note will be saved with the pickup.",
                )}
              </Text>
            )}

            <Text style={styles.characterCount}>
              {notes.length}
              /500
            </Text>
          </View>
        </View>
      )}

      {!!error && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{error}</Text>

          <Pressable
            onPress={onDismissError}
            hitSlop={8}
            style={styles.errorClose}
          >
            <X size={14} color={COLORS.error} />
          </Pressable>
        </View>
      )}

      {!isWorking && !activeOrder && (
        <Text style={styles.startShiftHint}>
          {isOnBreak
            ? t("shifts.endBreakFirst", "End your break to create a new order")
            : t("driver.startShiftFirst", "Start your shift to create an order")}
        </Text>
      )}
    </View>
  );
}

/*
 * One card per active delivery. Wraps InlineOrderCreator
 * with its own live timer and notes toggle.
 */
function ActiveOrderCard({
  order,
  deliveryPhoto,
  uploadingDelivery,
  busy,
  isOpeningCamera,
  isWorking,
  onDelivery,
  onCancelOrder,
}: {
  order: Order;
  deliveryPhoto: OrderPhotoInput | null;
  uploadingDelivery: boolean;
  busy: boolean;
  isOpeningCamera: boolean;
  isWorking: boolean;
  onDelivery: () => void;
  onCancelOrder: () => void;
}) {
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const pickupStart = new Date(order.pickupTime).getTime();

  useEffect(() => {
    if (!Number.isFinite(pickupStart)) {
      setElapsedSeconds(0);
      return;
    }

    const update = () =>
      setElapsedSeconds(
        Math.max(0, Math.floor((Date.now() - pickupStart) / 1000)),
      );

    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [pickupStart]);

  const pickupPhoto: OrderPhotoInput | null = order.pickupPhoto?.url
    ? {
        uri: order.pickupPhoto.url,
        time: safeDate(order.pickupPhoto.takenAt || order.pickupTime),
      }
    : null;

  return (
    <InlineOrderCreator
      activeOrder={order}
      pickupPhoto={pickupPhoto}
      deliveryPhoto={deliveryPhoto}
      elapsedSeconds={elapsedSeconds}
      notes={order.notes ?? ""}
      setNotes={() => undefined}
      notesExpanded={notesExpanded}
      setNotesExpanded={setNotesExpanded}
      uploadingPickup={false}
      uploadingDelivery={uploadingDelivery}
      isOpeningCamera={isOpeningCamera}
      busy={busy}
      isWorking={isWorking}
      error={null}
      onPickup={() => undefined}
      onDelivery={onDelivery}
      onCancelOrder={onCancelOrder}
      onDismissError={() => undefined}
    />
  );
}

function CompactPhotoButton({
  title,
  photo,
  loading,
  disabled,
  onPress,
}: {
  title: string;
  photo: OrderPhotoInput | null;
  loading: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.compactPhotoButton,
        disabled && styles.compactPhotoDisabled,
        pressed && !disabled && styles.compactPhotoPressed,
      ]}
    >
      <View style={styles.compactPhotoPreview}>
        {photo?.uri ? (
          <>
            <Image
              source={{
                uri: photo.uri,
              }}
              style={styles.compactPhotoImage}
            />
            {loading && (
              <View style={styles.photoUploadingOverlay}>
                <ActivityIndicator size="small" color={COLORS.white} />
              </View>
            )}
          </>
        ) : loading ? (
          <ActivityIndicator size="small" color={COLORS.primary} />
        ) : (
          <Text style={styles.compactPhotoPlus}>+</Text>
        )}
      </View>

      <View style={styles.compactPhotoText}>
        <Text style={styles.compactPhotoTitle}>{title}</Text>
        <Text style={styles.compactPhotoStatus}>
          {loading
            ? t("orders.photoSaving", "Saving...")
            : photo
              ? t("orders.photoSaved", "Saved")
              : disabled
                ? t("orders.photoLocked", "Locked")
                : t("orders.takePhoto", "Take photo")}
        </Text>
      </View>
    </Pressable>
  );
}

function ShiftControl({
  isWorking,
  timer,
  isStarting,
  isEnding,
  checkingShiftEnd,
  canEndShift,
  onStart,
  onEnd,
  isOnBreak,
  breakTimer,
  isTogglingBreak,
  onToggleBreak,
}: {
  isWorking: boolean;
  timer: string;
  isStarting: boolean;
  isEnding: boolean;
  checkingShiftEnd: boolean;
  canEndShift: boolean;
  onStart: () => void;
  onEnd: () => void;
  isOnBreak: boolean;
  breakTimer: string;
  isTogglingBreak: boolean;
  onToggleBreak: () => void;
}) {
  const { t } = useTranslation();

  if (!isWorking) {
    return (
      <Pressable
        onPress={onStart}
        disabled={isStarting}
        style={({ pressed }) => [
          styles.shiftButton,
          pressed && styles.shiftButtonPressed,
          isStarting && styles.disabledButton,
        ]}
      >
        {isStarting ? (
          <ActivityIndicator color={COLORS.white} />
        ) : (
          <>
            <View style={styles.shiftDot} />
            <View style={styles.shiftButtonContent}>
              <Text style={styles.shiftButtonTitle}>
                {t("driver.startShift", "Start Shift")}
              </Text>
            </View>
          </>
        )}
      </Pressable>
    );
  }

  const ending = isEnding || checkingShiftEnd;
  const endDisabled = ending || isTogglingBreak || !canEndShift;
  const breakDisabled = isTogglingBreak || ending;

  return (
    <View>
      {isOnBreak && (
        <View style={styles.breakBanner}>
          <Coffee size={16} color={BREAK_COLOR} />
          <Text style={styles.breakBannerText}>
            {t("shifts.onBreak", "On Break")}
          </Text>
          <Text style={styles.breakBannerTimer}>{breakTimer}</Text>
        </View>
      )}

      <View style={styles.shiftActionsRow}>
        <Pressable
          onPress={onToggleBreak}
          disabled={breakDisabled}
          style={({ pressed }) => [
            styles.shiftButton,
            styles.shiftActionButton,
            isOnBreak ? styles.resumeWorkButton : styles.breakButton,
            pressed && styles.shiftButtonPressed,
            breakDisabled && styles.disabledButton,
          ]}
        >
          {isTogglingBreak ? (
            <ActivityIndicator
              color={isOnBreak ? COLORS.white : BREAK_COLOR}
            />
          ) : (
            <>
              {isOnBreak ? (
                <Play size={15} color={COLORS.white} />
              ) : (
                <Coffee size={15} color={BREAK_COLOR} />
              )}
              <Text
                style={[
                  styles.shiftButtonTitle,
                  styles.shiftActionLabel,
                  !isOnBreak && styles.breakButtonText,
                ]}
              >
                {isOnBreak
                  ? t("shifts.endBreak", "End Break & Start Work")
                  : t("shifts.takeBreak", "Break")}
              </Text>
            </>
          )}
        </Pressable>

        <Pressable
          onPress={onEnd}
          disabled={endDisabled}
          style={({ pressed }) => [
            styles.shiftButton,
            styles.shiftActionButton,
            styles.shiftButtonWorking,
            pressed && styles.shiftButtonPressed,
            endDisabled && styles.disabledButton,
          ]}
        >
          {ending ? (
            <ActivityIndicator color={COLORS.white} />
          ) : (
            <>
              <View
                style={[
                  styles.shiftDot,
                  !isOnBreak && styles.shiftDotActive,
                  isOnBreak && styles.shiftDotBreak,
                ]}
              />
              <View style={styles.shiftButtonContent}>
                <Text style={styles.shiftButtonTitle}>
                  {t("driver.endShift", "End Shift")}
                </Text>
                <Text style={styles.shiftButtonTimer}>{timer}</Text>
              </View>
            </>
          )}
        </Pressable>
      </View>
    </View>
  );
}

function FinishShiftModal({
  visible,
  timer,
  isEnding,
  todayDelivered,
  dailyTarget,
  onContinue,
  onFinish,
}: {
  visible: boolean;
  timer: string;
  isEnding: boolean;
  todayDelivered: number | null;
  dailyTarget: number;
  onContinue: () => void;
  onFinish: () => void;
}) {
  const { t } = useTranslation();
  const belowTarget = todayDelivered !== null && todayDelivered < dailyTarget;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onContinue}
    >
      <Pressable style={styles.finishShiftOverlay} onPress={onContinue}>
        <Pressable style={styles.finishShiftModal} onPress={() => {}}>
          <View style={styles.finishShiftIcon}>
            <Text style={styles.finishShiftIconText}>✓</Text>
          </View>
          <Text style={styles.finishShiftTitle}>
            {t("shifts.finishTitle", "Finish your shift?")}
          </Text>
          <Text style={styles.finishShiftDescription}>
            {t(
              "shifts.finishDescription",
              "You've done enough for today. Finish your shift and get some rest?",
            )}
          </Text>

          {belowTarget && (
            <View style={styles.deliveryWarningBox}>
              <Text style={styles.deliveryWarningTitle}>
                {t(
                  "shifts.targetNotReached",
                  "Daily Delivery Target Not Reached",
                )}
              </Text>

              <Text style={styles.deliveryWarningText}>
                {t(
                  "shifts.targetWarning",
                  "You haven't completed today's delivery target.",
                )}
              </Text>

              <Text style={styles.deliveryWarningCount}>
                {todayDelivered} / {dailyTarget}
              </Text>

              <Text style={styles.deliveryWarningText}>
                {t("shifts.finishAnyway", "You can still end your shift.")}
              </Text>
            </View>
          )}

          <View style={styles.finishShiftTime}>
            <Text style={styles.finishShiftTimeLabel}>
              {t("shifts.timeWorked", "Time worked")}
            </Text>

            <Text style={styles.finishShiftTimeValue}>{timer}</Text>
          </View>

          <Pressable
            onPress={onFinish}
            disabled={isEnding}
            style={({ pressed }) => [
              styles.finishShiftButton,
              pressed && styles.finishShiftButtonPressed,
              isEnding && styles.disabledButton,
            ]}
          >
            {isEnding ? (
              <ActivityIndicator color={COLORS.white} />
            ) : (
              <Text style={styles.finishShiftButtonText}>
                {t("shifts.getSomeRest", "Get Some Rest")}
              </Text>
            )}
          </Pressable>

          <Pressable
            onPress={onContinue}
            disabled={isEnding}
            style={({ pressed }) => [
              styles.continueShiftButton,
              pressed && styles.continueShiftButtonPressed,
            ]}
          >
            <Text style={styles.continueShiftText}>
              {t("shifts.continueWorking", "Continue Working")}
            </Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function CancelOrderModal({
  visible,
  reason,
  notes,
  photos,
  isCancelling,
  isPreparingPhotos,
  onReasonChange,
  onNotesChange,
  onAddPhotos,
  onRemovePhoto,
  onClose,
  onConfirm,
}: {
  visible: boolean;
  reason: OrderCancellationReason | null;
  notes: string;
  photos: OrderPhotoInput[];
  isCancelling: boolean;
  isPreparingPhotos: boolean;
  onReasonChange: (reason: OrderCancellationReason) => void;
  onNotesChange: (value: string) => void;
  onAddPhotos: () => void;
  onRemovePhoto: (index: number) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();

  const reasons: {
    value: OrderCancellationReason;
    label: string;
  }[] = [
    {
      value: "customer_unavailable",
      label: t("orders.cancelCustomerUnavailable", "Customer unavailable"),
    },
    {
      value: "wrong_address",
      label: t("orders.cancelWrongAddress", "Wrong address"),
    },
    {
      value: "vehicle_issue",
      label: t("orders.cancelVehicleIssue", "Vehicle issue"),
    },
    {
      value: "order_issue",
      label: t("orders.cancelOrderIssue", "Order issue"),
    },
    {
      value: "emergency",
      label: t("orders.cancelEmergency", "Emergency"),
    },
    {
      value: "other",
      label: t("orders.cancelOther", "Other"),
    },
  ];

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.cancelOverlay}>
        <View style={styles.cancelModal}>
          <View style={styles.cancelHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cancelTitle}>
                {t("orders.cancelOrder", "Cancel Order")}
              </Text>

              <Text style={styles.cancelSubtitle}>
                {t(
                  "orders.cancelDescription",
                  "Select a reason and add photo evidence.",
                )}
              </Text>
            </View>

            <Pressable
              onPress={onClose}
              disabled={isCancelling}
              style={styles.cancelClose}
            >
              <X size={17} color={COLORS.primary} />
            </Pressable>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.cancelSectionLabel}>
              {t("orders.cancelReason", "Reason")}
            </Text>

            <View style={styles.reasonList}>
              {reasons.map((item) => {
                const selected = reason === item.value;

                return (
                  <Pressable
                    key={item.value}
                    onPress={() => onReasonChange(item.value)}
                    style={[
                      styles.reasonChip,

                      selected && styles.reasonChipSelected,
                    ]}
                  >
                    <Text
                      style={[
                        styles.reasonChipText,

                        selected && styles.reasonChipTextSelected,
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.cancelSectionLabel}>
              {t("orders.cancelNotes", "Details")}
            </Text>

            <TextInput
              value={notes}
              onChangeText={onNotesChange}
              placeholder={t(
                "orders.cancelNotesPlaceholder",
                "Explain what happened",
              )}
              placeholderTextColor={COLORS.muted}
              multiline
              maxLength={1000}
              style={styles.cancelNotesInput}
            />

            <View style={styles.cancelPhotoHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.cancelSectionLabel}>
                  {t("orders.cancelPhotos", "Photo Evidence")}
                </Text>

                <Text style={styles.cancelPhotoHint}>
                  {t(
                    "orders.cancelPhotoRequiredHint",
                    "At least one image is required",
                  )}
                </Text>
              </View>

              <Text style={styles.cancelPhotoCount}>{photos.length}/5</Text>
            </View>

            <View style={styles.cancelPhotos}>
              {photos.map((photo, index) => (
                <View
                  key={`${photo.uri}-${index}`}
                  style={styles.cancelPhotoItem}
                >
                  <Image
                    source={{
                      uri: photo.uri,
                    }}
                    style={styles.cancelPhotoImage}
                  />

                  <Pressable
                    onPress={() => onRemovePhoto(index)}
                    style={styles.removeCancelPhoto}
                  >
                    <Trash2 size={12} color={COLORS.white} />
                  </Pressable>
                </View>
              ))}

              {photos.length < 5 && (
                <Pressable
                  onPress={onAddPhotos}
                  disabled={isPreparingPhotos}
                  style={styles.addCancelPhoto}
                >
                  {isPreparingPhotos ? (
                    <ActivityIndicator size="small" color={COLORS.primary} />
                  ) : (
                    <>
                      <ImagePlus size={19} color={COLORS.primary} />

                      <Text style={styles.addCancelPhotoText}>
                        {t("orders.addPhotos", "Add")}
                      </Text>
                    </>
                  )}
                </Pressable>
              )}
            </View>
          </ScrollView>

          <Pressable
            onPress={onConfirm}
            disabled={isCancelling || isPreparingPhotos}
            style={({ pressed }) => [
              styles.confirmCancelButton,

              pressed && styles.confirmCancelPressed,

              (isCancelling || isPreparingPhotos) && styles.disabledButton,
            ]}
          >
            {isCancelling ? (
              <ActivityIndicator color={COLORS.white} />
            ) : (
              <Text style={styles.confirmCancelText}>
                {t("orders.confirmCancel", "Cancel Order")}
              </Text>
            )}
          </Pressable>
          <Pressable
            onPress={onClose}
            disabled={isCancelling}
            style={styles.confirmBack}
          >
            <Text style={styles.confirmCancelText}>
              {" "}
              {t("common.back", "Back")}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function RecentOrders({
  orders,
  language,
  expandedOrderId,
  setExpandedOrderId,
}: {
  orders: Order[];
  language: "ar" | "en";
  expandedOrderId: string | null;

  setExpandedOrderId: (value: string | null) => void;
}) {
  const { t } = useTranslation();
  const completedOrders = orders
    .filter((order) => order.status === "delivered")
    .slice(0, 5);

  if (completedOrders.length === 0) {
    return null;
  }

  return (
    <View style={styles.recentSection}>
      <Text style={styles.sectionTitle}>
        {t("driver.recentDeliveries", "Recent Deliveries")}
      </Text>

      {completedOrders.map((order) => (
        <CompletedOrderRow
          key={order._id}
          order={order}
          language={language}
          expanded={expandedOrderId === order._id}
          onToggle={() =>
            setExpandedOrderId(expandedOrderId === order._id ? null : order._id)
          }
        />
      ))}
    </View>
  );
}

function OrderStatusFilterBar({
  value,
  onChange,
}: {
  value: OrderStatusFilter;

  onChange: (value: OrderStatusFilter) => void;
}) {
  const { t } = useTranslation();

  const options: {
    key: OrderStatusFilter;
    label: string;
  }[] = [
    {
      key: "all",
      label: t("filters.all", "All"),
    },

    {
      key: "delivered",
      label: t("orders.delivered", "Delivered"),
    },

    {
      key: "cancelled",
      label: t("orders.cancelled", "Cancelled"),
    },
  ];

  return (
    <View style={styles.orderStatusFilters}>
      {options.map((option) => {
        const active = value === option.key;

        return (
          <Pressable
            key={option.key}
            onPress={() => onChange(option.key)}
            style={({ pressed }) => [
              styles.orderStatusFilterButton,

              active && styles.orderStatusFilterButtonActive,

              option.key === "cancelled" &&
                active &&
                styles.orderStatusFilterCancelledActive,

              pressed && styles.dateFilterButtonPressed,
            ]}
          >
            <Text
              style={[
                styles.orderStatusFilterText,

                active && styles.orderStatusFilterTextActive,
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function OrdersPanel({
  orders,
  activeOrderIds,
  language,
  expandedOrderId,
  setExpandedOrderId,
  isLoading,
  filter,
  setFilter,
  statusFilter,
  setStatusFilter,
}: {
  orders: Order[];
  activeOrderIds: string[];
  language: "ar" | "en";
  expandedOrderId: string | null;
  setExpandedOrderId: (value: string | null) => void;
  isLoading: boolean;
  filter: DateFilter;
  setFilter: (value: DateFilter) => void;
  statusFilter: OrderStatusFilter;
  setStatusFilter: (value: OrderStatusFilter) => void;
}) {
  const { t } = useTranslation();
  const dateFilteredOrders = filterByDate(
    orders,
    (order) => order.pickupTime || order.createdAt,
    filter,
  );

  const filteredOrders = dateFilteredOrders.filter((order) => {
    if (statusFilter === "all") {
      return true;
    }
    return order.status === statusFilter;
  });

  if (isLoading) {
    return (
      <View style={styles.panelLoader}>
        <ActivityIndicator color={COLORS.primary} />
      </View>
    );
  }

  return (
    <View style={styles.panel}>
      <View style={styles.panelHeader}>
        <Text style={styles.panelTitle}>{t("driver.orders", "Orders")}</Text>
        <Text style={styles.resultCount}>{filteredOrders.length}</Text>
      </View>
      <DateFilterBar value={filter} onChange={setFilter} />
      <OrderStatusFilterBar value={statusFilter} onChange={setStatusFilter} />

      {filteredOrders.length === 0 ? (
        <Text style={styles.emptyText}>
          {t("driver.noOrdersForPeriod", "No orders found for this period")}
        </Text>
      ) : (
        filteredOrders.map((order) => {
          const active = activeOrderIds.includes(order._id);

          if (active) {
            return (
              <ActiveOrderHistoryRow
                key={order._id}
                order={order}
                language={language}
              />
            );
          }

          return (
            <CompletedOrderRow
              key={order._id}
              order={order}
              language={language}
              expanded={expandedOrderId === order._id}
              onToggle={() =>
                setExpandedOrderId(
                  expandedOrderId === order._id ? null : order._id,
                )
              }
            />
          );
        })
      )}
    </View>
  );
}

function ActiveOrderHistoryRow({
  order,
  language,
}: {
  order: Order;

  language: "ar" | "en";
}) {
  const { t } = useTranslation();

  return (
    <View style={styles.historyOrderRow}>
      <View style={styles.historyPhotos}>
        <Image
          source={{
            uri: order.pickupPhoto.url,
          }}
          style={styles.historyPhoto}
        />

        <Text style={styles.historyArrow}>→</Text>

        <View style={[styles.historyPhoto, styles.emptyHistoryPhoto]}>
          <Text style={styles.emptyHistoryPhotoText}>D</Text>
        </View>
      </View>

      <View style={styles.historyInfo}>
        <Text style={styles.historyOrderTitle}>
          {`${t(
            "driver.activeDelivery",
            "Active Delivery",
          )}${order.orderId ? ` #${order.orderId}` : ""}`}
        </Text>

        <Text style={styles.historyOrderMeta}>
          {formatDateTime(order.pickupTime, language)}
        </Text>
      </View>

      <View style={styles.activeBadge}>
        <Text style={styles.activeBadgeText}>
          {t("driver.active", "Active")}
        </Text>
      </View>
    </View>
  );
}

function CompletedOrderRow({
  order,
  language,
  expanded,
  onToggle,
}: {
  order: Order;
  language: "ar" | "en";
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const isCancelled = order.status === "cancelled";

  return (
    <View style={styles.completedOrderCard}>
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => [
          styles.historyOrderRow,
          pressed && styles.rowPressed,
        ]}
      >
        <View style={styles.historyPhotos}>
          <Image
            source={{ uri: order.pickupPhoto.url }}
            style={styles.historyPhoto}
          />

          <Text style={styles.historyArrow}>→</Text>

          {order.deliveryPhoto?.url ? (
            <Image
              source={{ uri: order.deliveryPhoto.url }}
              style={styles.historyPhoto}
            />
          ) : (
            <View style={[styles.historyPhoto, styles.emptyHistoryPhoto]}>
              <Text style={styles.emptyHistoryPhotoText}>D</Text>
            </View>
          )}
        </View>

        {/* ORDER ID ONLY */}
        <View style={styles.historyInfo}>
          <Text style={styles.historyOrderTitle}>
            {order.orderId ? `#${order.orderId}` : "--"}
          </Text>
        </View>

        {/* PICKUP + DELIVERY IN THE SAME ROW */}
        <View style={styles.historyTimes}>
          <View style={styles.historyTimeBlock}>
            <Text style={styles.historyTimeLabel}>
              {t("orders.pickupTime", "Pickup")}
            </Text>
            <Text style={styles.historyTimeValue} numberOfLines={1}>
              {formatDateTime(order.pickupTime, language)}
            </Text>
          </View>

          <View style={styles.historyTimeDivider} />

          <View style={styles.historyTimeBlock}>
            <Text style={styles.historyTimeLabel}>
              {t("orders.deliveryTime", "Delivery")}
            </Text>
            <Text style={styles.historyTimeValue} numberOfLines={1}>
              {order.deliveryTime
                ? formatDateTime(order.deliveryTime, language)
                : "--"}
            </Text>
          </View>
        </View>

        {/* STATUS BADGE (kept, only shows for cancelled) */}
        {isCancelled && (
          <View style={styles.cancelledBadge}>
            <Text style={styles.cancelledBadgeText}>
              {t("orders.cancelled", "Cancelled")}
            </Text>
          </View>
        )}
      </Pressable>

      {expanded && (
        <View style={styles.completedExpanded}>
          {!!order.notes && (
            <Text style={styles.expandedNotes}>{order.notes}</Text>
          )}
        </View>
      )}
    </View>
  );
}

function ShiftsPanel({
  shifts,
  language,
  filter,
  setFilter,
}: {
  shifts: DriverShift[];
  language: "ar" | "en";
  filter: DateFilter;
  setFilter: (value: DateFilter) => void;
}) {
  const { t } = useTranslation();
  const filteredShifts = filterByDate(
    shifts,
    (shift) => shift.startedAt,
    filter,
  );

  return (
    <View style={styles.panel}>
      <View style={styles.panelHeader}>
        <Text style={styles.panelTitle}>
          {t("shifts.history", "Shift History")}
        </Text>

        <Text style={styles.resultCount}>{filteredShifts.length}</Text>
      </View>
      <DateFilterBar value={filter} onChange={setFilter} />
      {filteredShifts.length === 0 ? (
        <Text style={styles.emptyText}>
          {t("shifts.emptyForPeriod", "No shifts found for this period")}
        </Text>
      ) : (
        filteredShifts.map((shift) => (
          <View key={shift._id ?? shift.id} style={styles.shiftHistoryRow}>
            <Text style={styles.shiftHistoryTitle}>
              {shift.status === "active"
                ? t("shifts.active", "Active")
                : t("shifts.completed", "Completed")}
            </Text>

            <Text style={styles.shiftHistoryText}>
              {formatDateTime(shift.startedAt, language)}
            </Text>
            <Text style={styles.shiftHistoryText}>
              {formatDuration(shift.durationSeconds ?? 0)}
            </Text>
          </View>
        ))
      )}
    </View>
  );
}

function StatsPanel({ stats }: { stats: MyDashboardStatsResponse | null }) {
  const { t } = useTranslation();
  if (!stats) {
    return (
      <View style={styles.panelLoader}>
        <ActivityIndicator color={COLORS.primary} />
      </View>
    );
  }

  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitleStandalone}>
        {t("stats.title", "Statistics")}
      </Text>
      {(["today", "week", "month"] as const).map((period) => {
        const values = stats.stats[period];
        return (
          <View key={period} style={styles.statRow}>
            <Text style={styles.statTitle}>{t(`stats.${period}`, period)}</Text>
            <View style={styles.statValues}>
              <StatValue
                value={values.orders.total}
                label={t("stats.orders", "Orders")}
              />
              <StatValue
                value={values.orders.delivered}
                label={t("stats.delivered", "Delivered")}
              />
              <StatValue
                value={formatDuration(values.work.totalSeconds)}
                label={t("stats.workTime", "Work")}
              />
            </View>
          </View>
        );
      })}
    </View>
  );
}

function StatValue({
  value,
  label,
}: {
  value: string | number;

  label: string;
}) {
  return (
    <View style={styles.statValueBox}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function DriverTabs({
  activeTab,
  onChange,
}: {
  activeTab: DriverTabName;

  onChange: (tab: DriverTabName) => void;
}) {
  const { t } = useTranslation();

  return (
    <View style={styles.tabs}>
      <DriverTab
        title={t("driver.home", "Home")}
        active={activeTab === "home"}
        onPress={() => onChange("home")}
      />

      <DriverTab
        title={t("driver.orders", "Orders")}
        active={activeTab === "orders"}
        onPress={() => onChange("orders")}
      />

      <DriverTab
        title={t("driver.shifts", "Shifts")}
        active={activeTab === "shifts"}
        onPress={() => onChange("shifts")}
      />

      <DriverTab
        title={t("driver.stats", "Stats")}
        active={activeTab === "stats"}
        onPress={() => onChange("stats")}
      />
    </View>
  );
}

function DriverTab({
  title,
  active,
  onPress,
}: {
  title: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.tab,
        active && styles.tabActive,
        pressed && styles.tabPressed,
      ]}
    >
      <Text style={[styles.tabText, active && styles.tabTextActive]}>
        {title}
      </Text>
    </Pressable>
  );
}

function safeDate(value?: string | null) {
  if (!value) {
    return new Date();
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function formatDuration(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));

  const hours = Math.floor(seconds / 3600);

  const minutes = Math.floor((seconds % 3600) / 60);

  const remaining = seconds % 60;

  return [hours, minutes, remaining]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

const styles = StyleSheet.create({
  root: {
    flex: 1,

    backgroundColor: COLORS.light,
  },

  screen: {
    flex: 1,
    backgroundColor: COLORS.light,
  },

  fixedHeader: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
    backgroundColor: COLORS.light,
    zIndex: 10,
  },

  content: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 40,
  },

  greeting: {
    fontSize: 10,
    fontWeight: "600",
    color: COLORS.primary,
  },

  tabs: {
    flexDirection: "row",
    padding: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    backgroundColor: COLORS.white,
  },

  tab: {
    flex: 1,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
  },

  tabActive: {
    backgroundColor: COLORS.primary,
  },

  tabPressed: {
    opacity: 0.7,
  },

  tabText: {
    fontSize: 10,
    fontWeight: "800",
    color: COLORS.muted,
  },

  tabTextActive: {
    color: COLORS.white,
  },

  homeContent: {
    marginTop: 12,
  },

  inlineOrderCard: {
    padding: 11,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 14,
    backgroundColor: COLORS.white,
  },

  inlineOrderHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 9,
  },

  inlineOrderTitle: {
    fontSize: 13,
    fontWeight: "900",
    color: COLORS.primary,
  },

  inlineOrderTimer: {
    marginTop: 2,
    fontSize: 12,
    fontWeight: "900",
    color: COLORS.secondary,
  },

  noteButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9,
    backgroundColor: COLORS.light,
  },

  inlinePhotoRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  compactPhotoButton: {
    flex: 1,
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    padding: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    backgroundColor: COLORS.light,
  },

  compactPhotoDisabled: {
    opacity: 0.5,
  },

  compactPhotoPressed: {
    opacity: 0.75,
  },

  compactPhotoPreview: {
    width: 38,
    height: 38,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: COLORS.white,
  },

  compactPhotoImage: {
    width: "100%",
    height: "100%",
  },

  compactPhotoPlus: {
    fontSize: 21,
    fontWeight: "500",
    color: COLORS.primary,
  },

  compactPhotoText: {
    flex: 1,
    marginLeft: 7,
  },

  compactPhotoTitle: {
    fontSize: 10,
    fontWeight: "900",
    color: COLORS.primary,
  },

  compactPhotoStatus: {
    marginTop: 2,
    fontSize: 8,
    color: COLORS.muted,
  },

  photoConnector: {
    width: 27,
    alignItems: "center",
    justifyContent: "center",
  },

  photoConnectorLine: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: COLORS.border,
  },

  photoConnectorText: {
    paddingHorizontal: 4,
    fontSize: 12,
    color: COLORS.secondary,
    backgroundColor: COLORS.white,
  },

  notesEditor: {
    marginTop: 10,
  },

  notesInput: {
    minHeight: 68,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    backgroundColor: COLORS.light,
    color: COLORS.black,
    fontSize: 12,
    textAlignVertical: "top",
  },

  notesInputLocked: {
    opacity: 0.75,
  },

  notesFooter: {
    marginTop: 4,
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 10,
  },

  notesHint: {
    flex: 1,
    fontSize: 8,
    color: COLORS.muted,
  },

  notesLockedText: {
    flex: 1,
    fontSize: 8,
    color: COLORS.success,
  },

  characterCount: {
    fontSize: 8,
    color: COLORS.muted,
  },

  startShiftHint: {
    marginTop: 8,
    fontSize: 9,
    color: COLORS.muted,
    textAlign: "center",
  },

  errorText: {
    fontSize: 9,
    lineHeight: 14,
    color: COLORS.error,
  },

  shiftButton: {
    width: "100%",
    height: 48,
    marginTop: 10,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    backgroundColor: COLORS.primary,
  },

  shiftButtonWorking: {
    backgroundColor: COLORS.secondary,
  },

  shiftActionsRow: {
    flexDirection: "row",
    gap: 8,
  },

  shiftActionButton: {
    flex: 1,
    width: undefined,
  },

  shiftActionLabel: {
    marginLeft: 6,
    textAlign: "center",
    flexShrink: 1,
  },

  breakButton: {
    backgroundColor: "#FFF7E6",
    borderWidth: 1,
    borderColor: "#F5C97A",
  },

  breakButtonText: {
    color: BREAK_COLOR,
  },

  resumeWorkButton: {
    backgroundColor: COLORS.success,
  },

  shiftDotBreak: {
    backgroundColor: "#FCD34D",
  },

  breakBanner: {
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 12,
    backgroundColor: "#FFF7E6",
    borderWidth: 1,
    borderColor: "#F5C97A",
  },

  breakBannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "900",
    color: BREAK_COLOR,
  },

  breakBannerTimer: {
    fontSize: 12,
    fontWeight: "900",
    color: BREAK_COLOR,
  },

  shiftButtonPressed: {
    opacity: 0.82,
  },

  shiftDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
    backgroundColor: "#A0A8A8",
  },

  shiftDotActive: {
    backgroundColor: "#A7F3D0",
  },

  shiftButtonContent: {
    alignItems: "center",
  },

  shiftButtonTitle: {
    fontSize: 11,
    fontWeight: "900",
    color: COLORS.white,
  },

  shiftButtonTimer: {
    marginTop: 1,
    fontSize: 11,
    fontWeight: "900",
    color: COLORS.white,
  },

  disabledButton: {
    opacity: 0.45,
  },

  recentSection: {
    marginTop: 5,
  },

  sectionTitle: {
    marginBottom: 4,
    fontSize: 13,
    fontWeight: "900",
    color: COLORS.primary,
  },

  completedOrderCard: {
    overflow: "hidden",
    marginBottom: 5,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 12,
    backgroundColor: COLORS.white,
  },

  historyOrderRow: {
    minHeight: 60,
    paddingHorizontal: 9,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
  },

  rowPressed: {
    backgroundColor: COLORS.light,
  },

  historyPhotos: {
    flexDirection: "row",

    alignItems: "center",
  },

  historyPhoto: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: COLORS.light,
  },

  historyArrow: {
    marginHorizontal: 4,
    fontSize: 10,
    color: COLORS.muted,
  },

  emptyHistoryPhoto: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: COLORS.border,
  },

  emptyHistoryPhotoText: {
    fontSize: 9,
    fontWeight: "900",
    color: COLORS.muted,
  },

  historyInfo: {
    flex: 1,
    marginLeft: 9,
  },

  historyOrderTitle: {
    fontSize: 11,
    fontWeight: "900",
    color: COLORS.primary,
  },

  historyOrderMeta: {
    marginTop: 3,
    fontSize: 9,
    color: COLORS.muted,
  },

  activeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#E5F1F2",
  },

  activeBadgeText: {
    fontSize: 8,
    fontWeight: "900",
    color: COLORS.primary,
  },

  doneBadge: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: COLORS.successLight,
  },

  doneBadgeText: {
    fontSize: 8,
    fontWeight: "900",
    color: COLORS.success,
  },

  completedExpanded: {
    paddingHorizontal: 10,
    paddingBottom: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.light,
  },

  expandedLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 8,
    gap: 10,
  },

  expandedLabel: {
    fontSize: 9,
    fontWeight: "700",
    color: COLORS.muted,
  },

  expandedValue: {
    flex: 1,
    fontSize: 9,
    fontWeight: "700",
    color: COLORS.black,
    textAlign: "right",
  },

  expandedNotes: {
    marginTop: 8,
    fontSize: 10,
    lineHeight: 15,
    color: COLORS.black,
  },

  panel: {
    marginTop: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 14,
    backgroundColor: COLORS.white,
  },

  panelHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 7,
  },

  panelTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: COLORS.primary,
  },

  panelTitleStandalone: {
    marginBottom: 9,
    fontSize: 14,
    fontWeight: "900",
    color: COLORS.primary,
  },

  resultCount: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    textAlign: "center",
    textAlignVertical: "center",
    backgroundColor: COLORS.secondary,
    color: COLORS.white,
    fontSize: 9,
    fontWeight: "900",
  },

  dateFilters: {
    flexDirection: "row",
    gap: 5,
    marginBottom: 10,
    padding: 3,
    borderRadius: 9,
    backgroundColor: COLORS.light,
  },

  dateFilterButton: {
    flex: 1,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 7,
  },

  dateFilterButtonActive: {
    backgroundColor: COLORS.primary,
  },

  dateFilterButtonPressed: {
    opacity: 0.7,
  },

  dateFilterText: {
    fontSize: 8,
    fontWeight: "800",
    color: COLORS.muted,
  },

  dateFilterTextActive: {
    color: COLORS.white,
  },

  panelLoader: {
    minHeight: 120,
    alignItems: "center",
    justifyContent: "center",
  },

  emptyText: {
    fontSize: 11,
    color: COLORS.muted,
  },

  shiftHistoryRow: {
    marginBottom: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: COLORS.light,
  },

  shiftHistoryTitle: {
    fontSize: 11,
    fontWeight: "900",
    color: COLORS.primary,
  },

  shiftHistoryText: {
    marginTop: 3,
    fontSize: 10,
    color: COLORS.muted,
  },

  statRow: {
    marginBottom: 9,
    padding: 10,
    borderRadius: 11,
    backgroundColor: COLORS.light,
  },

  statTitle: {
    marginBottom: 8,
    fontSize: 11,
    fontWeight: "900",
    color: COLORS.primary,
    textTransform: "capitalize",
  },

  statValues: {
    flexDirection: "row",
    gap: 7,
  },

  statValueBox: {
    flex: 1,
    paddingVertical: 8,
    alignItems: "center",
    borderRadius: 9,
    backgroundColor: COLORS.white,
  },

  statValue: {
    fontSize: 12,
    fontWeight: "900",
    color: COLORS.primary,
  },

  statLabel: {
    marginTop: 2,
    fontSize: 8,
    color: COLORS.muted,
  },

  buttonPressed: {
    opacity: 0.75,
  },

  finishShiftOverlay: {
    flex: 1,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(10, 9, 12, 0.5)",
  },

  finishShiftModal: {
    width: "100%",
    maxWidth: 380,
    paddingHorizontal: 18,
    paddingTop: 20,
    paddingBottom: 16,
    alignItems: "center",
    borderRadius: 18,
    backgroundColor: COLORS.white,
  },

  finishShiftIcon: {
    width: 46,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 23,
    backgroundColor: COLORS.successLight,
  },

  finishShiftIconText: {
    fontSize: 20,
    fontWeight: "900",
    color: COLORS.success,
  },

  finishShiftTitle: {
    marginTop: 12,
    fontSize: 17,
    fontWeight: "900",
    color: COLORS.primary,
    textAlign: "center",
  },

  finishShiftDescription: {
    marginTop: 6,
    paddingHorizontal: 8,
    fontSize: 10,
    lineHeight: 15,
    color: COLORS.muted,
    textAlign: "center",
  },

  finishShiftTime: {
    width: "100%",
    marginTop: 14,
    paddingVertical: 10,
    alignItems: "center",
    borderRadius: 10,
    backgroundColor: COLORS.light,
  },

  finishShiftTimeLabel: {
    fontSize: 8,
    fontWeight: "700",
    color: COLORS.muted,
  },

  finishShiftTimeValue: {
    marginTop: 2,
    fontSize: 18,
    fontWeight: "900",
    color: COLORS.primary,
  },

  finishShiftButton: {
    width: "100%",
    height: 42,
    marginTop: 14,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: COLORS.primary,
  },

  finishShiftButtonPressed: {
    opacity: 0.82,
  },

  finishShiftButtonText: {
    fontSize: 11,
    fontWeight: "900",
    color: COLORS.white,
  },

  continueShiftButton: {
    height: 38,
    marginTop: 5,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
  },

  continueShiftButtonPressed: {
    opacity: 0.6,
  },

  continueShiftText: {
    fontSize: 10,
    fontWeight: "800",

    color: COLORS.secondary,
  },
  orderHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },

  orderMenuButton: {
    width: "auto",
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9,
    backgroundColor: COLORS.light,
    padding: 2,
  },
  cancelOverlay: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 30,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(10,9,12,0.52)",
  },

  cancelModal: {
    width: "100%",
    maxWidth: 430,
    maxHeight: "88%",
    padding: 14,
    borderRadius: 16,
    backgroundColor: COLORS.white,
  },

  cancelHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 12,
  },

  cancelTitle: {
    fontSize: 15,
    fontWeight: "900",
    color: COLORS.error,
  },

  cancelTitleInline: {
    fontSize: 10,
    fontWeight: "600",
    color: COLORS.error,
  },

  cancelSubtitle: {
    marginTop: 2,
    fontSize: 9,
    lineHeight: 13,
    color: COLORS.muted,
  },

  cancelClose: {
    width: 31,
    height: 31,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9,
    backgroundColor: COLORS.light,
  },

  cancelSectionLabel: {
    marginBottom: 6,
    fontSize: 10,
    fontWeight: "900",
    color: COLORS.primary,
  },

  reasonList: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 13,
  },

  reasonChip: {
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 999,
    backgroundColor: COLORS.light,
  },

  reasonChipSelected: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primary,
  },

  reasonChipText: {
    fontSize: 8,
    fontWeight: "800",
    color: COLORS.primary,
  },

  reasonChipTextSelected: {
    color: COLORS.white,
  },

  cancelNotesInput: {
    minHeight: 75,
    marginBottom: 13,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 10,
    backgroundColor: COLORS.light,
    fontSize: 10,
    color: COLORS.black,
    textAlignVertical: "top",
  },

  cancelPhotoHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 7,
  },

  cancelPhotoHint: {
    marginTop: -3,
    fontSize: 8,
    color: COLORS.muted,
  },

  cancelPhotoCount: {
    fontSize: 9,
    fontWeight: "800",
    color: COLORS.secondary,
  },

  cancelPhotos: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
  },

  cancelPhotoItem: {
    width: 66,
    height: 66,
    borderRadius: 9,
    overflow: "hidden",
    backgroundColor: COLORS.light,
  },

  cancelPhotoImage: {
    width: "100%",
    height: "100%",
  },

  removeCancelPhoto: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 11,
    backgroundColor: "rgba(185,28,28,0.9)",
  },

  addCancelPhoto: {
    width: 66,
    height: 66,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: COLORS.secondary,
    borderRadius: 9,
    backgroundColor: COLORS.light,
  },

  addCancelPhotoText: {
    marginTop: 3,
    fontSize: 8,
    fontWeight: "800",
    color: COLORS.primary,
  },

  confirmCancelButton: {
    height: 42,
    marginTop: 15,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: COLORS.error,
  },

  confirmCancelPressed: {
    opacity: 0.8,
  },

  confirmCancelText: {
    fontSize: 10,
    fontWeight: "900",
    color: COLORS.white,
  },
  confirmBack: {
    height: 42,
    marginTop: 15,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: COLORS.muted,
  },

  orderStatusFilters: {
    flexDirection: "row",
    gap: 6,
    marginBottom: 10,
  },

  orderStatusFilterButton: {
    flex: 1,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 8,
    backgroundColor: COLORS.white,
  },

  orderStatusFilterButtonActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primary,
  },

  orderStatusFilterCancelledActive: {
    borderColor: COLORS.error,
    backgroundColor: COLORS.error,
  },

  orderStatusFilterText: {
    fontSize: 8,
    fontWeight: "800",
    color: COLORS.muted,
  },

  orderStatusFilterTextActive: {
    color: COLORS.white,
  },

  cancelledBadge: {
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: COLORS.errorBackground,
  },

  cancelledBadgeText: {
    fontSize: 6,
    fontWeight: "700",
    color: COLORS.error,
  },
  photoUploadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: "rgba(0, 0, 0, 0.28)",
  },

  historyTimes: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 8,
  },

  historyTimeBlock: {
    alignItems: "center",
    minWidth: 60,
  },

  historyTimeDivider: {
    width: StyleSheet.hairlineWidth,
    height: 22,
    marginHorizontal: 8,
    backgroundColor: COLORS.border,
  },

  historyTimeLabel: {
    fontSize: 5,
    fontWeight: "600",
    color: COLORS.muted,
  },

  historyTimeValue: {
    marginTop: 2,
    fontSize: 5,
    fontWeight: "600",
    color: COLORS.primary,
  },
  errorBox: {
    marginTop: 8,
    minHeight: 38,
    paddingLeft: 10,
    paddingRight: 36,
    paddingVertical: 8,
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: COLORS.errorBackground,
  },
  errorClose: {
    position: "absolute",
    top: 5,
    right: 5,
    width: 26,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 7,
    backgroundColor: "rgba(185,28,28,0.07)",
  },

  deliveryWarningBox: {
    width: "100%",
    marginTop: 14,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#FCD34D",
    backgroundColor: "#FFFBEB",
    alignItems: "center",
  },

  deliveryWarningTitle: {
    fontSize: 12,
    fontWeight: "900",
    color: "#92400E",
    textAlign: "center",
  },

  deliveryWarningText: {
    marginTop: 6,
    fontSize: 10,
    color: "#92400E",
    textAlign: "center",
  },

  deliveryWarningCount: {
    marginTop: 8,
    fontSize: 20,
    fontWeight: "900",
    color: "#B45309",
  },
});
