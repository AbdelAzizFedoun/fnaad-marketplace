import React, { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View, type DimensionValue } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import Image from "./MediaImage";
import { RADIUS, shadow } from "./shadow";
import { resolveMediaUrl } from "../services/api";
import type { LanguageCode } from "../i18n/translations";
import type { useTheme } from "../context/ThemeContext";
import { formatPrice, type Product } from "./homeTypes";

type ArtworkCardProps = {
  item: Product;
  cardWidth: DimensionValue;
  isFavorited: boolean;
  isSmallPhone: boolean;
  colors: ReturnType<typeof useTheme>["colors"];
  fonts: ReturnType<typeof useTheme>["fonts"];
  mode: "light" | "dark";
  language: LanguageCode;
  t: (key: string, params?: Record<string, string>) => string;
  onPress: (productId: number) => void;
  onToggleFavorite: (productId: number) => void;
  onShare: (product: Product) => void;
};

/**
 * Memoized gallery card for the Home feed so hovering or updating sibling state
 * does not re-render unaffected cards.
 */
function ArtworkCardComponent({
  item,
  cardWidth,
  isFavorited,
  isSmallPhone,
  colors,
  fonts,
  mode,
  language,
  t,
  onPress,
  onToggleFavorite,
  onShare,
}: ArtworkCardProps) {
  const [hovered, setHovered] = useState(false);
  const styles = useMemo(
    () => createStyles(colors, fonts, cardWidth, isSmallPhone),
    [colors, fonts, cardWidth, isSmallPhone]
  );

  const primaryImage = item.images?.find((img) => img.is_primary) || item.images?.[0];
  const imageUrl = resolveMediaUrl(primaryImage?.thumbnail || primaryImage?.image);

  return (
    <Pressable
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      style={({ pressed }) => [styles.card, (pressed || hovered) && styles.cardInteractive]}
      onPress={() => onPress(item.id)}
      accessibilityRole="button"
      accessibilityLabel={item.title}
    >
      <View style={styles.cardImageWrap}>
        {imageUrl ? (
          <Image source={{ uri: imageUrl }} style={styles.cardImage} resizeMode="cover" />
        ) : (
          <View style={styles.cardImageFallback}>
            <Ionicons name="image-outline" size={32} color={colors.textMuted} />
          </View>
        )}
        {item.is_sold && (
          <View pointerEvents="none" style={styles.soldOverlay}>
            <BlurView intensity={30} tint={mode === "dark" ? "dark" : "light"} style={StyleSheet.absoluteFill} />
            <View style={styles.soldBadge}>
              <Text style={styles.soldBadgeText}>{t("sold")}</Text>
            </View>
          </View>
        )}
        {(item.verification_level === "verified" || (item.originality_evidence_count || 0) > 0) && (
          <View style={styles.originalBadge}>
            <Ionicons name="shield-checkmark" size={11} color="#FFFFFF" />
            <Text style={styles.originalBadgeText}>
              {item.verification_level === "verified" ? t("fnaadVerifiedShort") : t("evidenceAvailableShort")}
            </Text>
          </View>
        )}
        <Pressable
          style={styles.heartButton}
          onPress={(e) => {
            e.stopPropagation();
            onToggleFavorite(item.id);
          }}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`${t("like")}: ${item.title}`}
        >
          <Ionicons name={isFavorited ? "heart" : "heart-outline"} size={20} color={isFavorited ? "#E05252" : "#FFFFFF"} />
        </Pressable>
      </View>

      <View style={styles.cardBody}>
        <View style={styles.cardHeader}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.cardArtist} numberOfLines={1}>{item.artist_name}</Text>
            <Text style={styles.cardCategory}>{item.category_display}</Text>
          </View>
          {item.artist_is_verified && <Ionicons name="checkmark-circle" size={14} color="#5FA779" style={{ marginLeft: 4 }} />}
        </View>

        <Text style={styles.cardTitle} numberOfLines={2}>{item.title}</Text>

        {item.average_rating != null && (
          <View style={styles.ratingRow}>
            <Ionicons name="star" size={12} color="#F5A623" />
            <Text style={styles.ratingText}>{Number(item.average_rating).toFixed(1)}</Text>
            {item.review_count > 0 && <Text style={styles.ratingCount}>({item.review_count})</Text>}
          </View>
        )}

        <View style={styles.cardFooter}>
          <Text style={styles.cardPrice}>
            {item.price_xaf != null ? `${formatPrice(item.price_xaf, language)} XAF` : t("priceOnRequest")}
          </Text>
          {item.artist_region_display && (
            <View style={styles.regionTag}>
              <Ionicons name="location-outline" size={11} color={colors.textMuted} />
              <Text style={styles.regionTagText} numberOfLines={1}>{item.artist_region_display}</Text>
            </View>
          )}
        </View>

        <View style={styles.cardSocialActions}>
          <Pressable
            style={styles.cardSocialAction}
            onPress={(e) => {
              e.stopPropagation();
              onToggleFavorite(item.id);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${t("like")}: ${item.title}`}
          >
            <Ionicons name={isFavorited ? "heart" : "heart-outline"} size={14} color={isFavorited ? "#E05252" : colors.textMuted} />
            <Text style={styles.cardSocialText}>{item.like_count || 0}</Text>
          </Pressable>
          <Pressable
            style={styles.cardSocialAction}
            onPress={(e) => {
              e.stopPropagation();
              onPress(item.id);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${t("comment")}: ${item.title}`}
          >
            <Ionicons name="chatbubble-outline" size={14} color={colors.textMuted} />
            <Text style={styles.cardSocialText}>{t("comment")}{item.comment_count ? ` ${item.comment_count}` : ""}</Text>
          </Pressable>
          <Pressable
            style={styles.cardSocialAction}
            onPress={(e) => {
              e.stopPropagation();
              onShare(item);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${t("share")}: ${item.title}`}
          >
            <Ionicons name="share-social-outline" size={14} color={colors.textMuted} />
            <Text style={styles.cardSocialText}>{t("share")}</Text>
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
}

export const ArtworkCard = React.memo(ArtworkCardComponent);

function createStyles(
  colors: ReturnType<typeof useTheme>["colors"],
  fonts: ReturnType<typeof useTheme>["fonts"],
  cardWidth: DimensionValue,
  isSmallPhone: boolean
) {
  return StyleSheet.create({
    card: {
      width: cardWidth,
      backgroundColor: colors.surface,
      borderRadius: RADIUS.lg,
      overflow: "hidden",
      marginBottom: 14,
      borderWidth: 1,
      borderColor: colors.border,
      ...shadow(2),
    },
    cardInteractive: { borderColor: colors.accent, elevation: 4 },
    cardImageWrap: { position: "relative", backgroundColor: colors.background },
    cardImage: { width: "100%", aspectRatio: 1, backgroundColor: colors.background },
    cardImageFallback: {
      width: "100%",
      aspectRatio: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.background,
    },
    soldOverlay: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      justifyContent: "center",
      alignItems: "center",
    },
    soldBadge: {
      backgroundColor: "#B0524F",
      paddingHorizontal: 18,
      paddingVertical: 8,
      borderRadius: RADIUS.sm,
      transform: [{ rotate: "-6deg" }],
    },
    soldBadgeText: {
      color: "#FFFFFF",
      fontSize: 13,
      fontWeight: "800",
      letterSpacing: 1.5,
      textTransform: "uppercase",
    },
    heartButton: {
      position: "absolute",
      top: 10,
      right: 10,
      backgroundColor: "rgba(0,0,0,0.5)",
      borderRadius: 20,
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: "rgba(255,255,255,0.15)",
    },
    originalBadge: {
      position: "absolute",
      left: 9,
      top: 9,
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      backgroundColor: "rgba(42,105,78,0.92)",
      borderRadius: 999,
      paddingVertical: 5,
      paddingHorizontal: 8,
    },
    originalBadgeText: { color: "#FFFFFF", fontSize: 9, fontWeight: "800" },
    cardBody: { padding: 12 },
    cardHeader: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
    cardArtist: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
    cardCategory: {
      color: colors.accent,
      fontSize: 10,
      marginTop: 1,
      textTransform: "uppercase",
      fontWeight: "700",
      letterSpacing: 0.4,
    },
    cardTitle: {
      color: colors.text,
      fontFamily: fonts.display,
      fontSize: 15,
      fontWeight: "700",
      lineHeight: 19,
      marginTop: 2,
    },
    ratingRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6 },
    ratingText: { color: colors.text, fontSize: 12, fontWeight: "700" },
    ratingCount: { color: colors.textMuted, fontSize: 11 },
    cardFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 10 },
    cardPrice: { color: colors.accent, fontSize: 14, fontWeight: "800", letterSpacing: 0.2 },
    regionTag: { flexDirection: "row", alignItems: "center", gap: 3, maxWidth: 100 },
    regionTagText: { color: colors.textMuted, fontSize: 10 },
    cardSocialActions: {
      flexDirection: "row",
      borderTopWidth: 1,
      borderBottomWidth: 1,
      borderColor: colors.border,
      paddingVertical: 8,
      marginTop: 10,
    },
    cardSocialAction: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 3,
      paddingVertical: 3,
    },
    cardSocialText: { color: colors.textMuted, fontSize: isSmallPhone ? 9.5 : 10, fontWeight: "600" },
  });
}
