import { useCallback, useRef } from "react";
import { useFocusEffect } from "expo-router";

import {
  connectSocket,
  onDriverOrderUpdate,
  onDriverShiftUpdate,
  onSocketConnect,
  type DriverOrderUpdate,
  type DriverShiftUpdate,
} from "../socket/socket";

interface Options {
  /*
   * Only react to events for this driver
   * (e.g. the driver details screen).
   */
  driverId?: string | null;

  /* Refresh on shift start / end (default true). */
  shifts?: boolean;

  /* Refresh on order pickup / delivery / cancel (default true). */
  orders?: boolean;

  /* Called immediately for each shift event, before the debounced refresh. */
  onShiftUpdate?: (update: DriverShiftUpdate) => void;

  /* Called immediately for each order event, before the debounced refresh. */
  onOrderUpdate?: (update: DriverOrderUpdate) => void;

  debounceMs?: number;
}

/*
 * SUPERVISOR: keep a screen in sync in real time.
 *
 * While the screen is focused, listens on the shared socket
 * for driver shift / order events and calls `refresh`
 * (debounced, so bursts like the midnight auto-close
 * trigger one reload). Also resyncs after reconnecting,
 * because events may have been missed while offline.
 */
export function useSupervisorLiveRefresh(
  refresh: () => unknown,
  {
    driverId,
    shifts = true,
    orders = true,
    onShiftUpdate,
    onOrderUpdate,
    debounceMs = 800,
  }: Options = {},
) {
  // Always call the latest callbacks without resubscribing.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  const onShiftRef = useRef(onShiftUpdate);
  onShiftRef.current = onShiftUpdate;

  const onOrderRef = useRef(onOrderUpdate);
  onOrderRef.current = onOrderUpdate;

  useFocusEffect(
    useCallback(() => {
      let focused = true;
      let timer: ReturnType<typeof setTimeout> | null = null;

      const schedule = (delay = debounceMs) => {
        if (timer) clearTimeout(timer);

        timer = setTimeout(() => {
          timer = null;
          if (focused) void refreshRef.current();
        }, delay);
      };

      const matches = (id?: string) => !driverId || id === driverId;

      const removeShift = shifts
        ? onDriverShiftUpdate((update) => {
            if (!focused || !matches(update.driverId)) return;
            onShiftRef.current?.(update);
            schedule();
          })
        : () => undefined;

      const removeOrder = orders
        ? onDriverOrderUpdate((update) => {
            if (!focused || !matches(update.driverId)) return;
            onOrderRef.current?.(update);
            schedule();
          })
        : () => undefined;

      const removeConnect = onSocketConnect(() => {
        if (focused) schedule(0);
      });

      void connectSocket().catch((err) => {
        console.warn("[LiveRefresh] Socket connection failed:", err);
      });

      return () => {
        focused = false;
        if (timer) clearTimeout(timer);

        removeShift();
        removeOrder();
        removeConnect();

        // Shared socket: do not disconnect here.
      };
    }, [driverId, shifts, orders, debounceMs]),
  );
}
