import { useEffect, useRef, useState } from "react";

import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
  type RecordingOptions,
} from "expo-audio";
import { Mic, Square, Trash2 } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";

import type { IssueVoiceNoteInput } from "../types/issue";
import {
  formatClock,
  stopActiveVoiceNote,
  VoiceNotePlayer,
} from "./VoiceNotePlayer";

const MAX_SECONDS = 5 * 60;

// Mono AAC (.m4a) at 64 kbps: clear speech, about 2.4 MB for 5 minutes.
const RECORDING_OPTIONS: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64000,
};

export function VoiceNoteRecorder({
  value,
  disabled,
  onChange,
  onRecordingChange,
}: {
  value: IssueVoiceNoteInput | null;
  disabled: boolean;
  onChange: (value: IssueVoiceNoteInput | null) => void;
  onRecordingChange: (isRecording: boolean) => void;
}) {
  const { t } = useTranslation();

  const recorder = useAudioRecorder(RECORDING_OPTIONS);
  const { durationMillis } = useAudioRecorderState(recorder, 250);

  const [isRecording, setIsRecording] = useState(false);
  // Ignores taps while a start/stop is still in progress.
  const isSwitching = useRef(false);
  const isMounted = useRef(true);

  const updateRecording = (next: boolean) => {
    setIsRecording(next);
    onRecordingChange(next);
  };

  // Cancelling the form unmounts this component, which releases the recorder.
  useEffect(() => {
    isMounted.current = true;

    return () => {
      isMounted.current = false;
      onRecordingChange(false);
      void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    };
  }, [onRecordingChange]);

  const showError = () =>
    Alert.alert(t("issues.recordFailed", "Unable to record voice note"));

  const start = async () => {
    if (isSwitching.current) {
      return;
    }

    isSwitching.current = true;

    try {
      const permission = await requestRecordingPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          t("common.permissionRequired", "Permission Required"),
          t(
            "issues.microphonePermission",
            "Microphone permission is required.",
          ),
        );

        return;
      }

      stopActiveVoiceNote();

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await recorder.prepareToRecordAsync();

      if (!isMounted.current) {
        return;
      }

      recorder.record();
      updateRecording(true);
    } catch {
      if (isMounted.current) {
        showError();
      }
    } finally {
      isSwitching.current = false;
    }
  };

  const stop = async () => {
    if (isSwitching.current) {
      return;
    }

    isSwitching.current = true;

    const duration = durationMillis / 1000;

    try {
      await recorder.stop();

      if (!isMounted.current) {
        return;
      }

      if (!recorder.uri) {
        throw new Error("Recording has no file");
      }

      onChange({ uri: recorder.uri, duration });
    } catch {
      if (isMounted.current) {
        showError();
      }
    } finally {
      isSwitching.current = false;

      if (isMounted.current) {
        updateRecording(false);
        // Back to normal playback (iOS lowers the volume in recording mode).
        void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
      }
    }
  };

  const reachedLimit = isRecording && durationMillis >= MAX_SECONDS * 1000;

  useEffect(() => {
    if (reachedLimit) {
      void stop();
    }
    // Runs once, when the limit is reached.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reachedLimit]);

  if (isRecording) {
    return (
      <View style={[styles.button, styles.recording]}>
        <View style={styles.dot} />

        <Text style={styles.recordingTime}>
          {formatClock(durationMillis / 1000)} / {formatClock(MAX_SECONDS)}
        </Text>

        <Pressable
          onPress={() => void stop()}
          hitSlop={8}
          accessibilityRole="button"
          style={styles.stopButton}
        >
          <Square size={12} color="#FFFFFF" fill="#FFFFFF" />
          <Text style={styles.stopText}>
            {t("issues.stopRecording", "Stop")}
          </Text>
        </Pressable>
      </View>
    );
  }

  if (value) {
    return (
      <View style={styles.recorded}>
        <View style={styles.player}>
          <VoiceNotePlayer uri={value.uri} duration={value.duration} />
        </View>

        <Pressable
          disabled={disabled}
          onPress={() => onChange(null)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t("issues.deleteVoice", "Delete voice note")}
        >
          <Trash2 size={18} color="#B91C1C" />
        </Pressable>
      </View>
    );
  }

  return (
    <Pressable
      disabled={disabled}
      onPress={() => void start()}
      accessibilityRole="button"
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Mic size={16} color="#07393C" />
      <Text style={styles.buttonText}>
        {t("issues.recordVoice", "Record voice note")}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginBottom: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#D6DEDE",
    backgroundColor: "#F0EDEE",
  },

  buttonText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#07393C",
  },

  pressed: { opacity: 0.75 },

  recording: {
    justifyContent: "flex-start",
    paddingHorizontal: 10,
    borderColor: "#B91C1C",
    backgroundColor: "#FDECEC",
  },

  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#B91C1C",
  },

  recordingTime: {
    flex: 1,
    fontSize: 12,
    fontWeight: "700",
    color: "#B91C1C",
  },

  stopButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "#B91C1C",
  },

  stopText: {
    fontSize: 11,
    fontWeight: "800",
    color: "#FFFFFF",
  },

  recorded: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 6,
  },

  player: { flex: 1 },
});
