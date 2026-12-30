//socket/socket.ts

import { io, Socket } from "socket.io-client";

import { getToken, SERVER_URL } from "../api/client";

/*
 * Single source of truth for the server address:
 * change SERVER_URL in api/client.ts only.
 */
const SOCKET_URL = SERVER_URL;

import {
  APP_PLATFORM,
  ANDROID_VERSION_CODE,
  PLAY_STORE_URL,
} from "../services/appVersion";

import { notifyUpdateRequired } from "../services/updateRequired";
import type { IdleSettings } from "../types/location";

const LOCATION_ACK_TIMEOUT_MS = 8000;

let socket: Socket | null = null;

let connectingPromise: Promise<Socket> | null = null;

export interface DriverLiveLocationPayload {
  latitude: number;
  longitude: number;
  accuracy?: number | null;
  speed?: number | null;
  heading?: number | null;
  recordedAt?: string;
}

export interface DriverLiveLocationUpdate {
  driverId: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  recordedAt: string;
  stationarySince?: string | null;
  shiftId: string | null;
  isWorking: boolean;
}

export interface LocationAcknowledgement {
  success: boolean;
  recordedAt?: string;
  accepted: boolean;
  locationId?: string;
  message?: string;
}

export function getSocket() {
  return socket;
}

function createSocket() {
  if (socket) {
    return socket;
  }

  socket = io(SOCKET_URL, {
    autoConnect: false,

    /*
     * Prefer websocket for
     * live location.
     */
    transports: ["websocket"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 20000,
  });

  socket.on("connect", () => {
    // console.log("[Socket] Connected:", socket?.id);
  });

  socket.on("connect_error", (error) => {
    const data = (
      error as Error & {
        data?: {
          code?: string;
          latestVersionCode?: number;
          minimumVersionCode?: number;
          storeUrl?: string;
        };
      }
    ).data;

    if (data?.code === "APP_UPDATE_REQUIRED") {
      notifyUpdateRequired({
        latestVersionCode: data.latestVersionCode ?? 0,
        minimumVersionCode: data.minimumVersionCode ?? 0,
        forceUpdate: true,
        storeUrl: data.storeUrl || PLAY_STORE_URL,
      });

      socket?.disconnect();
      return;
    }

    console.error("[Socket] Connection error:", error.message);
  });

  socket.on("disconnect", (reason) => {
    console.log("[Socket] Disconnected:", reason);
  });

  socket.io.on("reconnect", (attempt) => {
    console.log("[Socket] Reconnected:", attempt);
  });

  return socket;
}

/*
 * CONNECT SOCKET
 */
export async function connectSocket() {
  const instance = createSocket();

  if (instance.connected) {
    return instance;
  }

  /*
   * Avoid multiple simultaneous
   * connection attempts.
   */
  if (connectingPromise) {
    return connectingPromise;
  }

  connectingPromise = (async () => {
    const token = await getToken();

    if (!token) {
      throw new Error("Cannot connect socket without authentication token");
    }

    instance.auth = {
      token,
      platform: APP_PLATFORM,
      versionCode:
        APP_PLATFORM === "android" &&
        Number.isSafeInteger(ANDROID_VERSION_CODE) &&
        ANDROID_VERSION_CODE > 0
          ? ANDROID_VERSION_CODE
          : undefined,
    };

    return new Promise<Socket>((resolve, reject) => {
      const handleConnect = () => {
        cleanup();

        resolve(instance);
      };

      const handleError = (error: Error) => {
        cleanup();

        reject(error);
      };

      const cleanup = () => {
        instance.off("connect", handleConnect);
        instance.off("connect_error", handleError);
      };

      instance.once("connect", handleConnect);
      instance.once("connect_error", handleError);
      instance.connect();
    });
  })();

  try {
    return await connectingPromise;
  } finally {
    connectingPromise = null;
  }
}

/*
 * LOGOUT
 */
export function disconnectSocket() {
  if (!socket) {
    return;
  }

  socket.removeAllListeners();
  socket.io.removeAllListeners();
  socket.disconnect();
  socket = null;
  connectingPromise = null;
}

/*
 * CONNECTION STATUS
 */
export function isSocketConnected() {
  return socket?.connected === true;
}

/*
 * DRIVER:
 * SEND LIVE LOCATION
 */
export async function emitDriverLocation(
  payload: DriverLiveLocationPayload,
): Promise<LocationAcknowledgement> {
  /*
   * Mobile networks can switch between
   * Wi-Fi / cellular while tracking.
   */
  const instance = socket?.connected ? socket : await connectSocket();

  return new Promise((resolve, reject) => {
    let finished = false;

    const timeout = setTimeout(
      () => {
        if (finished) {
          return;
        }

        finished = true;

        reject(new Error("Location acknowledgement timed out"));
      },

      LOCATION_ACK_TIMEOUT_MS,
    );

    instance.emit(
      "driver:location",

      payload,

      (response: LocationAcknowledgement) => {
        if (finished) {
          return;
        }

        finished = true;

        clearTimeout(timeout);

        if (!response) {
          reject(new Error("No location acknowledgement received"));

          return;
        }

        if (!response.success) {
          reject(new Error(response.message || "Unable to update location"));

          return;
        }

        resolve(response);
      },
    );
  });
}

export function onDriverLocationUpdate(
  callback: (location: DriverLiveLocationUpdate) => void,
) {
  const instance = createSocket();

  instance.on("driver:location:update", callback);

  return () => {
    instance.off("driver:location:update", callback);
  };
}

/*
 * DRIVER:
 * SERVER LOCATION ERROR
 */
export function onDriverLocationError(
  callback: (error: { message: string }) => void,
) {
  const instance = createSocket();

  instance.on("driver:location:error", callback);

  return () => {
    instance.off("driver:location:error", callback);
  };
}

/*
 * CONNECTION LISTENERS
 */
export function onSocketConnect(callback: () => void) {
  const instance = createSocket();

  instance.on("connect", callback);

  return () => {
    instance.off("connect", callback);
  };
}

export function onSocketDisconnect(callback: (reason: string) => void) {
  const instance = createSocket();

  instance.on("disconnect", callback);

  return () => {
    instance.off("disconnect", callback);
  };
}

export function onSocketConnectError(callback: (error: Error) => void) {
  const instance = createSocket();

  instance.on("connect_error", callback);

  return () => {
    instance.off("connect_error", callback);
  };
}

export function pauseSocket() {
  if (socket) {
    socket.disconnect();
  }
}

/*
 * SUPERVISOR:
 * LIVE SHIFT / ORDER EVENTS
 */
export interface DriverShiftUpdate {
  driverId: string;
  shiftId: string;
  isWorking: boolean;
  isOnBreak?: boolean;
  breakStartedAt?: string | null;
  startedAt: string | null;
  endedAt: string | null;
  endReason?: "manual" | "midnight" | null;
}

/*
 * DRIVER:
 * Own shift changed on the server
 * (e.g. auto-closed at midnight).
 */
export function onMyShiftUpdate(callback: (update: DriverShiftUpdate) => void) {
  const instance = createSocket();

  instance.on("shift:update", callback);

  return () => {
    instance.off("shift:update", callback);
  };
}

export interface DriverOrderUpdate {
  driverId: string;
  orderId: string;
  status: "picked_up" | "delivered" | "cancelled";
  pickupTime?: string | null;
  deliveryTime?: string | null;
}

export function onDriverShiftUpdate(
  callback: (update: DriverShiftUpdate) => void,
) {
  const instance = createSocket();

  instance.on("driver:shift:update", callback);

  return () => {
    instance.off("driver:shift:update", callback);
  };
}

export function onDriverOrderUpdate(
  callback: (update: DriverOrderUpdate) => void,
) {
  const instance = createSocket();

  instance.on("driver:order:update", callback);

  return () => {
    instance.off("driver:order:update", callback);
  };
}

/*
 * DRIVER:
 * Server asks for a fresh GPS fix (location went stale).
 */
export function onLocationRequest(
  callback: (request: { reason?: string }) => void,
) {
  const instance = createSocket();

  instance.on("driver:location:request", callback);

  return () => {
    instance.off("driver:location:request", callback);
  };
}

export function onIdleSettingsUpdate(
  callback: (settings: IdleSettings) => void,
): () => void {
  const instance = createSocket();

  instance.on("supervisor:idle-settings:update", callback);

  return () => {
    instance.off("supervisor:idle-settings:update", callback);
  };
}
