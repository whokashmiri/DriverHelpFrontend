import { X } from "lucide-react-native";
import { Image, Modal, Pressable, StyleSheet, View } from "react-native";

export function ImagePreviewModal({
  uri,
  onClose,
}: {
  uri: string;
  onClose: () => void;
}) {
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

        {/* Lets taps through, so tapping anywhere closes the preview. */}
        <View style={styles.imageBox} pointerEvents="none">
          <Image source={{ uri }} style={styles.image} resizeMode="contain" />
        </View>

        <Pressable onPress={onClose} style={styles.close} hitSlop={8}>
          <X size={24} color="#FFFFFF" />
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
    backgroundColor: "rgba(0,0,0,0.94)",
  },

  imageBox: {
    width: "100%",
    height: "82%",
  },

  image: {
    width: "100%",
    height: "100%",
  },

  close: {
    position: "absolute",
    top: 48,
    right: 18,
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.18)",
  },
});
