import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import Image from "./MediaImage";
import type { useTheme } from "../context/ThemeContext";
import type { useResponsiveLayout } from "../hooks/useResponsiveLayout";

const STORY_BACKGROUNDS = ["#17121B", "#6930C3", "#D94362", "#E49B28", "#176B87", "#29724F"];
const STORY_EMOJIS = ["❤️", "😍", "🎨", "✨", "👏", "😊"];

type StoryMedia = Pick<ImagePicker.ImagePickerAsset, "uri" | "fileName" | "mimeType" | "file"> & {
  type: "image" | "video" | "text";
};

type StoryComposerModalProps = {
  visible: boolean;
  colors: ReturnType<typeof useTheme>["colors"];
  layout: ReturnType<typeof useResponsiveLayout>;
  t: (key: string, params?: Record<string, string>) => string;
  onClose: () => void;
  onPublish: (
    media: StoryMedia,
    caption: string,
    backgroundColor: string,
    onUploadProgress: (progress: number) => void
  ) => Promise<void>;
};

export function StoryComposerModal({
  visible,
  colors,
  layout,
  t,
  onClose,
  onPublish,
}: StoryComposerModalProps) {
  const styles = useMemo(() => createStyles(colors, layout), [colors, layout]);
  const [media, setMedia] = useState<StoryMedia | null>(null);
  const [caption, setCaption] = useState("");
  const [backgroundColor, setBackgroundColor] = useState(STORY_BACKGROUNDS[0]);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");

  const reset = () => {
    setMedia(null);
    setCaption("");
    setBackgroundColor(STORY_BACKGROUNDS[0]);
    setError("");
    setProgress(0);
  };

  const close = () => {
    if (saving) return;
    reset();
    onClose();
  };

  const chooseMedia = async (type: "image" | "video") => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        t(type === "image" ? "photoPermissionNeeded" : "mediaPermissionNeeded"),
        t(type === "image" ? "photoPermissionStudioHint" : "mediaPermissionStudioVideoHint")
      );
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: type === "image" ? ["images"] : ["videos"],
      ...(type === "image" ? { allowsEditing: true } : { videoMaxDuration: 180 }),
      quality: 0.8,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (type === "video" && asset.duration != null && asset.duration > 180_000) {
      Alert.alert(t("videoTooLong"), t("videoTooLongHint"));
      return;
    }
    setMedia({ ...asset, type });
    setError("");
  };

  const publish = async () => {
    const storyMedia = media || { uri: "", type: "text" as const };
    if (storyMedia.type === "text" && !caption.trim()) {
      setError(t("storyTextRequired"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onPublish(storyMedia, caption.trim(), backgroundColor, setProgress);
      reset();
      onClose();
    } catch (publishError: any) {
      setError(
        publishError?.response?.data?.video?.[0]
          || publishError?.response?.data?.detail
          || publishError?.response?.data?.caption?.[0]
          || t("storyPublishFailed")
      );
    } finally {
      setSaving(false);
    }
  };

  const startTextStory = () => {
    setMedia({ uri: "", type: "text" });
    setError("");
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={styles.modal}>
          <View style={styles.header}>
            <Text style={styles.title}>{t("addStoryTitle")}</Text>
            <Pressable onPress={close} disabled={saving} hitSlop={10} accessibilityRole="button">
              <Ionicons name="close" size={24} color={colors.text} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <View style={styles.mediaActions}>
              <Pressable style={styles.mediaButton} onPress={() => void chooseMedia("image")} disabled={saving}>
                <Ionicons name="image-outline" size={20} color={colors.accent} />
                <Text style={styles.mediaButtonText}>{t("addStoryPhoto")}</Text>
              </Pressable>
              <Pressable style={styles.mediaButton} onPress={() => void chooseMedia("video")} disabled={saving}>
                <Ionicons name="videocam-outline" size={20} color={colors.accent} />
                <Text style={styles.mediaButtonText}>{t("addStoryVideo")}</Text>
              </Pressable>
              <Pressable style={styles.mediaButton} onPress={startTextStory} disabled={saving}>
                <Ionicons name="text-outline" size={20} color={colors.accent} />
                <Text style={styles.mediaButtonText}>{t("addStoryText")}</Text>
              </Pressable>
            </View>

            {media ? (
              <View style={[styles.preview, { backgroundColor }]}>
                {media.type === "image" ? (
                  <Image source={{ uri: media.uri }} style={styles.previewImage} resizeMode="cover" />
                ) : (
                  <Ionicons
                    name={media.type === "video" ? "videocam" : "chatbubble-ellipses"}
                    size={28}
                    color="#FFFFFF"
                  />
                )}
                <Text style={styles.previewText}>
                  {media.type === "text" ? t("addStoryText") : media.fileName || t(media.type === "video" ? "addStoryVideo" : "addStoryPhoto")}
                </Text>
              </View>
            ) : null}

            <View style={[styles.textPreview, { backgroundColor }]}>
              <Text style={styles.textPreviewCaption} numberOfLines={5}>
                {caption.trim() || t("addStoryText")}
              </Text>
            </View>

            <TextInput
              style={styles.captionInput}
              value={caption}
              onChangeText={setCaption}
              placeholder={t("captionOptional")}
              placeholderTextColor={colors.textMuted}
              maxLength={500}
              multiline
              editable={!saving}
            />
            <View style={styles.emojiRow}>
              {STORY_EMOJIS.map((emoji) => (
                <Pressable
                  key={emoji}
                  style={styles.emojiButton}
                  onPress={() => setCaption((current) => `${current}${emoji}`)}
                  disabled={saving}
                  accessibilityRole="button"
                  accessibilityLabel={t("storyInsertEmoji", { emoji })}
                >
                  <Text style={styles.emoji}>{emoji}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.sectionLabel}>{t("storyBackgroundColor")}</Text>
            <View style={styles.colorRow}>
              {STORY_BACKGROUNDS.map((color) => (
                <Pressable
                  key={color}
                  style={[styles.colorSwatch, { backgroundColor: color }, backgroundColor === color && styles.colorSelected]}
                  onPress={() => setBackgroundColor(color)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: backgroundColor === color }}
                />
              ))}
            </View>
            {error ? <Text style={styles.error}>{error}</Text> : null}
            {saving ? <Text style={styles.progress}>{progress > 0 ? `${progress}%` : t("addingStudioMedia")}</Text> : null}
          </ScrollView>

          <Pressable style={[styles.publishButton, saving && styles.disabled]} onPress={() => void publish()} disabled={saving}>
            {saving ? <ActivityIndicator size="small" color={colors.accentText} /> : null}
            <Text style={styles.publishText}>{t("storyPublish")}</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function createStyles(
  colors: ReturnType<typeof useTheme>["colors"],
  layout: ReturnType<typeof useResponsiveLayout>
) {
  return StyleSheet.create({
    backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.55)" },
    modal: {
      maxHeight: "92%",
      backgroundColor: colors.background,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      paddingBottom: layout.isPhone ? 22 : 14,
    },
    header: {
      minHeight: 58,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      borderBottomWidth: 1,
      borderColor: colors.border,
    },
    title: { color: colors.text, fontSize: 17, fontWeight: "800" },
    content: { padding: 18, gap: 14 },
    mediaActions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    mediaButton: {
      flexGrow: 1,
      flexBasis: "30%",
      minHeight: 52,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      backgroundColor: colors.surface,
      paddingHorizontal: 8,
    },
    mediaButtonText: { color: colors.text, fontSize: 11, fontWeight: "700" },
    preview: {
      minHeight: 60,
      borderRadius: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 16,
    },
    previewImage: { width: 48, height: 48, borderRadius: 8 },
    previewText: { flex: 1, color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
    textPreview: { minHeight: 108, borderRadius: 14, alignItems: "center", justifyContent: "center", padding: 18 },
    textPreviewCaption: { color: "#FFFFFF", fontSize: 18, fontWeight: "700", textAlign: "center" },
    captionInput: {
      minHeight: 74,
      maxHeight: 130,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 12,
      color: colors.text,
      backgroundColor: colors.surface,
      textAlignVertical: "top",
    },
    emojiRow: { flexDirection: "row", justifyContent: "space-between" },
    emojiButton: { width: 40, height: 38, alignItems: "center", justifyContent: "center" },
    emoji: { fontSize: 22 },
    sectionLabel: { color: colors.textMuted, fontSize: 12, fontWeight: "700" },
    colorRow: { flexDirection: "row", gap: 12 },
    colorSwatch: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: "transparent" },
    colorSelected: { borderColor: colors.text },
    error: { color: "#D64545", fontSize: 12 },
    progress: { color: colors.textMuted, fontSize: 12, textAlign: "center" },
    publishButton: {
      minHeight: 48,
      marginHorizontal: 18,
      borderRadius: 24,
      backgroundColor: colors.accent,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
    },
    publishText: { color: colors.accentText, fontSize: 14, fontWeight: "800" },
    disabled: { opacity: 0.65 },
  });
}
