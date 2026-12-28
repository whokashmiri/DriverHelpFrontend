import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";

import { onMyShiftUpdate, onSocketConnect } from "../socket/socket";

import {
  endBreak as endBreakApi,
  endShift as endShiftApi,
  getActiveShift,
  startBreak as startBreakApi,
  startShift as startShiftApi,
} from "../api";

import type { DriverShift } from "../types/shift";

import {
  formatDuration,
  formatDurationShort,
  getElapsedSeconds,
  getErrorMessage,
} from "../utils";

export type ShiftLoadStatus = "loading" | "ready" | "error";

/*
 * Total break seconds so far (an open break runs until now).
 */
function getShiftBreakSeconds(shift: DriverShift, nowMs = Date.now()) {
  let total = 0;

  for (const item of shift.breaks ?? []) {
    const start = new Date(item.startedAt).getTime();
    const end = item.endedAt ? new Date(item.endedAt).getTime() : nowMs;

    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      total += end - start;
    }
  }

  return Math.floor(total / 1000);
}

function getOpenBreakStartedAt(shift: DriverShift | null) {
  if (!shift?.isOnBreak) return null;

  const breaks = shift.breaks ?? [];
  const last = breaks[breaks.length - 1];

  return last && !last.endedAt ? last.startedAt : null;
}

/*
 * Worked seconds = shift elapsed − break time.
 */
function getWorkedSeconds(shift: DriverShift | null) {
  if (!shift) return 0;

  return Math.max(
    0,
    getElapsedSeconds(shift.startedAt) - getShiftBreakSeconds(shift),
  );
}

