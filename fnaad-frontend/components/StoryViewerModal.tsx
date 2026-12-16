import React, { useEffect, useMemo } from "react";
import {
  ActivityIndicator,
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
import { useVideoPlayer, VideoView } from "expo-video";
import Image from "./MediaImage";
import { resolveMediaUrl } from "../services/api";
import type { useTheme } from "../context/ThemeContext";
import type { useResponsiveLayout } from "../hooks/useResponsiveLayout";
import type { ArtistStory, ArtistStoryComment, ArtistStoryGroup } from "./homeTypes";

function StoryVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (videoPlayer) => {
    videoPlayer.loop = true;
    videoPlayer.muted = true;
    videoPlayer.volume = 0;
    videoPlayer.play();
  });
  return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />;
}

function formatStoryAge(value: string, t: (key: string, params?: Record<string, string>) => string) {
  const elapsed = Math.max(0, Date.now() - new Date(value).getTime());
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 1) return t("storyJustNow");
  if (minutes < 60) return t("storyMinutesAgo", { count: String(minutes) });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("storyHoursAgo", { count: String(hours) });
  const days = Math.floor(hours / 24);
  if (days < 7) return t("storyDaysAgo", { count: String(days) });
  return new Date(value).toLocaleDateString();
}

type StoryViewerModalProps = {
  visible: boolean;
  activeStory: ArtistStory | undefined;
  activeStoryGroup: ArtistStoryGroup | undefined;
  activeStoryIndex: number;
  storyComments: ArtistStoryComment[];
  storyCommentsVisible: boolean;
  storyCommentsLoading: boolean;
  storyCommentText: string;
  storyCommentSending: boolean;
  storyLikeSaving: boolean;
  storyActionError: string;
  colors: ReturnType<typeof useTheme>["colors"];
  layout: ReturnType<typeof useResponsiveLayout>;
  t: (key: string, params?: Record<string, string>) => string;
  onClose: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onToggleLike: () => void;
  onToggleComments: () => void;
  onChangeCommentText: (text: string) => void;
  onSubmitComment: () => void;
  onShare: () => void;
  onReshare: () => void;
  onReport: () => void;
  onDelete: () => void;
  isStoryOwner: boolean;
  canReshare: boolean;
  onVisitArtist: (artistId: number) => void;
};

/**
 * Full-screen modal for browsing 24-hour Studio Stories with keyboard-safe
 * commenting and cross-artist prev/next navigation.
 */
