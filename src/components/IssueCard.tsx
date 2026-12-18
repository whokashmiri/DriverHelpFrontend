import {
  CarFront,
  CircleEllipsis,
  House,
  Play,
  Receipt,
  UserRound,
  type LucideIcon,
} from "lucide-react-native";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { useLanguage } from "../context/LanguageContext";
import type { Issue, IssueCategory, IssueReporter } from "../types/issue";
import { formatDateTime } from "../utils";
import { ImagePreviewModal } from "./ImagePreviewModal";
import { VoiceNotePlayer } from "./VoiceNotePlayer";

export const ISSUE_COLORS = {
  black: "#0A090C",
  light: "#F0EDEE",
  primary: "#07393C",
  secondary: "#2C666E",
  white: "#FFFFFF",
  border: "#D6DEDE",
  muted: "#667577",
};

export const ISSUE_CATEGORY_META: Record<
  IssueCategory,
  { icon: LucideIcon; color: string; background: string }
> = {
  accident: { icon: CarFront, color: "#B91C1C", background: "#FDECEC" },
  fine: { icon: Receipt, color: "#B45309", background: "#FEF3E2" },
  home: { icon: House, color: "#1D4ED8", background: "#E8EFFD" },
  other: { icon: CircleEllipsis, color: "#2C666E", background: "#E6F0F0" },
};

export function useIssueCategoryLabel() {
  const { t } = useTranslation();

  return (category: IssueCategory) => {
    switch (category) {
      case "accident":
        return t("issues.accident", "Accident");
      case "fine":
        return t("issues.fine", "Fine");
      case "home":
        return t("issues.home", "Home");
      default:
        return t("issues.other", "Other");
    }
  };
}

function getReporter(issue: Issue): IssueReporter | null {
  return typeof issue.reporter === "object" && issue.reporter
    ? issue.reporter
    : null;
}

export function IssueCard({
  issue,
  showReporter = false,
}: {
  issue: Issue;
  showReporter?: boolean;
}) {
  const { language } = useLanguage();
  const getCategoryLabel = useIssueCategoryLabel();

  const [previewUri, setPreviewUri] = useState<string | null>(null);

  const isArabic = language === "ar";
  const textAlign = isArabic ? "right" : "left";

  const meta = ISSUE_CATEGORY_META[issue.category] ?? ISSUE_CATEGORY_META.other;
  const Icon = meta.icon;
  const reporter = showReporter ? getReporter(issue) : null;

  return (
    <View style={styles.card}>
      <View style={[styles.row, isArabic && styles.rowReverse]}>
        <View style={[styles.badge, { backgroundColor: meta.background }]}>
          <Icon size={11} color={meta.color} />

          <Text style={[styles.badgeText, { color: meta.color }]}>
            {getCategoryLabel(issue.category)}
          </Text>
        </View>

        <Text style={styles.date}>
          {formatDateTime(issue.createdAt, isArabic ? "ar" : "en")}
        </Text>
      </View>

      {reporter && (
        <View style={[styles.reporter, isArabic && styles.rowReverse]}>
          {reporter.profilePicture?.url ? (
            <Image
              source={{ uri: reporter.profilePicture.url }}
              style={styles.reporterAvatar}
            />
          ) : (
            <View style={styles.reporterAvatar}>
              <UserRound size={12} color={ISSUE_COLORS.primary} />
            </View>
          )}

          <View style={styles.reporterInfo}>
            <Text
              style={[styles.reporterName, { textAlign }]}
              numberOfLines={1}
            >
              {reporter.name ?? "-"}
            </Text>

            {!!reporter.iqamaId && (
              <Text style={[styles.reporterSub, { textAlign }]}>
                {reporter.iqamaId}
              </Text>
            )}
          </View>
        </View>
      )}

      {!!issue.description && (
        <Text style={[styles.description, { textAlign }]} numberOfLines={3}>
          {issue.description}
        </Text>
      )}

      {issue.voiceNote && (
        <VoiceNotePlayer
          uri={issue.voiceNote.url}
          duration={issue.voiceNote.duration}
        />
      )}

      {issue.attachments.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.attachments}
        >
          {issue.attachments.map((attachment) => (
            <Pressable
              key={attachment.publicId}
              onPress={() => {
                if (attachment.resourceType === "video") {
                  void Linking.openURL(attachment.url);
                } else {
                  setPreviewUri(attachment.url);
                }
              }}
              style={styles.attachment}
            >
              {attachment.resourceType === "video" ? (
                <View style={styles.videoTile}>
                  <Play size={14} color={ISSUE_COLORS.white} />
                </View>
              ) : (
                <Image
                  source={{ uri: attachment.url }}
                  style={styles.attachmentImage}
                />
              )}
            </Pressable>
          ))}
        </ScrollView>
      )}

      {previewUri && (
        <ImagePreviewModal
          uri={previewUri}
          onClose={() => setPreviewUri(null)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 5,
    borderRadius: 10,
    backgroundColor: ISSUE_COLORS.white,
    borderWidth: 1,
    borderColor: ISSUE_COLORS.border,
  },

  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },

  rowReverse: {
    flexDirection: "row-reverse",
  },

  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },

  badgeText: {
    fontSize: 10,
    fontWeight: "800",
  },

  date: {
    fontSize: 10,
    color: ISSUE_COLORS.muted,
  },

  reporter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },

  reporterAvatar: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: ISSUE_COLORS.light,
  },

  reporterInfo: {
    flex: 1,
  },

  reporterName: {
    fontSize: 12,
    fontWeight: "800",
    color: ISSUE_COLORS.black,
  },

  reporterSub: {
    fontSize: 10,
    color: ISSUE_COLORS.muted,
  },

  description: {
    fontSize: 12,
    lineHeight: 16,
    color: ISSUE_COLORS.black,
  },

  attachments: {
    gap: 6,
  },

  attachment: {
    width: 40,
    height: 40,
    borderRadius: 6,
    overflow: "hidden",
  },

  attachmentImage: {
    width: "100%",
    height: "100%",
  },

  videoTile: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: ISSUE_COLORS.secondary,
  },
});