export function useShift(locale: "ar" | "en" = "ar") {
  const [activeShift, setActiveShift] = useState<DriverShift | null>(null);
  const [loadStatus, setLoadStatus] = useState<ShiftLoadStatus>("loading");
  const [isStarting, setIsStarting] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const [isTogglingBreak, setIsTogglingBreak] = useState(false);
  const [breakElapsedSeconds, setBreakElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  /*
   * Prevent stale API responses from overwriting
   * newer shift data.
   */
  const requestVersionRef = useRef(0);

  /*
   * Synchronous lock prevents repeated taps
   * before React updates isStarting/isEnding.
   */
  const operationRef = useRef<"start" | "end" | "break" | null>(null);

  const mountedRef = useRef(false);

  /*
   * LOAD / REFRESH ACTIVE SHIFT
   */
  const loadActiveShift = useCallback(async (silent = false) => {
    const version = ++requestVersionRef.current;

    if (mountedRef.current && !silent) {
      setLoadStatus("loading");
      setError(null);
    }

    try {
      const response = await getActiveShift();
      const shift = response.shift ?? null;

      if (mountedRef.current && version === requestVersionRef.current) {
        setActiveShift(shift);
        setElapsedSeconds(getWorkedSeconds(shift));
        setLoadStatus("ready");
      }

      return shift;
    } catch (err) {
      if (mountedRef.current && version === requestVersionRef.current) {
        setError(getErrorMessage(err, "Unable to load active shift"));

        /*
         * Unknown is not the same as inactive.
         * Keep previous shift data and avoid
         * triggering a background tracking stop.
         */
        if (!silent) {
          setLoadStatus("error");
        }
      }

      throw err;
    }
  }, []);

  /*
   * INITIALIZE
   */
  useEffect(() => {
    mountedRef.current = true;

    void loadActiveShift().catch((err) => {
      console.warn("[Shift] Initialization failed:", err);
    });

    return () => {
      mountedRef.current = false;
      ++requestVersionRef.current;
    };
  }, [loadActiveShift]);

  useEffect(() => {
    const removeShiftListener = onMyShiftUpdate((update) => {
      if (!mountedRef.current || operationRef.current) {
        return;
      }

      if (!update.isWorking) {
        ++requestVersionRef.current;

        setActiveShift((current) =>
          current && (current._id ?? current.id) === update.shiftId
            ? null
            : current,
        );
        setLoadStatus("ready");
        return;
      }

      // Break started/ended elsewhere, or a new shift: refresh.
      void loadActiveShift(true).catch(() => undefined);
    });

    const removeConnectListener = onSocketConnect(() => {
      if (mountedRef.current && !operationRef.current) {
        void loadActiveShift(true).catch(() => undefined);
      }
    });

    const appStateListener = AppState.addEventListener("change", (state) => {
      if (state === "active" && mountedRef.current && !operationRef.current) {
        void loadActiveShift(true).catch(() => undefined);
      }
    });

    return () => {
      removeShiftListener();
      removeConnectListener();
      appStateListener.remove();
    };
  }, [loadActiveShift]);

  /*
   * SHIFT TIMER
   */
  useEffect(() => {
    if (!activeShift) {
      setElapsedSeconds(0);
      setBreakElapsedSeconds(0);
      return;
    }

    const breakStartedAt = getOpenBreakStartedAt(activeShift);

    const updateTimer = () => {
      // Worked time stays frozen while on break.
      setElapsedSeconds(getWorkedSeconds(activeShift));
      setBreakElapsedSeconds(
        breakStartedAt ? getElapsedSeconds(breakStartedAt) : 0,
      );
    };

    updateTimer();

    const interval = setInterval(updateTimer, 1000);

    return () => {
      clearInterval(interval);
    };
  }, [activeShift]);

  /*
   * START SHIFT
   */
  const start = useCallback(async () => {
    if (operationRef.current) {
      throw new Error("Another shift operation is in progress");
    }

    operationRef.current = "start";

    /*
     * Invalidate pending GET responses.
     */
    const version = ++requestVersionRef.current;

    try {
      setIsStarting(true);
      setError(null);

      const response = await startShiftApi();

      if (mountedRef.current && version === requestVersionRef.current) {
        setActiveShift(response.shift);
        setElapsedSeconds(getWorkedSeconds(response.shift));
        setLoadStatus("ready");
      }

      return response.shift;
    } catch (err) {
      if (mountedRef.current) {
        setError(getErrorMessage(err, "Unable to start shift"));
      }

      throw err;
    } finally {
      operationRef.current = null;

      if (mountedRef.current) {
        setIsStarting(false);
      }
    }
  }, []);

  /*
   * END SHIFT
   */
  const end = useCallback(async () => {
    if (operationRef.current) {
      throw new Error("Another shift operation is in progress");
    }

    operationRef.current = "end";

    const version = ++requestVersionRef.current;

    try {
      setIsEnding(true);
      setError(null);

      const response = await endShiftApi();

      /*
       * Only stop tracking after the backend
       * confirms the shift has ended.
       */
      if (mountedRef.current && version === requestVersionRef.current) {
        setActiveShift(null);
        setElapsedSeconds(0);
        setLoadStatus("ready");
      }

      return response.shift;
    } catch (err) {
      if (mountedRef.current) {
        setError(getErrorMessage(err, "Unable to end shift"));
      }

      throw err;
    } finally {
      operationRef.current = null;

      if (mountedRef.current) {
        setIsEnding(false);
      }
    }
  }, []);

  /*
   * START / END BREAK
   */
  const toggleBreak = useCallback(async (action: "start" | "end") => {
    if (operationRef.current) {
      throw new Error("Another shift operation is in progress");
    }

    operationRef.current = "break";

    const version = ++requestVersionRef.current;

    try {
      setIsTogglingBreak(true);
      setError(null);

      const response =
        action === "start" ? await startBreakApi() : await endBreakApi();

      if (mountedRef.current && version === requestVersionRef.current) {
        setActiveShift(response.shift);
        setLoadStatus("ready");
      }

      return response.shift;
    } catch (err) {
      if (mountedRef.current) {
        setError(
          getErrorMessage(
            err,
            action === "start" ? "Unable to start break" : "Unable to end break",
          ),
        );
      }

      throw err;
    } finally {
      operationRef.current = null;

      if (mountedRef.current) {
        setIsTogglingBreak(false);
      }
    }
  }, []);

  const startBreak = useCallback(() => toggleBreak("start"), [toggleBreak]);
  const endBreak = useCallback(() => toggleBreak("end"), [toggleBreak]);

  const formattedDuration = useMemo(
    () => formatDuration(elapsedSeconds, locale),
    [elapsedSeconds, locale],
  );

  const timer = useMemo(
    () => formatDurationShort(elapsedSeconds),
    [elapsedSeconds],
  );

  const breakTimer = useMemo(
    () => formatDurationShort(breakElapsedSeconds),
    [breakElapsedSeconds],
  );

  return {
    activeShift,

    isWorking: Boolean(activeShift),
    isOnBreak: Boolean(activeShift?.isOnBreak),

    /*
     * A confirmed shift state is required
     * before stopping native tracking.
     */
    loadStatus,
    isLoading: loadStatus === "loading",
    isShiftReady: loadStatus === "ready",

    elapsedSeconds,
    formattedDuration,
    timer,

    isStarting,
    isEnding,
    isTogglingBreak,
    error,

    breakElapsedSeconds,
    breakTimer,

    startShift: start,
    endShift: end,
    startBreak,
    endBreak,
    refresh: () => loadActiveShift(),
  };
}
