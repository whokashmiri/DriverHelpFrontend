import { useCallback, useEffect, useState } from "react";

import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useFocusEffect } from "expo-router";
import { Pause, Play } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

const COLORS = {
  light: "#F0EDEE",
  primary: "#07393C",
  track: "#D6DEDE",
  white: "#FFFFFF",
  error: "#B91C1C",
};

// Only one voice note plays at a time across the whole app.
let closeActive: (() => void) | null = null;

export function stopActiveVoiceNote() {
  closeActive?.();
  closeActive = null;
}

export function formatClock(seconds: number) {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;

  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** The native player is created only once the user presses play. */
export function VoiceNotePlayer({
  uri,
  duration,
}: {
  uri: string;
  /** Seconds */
  duration?: number | null;
}) {
  const { t } = useTranslation();
  const [isActive, setIsActive] = useState(false);
  const [hasError, setHasError] = useState(false);

  const close = useCallback(() => setIsActive(false), []);

  const fail = useCallback(() => {
    setHasError(true);
    setIsActive(false);
  }, []);

  if (isActive) {
    return (
      <ActivePlayer
        uri={uri}
        duration={duration}
        onClose={close}
        onError={fail}
      />
    );
  }

  return (
    <View>
      <PlayerRow
        icon="play"
        progress={0}
        time={duration ? formatClock(duration) : ""}
        onPress={() => {
          stopActiveVoiceNote();
          closeActive = close;
          setHasError(false);
          setIsActive(true);
        }}
      />

      {hasError && (
        <Text style={styles.error}>
          {t("issues.playFailed", "Unable to play voice note")}
        </Text>
      )}
    </View>
  );
}

function ActivePlayer({
  uri,
  duration,
  onClose,
  onError,
}: {
  uri: string;
  duration?: number | null;
  onClose: () => void;
  onError: () => void;
}) {
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    player.play();
  }, [player]);

  useEffect(() => {
    if (status.error) {
      onError();
    } else if (status.didJustFinish) {
      onClose();
    }
  }, [status.error, status.didJustFinish, onClose, onError]);

  // Stop when the user leaves the screen (tabs stay mounted).
  useFocusEffect(useCallback(() => onClose, [onClose]));

  const total = status.duration || duration || 0;

  return (
    <PlayerRow
      icon={!status.isLoaded ? "loading" : status.playing ? "pause" : "play"}
      progress={total > 0 ? Math.min(1, status.currentTime / total) : 0}
      time={`${formatClock(status.currentTime)} / ${formatClock(total)}`}
      onPress={() => {
        if (status.playing) {
          player.pause();
        } else {
          player.play();
        }
      }}
    />
  );
}

function PlayerRow({
  icon,
  progress,
  time,
  onPress,
}: {
  icon: "play" | "pause" | "loading";
  progress: number;
  time: string;
  onPress: () => void;
}) {
  const { t } = useTranslation();

  return (
    <View style={styles.row}>
      <Pressable
        onPress={onPress}
        disabled={icon === "loading"}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={
          icon === "pause"
            ? t("issues.pause", "Pause")
            : t("issues.play", "Play")
        }
        style={styles.button}
      >
        {icon === "loading" ? (
          <ActivityIndicator size="small" color={COLORS.white} />
        ) : icon === "pause" ? (
          <Pause size={14} color={COLORS.white} />
        ) : (
          <Play size={14} color={COLORS.white} />
        )}
      </Pressable>

      <View style={styles.track}>
        <View style={[styles.fill, { width: `${progress * 100}%` }]} />
      </View>

      <Text style={styles.time}>{time}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: COLORS.light,
  },

  button: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.primary,
  },

  track: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
    backgroundColor: COLORS.track,
  },

  fill: {
    height: "100%",
    backgroundColor: COLORS.primary,
  },

  time: {
    marginRight: 4,
    fontSize: 10,
    fontWeight: "700",
    color: COLORS.primary,
  },

  error: {
    marginTop: 3,
    fontSize: 10,
    color: COLORS.error,
  },
});
