//services/playStoreUpdate.ts
import { Platform } from "react-native";

type InAppUpdatesModule = typeof import("expo-in-app-updates");

let cachedModule: InAppUpdatesModule | null | undefined;

function getModule(): InAppUpdatesModule | null {
  if (cachedModule !== undefined) {
    return cachedModule;
  }

  try {
    cachedModule = require("expo-in-app-updates") as InAppUpdatesModule;
  } catch {
    cachedModule = null;
  }

  return cachedModule;
}

export type PlayStoreUpdate = {
  storeVersionCode: number;
};

export async function checkPlayStoreUpdate(): Promise<PlayStoreUpdate | null> {
  if (Platform.OS !== "android") {
    return null;
  }

  const module = getModule();

  if (!module) {
    return null;
  }

  try {
    const info = await module.checkForUpdate();

    if (!info.updateAvailable) {
      return null;
    }

    const storeVersionCode = Number(info.storeVersion);

    return {
      storeVersionCode: Number.isSafeInteger(storeVersionCode)
        ? storeVersionCode
        : 0,
    };
  } catch (error) {
    console.warn("[AppUpdate] Play Store check failed:", error);
    return null;
  }
}

export async function startPlayStoreUpdate(): Promise<boolean> {
  if (Platform.OS !== "android") {
    return false;
  }

  const module = getModule();

  if (!module) {
    return false;
  }

  try {
    return await module.startUpdate(true);
  } catch (error) {
    console.warn("[AppUpdate] Could not start in-app update:", error);
    return false;
  }
}
