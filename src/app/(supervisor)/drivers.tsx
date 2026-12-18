import { useCallback, useState } from "react";
import * as Location from "expo-location";

import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import {
  Bike,
  Camera,
  Car,
  PersonStanding,
  X,
  LocateFixed,
  MapPin,
} from "lucide-react-native";
import * as ImagePicker from "expo-image-picker";
import { router, useFocusEffect } from "expo-router";
import { useTranslation } from "react-i18next";
import { createDriver, getMyDrivers } from "../../api/driverApi";
import { AppScreen } from "../../components/AppScreen";
import { useLanguage } from "../../context/LanguageContext";
import type { Driver, VehicleType } from "../../types/driver";
import { getActiveShift } from "../../api/shiftApi";
import { useSupervisorLiveRefresh } from "../../hooks/useSupervisorLiveRefresh";
import { getErrorMessage } from "../../utils";

import { useAuth } from "../../hooks/useAuth";

const COLORS = {
  black: "#0A090C",
  light: "#F0EDEE",
  primary: "#07393C",
  secondary: "#2C666E",
  white: "#FFFFFF",
  border: "#CAD4D4",
  muted: "#667577",
  error: "#B91C1C",
  errorBackground: "#FDECEC",
  success: "#166534",
  successBackground: "#EAF7EE",
};

// Store six characters in English. Display supported Saudi plate letters in Arabic.
const LATIN_PLATE = "ABJDRSXTEGKLZNHUV";
const ARABIC_PLATE = [
  "أ",
  "ب",
  "ح",
  "د",
  "ر",
  "س",
  "ص",
  "ط",
  "ع",
  "ق",
  "ك",
  "ل",
  "م",
  "ن",
  "ه",
  "و",
  "ي",
];
const PLATE_TO_ENGLISH: Record<string, string> = {};
for (let i = 0; i < LATIN_PLATE.length; i++) {
  PLATE_TO_ENGLISH[ARABIC_PLATE[i]] = LATIN_PLATE[i];
}
Object.assign(PLATE_TO_ENGLISH, { ا: "A", إ: "A", آ: "A", هـ: "H" });

function normalizePlate(value: string): string {
  return Array.from(value.toUpperCase().replace(/[\s-]/g, ""))
    .map((char) => {
      const arabicDigit = "٠١٢٣٤٥٦٧٨٩".indexOf(char);
      if (arabicDigit !== -1) return String(arabicDigit);
      const persianDigit = "۰۱۲۳۴۵۶۷۸۹".indexOf(char);
      if (persianDigit !== -1) return String(persianDigit);
      return PLATE_TO_ENGLISH[char] ?? char;
    })
    .join("");
}

function plateArabic(value: string): string {
  return Array.from(normalizePlate(value))
    .map((char) => {
      if (/^[0-9]$/.test(char)) return "٠١٢٣٤٥٦٧٨٩"[Number(char)];
      const index = LATIN_PLATE.indexOf(char);
      return index < 0 ? char : ARABIC_PLATE[index];
    })
    .join(" ");
}

function locationAddress(
  parts: Location.LocationGeocodedAddress[],
): string | null {
  const address = parts[0];
  if (!address) return null;
  const values = [
    address.name,
    address.street,
    address.district,
    address.subregion,
    address.city,
    address.region,
    address.country,
  ].filter(
    (item): item is string =>
      typeof item === "string" && item.trim().length > 0,
  );
  const unique = [...new Set(values.map((item) => item.trim()))];
  return unique.length ? unique.join(", ") : null;
}

type DriverListRow = Omit<Driver, "role"> & {
  role: "driver" | "supervisor";

  isSupervisorSelf?: boolean;
};

