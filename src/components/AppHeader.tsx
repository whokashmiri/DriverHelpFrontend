import {
  FileText,
  LayoutDashboard,
  MoreVertical,
  TriangleAlert,
  Truck,
  UserRound,
  X,
} from "lucide-react-native";

import { useTranslation } from "react-i18next";

import { useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import * as Application from "expo-application";

import { router } from "expo-router";

import { useLanguage } from "../context/LanguageContext";
import { useAuth } from "../hooks/useAuth";

import { useAppMode } from "../context/AppModeContext";

const COLORS = {
  black: "#0A090C",
  light: "#F0EDEE",
  primary: "#07393C",
  secondary: "#2C666E",
  white: "#FFFFFF",
};

export function AppHeader() {
  const { user } = useAuth();
  const { t } = useTranslation();

  const appVersion = Application.nativeApplicationVersion ?? "1.0.0";
const buildVersion = Application.nativeBuildVersion ?? "0";

  // console.log("[AppHeader] AUTH USER:", JSON.stringify(user, null, 2));

  const { language, setLanguage } = useLanguage();

  // const canSwitchMode =
  //   user?.role === "supervisor" && user?.canDeliverOrders === true;

  const { appMode, canSwitchMode, toggleAppMode } = useAppMode();

  const [menuVisible, setMenuVisible] = useState(false);

  const isArabic = language === "ar";

  const labels = useMemo(
    () => ({
      profile: isArabic ? "الملف الشخصي" : "Profile",

      submitIssue: isArabic ? "إرسال بلاغ" : "Submit Issue",

      terms: isArabic ? "الشروط والأحكام" : "Terms & Conditions",

      english: "EN",
      arabic: "ع",
    }),
    [isArabic],
  );

  const closeMenu = () => {
    setMenuVisible(false);
  };

  const handleProfilePress = () => {
    closeMenu();

    if (user?.role === "driver") {
      router.push("/(driver)/profile");

      return;
    }

    if (user?.role === "supervisor") {
      router.push("/(supervisor)/profile");
    }
  };

  const handleModeSwitch = () => {
    if (!canSwitchMode) {
      return;
    }

    closeMenu();

    const nextMode = appMode === "supervisor" ? "driver" : "supervisor";

    toggleAppMode();

    if (nextMode === "driver") {
      router.replace("/(driver)");

      return;
    }

    router.replace("/(supervisor)");
  };

  const handleSubmitIssuePress = () => {
    closeMenu();

    router.push("/submit-issue");
  };

  const handleTermsPress = () => {
    closeMenu();

    router.push("/terms");
  };

  return (
    <>
      <View style={styles.container}>
        <View style={styles.brandContainer}>
          <Text style={styles.brand}>{t("common.name", "Spark Go")}</Text>
           <Text style={styles.version}>v{appVersion} ({buildVersion})</Text>
        </View>
        <View style={styles.actions}>
          {canSwitchMode && (
            <TouchableOpacity
              style={[
                styles.headerModeToggle,

                appMode === "driver"
                  ? styles.headerModeToggleDriver
                  : styles.headerModeToggleSupervisor,
              ]}
              onPress={() => void handleModeSwitch()}
              activeOpacity={0.8}
            >
              {appMode === "supervisor" ? (
                <Truck size={14} color={COLORS.white} />
              ) : (
                <LayoutDashboard size={14} color={COLORS.white} />
              )}

              <Text style={styles.headerModeToggleText} numberOfLines={1}>
                {appMode === "supervisor"
                  ? isArabic
                    ? "سائق"
                    : "Driver"
                  : isArabic
                    ? "المشرف"
                    : "Dashboard"}
              </Text>
            </TouchableOpacity>
          )}

          <View style={styles.languageToggle}>
            <Pressable
              onPress={() => setLanguage("en")}
              style={[
                styles.languageButton,

                language === "en" && styles.languageButtonActive,
              ]}
            >
              <Text
                style={[
                  styles.languageText,

                  language === "en" && styles.languageTextActive,
                ]}
              >
                {labels.english}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setLanguage("ar")}
              style={[
                styles.languageButton,

                language === "ar" && styles.languageButtonActive,
              ]}
            >
              <Text
                style={[
                  styles.languageText,

                  language === "ar" && styles.languageTextActive,
                ]}
              >
                {labels.arabic}
              </Text>
            </Pressable>
          </View>

          <TouchableOpacity
            onPress={() => setMenuVisible(true)}
            style={styles.menuButton}
            activeOpacity={0.7}
          >
            <MoreVertical size={21} color={COLORS.primary} />
          </TouchableOpacity>
        </View>
      </View>

      <Modal
        visible={menuVisible}
        transparent
        animationType="fade"
        onRequestClose={closeMenu}
      >
        <Pressable style={styles.overlay} onPress={closeMenu}>
          <Pressable
            style={[styles.menu, isArabic ? styles.menuLeft : styles.menuRight]}
            onPress={() => {}}
          >
            <View style={styles.menuHeader}>
              <Text style={styles.menuTitle}>Spark Go</Text>

              <TouchableOpacity
                onPress={closeMenu}
                style={styles.closeButton}
                activeOpacity={0.7}
              >
                <X size={18} color={COLORS.primary} />
              </TouchableOpacity>
            </View>

            {user && (
              <>
                <View style={styles.userBlock}>
                  <View style={styles.avatar}>
                    <UserRound size={19} color={COLORS.primary} />
                  </View>

                  <View style={styles.userInfo}>
                    {!!user.name && (
                      <Text style={styles.userName} numberOfLines={1}>
                        {user.name}
                      </Text>
                    )}
                     {/* {!!user.role && (
                      <Text style={styles.roleText}>{user.role}</Text>
                    )} */}

                    {!!user.iqamaId && (
                      <Text style={styles.userSubText} numberOfLines={1}>
                        {user.iqamaId}
                      </Text>
                    )}

                   
                  </View>
                </View>

                <View style={styles.divider} />

                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={handleProfilePress}
                  activeOpacity={0.7}
                >
                  <View style={styles.menuIcon}>
                    <UserRound size={12} color={COLORS.secondary} />
                  </View>

                  <Text style={styles.menuItemText}>{labels.profile}</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={handleSubmitIssuePress}
                  activeOpacity={0.7}
                >
                  <View style={styles.menuIcon}>
                    <TriangleAlert size={12} color={COLORS.secondary} />
                  </View>

                  <Text style={styles.menuItemText}>{labels.submitIssue}</Text>
                </TouchableOpacity>
              </>
            )}

            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleTermsPress}
              activeOpacity={0.7}
            >
              <View style={styles.menuIcon}>
                <FileText size={12} color={COLORS.secondary} />
              </View>

              <Text style={styles.menuItemText}>{labels.terms}</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 58,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.white,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#D3D8D8",
  },

  brandContainer: {
    flex: 1,
    flexDirection: "row",
    gap: 5,
  },

  brand: {
    fontSize: 15,
    fontWeight: "900",
    color: COLORS.primary,
    letterSpacing: 1.3,
  },
  version: {
  fontSize: 10,
  fontWeight: "600",
  color: COLORS.secondary,
  alignSelf: "center",
},

  actions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },

  languageToggle: {
    flexDirection: "row",
    alignItems: "center",
    padding: 2,
    gap: 2,
    borderRadius: 9,
    backgroundColor: COLORS.light,
  },

  languageButton: {
    minWidth: 30,
    height: 28,
    paddingHorizontal: 6,

    alignItems: "center",
    justifyContent: "center",
    borderRadius: 7,
  },

  languageButtonActive: {
    backgroundColor: COLORS.primary,
  },

  languageText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.secondary,
  },

  languageTextActive: {
    color: COLORS.white,
  },

  menuButton: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9,
    backgroundColor: COLORS.light,
  },

  overlay: {
    flex: 1,

    backgroundColor: "rgba(10, 9, 12, 0.30)",
  },

  menu: {
    position: "absolute",
    top: 70,
    width: 250,
    padding: 14,
    borderRadius: 16,
    backgroundColor: COLORS.white,
    shadowColor: COLORS.black,
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: {
      width: 0,
      height: 6,
    },
    elevation: 8,
  },
  menuRight: {
    right: 12,
  },
  menuLeft: {
    left: 12,
  },

  menuHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 3,
  },

  menuTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: COLORS.primary,
    letterSpacing: 0.8,
  },

  closeButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 8,
    backgroundColor: COLORS.light,
  },

  userBlock: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 3,
  },

  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.light,
    marginRight: 10,
    borderWidth: 1,
    borderColor: "#D4DEDE",
  },

  userInfo: {
    flex: 1,
  },

  userName: {
    fontSize: 14,
    fontWeight: "800",
    color: COLORS.black,
  },

  userSubText: {
    marginTop: 2,
    fontSize: 12,
    color: COLORS.secondary,
  },

  roleText: {
    marginTop: 2,
    fontSize: 10,
    fontWeight: "700",
    color: COLORS.primary,
    textTransform: "capitalize",
  },

  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#D8DEDE",
    marginVertical: 5,
  },

  menuItem: {
    minHeight: 35,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
  },

  menuIcon: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.light,
  },

  menuItemText: {
    flex: 1,
    fontSize: 12,
    fontWeight: "500",
    color: COLORS.black,
  },

  modeSwitch: {
    minHeight: 56,
    marginVertical: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
  },

  modeSwitchSupervisor: {
    backgroundColor: COLORS.primary,
  },

  modeSwitchDriver: {
    backgroundColor: COLORS.secondary,
  },

  modeSwitchIcon: {
    width: 34,
    height: 34,
    marginRight: 9,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 9,
    backgroundColor: "rgba(255,255,255,0.14)",
  },

  modeSwitchContent: {
    flex: 1,
  },

  modeSwitchTitle: {
    fontSize: 12,
    fontWeight: "900",
    color: COLORS.white,
  },

  modeSwitchSubtitle: {
    marginTop: 2,
    fontSize: 8,
    color: "rgba(255,255,255,0.78)",
  },

  headerModeToggle: {
    height: 34,
    paddingHorizontal: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 9,
  },

  headerModeToggleSupervisor: {
    backgroundColor: COLORS.primary,
  },

  headerModeToggleDriver: {
    backgroundColor: COLORS.secondary,
  },

  headerModeToggleText: {
    fontSize: 10,
    fontWeight: "800",
    color: COLORS.white,
  },
});