export function StoryViewerModal({
  visible,
  activeStory,
  activeStoryGroup,
  activeStoryIndex,
  storyComments,
  storyCommentsVisible,
  storyCommentsLoading,
  storyCommentText,
  storyCommentSending,
  storyLikeSaving,
  storyActionError,
  colors,
  layout,
  t,
  onClose,
  onPrevious,
  onNext,
  onToggleLike,
  onToggleComments,
  onChangeCommentText,
  onSubmitComment,
  onShare,
  onReshare,
  onReport,
  onDelete,
  isStoryOwner,
  canReshare,
  onVisitArtist,
}: StoryViewerModalProps) {
  const styles = useMemo(() => createStyles(colors, layout), [colors, layout]);

  // Auto-advance photo and text stories after 6 seconds unless the viewer is
  // reading or writing comments.
  useEffect(() => {
    if (!visible || !activeStory || activeStory.media_type === "video" || storyCommentsVisible || storyCommentText.trim()) {
      return;
    }
    const timer = setTimeout(onNext, 6000);
    return () => clearTimeout(timer);
  }, [visible, activeStory?.id, activeStory?.media_type, storyCommentsVisible, storyCommentText, onNext]);

  return (
    <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {activeStory && activeStoryGroup ? (
          <View style={styles.viewer}>
            {activeStory.media_type === "text" ? (
              <View style={[styles.textStatus, { backgroundColor: activeStory.background_color }]}>
                <Ionicons name="chatbubble-ellipses-outline" size={30} color={colors.accent} />
                <Text style={styles.textStatusBody}>{activeStory.caption}</Text>
              </View>
            ) : activeStory.media_type === "video" && activeStory.video ? (
              <StoryVideo key={activeStory.id} uri={resolveMediaUrl(activeStory.video)!} />
            ) : activeStory.image ? (
              <Image source={{ uri: resolveMediaUrl(activeStory.image)! }} style={styles.media} resizeMode="contain" />
            ) : (
              <View style={styles.mediaFallback}>
                <Ionicons name="images-outline" size={40} color="#FFFFFF" />
              </View>
            )}

            <Pressable
              style={styles.previousArea}
              onPress={onPrevious}
              accessibilityRole="button"
              accessibilityLabel={t("previousStory")}
            />
            <Pressable
              style={styles.nextArea}
              onPress={onNext}
              accessibilityRole="button"
              accessibilityLabel={t("nextStory")}
            />

            <View style={styles.topOverlay} pointerEvents="box-none">
              <View style={styles.progressRow}>
                {activeStoryGroup.media.map((story, index) => (
                  <View key={story.id} style={styles.progressTrack}>
                    <View style={[styles.progressFill, index <= activeStoryIndex && styles.progressComplete]} />
                  </View>
                ))}
              </View>
              <View style={styles.artistHeader}>
                {activeStoryGroup.authorAvatar ? (
                  <Image source={{ uri: resolveMediaUrl(activeStoryGroup.authorAvatar)! }} style={styles.headerAvatar} />
                ) : (
                  <View style={styles.headerAvatarFallback}>
                    <Text style={styles.headerInitial}>{activeStoryGroup.authorName.slice(0, 1).toUpperCase()}</Text>
                  </View>
                )}
                <Text style={styles.artistName} numberOfLines={1}>{activeStoryGroup.authorName}</Text>
                <Text style={styles.publishedAt}>{formatStoryAge(activeStory.created_at, t)}</Text>
                <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel={t("closeStory")}>
                  <Ionicons name="close" size={28} color="#FFFFFF" />
                </Pressable>
              </View>
            </View>

            <View style={styles.bottomOverlay} pointerEvents="box-none">
              {activeStory.caption ? <Text style={styles.caption}>{activeStory.caption}</Text> : null}
              {activeStory.reshared_from ? (
                <Text style={styles.attribution}>
                  {t("storySharedFrom", { author: activeStory.reshared_from.author_name })}
                </Text>
              ) : null}
              <View style={styles.actions}>
                <Pressable
                  style={styles.actionButton}
                  onPress={onToggleLike}
                  disabled={storyLikeSaving}
                  accessibilityRole="button"
                  accessibilityLabel={`${t("likeStory")} ${activeStory.like_count}`}
                >
                  <Ionicons name={activeStory.liked_by_me ? "heart" : "heart-outline"} size={21} color={activeStory.liked_by_me ? "#FF6B78" : "#FFFFFF"} />
                  <Text style={styles.actionText}>{activeStory.like_count}</Text>
                </Pressable>
                <Pressable
                  style={styles.actionButton}
                  onPress={onToggleComments}
                  accessibilityRole="button"
                  accessibilityLabel={`${t("commentOnStory")} ${activeStory.comments_count}`}
                >
                  <Ionicons name="chatbubble-outline" size={20} color="#FFFFFF" />
                  <Text style={styles.actionText}>{activeStory.comments_count}</Text>
                </Pressable>
                <Pressable
                  style={styles.actionButton}
                  onPress={onShare}
                  accessibilityRole="button"
                  accessibilityLabel={t("shareStory")}
                >
                  <Ionicons name="share-social-outline" size={20} color="#FFFFFF" />
                </Pressable>
                {canReshare ? (
                  <Pressable
                    style={styles.actionButton}
                    onPress={onReshare}
                    accessibilityRole="button"
                    accessibilityLabel={t("addToMyStory")}
                  >
                    <Ionicons name="repeat-outline" size={21} color="#FFFFFF" />
                  </Pressable>
                ) : null}
                {!isStoryOwner ? (
                  <Pressable
                    style={styles.actionButton}
                    onPress={onReport}
                    accessibilityRole="button"
                    accessibilityLabel={t("storyReport")}
                  >
                    <Ionicons name="flag-outline" size={19} color="#FFFFFF" />
                  </Pressable>
                ) : (
                  <Pressable
                    style={styles.actionButton}
                    onPress={onDelete}
                    accessibilityRole="button"
                    accessibilityLabel={t("storyDelete")}
                  >
                    <Ionicons name="trash-outline" size={19} color="#FFFFFF" />
                  </Pressable>
                )}
              </View>

              {storyActionError ? <Text style={styles.actionError}>{storyActionError}</Text> : null}

              {activeStory.artist_id ? (
                <Pressable
                  style={styles.shopButton}
                  onPress={() => onVisitArtist(activeStory.artist_id!)}
                  accessibilityRole="button"
                >
                  <Text style={styles.shopText}>{t("shopThisArtist")}</Text>
                  <Ionicons name="arrow-forward" size={16} color={colors.accentText} />
                </Pressable>
              ) : null}

              {storyCommentsVisible ? (
                <View style={styles.commentsPanel}>
                  {storyCommentsLoading ? (
                    <ActivityIndicator size="small" color={colors.accent} />
                  ) : storyComments.length ? (
                    <ScrollView style={styles.commentsList} nestedScrollEnabled>
                      {storyComments.map((comment) => (
                        <View key={comment.id} style={styles.comment}>
                          <Text style={styles.commentAuthor}>{comment.username}</Text>
                          <Text style={styles.commentBody}>{comment.text}</Text>
                          <Text style={styles.commentAge}>{formatStoryAge(comment.created_at, t)}</Text>
                        </View>
                      ))}
                    </ScrollView>
                  ) : (
                    <Text style={styles.commentsEmpty}>{t("storyCommentsEmpty")}</Text>
                  )}
                  <View style={styles.commentComposer}>
                    <TextInput
                      style={styles.commentInput}
                      value={storyCommentText}
                      onChangeText={onChangeCommentText}
                      placeholder={t("storyCommentPlaceholder")}
                      placeholderTextColor="rgba(255,255,255,0.65)"
                      maxLength={500}
                      editable={!storyCommentSending}
                      returnKeyType="send"
                      onSubmitEditing={onSubmitComment}
                    />
                    <Pressable
                      onPress={onSubmitComment}
                      disabled={!storyCommentText.trim() || storyCommentSending}
                      accessibilityRole="button"
                      accessibilityLabel={t("sendStoryComment")}
                    >
                      {storyCommentSending
                        ? <ActivityIndicator size="small" color="#FFFFFF" />
                        : <Ionicons name="send" size={19} color={storyCommentText.trim() ? "#FFFFFF" : "rgba(255,255,255,0.45)"} />}
                    </Pressable>
                  </View>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  );
}

function createStyles(
  colors: ReturnType<typeof useTheme>["colors"],
  layout: ReturnType<typeof useResponsiveLayout>
) {
  return StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center", alignItems: "center", padding: 14 },
    viewer: {
      width: "100%",
      height: layout.isSmallPhone ? "86%" : "90%",
      maxWidth: 480,
      maxHeight: 850,
      borderRadius: layout.isPhone ? 14 : 20,
      overflow: "hidden",
      backgroundColor: "#111111",
      position: "relative",
    },
    media: { ...StyleSheet.absoluteFill, width: "100%", height: "100%" },
    mediaFallback: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
    textStatus: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", padding: 30 },
    textStatusBody: { color: "#FFFFFF", fontSize: 22, lineHeight: 30, fontWeight: "700", textAlign: "center", marginTop: 16 },
    previousArea: { position: "absolute", top: 60, bottom: 110, left: 0, width: "35%", zIndex: 1 },
    nextArea: { position: "absolute", top: 60, bottom: 110, right: 0, width: "65%", zIndex: 1 },
    topOverlay: { position: "absolute", top: 0, left: 0, right: 0, paddingTop: 12, paddingHorizontal: 12, backgroundColor: "rgba(0,0,0,0.35)", zIndex: 2 },
    progressRow: { flexDirection: "row", gap: 4, marginBottom: 12 },
    progressTrack: { flex: 1, height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.42)", overflow: "hidden" },
    progressFill: { width: 0, height: "100%", backgroundColor: "#FFFFFF" },
    progressComplete: { width: "100%" },
    artistHeader: { flexDirection: "row", alignItems: "center", gap: 9, paddingBottom: 10 },
    headerAvatar: { width: 34, height: 34, borderRadius: 17 },
    headerAvatarFallback: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent },
    headerInitial: { color: colors.accentText, fontWeight: "800" },
    artistName: { color: "#FFFFFF", fontSize: 14, fontWeight: "800", maxWidth: "48%" },
    publishedAt: { flex: 1, color: "rgba(255,255,255,0.78)", fontSize: 11 },
    bottomOverlay: { position: "absolute", left: 0, right: 0, bottom: 0, padding: 16, paddingTop: 36, gap: 10, backgroundColor: "rgba(0,0,0,0.62)", zIndex: 2 },
    caption: { color: "#FFFFFF", fontSize: 14, lineHeight: 20 },
    actions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16 },
    actionButton: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36 },
    actionText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
    actionError: { color: "#FFD4D4", fontSize: 12 },
    attribution: { color: "rgba(255,255,255,0.82)", fontSize: 11, fontStyle: "italic" },
    shopButton: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, alignSelf: "stretch", minHeight: 46, borderRadius: 24, backgroundColor: colors.accent },
    shopText: { color: colors.accentText, fontSize: 13, fontWeight: "800" },
    commentsPanel: { padding: 10, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.55)", gap: 8 },
    commentsList: { maxHeight: 130 },
    comment: { paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(255,255,255,0.2)" },
    commentAuthor: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
    commentBody: { color: "#FFFFFF", fontSize: 12, marginTop: 2 },
    commentAge: { color: "rgba(255,255,255,0.65)", fontSize: 10, marginTop: 2 },
    commentsEmpty: { color: "rgba(255,255,255,0.8)", fontSize: 12, paddingVertical: 4 },
    commentComposer: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, borderWidth: 1, borderColor: "rgba(255,255,255,0.35)", borderRadius: 22 },
    commentInput: { flex: 1, color: "#FFFFFF", fontSize: 13, paddingVertical: 8 },
  });
}