export default function DriversScreen() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const { user } = useAuth();
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [iqamaId, setIqamaId] = useState("");
  const [phone, setPhone] = useState("");
  const [vehiclePlateNumber, setVehiclePlateNumber] = useState("");
  const [accommodationAddress, setAccommodationAddress] = useState("");
  const [accommodationCoords, setAccommodationCoords] = useState<
    [number, number] | null
  >(null);
  const [isGettingLocation, setIsGettingLocation] = useState(false);
  const [password, setPassword] = useState("");
  const [vehicleType, setVehicleType] = useState<VehicleType>("car");
  const [profilePictureUri, setProfilePictureUri] = useState<string | null>(
    null,
  );

  const [isLoading, setIsLoading] = useState(true);
  const [supervisorIsWorking, setSupervisorIsWorking] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isArabic = language === "ar";
  const textAlign = isArabic ? "right" : "left";

  /*
   * LOAD DRIVERS
   */
  const loadDrivers = useCallback(async () => {
    try {
      setError(null);

      const [driversResponse, activeShiftResponse] = await Promise.all([
        getMyDrivers(),
        getActiveShift(),
      ]);

      setDrivers(driversResponse.drivers ?? []);

      setSupervisorIsWorking(Boolean(activeShiftResponse?.shift));
    } catch (err) {
      setError(
        getErrorMessage(err, t("drivers.loadFailed", "Unable to load drivers")),
      );
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  useFocusEffect(
    useCallback(() => {
      void loadDrivers();
    }, [loadDrivers]),
  );

  // Real-time: driver started / ended a shift, or an order changed.
  useSupervisorLiveRefresh(loadDrivers);

  /*
   * PROFILE PICTURE
   */
  const pickProfilePicture = async () => {
    if (isCreating) {
      return;
    }

    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          t("common.permissionRequired", "Permission Required"),
          t(
            "drivers.photoPermission",
            "Photo library permission is required to choose a profile picture.",
          ),
        );

        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.8,
      });

      if (result.canceled || !result.assets?.[0]) {
        return;
      }

      setProfilePictureUri(result.assets[0].uri);
    } catch (err) {
      setError(
        getErrorMessage(
          err,
          t("drivers.photoFailed", "Unable to select profile picture"),
        ),
      );
    }
  };

  const useCurrentAccommodationLocation = async () => {
    if (isCreating || isGettingLocation) return;
    try {
      setIsGettingLocation(true);
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          t("common.permissionRequired", "Permission Required"),
          t(
            "drivers.locationPermission",
            "Allow location access to select accommodation coordinates.",
          ),
        );
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      const { latitude, longitude } = position.coords;
      setAccommodationCoords([longitude, latitude]);
      try {
        const geocoded = await Location.reverseGeocodeAsync({
          latitude,
          longitude,
        });
        const address = locationAddress(geocoded);
        if (address) setAccommodationAddress(address);
        else
          Alert.alert(
            t("drivers.addressNotFound", "Address unavailable"),
            t(
              "drivers.enterAddress",
              "GPS saved. Please enter the address manually.",
            ),
          );
      } catch {
        Alert.alert(
          t("drivers.addressNotFound", "Address unavailable"),
          t(
            "drivers.enterAddress",
            "GPS saved. Please enter the address manually.",
          ),
        );
      }
    } catch (err) {
      Alert.alert(
        t("common.error", "Error"),
        getErrorMessage(
          err,
          t("drivers.locationFailed", "Unable to obtain current location"),
        ),
      );
    } finally {
      setIsGettingLocation(false);
    }
  };

  /*
   * CREATE DRIVER
   */
  const handleCreate = async () => {
    const cleanName = name.trim();
    const cleanShortName = shortName.trim();
    const cleanIqamaId = iqamaId.trim();
    const cleanPhone = phone.trim();
    const cleanPlate = normalizePlate(vehiclePlateNumber);
    if (cleanPlate && !/^[A-Z0-9]{6}$/.test(cleanPlate)) {
      setError(
        t(
          "drivers.invalidPlate",
          "Vehicle plate must contain exactly 6 English letters or digits.",
        ),
      );
      return;
    }

    if (!cleanName || !cleanIqamaId || password.length < 6) {
      setError(
        t(
          "drivers.invalidCreate",
          "Name, Iqama ID and a password of at least 6 characters are required",
        ),
      );

      return;
    }

    if (cleanShortName.length > 30) {
      setError(
        t(
          "drivers.shortNameLength",
          "Short name must not exceed 30 characters",
        ),
      );

      return;
    }

    try {
      setIsCreating(true);
      setError(null);
      await createDriver({
        name: cleanName,
        shortName: cleanShortName || undefined,
        iqamaId: cleanIqamaId,
        password,
        phone: cleanPhone || undefined,
        vehicleType,
        vehiclePlateNumber: cleanPlate || null,
        accommodation: {
          address: accommodationAddress.trim() || null,
          location: accommodationCoords
            ? { type: "Point", coordinates: accommodationCoords }
            : null,
        },

        profilePictureUri,
      });

      setName("");
      setShortName("");
      setIqamaId("");
      setPhone("");
      setVehiclePlateNumber("");
      setAccommodationAddress("");
      setAccommodationCoords(null);
      setPassword("");
      setVehicleType("car");
      setProfilePictureUri(null);
      await loadDrivers();
    } catch (err) {
      setError(
        getErrorMessage(
          err,
          t("drivers.createFailed", "Unable to create driver"),
        ),
      );
    } finally {
      setIsCreating(false);
    }
  };

  const supervisorWorkingRow: DriverListRow | null =
    supervisorIsWorking && user?.role === "supervisor"
      ? {
          _id: user.id,
          id: user.id,
          iqamaId: user.iqamaId,
          name: user.name,
          phone: user.phone ?? null,
          role: "supervisor",
          isActive: user.isActive,
          supervisor: null,
          workStatus: "working",
          isSupervisorSelf: true,
        }
      : null;

  const visibleDrivers: DriverListRow[] = supervisorWorkingRow
    ? [supervisorWorkingRow, ...drivers]
    : drivers;

  return (
    <AppScreen>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* HEADER */}

        <Pressable onPress={() => router.back()} style={styles.backButton}>
          <Text style={styles.backText}>← {t("common.back", "Back")}</Text>
        </Pressable>

        <View style={styles.heading}>
          <Text
            style={[
              styles.title,
              {
                textAlign,
              },
            ]}
          >
            {t("drivers.title", "Drivers")}
          </Text>

          <Text
            style={[
              styles.subtitle,
              {
                textAlign,
              },
            ]}
          >
            {t("drivers.subtitle", "Create and manage your delivery drivers")}
          </Text>
        </View>

        {/* CREATE DRIVER */}

        <View style={styles.createCard}>
          <View style={styles.createHeader}>
            <View
              style={{
                flex: 1,
              }}
            >
              <Text
                style={[
                  styles.cardTitle,
                  {
                    textAlign,
                  },
                ]}
              >
                {t("drivers.create", "Create Driver")}
              </Text>

              <Text
                style={[
                  styles.cardSubtitle,
                  {
                    textAlign,
                  },
                ]}
              >
                {t(
                  "drivers.createSubtitle",
                  "Enter the driver's account information",
                )}
              </Text>
            </View>

            {/* PROFILE PICTURE */}

            <View>
              <Pressable
                disabled={isCreating}
                onPress={() => void pickProfilePicture()}
                style={({ pressed }) => [
                  styles.profileButton,

                  pressed && !isCreating && styles.buttonPressed,
                ]}
              >
                {profilePictureUri ? (
                  <Image
                    source={{
                      uri: profilePictureUri,
                    }}
                    style={styles.profileImage}
                    resizeMode="cover"
                  />
                ) : (
                  <View style={styles.profilePlaceholder}>
                    <Camera size={20} color={COLORS.primary} />
                  </View>
                )}

                <View style={styles.cameraBadge}>
                  <Camera size={10} color={COLORS.white} />
                </View>
              </Pressable>

              {profilePictureUri && (
                <Pressable
                  disabled={isCreating}
                  onPress={() => setProfilePictureUri(null)}
                  style={styles.removePhotoButton}
                >
                  <X size={11} color={COLORS.error} />
                </Pressable>
              )}
            </View>
          </View>

          {/* NAME + SHORT NAME */}

          <View style={styles.twoColumnRow}>
            <View style={styles.flexField}>
              <FormField
                label={t("profile.name", "Full Name")}
                value={name}
                onChangeText={setName}
                placeholder={t("drivers.namePlaceholder", "Driver name")}
                textAlign={textAlign}
                editable={!isCreating}
              />
            </View>

            <View style={styles.flexField}>
              <FormField
                label={t("drivers.shortName", "Short Name")}
                optional
                value={shortName}
                onChangeText={setShortName}
                placeholder={t("drivers.shortNamePlaceholder", "Ahmed")}
                textAlign={textAlign}
                editable={!isCreating}
              />
            </View>
          </View>

          {/* IQAMA + PHONE */}

          <View style={styles.twoColumnRow}>
            <View style={styles.flexField}>
              <FormField
                label={t("profile.iqama", "Iqama ID")}
                value={iqamaId}
                onChangeText={setIqamaId}
                placeholder={t("drivers.iqamaPlaceholder", "Iqama ID")}
                keyboardType="number-pad"
                textAlign={textAlign}
                editable={!isCreating}
              />
            </View>

            <View style={styles.flexField}>
              <FormField
                label={t("profile.phone", "Phone")}
                optional
                value={phone}
                onChangeText={setPhone}
                placeholder={t("drivers.phonePlaceholder", "Phone number")}
                keyboardType="phone-pad"
                textAlign={textAlign}
                editable={!isCreating}
              />
            </View>
          </View>

          {/* VEHICLE */}

          <VehicleTypeSelector
            value={vehicleType}
            onChange={setVehicleType}
            disabled={isCreating}
          />

          {/* VEHICLE PLATE */}
          <FormField
            label={t("drivers.vehiclePlate", "Vehicle Plate Number")}
            optional
            value={vehiclePlateNumber}
            onChangeText={(value) =>
              setVehiclePlateNumber(normalizePlate(value).slice(0, 6))
            }
            placeholder={t("drivers.platePlaceholder", "6 letters/digits")}
            textAlign={textAlign}
            editable={!isCreating}
            maxLength={6}
            autoCapitalize="characters"
          />
          {!!vehiclePlateNumber && (
            <View style={styles.platePreview}>
              <Text style={styles.platePreviewText}>
                EN: {normalizePlate(vehiclePlateNumber).split("").join(" ")}
              </Text>
              <Text style={styles.platePreviewText}>
                AR: {plateArabic(vehiclePlateNumber)}
              </Text>
            </View>
          )}

          {/* ACCOMMODATION */}
          <FormField
            label={t("drivers.accommodationAddress", "Accommodation Address")}
            optional
            value={accommodationAddress}
            onChangeText={setAccommodationAddress}
            placeholder={t(
              "drivers.accommodationPlaceholder",
              "Neighborhood / street / building",
            )}
            textAlign={textAlign}
            editable={!isCreating}
          />
          <View style={styles.accommodationControls}>
            <Pressable
              disabled={isCreating || isGettingLocation}
              onPress={() => void useCurrentAccommodationLocation()}
              style={[
                styles.locationButton,
                (isCreating || isGettingLocation) &&
                  styles.vehicleOptionDisabled,
              ]}
            >
              {isGettingLocation ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : (
                <LocateFixed size={14} color={COLORS.white} />
              )}
              <Text style={styles.locationButtonText}>
                {t("drivers.useCurrentLocation", "Use My Current Location")}
              </Text>
            </Pressable>
            {accommodationCoords && (
              <Pressable
                disabled={isCreating}
                onPress={() => setAccommodationCoords(null)}
                style={styles.locationClearButton}
              >
                <X size={15} color={COLORS.error} />
              </Pressable>
            )}
          </View>
          {accommodationCoords && (
            <View style={styles.locationCoordinatesRow}>
              <MapPin size={12} color={COLORS.secondary} />
              <Text style={styles.locationCoordinates}>
                {accommodationCoords[1].toFixed(6)},{" "}
                {accommodationCoords[0].toFixed(6)} (lat, lng)
              </Text>
            </View>
          )}

          {/* PASSWORD */}

          <FormField
            label={t("auth.password", "Password")}
            value={password}
            onChangeText={setPassword}
            placeholder={t(
              "drivers.passwordPlaceholder",
              "Minimum 6 characters",
            )}
            secureTextEntry
            textAlign={textAlign}
            editable={!isCreating}
          />

          <Pressable
            onPress={() => void handleCreate()}
            disabled={isCreating}
            style={({ pressed }) => [
              styles.primaryButton,
              pressed && !isCreating && styles.primaryButtonPressed,
              isCreating && styles.primaryButtonDisabled,
            ]}
          >
            {isCreating ? (
              <ActivityIndicator size="small" color={COLORS.white} />
            ) : (
              <Text style={styles.primaryButtonText}>
                {t("drivers.createDriver", "Create Driver")}
              </Text>
            )}
          </Pressable>
        </View>

        {/* ERROR */}

        {!!error && (
          <View style={styles.errorBox}>
            <Text
              style={[
                styles.errorText,
                {
                  textAlign,
                },
              ]}
            >
              {error}
            </Text>
          </View>
        )}

        {/* DRIVER LIST */}

        <View style={styles.listHeader}>
          <Text style={styles.listTitle}>
            {t("drivers.yourDrivers", "Your Drivers")}
          </Text>

          {!isLoading && (
            <View style={styles.driverCount}>
              <Text style={styles.driverCountText}>{drivers.length}</Text>
            </View>
          )}
        </View>

        {isLoading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={COLORS.primary} />
          </View>
        ) : visibleDrivers.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>
              {t("drivers.noDrivers", "No drivers yet")}
            </Text>

            <Text style={styles.emptyText}>
              {t(
                "drivers.noDriversDescription",
                "Create your first driver using the form above.",
              )}
            </Text>
          </View>
        ) : (
          <View style={styles.driverList}>
            {visibleDrivers.map((driver) => {
              const driverId = driver._id ?? driver.id;

              const isSupervisor = driver.isSupervisorSelf === true;

              return (
                <Pressable
                  key={driverId}
                  disabled={!driverId || isSupervisor}
                  onPress={() => {
                    if (!driverId || isSupervisor) {
                      return;
                    }

                    router.push({
                      pathname: "/(supervisor)/driver-details",

                      params: {
                        driverId,
                      },
                    });
                  }}
                  style={({ pressed }) => [
                    styles.driverCard,

                    pressed && styles.driverCardPressed,
                  ]}
                >
                  {/* DRIVER PHOTO */}

                  <View style={styles.driverAvatar}>
                    {driver.profilePicture?.url ? (
                      <Image
                        source={{
                          uri: driver.profilePicture.url,
                        }}
                        style={styles.driverAvatarImage}
                        resizeMode="cover"
                      />
                    ) : (
                      <DriverVehicleIcon
                        vehicleType={driver.vehicleType}
                        size={17}
                        color={COLORS.primary}
                      />
                    )}
                  </View>

                  {/* INFO */}

                  <View style={styles.driverInfo}>
                    <View style={styles.driverNameRow}>
                      <Text style={styles.driverName} numberOfLines={1}>
                        {driver.shortName || driver.name}

                        {isSupervisor ? ` • ${t("common.you", "You")}` : ""}
                      </Text>

                      {isSupervisor ? (
                        <View style={styles.workingMiniBadge}>
                          <Text style={styles.workingMiniText}>
                            {t("supervisor.workingNow", "Working")}
                          </Text>
                        </View>
                      ) : (
                        <View style={styles.vehicleMiniBadge}>
                          <DriverVehicleIcon
                            vehicleType={driver.vehicleType}
                            size={11}
                            color={COLORS.secondary}
                          />

                          <Text style={styles.driverVehicle}>
                            {driver.vehicleType === "bike"
                              ? t("drivers.bike", "Bike")
                              : driver.vehicleType === "car"
                                ? t("drivers.car", "Car")
                                : t("drivers.walking", "Walking")}
                          </Text>
                        </View>
                      )}
                    </View>

                    {!!driver.shortName && (
                      <Text style={styles.driverFullName} numberOfLines={1}>
                        {driver.name}
                      </Text>
                    )}

                    <Text style={styles.driverSub} numberOfLines={1}>
                      {driver.iqamaId}
                    </Text>

                    {!!driver.phone && (
                      <Text style={styles.driverPhone} numberOfLines={1}>
                        {driver.phone}
                      </Text>
                    )}
                  </View>

                  {/* STATUS */}

                  <View
                    style={[
                      styles.statusBadge,

                      driver.isActive
                        ? styles.activeBadge
                        : styles.inactiveBadge,
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusText,

                        driver.isActive
                          ? styles.activeText
                          : styles.inactiveText,
                      ]}
                    >
                      {driver.isActive
                        ? t("common.active", "Active")
                        : t("common.inactive", "Inactive")}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </AppScreen>
  );
}

/*
 * VEHICLE SELECTOR
 */

function VehicleTypeSelector({
  value,
  onChange,
  disabled = false,
}: {
  value: VehicleType;
  onChange: (value: VehicleType) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();

  return (
    <View style={styles.vehicleField}>
      <Text style={styles.vehicleLabel}>
        {t("drivers.vehicleType", "Vehicle Type")}
      </Text>

      <View style={styles.vehicleOptions}>
        <VehicleRadio
          label={t("drivers.car", "Car")}
          icon={Car}
          selected={value === "car"}
          disabled={disabled}
          onPress={() => onChange("car")}
        />

        <VehicleRadio
          label={t("drivers.bike", "Bike")}
          icon={Bike}
          selected={value === "bike"}
          disabled={disabled}
          onPress={() => onChange("bike")}
        />
      </View>
    </View>
  );
}

function VehicleRadio({
  label,
  icon: Icon,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  icon: typeof Car;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.vehicleOption,
        selected && styles.vehicleOptionSelected,
        pressed && !disabled && styles.buttonPressed,
        disabled && styles.vehicleOptionDisabled,
      ]}
    >
      <Icon size={13} color={selected ? COLORS.white : COLORS.primary} />

      <Text
        style={[
          styles.vehicleOptionText,
          selected && styles.vehicleOptionTextSelected,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/*
 * FORM FIELD
 */

type FormFieldProps = {
  label: string;
  optional?: boolean;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType?: "default" | "number-pad" | "phone-pad";
  secureTextEntry?: boolean;
  textAlign: "left" | "right" | "center";
  editable?: boolean;
  maxLength?: number;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
};

function FormField({
  label,
  optional = false,
  value,
  onChangeText,
  placeholder,
  keyboardType = "default",
  secureTextEntry = false,
  textAlign,
  editable = true,
  maxLength,
  autoCapitalize,
}: FormFieldProps) {
  const { t } = useTranslation();

  return (
    <View style={styles.field}>
      <View style={styles.labelRow}>
        <Text
          style={[
            styles.label,
            {
              textAlign,
            },
          ]}
        >
          {label}
        </Text>

        {/* {optional && (
          <Text style={styles.optional}>
            {t("common.optional", "Optional")}
          </Text>
        )} */}
      </View>

      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={COLORS.muted}
        keyboardType={keyboardType}
        secureTextEntry={secureTextEntry}
        autoCorrect={false}
        editable={editable}
        maxLength={maxLength}
        autoCapitalize={autoCapitalize ?? "sentences"}
        style={[
          styles.input,
          {
            textAlign,
          },
        ]}
      />
    </View>
  );
}

/*
 * VEHICLE ICON
 */

function DriverVehicleIcon({
  vehicleType,
  size = 17,
  color = COLORS.primary,
}: {
  vehicleType?: VehicleType | null;

  size?: number;

  color?: string;
}) {
  if (vehicleType === "car") {
    return <Car size={size} color={color} strokeWidth={2.3} />;
  }

  if (vehicleType === "bike") {
    return <Bike size={size} color={color} strokeWidth={2.3} />;
  }

  return <PersonStanding size={size} color={color} strokeWidth={2.3} />;
}

/*
 * STYLES
 */

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: COLORS.light,
  },

  content: {
    paddingHorizontal: 10,
    paddingTop: 6,
    paddingBottom: 22,
  },

  backButton: {
    alignSelf: "flex-start",
    paddingVertical: 2,
    marginBottom: 4,
  },

  backText: {
    fontSize: 11,
    fontWeight: "700",
    color: COLORS.secondary,
  },

  heading: {
    marginBottom: 7,
  },

  title: {
    fontSize: 19,
    fontWeight: "900",
    color: COLORS.primary,
  },

  subtitle: {
    marginTop: 1,
    fontSize: 9,
    lineHeight: 13,
    color: COLORS.muted,
  },

  /*
   * CREATE
   */

  createCard: {
    padding: 10,
    borderRadius: 11,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 10,
  },

  createHeader: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 7,
  },

  cardTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: COLORS.primary,
  },

  cardSubtitle: {
    marginTop: 1,
    fontSize: 8,
    lineHeight: 12,
    color: COLORS.muted,
  },

  /*
   * PROFILE
   */

  profileButton: {
    position: "relative",
    width: 50,
    height: 50,
    marginLeft: 10,
  },

  profilePlaceholder: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.light,
  },

  profileImage: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1,
    borderColor: COLORS.border,
  },

  cameraBadge: {
    position: "absolute",
    right: -2,
    bottom: -1,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: COLORS.white,
    backgroundColor: COLORS.primary,
  },

  removePhotoButton: {
    position: "absolute",
    top: -3,
    right: -5,
    width: 19,
    height: 19,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },

  /*
   * FORM
   */

  twoColumnRow: {
    flexDirection: "row",
    gap: 7,
  },
  flexField: {
    flex: 1,
  },

  field: {
    marginBottom: 6,
  },

  labelRow: {
    minHeight: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 3,
  },

  label: {
    flex: 1,
    fontSize: 8,
    fontWeight: "700",
    color: COLORS.primary,
  },
  optional: {
    fontSize: 6,
    fontWeight: "600",
    color: COLORS.muted,
  },

  input: {
    height: 33,
    paddingHorizontal: 8,
    paddingVertical: 0,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 7,
    backgroundColor: COLORS.light,
    fontSize: 10,
    color: COLORS.black,
  },

  /*
   * VEHICLE
   */

  platePreview: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 6,
    paddingHorizontal: 5,
  },
  platePreviewText: {
    fontSize: 9,
    fontWeight: "700",
    color: COLORS.secondary,
  },
  accommodationControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 5,
  },
  locationButton: {
    flex: 1,
    minHeight: 31,
    borderRadius: 7,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    backgroundColor: COLORS.primary,
  },
  locationButtonText: {
    color: COLORS.white,
    fontSize: 9,
    fontWeight: "700",
  },
  locationClearButton: {
    width: 31,
    height: 31,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 7,
    backgroundColor: COLORS.errorBackground,
  },
  locationCoordinatesRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginBottom: 7,
  },
  locationCoordinates: {
    color: COLORS.muted,
    fontSize: 8,
  },
  vehicleField: {
    marginBottom: 6,
  },

  vehicleLabel: {
    marginBottom: 3,
    fontSize: 8,
    fontWeight: "700",
    color: COLORS.primary,
  },

  vehicleOptions: {
    flexDirection: "row",
    gap: 7,
  },

  vehicleOption: {
    flex: 1,
    height: 27,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 7,
    backgroundColor: COLORS.light,
  },

  vehicleOptionSelected: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.primary,
  },

  vehicleOptionDisabled: {
    opacity: 0.5,
  },

  vehicleOptionText: {
    fontSize: 8,
    fontWeight: "800",
    color: COLORS.primary,
  },

  vehicleOptionTextSelected: {
    color: COLORS.white,
  },

  /*
   * CREATE BUTTON
   */

  primaryButton: {
    height: 35,
    marginTop: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 7,
    backgroundColor: COLORS.primary,
  },

  primaryButtonPressed: {
    backgroundColor: COLORS.secondary,
  },

  primaryButtonDisabled: {
    opacity: 0.55,
  },

  primaryButtonText: {
    color: COLORS.white,
    fontSize: 10,
    fontWeight: "800",
  },

  buttonPressed: {
    opacity: 0.7,
  },

  /*
   * ERROR
   */

  errorBox: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    marginBottom: 8,
    borderRadius: 7,
    backgroundColor: COLORS.errorBackground,
  },

  errorText: {
    color: COLORS.error,
    fontSize: 8,
    lineHeight: 12,
  },

  /*
   * DRIVER LIST
   */

  listHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 5,
  },

  listTitle: {
    fontSize: 14,
    fontWeight: "900",
    color: COLORS.primary,
  },

  driverCount: {
    minWidth: 20,
    height: 20,
    marginLeft: 6,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    backgroundColor: COLORS.secondary,
  },

  driverCountText: {
    fontSize: 8,
    fontWeight: "900",
    color: COLORS.white,
  },

  loading: {
    paddingVertical: 18,
    alignItems: "center",
  },

  emptyCard: {
    padding: 12,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
    alignItems: "center",
  },

  emptyTitle: {
    fontSize: 11,
    fontWeight: "800",
    color: COLORS.primary,
  },

  emptyText: {
    marginTop: 2,
    fontSize: 8,
    lineHeight: 12,
    color: COLORS.muted,
    textAlign: "center",
  },

  driverList: {
    gap: 5,
  },

  driverCard: {
    minHeight: 57,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.white,
  },

  driverCardPressed: {
    opacity: 0.7,
  },

  driverAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    backgroundColor: COLORS.light,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginRight: 7,
  },

  driverAvatarImage: {
    width: "100%",
    height: "100%",
  },

  driverInfo: {
    flex: 1,
    minWidth: 0,
    paddingRight: 5,
  },

  driverNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },

  driverName: {
    flexShrink: 1,
    fontSize: 11,
    fontWeight: "900",
    color: COLORS.black,
  },

  driverFullName: {
    marginTop: 1,
    fontSize: 7,
    color: COLORS.muted,
  },

  driverSub: {
    marginTop: 1,
    fontSize: 8,
    color: COLORS.secondary,
  },

  driverPhone: {
    marginTop: 1,
    fontSize: 7,
    color: COLORS.muted,
  },

  vehicleMiniBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: COLORS.light,
  },

  driverVehicle: {
    fontSize: 6,
    fontWeight: "800",
    color: COLORS.secondary,
  },

  /*
   * STATUS
   */

  statusBadge: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 999,
  },

  activeBadge: {
    backgroundColor: COLORS.successBackground,
  },

  inactiveBadge: {
    backgroundColor: COLORS.errorBackground,
  },

  statusText: {
    fontSize: 7,
    fontWeight: "800",
  },

  activeText: {
    color: COLORS.success,
  },

  inactiveText: {
    color: COLORS.error,
  },

  workingMiniBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: COLORS.successBackground,
  },

  workingMiniText: {
    fontSize: 6,
    fontWeight: "800",
    color: COLORS.success,
  },
});
