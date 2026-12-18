import { useCallback, useEffect, useState } from "react";

import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { getSupervisorIssues } from "../../api/issueApi";
import { AppScreen } from "../../components/AppScreen";
import {
  ISSUE_CATEGORY_META,
  ISSUE_COLORS as COLORS,
  IssueCard,
  useIssueCategoryLabel,
} from "../../components/IssueCard";
import { useLanguage } from "../../context/LanguageContext";
import {
  ISSUE_CATEGORIES,
  type Issue,
  type IssueCategory,
} from "../../types/issue";
import { getErrorMessage } from "../../utils";

const PAGE_SIZE = 15;

type CategoryFilter = IssueCategory | "all";

export default function SupervisorIssuesScreen() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const getCategoryLabel = useIssueCategoryLabel();
  const isArabic = language === "ar";
  const textAlign = isArabic ? "right" : "left";
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [issues, setIssues] = useState<Issue[]>([]);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [total, setTotal] = useState(0);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (nextPage: number, filter: CategoryFilter) => {
      try {
        setError(null);

        const data = await getSupervisorIssues({
          page: nextPage,
          limit: PAGE_SIZE,
          ...(filter !== "all" ? { category: filter } : {}),
        });

        setIssues((current) =>
          nextPage === 1 ? data.issues : [...current, ...data.issues],
        );
        setPage(data.pagination.page);
        setHasNextPage(data.pagination.hasNextPage);
        setTotal(data.pagination.total);
      } catch (err) {
        setError(
          getErrorMessage(err, t("issues.loadFailed", "Unable to load issues")),
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
        setIsLoadingMore(false);
      }
    },
    [t],
  );

  useEffect(() => {
    setIsLoading(true);
    void load(1, category);
  }, [category, load]);

  const filters: CategoryFilter[] = ["all", ...ISSUE_CATEGORIES];

  return (
    <AppScreen>
      <FlatList
        data={issues}
        keyExtractor={(item) => item._id}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshing={isRefreshing}
        onRefresh={() => {
          setIsRefreshing(true);
          void load(1, category);
        }}
        onEndReachedThreshold={0.4}
        onEndReached={() => {
          if (hasNextPage && !isLoadingMore && !isLoading) {
            setIsLoadingMore(true);
            void load(page + 1, category);
          }
        }}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        renderItem={({ item }) => <IssueCard issue={item} showReporter />}
        ListHeaderComponent={
          <View>
            <Pressable onPress={() => router.back()} style={styles.backButton}>
              <Text style={styles.backText}>
                {"← "}
                {t("common.back", "Back")}
              </Text>
            </Pressable>

            <Text style={[styles.title, { textAlign }]}>
              {t("issues.title", "Issues")}
            </Text>

            <Text style={[styles.subtitle, { textAlign }]}>
              {t(
                "issues.supervisorSubtitle",
                "Issues reported by your drivers",
              )}
              {!isLoading ? ` · ${total}` : ""}
            </Text>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[
                styles.filters,
                isArabic && styles.rowReverse,
              ]}
            >
              {filters.map((item) => {
                const active = category === item;
                const color =
                  item === "all"
                    ? COLORS.primary
                    : ISSUE_CATEGORY_META[item].color;

                return (
                  <Pressable
                    key={item}
                    onPress={() => setCategory(item)}
                    style={[
                      styles.chip,
                      active && {
                        backgroundColor: color,
                        borderColor: color,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.chipText, active && styles.chipTextActive]}
                    >
                      {item === "all"
                        ? t("issues.all", "All")
                        : getCategoryLabel(item)}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {isLoading && (
              <ActivityIndicator color={COLORS.primary} style={styles.loader} />
            )}

            {!!error && (
              <Text style={[styles.errorText, { textAlign }]}>{error}</Text>
            )}
          </View>
        }
        ListEmptyComponent={
          !isLoading && !error ? (
            <Text style={[styles.empty, { textAlign }]}>
              {t("issues.supervisorEmpty", "No issues reported.")}
            </Text>
          ) : null
        }
        ListFooterComponent={
          isLoadingMore ? (
            <ActivityIndicator color={COLORS.primary} style={styles.loader} />
          ) : null
        }
      />
    </AppScreen>
  );
}

const styles = StyleSheet.create({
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

  rowReverse: {
    flexDirection: "row-reverse",
  },

  filters: {
    flexDirection: "row",
    gap: 6,
    paddingBottom: 8,
  },

  chip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },

  chipText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.secondary,
  },

  chipTextActive: {
    color: COLORS.white,
  },

  loader: {
    marginVertical: 10,
  },

  errorText: {
    marginBottom: 6,
    fontSize: 11,
    fontWeight: "600",
    color: "#B91C1C",
  },

  empty: {
    fontSize: 12,
    color: COLORS.muted,
  },

  separator: {
    height: 6,
  },
});
