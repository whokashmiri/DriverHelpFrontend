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
  
  driverId?: string | null;
  shifts?: boolean;

  orders?: boolean;

  onShiftUpdate?: (update: DriverShiftUpdate) => void;

  onOrderUpdate?: (update: DriverOrderUpdate) => void;

  debounceMs?: number;
}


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

      };
    }, [driverId, shifts, orders, debounceMs]),
  );
}
