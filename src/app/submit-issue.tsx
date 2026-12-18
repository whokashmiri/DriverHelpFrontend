import { useCallback, useEffect, useRef, useState } from "react";

import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { Camera, ImagePlus, Play, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { createIssue, getMyIssues } from "../api/issueApi";
import { AppScreen } from "../components/AppScreen";
import {
  ISSUE_CATEGORY_META,
  ISSUE_COLORS as COLORS,
  IssueCard,
  useIssueCategoryLabel,
} from "../components/IssueCard";
import { VoiceNoteRecorder } from "../components/VoiceNoteRecorder";
import { useLanguage } from "../context/LanguageContext";
import {
  ISSUE_CATEGORIES,
  type Issue,
  type IssueAttachmentInput,
  type IssueCategory,
  type IssueVoiceNoteInput,
} from "../types/issue";
import { compressOrderImage, getErrorMessage } from "../utils";

const MAX_ATTACHMENTS = 5;
const MAX_VIDEO_BYTES = 90 * 1024 * 1024;
const MAX_DESCRIPTION = 2000;


// Height of AppHeader, which sits above this screen's content.
const HEADER_HEIGHT = 58;

export default function SubmitIssueScreen() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const getCategoryLabel = useIssueCategoryLabel();

  const insets = useSafeAreaInsets();

  const isArabic = language === "ar";
  const textAlign = isArabic ? "right" : "left";

  const scrollRef = useRef<ScrollView>(null);
  const formY = useRef(0);

  // Bring the form into view once the keyboard has opened.
  const scrollToForm = () => {
    setTimeout(() => {
      scrollRef.current?.scrollTo({
        y: Math.max(0, formY.current - 8),
        animated: true,
      });
    }, 250);
  };

  const [category, setCategory] = useState<IssueCategory | null>(null);
  const [description, setDescription] = useState("");
  const [attachments, setAttachments] = useState<IssueAttachmentInput[]>([]);
  const [voiceNote, setVoiceNote] = useState<IssueVoiceNoteInput | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [recentIssues, setRecentIssues] = useState<Issue[]>([]);
  const [isLoadingRecent, setIsLoadingRecent] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [recentError, setRecentError] = useState<string | null>(null);

  const loadRecent = useCallback(async () => {
    try {
      setRecentError(null);

      const data = await getMyIssues(20);

      setRecentIssues(data.issues);
    } catch (err) {
      setRecentError(
        getErrorMessage(err, t("issues.loadFailed", "Unable to load issues")),
      );
    } finally {
      setIsLoadingRecent(false);
      setIsRefreshing(false);
    }
  }, [t]);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  const remainingSlots = MAX_ATTACHMENTS - attachments.length;

  const addAssets = async (assets: ImagePicker.ImagePickerAsset[]) => {
    const accepted = assets.filter((asset) => !!asset.uri).slice(0, remainingSlots);

    const tooLarge = accepted.filter(
      (asset) =>
        asset.type === "video" &&
        typeof asset.fileSize === "number" &&
        asset.fileSize > MAX_VIDEO_BYTES,
    );

    if (tooLarge.length > 0) {
      Alert.alert(
        t("issues.videoTooLargeTitle", "Video too large"),
        t("issues.videoTooLarge", "Each video must be smaller than 90 MB."),
      );
    }

    const usable = accepted.filter((asset) => !tooLarge.includes(asset));

    if (usable.length === 0) {
      return;
    }

    setIsPreparing(true);

    try {
      const prepared: IssueAttachmentInput[] = [];

      for (const asset of usable) {
        if (asset.type === "video") {
          prepared.push({
            uri: asset.uri,
            type: "video",
            mimeType: asset.mimeType || "video/mp4",
            fileName: asset.fileName,
          });

          continue;
        }

        // Images are resized and converted to JPEG before upload.
        const uri = await compressOrderImage(asset.uri, "issue");

        prepared.push({
          uri,
          type: "image",
          mimeType: "image/jpeg",
          fileName: null,
        });
      }

      setAttachments((current) =>
        [...current, ...prepared].slice(0, MAX_ATTACHMENTS),
      );
    } catch (err) {
      setFormError(
        getErrorMessage(
          err,
          t("issues.attachFailed", "Unable to attach the selected file"),
        ),
      );
    } finally {
      setIsPreparing(false);
    }
  };

  const handleGallery = async () => {
    if (remainingSlots <= 0) {
      return;
    }

    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        t("common.permissionRequired", "Permission Required"),
        t("orders.galleryPermission", "Photo library permission is required."),
      );

      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images", "videos"],
      allowsMultipleSelection: true,
      selectionLimit: remainingSlots,
      quality: 1,
    });

    if (!result.canceled) {
      await addAssets(result.assets ?? []);
    }
  };

  const handleCamera = async () => {
    if (remainingSlots <= 0) {
      return;
    }

    const permission = await ImagePicker.requestCameraPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        t("common.permissionRequired", "Permission Required"),
        t("issues.cameraPermission", "Camera permission is required."),
      );

      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 1,
    });

    if (!result.canceled) {
      await addAssets(result.assets ?? []);
    }
  };

  const removeAttachment = (index: number) => {
    setAttachments((current) => current.filter((_, i) => i !== index));
  };

  const resetForm = () => {
    setCategory(null);
    setDescription("");
    setAttachments([]);
    setVoiceNote(null);
    setFormError(null);
  };

  const handleSave = async () => {
    if (!category || isSaving || isRecording) {
      return;
    }

    if (!description.trim() && !voiceNote) {
      setFormError(
        t("issues.descriptionRequired", "Please describe the issue or record a voice note."),
      );

      return;
    }

    try {
      setIsSaving(true);
      setFormError(null);

      const data = await createIssue({
        category,
        description,
        attachments,
        voiceNote,
      });

      setRecentIssues((current) => [data.issue, ...current]);

      resetForm();

      Alert.alert(
        t("issues.submittedTitle", "Issue submitted"),
        t("issues.submitted", "Your supervisor can now see this issue."),
      );
    } catch (err) {
      setFormError(
        getErrorMessage(err, t("issues.submitFailed", "Unable to submit issue")),
      );
    } finally {
      setIsSaving(false);
    }
  };

  const isBusy = isSaving || isPreparing;

  return (
    <AppScreen>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={insets.top + HEADER_HEIGHT}
      >
        <ScrollView
          ref={scrollRef}
          style={styles.screen}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => {
                setIsRefreshing(true);
                void loadRecent();
              }}
            />
          }
        >
          <Pressable onPress={() => router.back()} style={styles.backButton}>
            <Text style={styles.backText}>
              {"← "}
              {t("common.back", "Back")}
            </Text>
          </Pressable>

          <Text style={[styles.title, { textAlign }]}>
            {t("issues.submitTitle", "Submit Issue")}
          </Text>

          <Text style={[styles.subtitle, { textAlign }]}>
            {t("issues.chooseCategory", "Choose the type of issue")}
          </Text>

          {/* Category selection */}
          <View style={[styles.categoryGrid, isArabic && styles.rowReverse]}>
            {ISSUE_CATEGORIES.map((item) => {
              const meta = ISSUE_CATEGORY_META[item];
              const Icon = meta.icon;
              const selected = category === item;

              return (
                <Pressable
                  key={item}
                  disabled={isBusy}
                  onPress={() => {
                    setCategory(item);
                    setFormError(null);
                  }}
                  style={({ pressed }) => [
                    styles.categoryCard,
                    selected && {
                      borderColor: meta.color,
                      backgroundColor: meta.background,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <View
                    style={[
                      styles.categoryIcon,
                      { backgroundColor: selected ? COLORS.white : meta.background },
                    ]}
                  >
                    <Icon size={16} color={meta.color} />
                  </View>

                  <Text
                    numberOfLines={1}
                    style={[
                      styles.categoryLabel,
                      selected && { color: meta.color },
                    ]}
                  >
                    {getCategoryLabel(item)}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Form */}
          {category && (
            <View
              style={styles.formCard}
              onLayout={(event) => {
                formY.current = event.nativeEvent.layout.y;
              }}
            >
              <Text style={[styles.formTitle, { textAlign }]}>
                {getCategoryLabel(category)}
              </Text>

              <TextInput
                value={description}
                onChangeText={(value) => {
                  setDescription(value);
                  if (formError) setFormError(null);
                }}
                editable={!isBusy}
                onFocus={scrollToForm}
                multiline
                maxLength={MAX_DESCRIPTION}
                placeholder={t(
                  "issues.descriptionPlaceholder",
                  "Describe what happened...",
                )}
                placeholderTextColor={COLORS.muted}
                style={[styles.textArea, { textAlign }]}
                textAlignVertical="top"
              />

              <Text style={[styles.counter, { textAlign: isArabic ? "left" : "right" }]}>
                {description.length}/{MAX_DESCRIPTION}
              </Text>

              <Text style={[styles.sectionLabel, { textAlign }]}>
                {t("issues.voiceNote", "Voice note")}
              </Text>

              <VoiceNoteRecorder
                value={voiceNote}
                disabled={isBusy}
                onChange={(value) => {
                  setVoiceNote(value);
                  setFormError(null);
                }}
                onRecordingChange={setIsRecording}
              />

              {/* Attachments */}
              <Text style={[styles.sectionLabel, { textAlign }]}>
                {t("issues.attachments", "Photos / Videos")} ({attachments.length}/
                {MAX_ATTACHMENTS})
              </Text>

              {attachments.length > 0 && (
                <View style={[styles.previewRow, isArabic && styles.rowReverse]}>
                  {attachments.map((attachment, index) => (
                    <View key={`${attachment.uri}-${index}`} style={styles.preview}>
                      {attachment.type === "video" ? (
                        <View style={styles.videoPreview}>
                          <Play size={20} color={COLORS.white} />
                        </View>
                      ) : (
                        <Image
                          source={{ uri: attachment.uri }}
                          style={styles.previewImage}
                        />
                      )}

                      {!isBusy && (
                        <Pressable
                          onPress={() => removeAttachment(index)}
                          style={styles.removeButton}
                          hitSlop={6}
                        >
                          <X size={12} color={COLORS.white} />
                        </Pressable>
                      )}
                    </View>
                  ))}
                </View>
              )}

              {remainingSlots > 0 && (
                <View style={[styles.mediaButtons, isArabic && styles.rowReverse]}>
                  <Pressable
                    disabled={isBusy}
                    onPress={() => void handleCamera()}
                    style={({ pressed }) => [
                      styles.mediaButton,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Camera size={16} color={COLORS.primary} />
                    <Text style={styles.mediaButtonText}>
                      {t("issues.camera", "Camera")}
                    </Text>
                  </Pressable>

                  <Pressable
                    disabled={isBusy}
                    onPress={() => void handleGallery()}
                    style={({ pressed }) => [
                      styles.mediaButton,
                      pressed && styles.pressed,
                    ]}
                  >
                    <ImagePlus size={16} color={COLORS.primary} />
                    <Text style={styles.mediaButtonText}>
                      {t("issues.gallery", "Gallery")}
                    </Text>
                  </Pressable>
                </View>
              )}

              {isPreparing && (
                <ActivityIndicator color={COLORS.primary} style={styles.preparing} />
              )}

              {!!formError && (
                <Text style={[styles.errorText, { textAlign }]}>{formError}</Text>
              )}

              <View style={[styles.formActions, isArabic && styles.rowReverse]}>
                <Pressable
                  disabled={isBusy}
                  onPress={resetForm}
                  style={({ pressed }) => [
                    styles.cancelButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.cancelText}>
                    {t("common.cancel", "Cancel")}
                  </Text>
                </Pressable>

                <Pressable
                  disabled={isBusy || isRecording}
                  onPress={() => void handleSave()}
                  style={({ pressed }) => [
                    styles.saveButton,
                    (pressed || isBusy || isRecording) && styles.saveButtonPressed,
                  ]}
                >
                  {isSaving ? (
                    <ActivityIndicator color={COLORS.white} />
                  ) : (
                    <Text style={styles.saveText}>
                      {t("issues.save", "Save")}
                    </Text>
                  )}
                </Pressable>
              </View>

              {isSaving && attachments.some((a) => a.type === "video") && (
                <Text style={[styles.hint, { textAlign }]}>
                  {t(
                    "issues.uploadingVideo",
                    "Uploading video, this may take a moment...",
                  )}
                </Text>
              )}
            </View>
          )}

          {/* Recent issues */}
          <Text style={[styles.sectionTitle, { textAlign }]}>
            {t("issues.recent", "Recent Issues")}
          </Text>

          {isLoadingRecent ? (
            <ActivityIndicator color={COLORS.primary} style={styles.preparing} />
          ) : recentError ? (
            <Text style={[styles.errorText, { textAlign }]}>{recentError}</Text>
          ) : recentIssues.length === 0 ? (
            <Text style={[styles.empty, { textAlign }]}>
              {t("issues.empty", "No issues submitted yet.")}
            </Text>
          ) : (
            <View style={styles.list}>
              {recentIssues.map((issue) => (
                <IssueCard key={issue._id} issue={issue} />
              ))}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },

  screen: { flex: 1 },

  content: {
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 24,
  },

  backButton: {
    alignSelf: "flex-start",
    paddingVertical: 4,
  },

  backText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.secondary,
  },

  title: {
    fontSize: 17,
    fontWeight: "900",
    color: COLORS.primary,
  },

  subtitle: {
    marginTop: 1,
    marginBottom: 8,
    fontSize: 11,
    color: COLORS.muted,
  },

  rowReverse: { flexDirection: "row-reverse" },

  // All four categories on a single row.
  categoryGrid: {
    flexDirection: "row",
    gap: 6,
  },

  categoryCard: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 2,
    alignItems: "center",
    gap: 4,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },

  categoryIcon: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },

  categoryLabel: {
    fontSize: 11,
    fontWeight: "800",
    color: COLORS.black,
  },

  pressed: { opacity: 0.75 },

  formCard: {
    marginTop: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
  },

  formTitle: {
    fontSize: 13,
    fontWeight: "900",
    color: COLORS.primary,
    marginBottom: 6,
  },

  textArea: {
    minHeight: 84,
    maxHeight: 140,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: COLORS.black,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: "#FAFBFB",
  },

  counter: {
    marginTop: 2,
    fontSize: 9,
    color: COLORS.muted,
  },

  sectionLabel: {
    marginTop: 4,
    marginBottom: 6,
    fontSize: 11,
    fontWeight: "800",
    color: COLORS.secondary,
  },

  previewRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 8,
  },

  preview: {
    width: 52,
    height: 52,
    borderRadius: 8,
    overflow: "hidden",
  },

  previewImage: {
    width: "100%",
    height: "100%",
  },

  videoPreview: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.secondary,
  },

  removeButton: {
    position: "absolute",
    top: 2,
    right: 2,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(10, 9, 12, 0.65)",
  },

  mediaButtons: {
    flexDirection: "row",
    gap: 8,
  },

  mediaButton: {
    flex: 1,
    height: 36,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.light,
  },

  mediaButtonText: {
    fontSize: 12,
    fontWeight: "700",
    color: COLORS.primary,
  },

  preparing: { marginVertical: 8 },

  errorText: {
    marginTop: 6,
    fontSize: 11,
    fontWeight: "600",
    color: "#B91C1C",
  },

  formActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
  },

  cancelButton: {
    flex: 1,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: COLORS.light,
  },

  cancelText: {
    fontSize: 13,
    fontWeight: "800",
    color: COLORS.secondary,
  },

  saveButton: {
    flex: 2,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: COLORS.primary,
  },

  saveButtonPressed: { backgroundColor: COLORS.secondary },

  saveText: {
    fontSize: 13,
    fontWeight: "900",
    color: COLORS.white,
  },

  hint: {
    marginTop: 6,
    fontSize: 10,
    color: COLORS.muted,
  },

  sectionTitle: {
    marginTop: 14,
    marginBottom: 6,
    fontSize: 13,
    fontWeight: "900",
    color: COLORS.primary,
  },

  empty: {
    fontSize: 12,
    color: COLORS.muted,
  },

  list: { gap: 6 },
});
