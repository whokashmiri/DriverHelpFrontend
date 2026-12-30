import type { DriverLocation, IdleSettings } from "../types/location";

// Used until the server sends the supervisor's own settings.
export const DEFAULT_IDLE_SETTINGS: IdleSettings = {
  hours: 3,
  radiusMeters: 50,
};

// Same limits as the backend (idle.service.js).
export const IDLE_LIMITS = {
  hours: { min: 0.25, max: 24 },
  radiusMeters: { min: 10, max: 5000 },
};

export function getIdleMs(
  location: Pick<DriverLocation, "recordedAt" | "stationarySince">,
  isWorking: boolean,
  settings: IdleSettings,
): number | null {
  if (!isWorking || !location.stationarySince) return null;

  const idleMs =
    new Date(location.recordedAt).getTime() -
    new Date(location.stationarySince).getTime();

  return idleMs >= settings.hours * 3600000 ? idleMs : null;
}

export function formatIdle(idleMs: number): string {
  const minutes = Math.floor(idleMs / 60000);

  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
