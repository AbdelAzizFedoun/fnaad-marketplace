import { useEffect, useState, useCallback, useRef } from "react";
import { View, Text, StyleSheet, FlatList, ActivityIndicator, Pressable, ScrollView, TextInput, Modal, RefreshControl, Image as NativeImage, Share, LayoutChangeEvent } from "react-native";
import Image from "../../components/MediaImage";
import type { DimensionValue } from "react-native";
import { useLocalSearchParams, useRouter, useFocusEffect } from "expo-router";
import { api, createStoryComment, getStoryComments, recordStoryView, resolveMediaUrl, toggleFavorite, toggleStoryLike, getFavoriteIds, unwrapList } from "../../services/api";
import { useAuth } from "../../context/AuthContext";
import { useLanguage } from "../../context/LanguageContext";
import { useTheme } from "../../context/ThemeContext";
import { useNetwork } from "../../context/NetworkContext";
import { saveCatalogCache, getCatalogCache, saveFavoriteIdsCache, getFavoriteIdsCache } from "../../services/offlineCache";
import LanguageSwitcher from "../../components/LanguageSwitcher";
import { useResponsiveLayout } from "../../hooks/useResponsiveLayout";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import ShareSheet from "../../components/ShareSheet";
import { shadow, RADIUS } from "../../components/shadow";
import React from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useVideoPlayer, VideoView } from "expo-video";

type Product = {
  id: number;
  title: string;
  description: string | null;
  price_xaf: number;
  category_display: string;
  artist_id: number;
  artist_name: string;
  artist_avatar: string | null;
  artist_region: string | null;
  artist_region_display: string | null;
  artist_is_verified: boolean;
  created_at?: string;
  moods?: string[];
  verification_level?: string;
  originality_evidence_count?: number;
  average_rating: number | null;
  review_count: number;
  like_count?: number;
  comment_count?: number;
  is_sold?: boolean;
  public_url: string;
  images: { image: string; thumbnail?: string | null; is_primary: boolean }[];
};

type SpotlightProduct = Product & { delivered_review_count?: number; spotlight_expires_at?: string | null };
type ArtistStory = {
  id: number;
  artist_id: number;
  artist_name: string;
  artist_avatar: string | null;
  image: string | null;
  video: string | null;
  media_type: "image" | "video" | "text";
  caption: string;
  created_at: string;
  like_count: number;
  comments_count: number;
  liked_by_me: boolean;
};
type ArtistStoryComment = {
  id: number;
  username: string;
  text: string;
  created_at: string;
};

function CreativeWallpaper({ colors }: { colors: { accent: string; text: string } }) {
  const tools = [
    ["brush-outline", "6%", "7%", -18], ["color-palette-outline", "31%", "12%", 14], ["pencil-outline", "62%", "7%", 22], ["contrast-outline", "88%", "16%", -12],
    ["easel-outline", "14%", "28%", 15], ["color-fill-outline", "46%", "25%", -20], ["sparkles-outline", "78%", "31%", -10], ["shapes-outline", "95%", "38%", 18],
    ["camera-outline", "4%", "48%", -8], ["image-outline", "29%", "44%", 12], ["create-outline", "66%", "49%", -16], ["cube-outline", "84%", "56%", 10],
    ["brush-outline", "19%", "68%", 16], ["color-palette-outline", "51%", "64%", -14], ["pencil-outline", "92%", "73%", 20], ["sparkles-outline", "5%", "88%", -8],
    ["shapes-outline", "37%", "84%", 12], ["camera-outline", "73%", "91%", -18], ["image-outline", "96%", "94%", 8], ["easel-outline", "58%", "99%", -12],
  ] as const;

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {tools.map(([name, left, top, rotation]) => (
        <Ionicons
          key={`${name}-${left}-${top}`}
          name={name as any}
          size={28}
          color={colors.accent}
          style={{ position: "absolute", left, top, opacity: 0.065, transform: [{ rotate: `${rotation}deg` }] }}
        />
      ))}
      <View style={{ position: "absolute", left: "46%", top: "16%", width: 5, height: 5, borderRadius: 3, backgroundColor: colors.text, opacity: 0.08 }} />
      <View style={{ position: "absolute", left: "54%", top: "66%", width: 4, height: 4, borderRadius: 2, backgroundColor: colors.accent, opacity: 0.1 }} />
    </View>
  );
}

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

const CATEGORIES = [
  { value: "", labelKey: "allCategories" },
  { value: "painting", labelKey: "categoryPainting" },
  { value: "drawing", labelKey: "categoryDrawing" },
  { value: "abstract", labelKey: "categoryAbstract" },
  { value: "sculpture", labelKey: "categorySculpture" },
  { value: "portrait", labelKey: "categoryPortrait" },
  { value: "home_design", labelKey: "categoryHomeDesign" },
  { value: "contemporary", labelKey: "categoryContemporary" },
  { value: "calligraphy", labelKey: "categoryCalligraphy" },
  { value: "artisan_crafts", labelKey: "categoryArtisanCrafts" },
  { value: "hall_of_fame", labelKey: "categoryHallOfFame" },
  { value: "traditional_wear", labelKey: "categoryTraditionalWear" },
  { value: "other", labelKey: "categoryOther" },
];

const REGIONS = [
  { value: "", labelKey: "allRegions" },
  { value: "adamaoua", label: "Adamaoua" },
  { value: "centre", label: "Centre" },
  { value: "est", label: "Est" },
  { value: "extreme_nord", label: "Far North" },
  { value: "littoral", label: "Littoral" },
  { value: "nord", label: "Nord" },
  { value: "nord_ouest", label: "Nord-Ouest" },
  { value: "ouest", label: "Ouest" },
  { value: "sud", label: "Sud" },
  { value: "sud_ouest", label: "Sud-Ouest" },
];

const SORT_OPTIONS = [
  { value: "newest", labelKey: "sort_newest" },
  { value: "price_low", labelKey: "sort_price_low" },
  { value: "price_high", labelKey: "sort_price_high" },
  { value: "rating", labelKey: "sort_rating" },
];

const formatPrice = (value: number) => value.toLocaleString("en-US");

function SkeletonCard({ cardWidth, colors }: { cardWidth: DimensionValue; colors: any }) {
  return (
    <View style={{ width: cardWidth, backgroundColor: colors.surface, borderRadius: RADIUS.lg, overflow: "hidden", marginBottom: 14, borderWidth: 1, borderColor: colors.border }}>
      <View style={{ width: "100%", aspectRatio: 1, backgroundColor: colors.border }} />
      <View style={{ padding: 12, gap: 8 }}>
        <View style={{ height: 10, borderRadius: 5, width: "45%", backgroundColor: colors.border }} />
        <View style={{ height: 12, borderRadius: 6, width: "85%", backgroundColor: colors.border }} />
        <View style={{ height: 12, borderRadius: 6, width: "60%", backgroundColor: colors.border }} />
      </View>
    </View>
  );
}

export default function GalleryScreen() {
  const router = useRouter();
  const { isOnline, notifyOffline } = useNetwork();
  const { storyId: storyIdParam } = useLocalSearchParams<{ storyId?: string }>();
  const { loggedIn, initializing, user } = useAuth();
  const { t } = useLanguage();
  const { colors, fonts, mode } = useTheme();
  const layout = useResponsiveLayout();
  const styles = createStyles(colors, layout, fonts);
  const productColumns = layout.productColumns;
  const productsListRef = useRef<FlatList<Product>>(null);
  const sectionOffsets = useRef<Record<string, number>>({});
  const [activeHomeControl, setActiveHomeControl] = useState<string | null>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedSort, setSelectedSort] = useState("newest");
  const [selectedMood, setSelectedMood] = useState("");
  const [searchText, setSearchText] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [favoriteIds, setFavoriteIds] = useState<Set<number>>(new Set());
  const [shareProduct, setShareProduct] = useState<Product | null>(null);
  const [filterVisible, setFilterVisible] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [spotlight, setSpotlight] = useState<SpotlightProduct[]>([]);
  const [stories, setStories] = useState<ArtistStory[]>([]);
  const [activeStoryArtistId, setActiveStoryArtistId] = useState<number | null>(null);
  const [activeStoryIndex, setActiveStoryIndex] = useState(0);
  const [storyComments, setStoryComments] = useState<ArtistStoryComment[]>([]);
  const [storyCommentsVisible, setStoryCommentsVisible] = useState(false);
  const [storyCommentsLoading, setStoryCommentsLoading] = useState(false);
  const [storyCommentText, setStoryCommentText] = useState("");
  const [storyCommentSending, setStoryCommentSending] = useState(false);
  const [storyLikeSaving, setStoryLikeSaving] = useState(false);
  const [storyActionError, setStoryActionError] = useState("");
  const recordedStoryViews = useRef(new Set<number>());
  const [countdownNow, setCountdownNow] = useState(Date.now());

  const activeFilterCount = [selectedRegion, selectedCategory, selectedSort !== "newest"].filter(Boolean).length;
  const storiesByArtist = new Map<number, ArtistStory[]>();
  for (const story of stories) {
    const artistStories = storiesByArtist.get(story.artist_id) || [];
    artistStories.push(story);
    storiesByArtist.set(story.artist_id, artistStories);
  }
  const storyArtists = Array.from(storiesByArtist, ([artistId, media]) => ({
    artistId,
    artistName: media[0].artist_name,
    artistAvatar: media[0].artist_avatar,
    media: media.sort((first, second) => first.created_at.localeCompare(second.created_at)),
  }));
  const dayNumber = Math.floor(new Date(countdownNow).setHours(0, 0, 0, 0) / 86_400_000);
  const newestProducts = [...products].sort((first, second) => {
    const firstCreated = Date.parse(first.created_at || "") || 0;
    const secondCreated = Date.parse(second.created_at || "") || 0;
    return secondCreated - firstCreated;
  });
  const productsWithImages = newestProducts.filter((product) =>
    product.images?.some((image) => image.image)
  );
  const featuredArtists = Array.from(
    new Map(
      newestProducts
        .filter((product) => product.artist_id && product.artist_name)
        .map((product) => [product.artist_id, product])
    ).values()
  ).slice(0, 4);
  const supportedCategories = CATEGORIES.filter((category) => category.value);
  const activeSpotlights = spotlight.filter((item) => {
    if (!item.spotlight_expires_at) return true;
    const expiresAt = new Date(item.spotlight_expires_at).getTime();
    return !Number.isFinite(expiresAt) || expiresAt > countdownNow;
  });
  const discoveryPool: SpotlightProduct[] = activeSpotlights.length
    ? activeSpotlights
    : productsWithImages.length
      ? productsWithImages
      : newestProducts;
  const dailyDiscovery = discoveryPool.length
    ? discoveryPool[((dayNumber % discoveryPool.length) + discoveryPool.length) % discoveryPool.length]
    : null;
  const discoveryImage = dailyDiscovery?.images?.find((image) => image.is_primary)
    || dailyDiscovery?.images?.[0];
  const activeStoryGroup = storyArtists.find((artist) => artist.artistId === activeStoryArtistId);
  const activeStory = activeStoryGroup?.media[activeStoryIndex];

  const scrollToSection = (section: string) => {
    const offset = sectionOffsets.current[section];
    productsListRef.current?.scrollToOffset({
      offset: offset === undefined ? 0 : Math.max(0, offset - 8),
      animated: true,
    });
  };
  const recordSectionOffset = (section: string) => (event: LayoutChangeEvent) => {
    sectionOffsets.current[section] = event.nativeEvent.layout.y;
  };

  useEffect(() => {
    const cacheKey = "fnaad_spotlight_cache_v1";
    const loadSpotlight = async () => {
      try {
        const cached = await AsyncStorage.getItem(cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached) as { savedAt: number; items: SpotlightProduct[] };
          if (Date.now() - parsed.savedAt < 60_000) {
            setSpotlight(parsed.items);
          }
        }
        const res = await api.get("/catalog/spotlight/", { skipAuth: true } as any);
        const items = unwrapList<SpotlightProduct>(res.data);
        setSpotlight(items);
        await AsyncStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), items }));
        await Promise.all(items.slice(0, 6).flatMap((item) => (item.images || []).slice(0, 2).map((image) => image.image ? NativeImage.prefetch(resolveMediaUrl(image.image)!) : Promise.resolve(false))));
      } catch {
        setSpotlight((current) => current);
      }
    };
    void loadSpotlight();
  }, []);

  useFocusEffect(
    useCallback(() => {
      let isActive = true;
      // Stories are only available for the last 24 hours. Keep the initial
      // home-screen request small and fail fast so a slow stories endpoint
      // cannot hold the rest of the page for the global 45-second timeout.
      api.get("/catalog/stories/?page_size=10", { timeout: 15000 })
        .then((response) => {
          if (isActive) setStories(unwrapList<ArtistStory>(response.data));
        })
        .catch((error) => console.warn("Unable to load Studio Stories:", error.message));
      return () => {
        isActive = false;
      };
    }, [])
  );

  useEffect(() => {
    const storyId = Number(storyIdParam);
    if (!storyId || !stories.length) return;
    const story = stories.find((item) => item.id === storyId);
    if (story) {
      const artist = storyArtists.find((item) => item.artistId === story.artist_id);
      if (artist) {
        setActiveStoryArtistId(artist.artistId);
        setActiveStoryIndex(artist.media.findIndex((item) => item.id === story.id));
      }
    }
    router.setParams({ storyId: undefined });
  }, [router, storyIdParam, stories]);

  useEffect(() => {
    setStoryComments([]);
    setStoryCommentsVisible(false);
    setStoryCommentText("");
    setStoryActionError("");
  }, [activeStory?.id]);

  useEffect(() => {
    if (!activeStory || recordedStoryViews.current.has(activeStory.id)) return;
    recordedStoryViews.current.add(activeStory.id);
    recordStoryView(activeStory.id)
      .then(({ data }) => {
        setStories((current) => current.map((story) =>
          story.id === activeStory.id
            ? { ...story, views_count: data.views_count }
            : story
        ));
      })
      .catch((error) => {
        recordedStoryViews.current.delete(activeStory.id);
        console.warn("Unable to record Studio Story view:", error.message);
      });
  }, [activeStory?.id]);

  useEffect(() => { const timer = setInterval(() => setCountdownNow(Date.now()), 1000); return () => clearInterval(timer); }, []);

  useEffect(() => {
    // Instant cache-first feed on app launch
    getCatalogCache().then((cached) => {
      if (cached && cached.length > 0) {
        setProducts(cached);
        setLoading(false);
      }
    });
    getFavoriteIdsCache().then((cachedIds) => {
      if (cachedIds && cachedIds.length > 0) {
        setFavoriteIds(new Set(cachedIds));
      }
    });
  }, []);

  const loadProducts = (region: string, category: string, search: string, sort: string) => {
    // If we have cached products, keep them visible while loading fresh data
    if (products.length === 0) {
      setLoading(true);
    }
    const params = new URLSearchParams();
    if (region) params.append("region", region);
    if (category) params.append("category", category);
    if (search) params.append("search", search);
    if (sort) params.append("sort", sort);
    if (selectedMood) params.append("mood", selectedMood);
    const query = params.toString();
    const url = query ? `/catalog/products/?${query}` : "/catalog/products/";
    setApiError(null);
    api
      .get(url, { skipAuth: true } as any)
      .then((res) => {
        const list = unwrapList<Product>(res.data);
        setProducts(list);
        setApiError(null);
        if (!region && !category && !search && !selectedMood && sort === "newest") {
          saveCatalogCache(list);
        }
      })
      .catch((err) => {
        console.log("API error:", err.message);
        setApiError(err.message || "Network error");
      })
      .finally(() => setLoading(false));
  };

  const onRefresh = React.useCallback(() => {
    setRefreshing(true);
    const params = new URLSearchParams();
    if (selectedRegion) params.append("region", selectedRegion);
    if (selectedCategory) params.append("category", selectedCategory);
    if (debouncedSearch) params.append("search", debouncedSearch);
    if (selectedSort) params.append("sort", selectedSort);
    if (selectedMood) params.append("mood", selectedMood);
    const query = params.toString();
    const url = query ? `/catalog/products/?${query}` : "/catalog/products/";
    api
      .get(url, { skipAuth: true } as any)
      .then((res) => {
        const list = unwrapList<Product>(res.data);
        setProducts(list);
        setApiError(null);
        if (!selectedRegion && !selectedCategory && !debouncedSearch && !selectedMood && selectedSort === "newest") {
          saveCatalogCache(list);
        }
      })
      .catch((err) => {
        console.log("API error:", err.message);
        setApiError(err.message || "Network error");
      })
      .finally(() => setRefreshing(false));
  }, [selectedRegion, selectedCategory, selectedSort, debouncedSearch, selectedMood]);

  const loadFavoriteIds = () => {
    if (!loggedIn) {
      setFavoriteIds(new Set());
      return;
    }
    getFavoriteIds()
      .then((res) => {
        const ids = res.data.favorite_ids || [];
        setFavoriteIds(new Set(ids));
        saveFavoriteIdsCache(ids);
      })
      .catch((err) => console.log("Failed to load favorite ids:", err.message));
  };

  useFocusEffect(
    useCallback(() => {
      loadFavoriteIds();
    }, [loggedIn])
  );

  const handleToggleFavorite = (productId: number) => {
    if (!loggedIn) {
      router.push("/login");
      return;
    }
    if (!isOnline) {
      notifyOffline(t("offlineActionLike") || "like artworks");
      return;
    }
    const wasFavorited = favoriteIds.has(productId);
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) {
        next.delete(productId);
      } else {
        next.add(productId);
      }
      return next;
    });
    setProducts((prev) => prev.map((product) => product.id === productId
      ? { ...product, like_count: Math.max(0, (product.like_count || 0) + (wasFavorited ? -1 : 1)) }
      : product
    ));

    toggleFavorite(productId).catch((err) => {
      console.log("Failed to toggle favorite:", err.message);
      loadFavoriteIds();
      setProducts((prev) => prev.map((product) => product.id === productId
        ? { ...product, like_count: Math.max(0, (product.like_count || 0) + (wasFavorited ? 1 : -1)) }
        : product
      ));
    });
  };

  const updateStory = (storyId: number, update: Partial<ArtistStory>) => {
    setStories((current) => current.map((story) =>
      story.id === storyId ? { ...story, ...update } : story
    ));
  };

  const handleToggleStoryLike = async () => {
    if (!activeStory || storyLikeSaving) return;
    if (!loggedIn) {
      router.push("/login");
      return;
    }
    if (!isOnline) {
      notifyOffline(t("offlineActionLike") || "like");
      return;
    }
    setStoryLikeSaving(true);
    setStoryActionError("");
    try {
      const { data } = await toggleStoryLike(activeStory.id);
      updateStory(activeStory.id, {
        liked_by_me: data.liked,
        like_count: data.like_count,
      });
    } catch (error) {
      setStoryActionError(
        (error as any)?.response?.data?.detail || t("storyLikeFailed")
      );
    } finally {
      setStoryLikeSaving(false);
    }
  };

  const openStoryComments = async () => {
    if (!activeStory) return;
    setStoryCommentsVisible((visible) => !visible);
    if (storyCommentsVisible) return;
    setStoryCommentsLoading(true);
    setStoryActionError("");
    try {
      const { data } = await getStoryComments(activeStory.id);
      setStoryComments(unwrapList<ArtistStoryComment>(data));
    } catch (error) {
      setStoryActionError(
        (error as any)?.response?.data?.detail || t("storyCommentsFailed")
      );
    } finally {
      setStoryCommentsLoading(false);
    }
  };

  const submitStoryComment = async () => {
    if (!activeStory || !storyCommentText.trim() || storyCommentSending) return;
    if (!loggedIn) {
      router.push("/login");
      return;
    }
    if (!isOnline) {
      notifyOffline(t("offlineActionComment") || "post a comment");
      return;
    }
    setStoryCommentSending(true);
    setStoryActionError("");
    try {
      const { data } = await createStoryComment(activeStory.id, storyCommentText.trim());
      setStoryComments((current) => [data, ...current]);
      setStoryCommentText("");
      updateStory(activeStory.id, {
        comments_count: activeStory.comments_count + 1,
      });
    } catch (error) {
      setStoryActionError(
        (error as any)?.response?.data?.text?.[0]
          || (error as any)?.response?.data?.detail
          || t("storyCommentFailed")
      );
    } finally {
      setStoryCommentSending(false);
    }
  };

  const shareActiveStory = () => {
    if (!activeStory || !activeStoryGroup) return;
    const mediaUrl = resolveMediaUrl(
      activeStory.media_type === "video" ? activeStory.video : activeStory.image
    );
    Share.share({
      message: `${activeStoryGroup.artistName} on FNAAD${activeStory.caption ? `: ${activeStory.caption}` : ""}${mediaUrl ? ` ${mediaUrl}` : ""}`,
    }).catch((error) => {
      setStoryActionError(error.message || t("storyShareFailed"));
    });
  };

  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedSearch(searchText), 400);
    return () => clearTimeout(timeout);
  }, [searchText]);

  useEffect(() => {
    // Fire products and favorites in parallel to halve the cold-start wait
    loadProducts(selectedRegion, selectedCategory, debouncedSearch, selectedSort);
    if (loggedIn) {
      getFavoriteIds()
        .then((res) => setFavoriteIds(new Set(res.data.favorite_ids)))
        .catch((err) => console.log("Failed to load favorite ids:", err.message));
    }
  }, [selectedRegion, selectedCategory, debouncedSearch, selectedSort, selectedMood]);

  if (initializing) {
    return (
      <View style={styles.container}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <CreativeWallpaper colors={colors} />
      <View style={styles.page}>
        <View style={styles.headerRow}>
          <Pressable
            style={styles.brandLockup}
            onPress={() => scrollToSection("home")}
            accessibilityRole="button"
            accessibilityLabel={t("navHome")}
          >
            <NativeImage source={require("../../assets/logo-icon.png")} style={styles.brandLogo} resizeMode="contain" />
            <View style={styles.brandCopy}>
              <Text style={styles.brandName}>FNAAD</Text>
              <Text style={styles.brandSubtitle}>{t("galleryTagline")}</Text>
            </View>
          </Pressable>

          <View style={styles.headerActions}>
          {loggedIn ? (
            <Pressable
              style={styles.profileButton}
              onPress={() => router.push("/(tabs)/profile")}
              accessibilityRole="button"
              accessibilityLabel="Open profile"
            >
              {user?.profile_photo ? (
                <Image source={{ uri: resolveMediaUrl(user.profile_photo)! }} style={styles.profileImage} />
              ) : (
                <Text style={[styles.profileInitial, { color: colors.accentText }]}>
                  {(user?.username || "U").slice(0, 1).toUpperCase()}
                </Text>
              )}
            </Pressable>
          ) : (
            <Pressable
              onPress={() => router.push("/login")}
              style={styles.navLoginBtn}
              accessibilityRole="button"
              accessibilityLabel={t("loginBtn")}
            >
              <Ionicons name="log-in-outline" size={16} color={colors.accent} style={{ marginRight: 4 }} />
              <Text style={styles.navLoginText}>{t("loginBtn")}</Text>
            </Pressable>
          )}

            {!loggedIn && (
              <Pressable
                onPress={() => router.push("/role-select")}
                style={styles.becomeArtistPill}
                accessibilityRole="button"
                accessibilityLabel={t("homeJoinArtist")}
              >
                <Ionicons name="color-palette-outline" size={14} color={colors.accentText} style={{ marginRight: 4 }} />
                <Text style={styles.becomeArtistPillText}>{t("join") || "Join"}</Text>
              </Pressable>
            )}
            <LanguageSwitcher />
          </View>
        </View>

        <View style={styles.headerNav}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.headerNavContent}>
            {[
              { key: "navHome", section: "home" },
              { key: "navDiscover", section: "artworks" },
              { key: "navCategories", section: "categories" },
              { key: "artistsNav", section: "artists" },
              { key: "navAbout", section: "about" },
            ].map((item) => (
              <Pressable
                key={item.key}
                onPress={() => scrollToSection(item.section)}
                onHoverIn={() => setActiveHomeControl(`nav-${item.key}`)}
                onHoverOut={() => setActiveHomeControl(null)}
                onFocus={() => setActiveHomeControl(`nav-${item.key}`)}
                onBlur={() => setActiveHomeControl(null)}
                style={({ pressed }) => [
                  styles.headerNavItem,
                  (pressed || activeHomeControl === `nav-${item.key}`) && styles.headerNavItemInteractive,
                ]}
                accessibilityRole="button"
                accessibilityLabel={t(item.key)}
              >
                <Ionicons name={({ navHome: "home-outline", navDiscover: "compass-outline", navCategories: "grid-outline", artistsNav: "people-outline", navAbout: "information-circle-outline" } as const)[item.key as "navHome" | "navDiscover" | "navCategories" | "artistsNav" | "navAbout"]} size={17} color={colors.textMuted} />
                <Text style={styles.headerNavText}>{t(item.key)}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        <View style={styles.searchRow}>
          <View style={styles.searchWrap} accessibilityLabel={t("searchPlaceholder")}>
            <Ionicons name="search-outline" size={18} color={colors.textMuted} style={styles.searchIcon} />
            <TextInput
              style={styles.searchInput}
              placeholder={t("searchPlaceholder")}
              placeholderTextColor={colors.textMuted}
              value={searchText}
              onChangeText={setSearchText}
              returnKeyType="search"
              blurOnSubmit
            />
            {searchText.length > 0 && (
              <Pressable onPress={() => setSearchText("")} hitSlop={8} style={styles.clearSearchBtn}>
                <Ionicons name="close-circle" size={18} color={colors.textMuted} />
              </Pressable>
            )}
          </View>
          <Pressable style={styles.filterButton} onPress={() => setFilterVisible(true)} accessibilityRole="button" accessibilityLabel={t("filtersTitle")}>
            <Ionicons name="options-outline" size={20} color={colors.accent} />
            {activeFilterCount > 0 && <View style={styles.filterBadge}><Text style={styles.filterBadgeText}>{activeFilterCount}</Text></View>}
          </Pressable>
        </View>

        <View style={styles.galleryStatus}>
          {activeSpotlights.length > 0
            ? <View style={styles.galleryStatusDot} />
            : <Ionicons name={dailyDiscovery ? "sparkles-outline" : "time-outline"} size={12} color={colors.accent} />}
          <Text style={styles.galleryStatusText}>
            {activeSpotlights.length
              ? t("todayAtFnaad", { count: String(activeSpotlights.length) })
              : dailyDiscovery
                ? t("dailyDiscoveryStatus")
                : t("dailyDiscoveryEmptySubtitle")}
          </Text>
        </View>

        <Modal visible={filterVisible} animationType="slide" transparent onRequestClose={() => setFilterVisible(false)}>
          <View style={styles.filterBackdrop}>
            <View style={styles.filterModal}>
              <View style={styles.filterModalHeader}>
                <Text style={styles.filterModalTitle}>{t("filtersTitle")}</Text>
                <Pressable onPress={() => setFilterVisible(false)} accessibilityRole="button" accessibilityLabel="Close filters">
                  <Ionicons name="close-outline" size={24} color={colors.text} />
                </Pressable>
              </View>

              <Text style={styles.filterModalHint}>{t("filterChangesApplyImmediately")}</Text>

              <ScrollView contentContainerStyle={styles.filterModalContent}>
                <Text style={styles.filterSectionLabel}>{t("filterRegion")}</Text>
                <View style={styles.filterChipRow}>
                  {REGIONS.map((r) => (
                    <Pressable
                      key={r.value}
                      style={[styles.filterChip, selectedRegion === r.value && styles.filterChipSelected]}
                      onPress={() => setSelectedRegion(r.value)}
                    >
                      <Text style={[styles.filterChipText, selectedRegion === r.value && styles.filterChipTextSelected]}>
                        {r.value === "" ? t((r.labelKey || r.label) as string) : r.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.filterSectionLabel}>{t("filterCategory")}</Text>
                <View style={styles.filterChipRow}>
                  {CATEGORIES.map((c) => (
                    <Pressable
                      key={c.value}
                      style={[styles.filterChip, selectedCategory === c.value && styles.filterChipSelected]}
                      onPress={() => setSelectedCategory(c.value)}
                    >
                      <Text style={[styles.filterChipText, selectedCategory === c.value && styles.filterChipTextSelected]}>
                        {t(c.labelKey)}
                      </Text>
                    </Pressable>
                  ))}
                </View>

                <Text style={styles.filterSectionLabel}>{t("filterSortBy")}</Text>
                <View style={styles.filterChipRow}>
                  {SORT_OPTIONS.map((s) => (
                    <Pressable
                      key={s.value}
                      style={[styles.filterChip, selectedSort === s.value && styles.filterChipSelected]}
                      onPress={() => setSelectedSort(s.value)}
                    >
                      <Text style={[styles.filterChipText, selectedSort === s.value && styles.filterChipTextSelected]}>
                        {t(s.labelKey)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </ScrollView>

              <Pressable style={styles.filterClearButton} onPress={() => { setSelectedRegion(""); setSelectedCategory(""); setSelectedSort("newest"); }}>
                <Text style={styles.filterClearButtonText}>{t("filterClearAll")}</Text>
              </Pressable>
            </View>
          </View>
        </Modal>

        <Modal
          visible={activeStoryArtistId !== null && !!activeStory}
          animationType="fade"
          transparent
          onRequestClose={() => setActiveStoryArtistId(null)}
        >
          <View style={styles.storyBackdrop}>
            {activeStory && activeStoryGroup ? (
              <View style={styles.storyViewer}>
                {activeStory.media_type === "text" ? (
                  <View style={styles.storyTextStatus}><Ionicons name="chatbubble-ellipses-outline" size={30} color="#D4AF37" /><Text style={styles.storyTextStatusBody}>{activeStory.caption}</Text></View>
                ) : activeStory.media_type === "video" && activeStory.video ? (
                  <StoryVideo key={activeStory.id} uri={resolveMediaUrl(activeStory.video)!} />
                ) : activeStory.image ? (
                  <Image source={{ uri: resolveMediaUrl(activeStory.image)! }} style={styles.storyMedia} resizeMode="contain" />
                ) : (
                  <View style={styles.storyMediaFallback}><Ionicons name="images-outline" size={40} color="#FFFFFF" /></View>
                )}
                <View style={styles.storyTopOverlay}>
                  <View style={styles.storyProgressRow}>
                    {activeStoryGroup.media.map((story, index) => (
                      <View key={story.id} style={styles.storyProgressTrack}>
                        <View style={[styles.storyProgressFill, index <= activeStoryIndex && styles.storyProgressComplete]} />
                      </View>
                    ))}
                  </View>
                  <View style={styles.storyArtistHeader}>
                    {activeStoryGroup.artistAvatar ? (
                      <Image source={{ uri: resolveMediaUrl(activeStoryGroup.artistAvatar)! }} style={styles.storyHeaderAvatar} />
                    ) : (
                      <View style={styles.storyHeaderAvatarFallback}><Text style={styles.storyHeaderInitial}>{activeStoryGroup.artistName.slice(0, 1).toUpperCase()}</Text></View>
                    )}
                    <Text style={styles.storyArtistName} numberOfLines={1}>{activeStoryGroup.artistName}</Text>
                    <Text style={styles.storyPublishedAt}>{formatStoryAge(activeStory.created_at, t)}</Text>
                    <Pressable onPress={() => setActiveStoryArtistId(null)} hitSlop={12} accessibilityRole="button" accessibilityLabel={t("closeStory")}>
                      <Ionicons name="close" size={28} color="#FFFFFF" />
                    </Pressable>
                  </View>
                </View>
                <Pressable
                  style={styles.storyPreviousArea}
                  onPress={() => {
                    if (activeStoryIndex > 0) setActiveStoryIndex((index) => index - 1);
                    else setActiveStoryArtistId(null);
                  }}
                accessibilityRole="button"
                  accessibilityLabel={t("previousStory")}
                />
                <Pressable
                  style={styles.storyNextArea}
                  onPress={() => {
                    if (activeStoryIndex < activeStoryGroup.media.length - 1) setActiveStoryIndex((index) => index + 1);
                    else setActiveStoryArtistId(null);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={t("nextStory")}
                />
                <View style={styles.storyBottomOverlay} pointerEvents="box-none">
                  {activeStory.caption ? <Text style={styles.storyCaption}>{activeStory.caption}</Text> : null}
                  <View style={styles.storyActions}>
                    <Pressable
                      style={styles.storyActionButton}
                      onPress={() => void handleToggleStoryLike()}
                      disabled={storyLikeSaving}
                      accessibilityRole="button"
                      accessibilityLabel={`${t("likeStory")} ${activeStory.like_count}`}
                    >
                      <Ionicons name={activeStory.liked_by_me ? "heart" : "heart-outline"} size={21} color={activeStory.liked_by_me ? "#FF6B78" : "#FFFFFF"} />
                      <Text style={styles.storyActionText}>{activeStory.like_count}</Text>
                    </Pressable>
                    <Pressable
                      style={styles.storyActionButton}
                      onPress={() => void openStoryComments()}
                      accessibilityRole="button"
                      accessibilityLabel={`${t("commentOnStory")} ${activeStory.comments_count}`}
                    >
                      <Ionicons name="chatbubble-outline" size={20} color="#FFFFFF" />
                      <Text style={styles.storyActionText}>{activeStory.comments_count}</Text>
                    </Pressable>
                    <Pressable
                      style={styles.storyActionButton}
                      onPress={shareActiveStory}
                      accessibilityRole="button"
                      accessibilityLabel={t("shareStory")}
                    >
                      <Ionicons name="share-social-outline" size={20} color="#FFFFFF" />
                    </Pressable>
                  </View>
                  {storyActionError ? <Text style={styles.storyActionError}>{storyActionError}</Text> : null}
                  <Pressable
                    style={styles.storyShopButton}
                    onPress={() => {
                      const artistId = activeStoryGroup.artistId;
                      setActiveStoryArtistId(null);
                      router.push(`/artist/${artistId}`);
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={styles.storyShopText}>{t("shopThisArtist")}</Text>
                    <Ionicons name="arrow-forward" size={16} color={colors.accentText} />
                  </Pressable>
                  {storyCommentsVisible ? (
                    <View style={styles.storyCommentsPanel}>
                      {storyCommentsLoading ? (
                        <ActivityIndicator size="small" color={colors.accent} />
                      ) : storyComments.length ? (
                        <ScrollView style={styles.storyCommentsList} nestedScrollEnabled>
                          {storyComments.map((comment) => (
                            <View key={comment.id} style={styles.storyComment}>
                              <Text style={styles.storyCommentAuthor}>{comment.username}</Text>
                              <Text style={styles.storyCommentBody}>{comment.text}</Text>
                              <Text style={styles.storyCommentAge}>{formatStoryAge(comment.created_at, t)}</Text>
                            </View>
                          ))}
                        </ScrollView>
                      ) : (
                        <Text style={styles.storyCommentsEmpty}>{t("storyCommentsEmpty")}</Text>
                      )}
                      <View style={styles.storyCommentComposer}>
                        <TextInput
                          style={styles.storyCommentInput}
                          value={storyCommentText}
                          onChangeText={setStoryCommentText}
                          placeholder={t("storyCommentPlaceholder")}
                          placeholderTextColor="rgba(255,255,255,0.65)"
                          maxLength={500}
                          editable={!storyCommentSending}
                          returnKeyType="send"
                          onSubmitEditing={() => void submitStoryComment()}
                        />
                        <Pressable
                          onPress={() => void submitStoryComment()}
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
          </View>
        </Modal>

        {loading ? (
          <View style={styles.skeletonGrid}>
            {Array.from({ length: 6 }).map((_, index) => (
              <SkeletonCard key={index} cardWidth={
                layout.productColumns === 1
                  ? "100%"
                  : `${(100 - (layout.productColumns - 1) * 2) / layout.productColumns}%` as DimensionValue
              } colors={colors} />
            ))}
          </View>
        ) : (
          <FlatList
            key={`products-${productColumns}`}
            ref={productsListRef}
            data={products}
            numColumns={productColumns}
            keyExtractor={(item) => item.id.toString()}
            style={styles.productList}
            columnWrapperStyle={productColumns > 1 ? styles.productRow : undefined}
            contentContainerStyle={styles.listContent}
            refreshing={refreshing}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
            ListHeaderComponent={
              <View style={styles.discoveryHeader}>
                <View
                  onLayout={recordSectionOffset("home")}
                  style={[styles.welcomeHero, styles.editorialHero, layout.isPhone && styles.editorialHeroMobile]}
                >
                  <View style={[styles.heroContent, layout.isPhone && styles.heroContentMobile]}>
                    <Text style={styles.heroEyebrow}>{t("discoverOriginalWork")}</Text>
                    <Text style={styles.heroTitle}>{t("homeHeroTitle")}</Text>
                    <Text style={styles.heroSubtitle}>{t("homeHeroDescription")}</Text>
                    <View style={styles.heroActions}>
                      <Pressable
                        style={styles.heroButton}
                        onPress={() => scrollToSection("artworks")}
                        accessibilityRole="button"
                      >
                        <Text style={styles.heroButtonText}>{t("homeExplore")}</Text>
                        <Ionicons name="arrow-forward" size={15} color={colors.accentText} />
                      </Pressable>
                      <Pressable
                        style={styles.heroSecondaryButton}
                        onPress={() => router.push("/role-select")}
                        accessibilityRole="button"
                      >
                        <Text style={styles.heroSecondaryButtonText}>{t("homeJoinArtist")}</Text>
                      </Pressable>
                    </View>
                  </View>
                  <Pressable
                    onHoverIn={() => setActiveHomeControl("hero-artwork")}
                    onHoverOut={() => setActiveHomeControl(null)}
                    onFocus={() => setActiveHomeControl("hero-artwork")}
                    onBlur={() => setActiveHomeControl(null)}
                    style={({ pressed }) => [
                      styles.heroArtwork,
                      layout.isPhone && styles.heroArtworkMobile,
                      (pressed || activeHomeControl === "hero-artwork") && styles.interactiveOutline,
                    ]}
                    onPress={() => dailyDiscovery && router.push(`/product/${dailyDiscovery.id}`)}
                    disabled={!dailyDiscovery}
                    accessibilityRole={dailyDiscovery ? "button" : undefined}
                    accessibilityLabel={dailyDiscovery ? `${t("viewArtwork")}: ${dailyDiscovery.title}` : undefined}
                  >
                    {discoveryImage?.image ? (
                      <Image
                        source={{ uri: resolveMediaUrl(discoveryImage.image)! }}
                        style={styles.heroArtworkImage}
                        resizeMode="contain"
                      />
                    ) : (
                      <View style={styles.heroImageFallback}>
                        <Ionicons name="images-outline" size={36} color={colors.textMuted} />
                      </View>
                    )}
                    {dailyDiscovery ? (
                      <View style={styles.heroArtworkCaption}>
                        <Text style={styles.heroArtworkTitle} numberOfLines={1}>{dailyDiscovery.title}</Text>
                        <Text style={styles.heroArtworkArtist} numberOfLines={1}>
                          {dailyDiscovery.artist_name}
                          {dailyDiscovery.artist_region_display ? ` · ${dailyDiscovery.artist_region_display}` : ""}
                        </Text>
                        {dailyDiscovery.is_sold ? (
                          <Text style={styles.heroArtworkAvailability}>{t("sold")}</Text>
                        ) : dailyDiscovery.price_xaf != null ? (
                          <Text style={styles.heroArtworkAvailability}>{`${formatPrice(dailyDiscovery.price_xaf)} XAF`}</Text>
                        ) : null}
                      </View>
                    ) : null}
                  </Pressable>
                </View>

                <View onLayout={recordSectionOffset("categories")} style={styles.homeSection}>
                  <Text style={styles.sectionTitle}>{t("homeCategoriesTitle")}</Text>
                  <View style={styles.homeCategoryGrid}>
                    {supportedCategories.map((category) => (
                      <Pressable
                        key={category.value}
                        onHoverIn={() => setActiveHomeControl(`category-${category.value}`)}
                        onHoverOut={() => setActiveHomeControl(null)}
                        onFocus={() => setActiveHomeControl(`category-${category.value}`)}
                        onBlur={() => setActiveHomeControl(null)}
                        style={({ pressed }) => [
                          styles.homeCategoryChip,
                          selectedCategory === category.value && styles.homeCategoryChipSelected,
                          (pressed || activeHomeControl === `category-${category.value}`) && styles.interactiveOutline,
                        ]}
                        onPress={() => {
                          setSelectedCategory(selectedCategory === category.value ? "" : category.value);
                          setSelectedMood("");
                          scrollToSection("artworks");
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: selectedCategory === category.value }}
                      >
                        <Text style={[styles.homeCategoryText, selectedCategory === category.value && styles.homeCategoryTextSelected]}>
                          {t(category.labelKey)}
                        </Text>
                        <Ionicons name="arrow-forward" size={13} color={selectedCategory === category.value ? colors.accentText : colors.accent} />
                      </Pressable>
                    ))}
                  </View>
                </View>

                <View onLayout={recordSectionOffset("artists")} style={styles.homeSection}>
                  <Text style={styles.sectionTitle}>{t("homeArtistsTitle")}</Text>
                  {loading && featuredArtists.length === 0 ? (
                    <ActivityIndicator size="small" color={colors.accent} style={styles.artistLoading} />
                  ) : featuredArtists.length > 0 ? (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.featuredArtistRail}>
                      {featuredArtists.map((artist) => (
                        <Pressable
                          key={artist.artist_id}
                          onHoverIn={() => setActiveHomeControl(`artist-${artist.artist_id}`)}
                          onHoverOut={() => setActiveHomeControl(null)}
                          onFocus={() => setActiveHomeControl(`artist-${artist.artist_id}`)}
                          onBlur={() => setActiveHomeControl(null)}
                          style={({ pressed }) => [
                            styles.featuredArtistCard,
                            (pressed || activeHomeControl === `artist-${artist.artist_id}`) && styles.interactiveOutline,
                          ]}
                          onPress={() => router.push(`/artist/${artist.artist_id}`)}
                          accessibilityRole="button"
                          accessibilityLabel={`${t("meetArtist")}: ${artist.artist_name}`}
                        >
                          {artist.artist_avatar ? (
                            <Image
                              source={{ uri: resolveMediaUrl(artist.artist_avatar)! }}
                              style={styles.featuredArtistAvatar}
                            />
                          ) : (
                            <View style={[styles.featuredArtistAvatar, styles.featuredArtistAvatarFallback]}>
                              <Text style={styles.featuredArtistInitial}>{artist.artist_name.slice(0, 1).toUpperCase()}</Text>
                            </View>
                          )}
                          <Text style={styles.featuredArtistName} numberOfLines={1}>{artist.artist_name}</Text>
                          {artist.artist_region_display ? (
                            <Text style={styles.featuredArtistLocation} numberOfLines={1}>{artist.artist_region_display}</Text>
                          ) : null}
                        </Pressable>
                      ))}
                    </ScrollView>
                  ) : (
                    <Text style={styles.sectionEmptyText}>
                      {apiError ? t("homeArtistsError") : t("homeArtistsEmpty")}
                    </Text>
                  )}
                </View>

                {!debouncedSearch && !selectedCategory && !selectedRegion && (
                  <View style={styles.storiesSection}>
                    <Text style={styles.sectionTitle}>{t("studioStoriesTitle")}</Text>
                    {storyArtists.length ? (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.storiesRail}>
                        {storyArtists.map((artist) => (
                          <Pressable
                            key={artist.artistId}
                            style={styles.storyArtistButton}
                            onPress={() => {
                              setActiveStoryArtistId(artist.artistId);
                              setActiveStoryIndex(0);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={t("viewArtistStudioStories", { artist: artist.artistName })}
                          >
                            <View style={styles.storyRing}>
                              {artist.artistAvatar ? (
                                <Image source={{ uri: resolveMediaUrl(artist.artistAvatar)! }} style={styles.storyAvatar} />
                              ) : (
                                <View style={styles.storyAvatarFallback}><Text style={styles.storyAvatarInitial}>{artist.artistName.slice(0, 1).toUpperCase()}</Text></View>
                              )}
                              {artist.media.some((story) => story.media_type === "video") && (
                                <View style={styles.storyVideoBadge}><Ionicons name="play" size={10} color="#FFFFFF" /></View>
                              )}
                            </View>
                            <Text style={styles.storyArtistLabel} numberOfLines={1}>{artist.artistName}</Text>
                          </Pressable>
                        ))}
                      </ScrollView>
                    ) : (
                      <View style={styles.storiesEmpty}>
                        <Ionicons name="camera-outline" size={19} color={colors.textMuted} />
                        <Text style={styles.storiesEmptyText}>{t("studioStoriesEmpty")}</Text>
                      </View>
                    )}
                  </View>
                )}
                {!debouncedSearch && !selectedCategory && !selectedRegion ? (
                  <>
                    <View style={styles.artistInviteBanner}>
                      <View style={styles.artistInviteLeft}>
                        <View style={styles.artistInviteIconCircle}>
                          <Ionicons name="color-palette" size={24} color={colors.accent} />
                        </View>
                        <View style={styles.artistInviteCopy}>
                          <Text style={styles.artistInviteTitle}>{t("joinAsArtistBannerTitle")}</Text>
                          <Text style={styles.artistInviteSub}>{t("joinAsArtistBannerSub")}</Text>
                        </View>
                      </View>
                      <Pressable
                        style={styles.artistInviteCta}
                        onPress={() => router.push("/role-select")}
                        accessibilityRole="button"
                      >
                        <Text style={styles.artistInviteCtaText}>{t("homeJoinArtist")}</Text>
                        <Ionicons name="arrow-forward" size={14} color={colors.accentText} style={{ marginLeft: 4 }} />
                      </Pressable>
                    </View>
                    <View onLayout={recordSectionOffset("about")} style={styles.aboutSection}>
                      <Text style={styles.sectionTitle}>{t("navAbout")}</Text>
                      <Text style={styles.aboutText}>{t("homeAboutDescription")}</Text>
                    </View>
                  </>
                ) : null}
                {!debouncedSearch ? (
                  <>
                    <Text style={styles.sectionTitle}>{t("findYourMood")}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.moodRow}>
                      {[
                        { label: t("mood_african_heritage"), value: "african_heritage", icon: "earth-outline" },
                        { label: t("mood_calm"), value: "calm", icon: "leaf-outline" },
                        { label: t("mood_bold"), value: "bold", icon: "flash-outline" },
                        { label: t("mood_home_decor"), value: "home_decor", icon: "home-outline" },
                      ].map((mood) => (
                        <Pressable
                          key={mood.value}
                          style={[styles.moodChip, selectedMood === mood.value && styles.moodChipSelected]}
                          onPress={() => setSelectedMood(selectedMood === mood.value ? "" : mood.value)}
                        >
                          <Ionicons name={mood.icon as any} size={16} color={colors.accent} />
                          <Text style={styles.moodText}>{mood.label}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                    <View style={styles.trustBanner}>
                      <Ionicons name="shield-checkmark-outline" size={20} color={colors.accent} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.trustTitle}>{t("originalArtMaker")}</Text>
                        <Text style={styles.trustText}>{t("passportAvailable")}</Text>
                      </View>
                    </View>
                    <Pressable style={styles.commissionCta} onPress={() => router.push(loggedIn ? "/request-commission" : "/login")}>
                      <Ionicons name="create-outline" size={20} color={colors.accentText} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.commissionCtaTitle}>{t("requestCommissionTitle")}</Text>
                        <Text style={styles.commissionCtaText}>{t("requestCommissionSubtitle")}</Text>
                      </View>
                      <Ionicons name="arrow-forward" size={17} color={colors.accentText} />
                    </Pressable>
                  </>
                ) : null}
                <View onLayout={recordSectionOffset("artworks")} style={styles.artworksHeading}>
                  <View>
                    <Text style={styles.sectionTitle}>{t("homeArtworksTitle")}</Text>
                    <Text style={styles.artworksSubtitle}>{t("homeArtworksSubtitle")}</Text>
                  </View>
                </View>
              </View>
            }
            ListFooterComponent={
              <View style={styles.footer}>
                <View style={styles.footerBrand}>
                  <NativeImage source={require("../../assets/logo-icon.png")} style={styles.footerLogo} resizeMode="contain" />
                  <Text style={styles.footerBrandName}>FNAAD</Text>
                </View>
                <View style={styles.footerLinks}>
                  <Pressable onPress={() => scrollToSection("about")} style={styles.footerLink} accessibilityRole="button">
                    <Text style={styles.footerLinkText}>{t("footerAbout")}</Text>
                  </Pressable>
                  <Pressable onPress={() => router.push("/support")} style={styles.footerLink} accessibilityRole="button">
                    <Text style={styles.footerLinkText}>{t("footerContact")}</Text>
                  </Pressable>
                  <Pressable onPress={() => router.push("/support")} style={styles.footerLink} accessibilityRole="button">
                    <Text style={styles.footerLinkText}>{t("footerHelp")}</Text>
                  </Pressable>
                  <Pressable onPress={() => router.push("/terms")} style={styles.footerLink} accessibilityRole="button">
                    <Text style={styles.footerLinkText}>{t("footerTerms")}</Text>
                  </Pressable>
                  <Pressable onPress={() => router.push("/privacy")} style={styles.footerLink} accessibilityRole="button">
                    <Text style={styles.footerLinkText}>{t("footerPrivacy")}</Text>
                  </Pressable>
                </View>
              </View>
            }
            /*
                  {selectedCategory ? ` · ${CATEGORIES.find((c) => c.value === selectedCategory)?.label}` : ""}
                  {selectedRegion ? ` · ${REGIONS.find((r) => r.value === selectedRegion)?.label}` : ""}
            */
            ListEmptyComponent={() => {
              if (apiError) {
                return (
                  <View style={styles.emptyWrap}>
                    <Ionicons name="cloud-offline-outline" size={48} color={colors.accent} />
                    <Text style={[styles.emptyTitle, { color: colors.text, fontWeight: "700", fontSize: 16, marginTop: 12 }]}>
                      {t("homeArtworksErrorTitle")}
                    </Text>
                    <Text style={{ textAlign: "center", color: colors.textMuted, fontSize: 13, marginTop: 6, lineHeight: 18, maxWidth: 280 }}>
                      {t("homeArtworksErrorDescription")}
                    </Text>
                    <Pressable
                      onPress={onRefresh}
                      style={[styles.clearSearchAction, { marginTop: 16, backgroundColor: colors.accent, borderColor: colors.accent, paddingHorizontal: 20, paddingVertical: 8 }]}
                    >
                      <Text style={[styles.clearSearchActionText, { color: "#FFFFFF", fontWeight: "600" }]}>
                        {t("retry") || "Retry"}
                      </Text>
                    </Pressable>
                  </View>
                );
              }
              return (
                <View style={styles.emptyWrap}>
                  <Ionicons name="images-outline" size={44} color={colors.textMuted} />
                  <Text style={styles.emptyTitle}>
                    {debouncedSearch ? t("noSearchResults", { query: debouncedSearch }) : t("noProducts")}
                  </Text>
                  {debouncedSearch ? (
                    <Pressable onPress={() => setSearchText("")} style={[styles.clearSearchAction, { borderColor: colors.border }]}>
                      <Text style={styles.clearSearchActionText}>{t("clearSearchAction")}</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            }}
            renderItem={({ item }) => {
              const primaryImage = item.images?.find((img) => img.is_primary) || item.images?.[0];
              const imageUrl = resolveMediaUrl(primaryImage?.thumbnail || primaryImage?.image);
              const isFavorited = favoriteIds.has(item.id);

              return (
                <Pressable
                  onHoverIn={() => setActiveHomeControl(`artwork-${item.id}`)}
                  onHoverOut={() => setActiveHomeControl(null)}
                  onFocus={() => setActiveHomeControl(`artwork-${item.id}`)}
                  onBlur={() => setActiveHomeControl(null)}
                  style={({ pressed }) => [
                    styles.card,
                    (pressed || activeHomeControl === `artwork-${item.id}`) && styles.cardInteractive,
                  ]}
                  onPress={() => router.push(`/product/${item.id}`)}
                >
                  <View style={styles.cardImageWrap}>
                    {imageUrl ? (
                      <Image source={{ uri: imageUrl }} style={styles.cardImage} resizeMode="contain" />
                    ) : (
                      <View style={styles.cardImageFallback}>
                        <Ionicons name="image-outline" size={32} color={colors.textMuted} />
                      </View>
                    )}
                    {item.is_sold && (
                      <View style={[styles.soldOverlay, { pointerEvents: "none" }]}>
                        <BlurView intensity={30} tint={mode === "dark" ? "dark" : "light"} style={StyleSheet.absoluteFill} />
                        <View style={styles.soldBadge}>
                          <Text style={styles.soldBadgeText}>{t("sold")}</Text>
                        </View>
                      </View>
                    )}
                    {(item.verification_level === "verified" || (item.originality_evidence_count || 0) > 0) && <View style={styles.originalBadge}><Ionicons name="shield-checkmark" size={11} color="#FFFFFF" /><Text style={styles.originalBadgeText}>{item.verification_level === "verified" ? t("fnaadVerifiedShort") : t("evidenceAvailableShort")}</Text></View>}
                    <Pressable
                      style={styles.heartButton}
                      onPress={(e) => {
                        e.stopPropagation();
                        handleToggleFavorite(item.id);
                      }}
                      hitSlop={10}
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
                      {item.artist_is_verified && <Ionicons name="checkmark-circle" size={13} color="#5FA779" style={{ marginLeft: 4 }} />}
                    </View>
                    <Text style={styles.cardTitle} numberOfLines={2}>{item.title}</Text>
                    {item.average_rating != null && (
                      <View style={styles.ratingRow}>
                        <Ionicons name="star" size={12} color="#F5A623" />
                        <Text style={styles.ratingText}>{Number(item.average_rating).toFixed(1)}</Text>
                        {item.review_count > 0 && (
                          <Text style={styles.ratingCount}>({item.review_count})</Text>
                        )}
                      </View>
                    )}
                    <View style={styles.cardFooter}>
                      <Text style={styles.cardPrice}>{item.price_xaf != null ? `${formatPrice(item.price_xaf)} XAF` : "Price on request"}</Text>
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
                          handleToggleFavorite(item.id);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`${t("like")}: ${item.title}`}
                      >
                        <Ionicons name={isFavorited ? "heart" : "heart-outline"} size={14} color={isFavorited ? "#E05252" : colors.textMuted} />
                        <Text style={styles.cardSocialText}>{item.like_count || 0}</Text>
                      </Pressable>
                      <Pressable
                        style={styles.cardSocialAction}
                        onPress={(e) => { e.stopPropagation(); router.push(`/product/${item.id}`); }}
                        accessibilityRole="button"
                        accessibilityLabel={`${t("comment")}: ${item.title}`}
                      >
                        <Ionicons name="chatbubble-outline" size={14} color={colors.textMuted} />
                        <Text style={styles.cardSocialText}>{t("comment")}{item.comment_count ? ` ${item.comment_count}` : ""}</Text>
                      </Pressable>
                      <Pressable
                        style={styles.cardSocialAction}
                        onPress={(e) => { e.stopPropagation(); setShareProduct(item); }}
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
            }}
          />
        )}
      </View>
      
      {shareProduct && (
        <ShareSheet
          visible={!!shareProduct}
          onClose={() => setShareProduct(null)}
          product={{
            title: shareProduct.title,
            url: shareProduct.public_url,
            imageUrl: resolveMediaUrl(
              (shareProduct.images.find((img) => img.is_primary) || shareProduct.images[0])?.image
            ),
            priceXaf: shareProduct.price_xaf,
            authorName: shareProduct.artist_name,
            authorAvatar: resolveMediaUrl(shareProduct.artist_avatar || undefined),
            authorVerified: shareProduct.artist_is_verified,
            description: shareProduct.description,
            category: shareProduct.category_display,
            isSold: shareProduct.is_sold,
          }}
        />
      )}
    </View>
  );
}

function createStyles(
  colors: ReturnType<typeof useTheme>["colors"],
  layout: ReturnType<typeof useResponsiveLayout>,
  fonts: ReturnType<typeof useTheme>["fonts"]
) {
  const listGap = layout.isTablet ? 14 : 0;
  const cardWidth: DimensionValue =
    layout.productColumns === 1
      ? "100%"
      : `${(100 - (layout.productColumns - 1) * 2) / layout.productColumns}%` as DimensionValue;

  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    page: {
      flex: 1,
      width: "100%",
      maxWidth: layout.maxContentWidth,
      alignSelf: "center",
      paddingTop: layout.topPadding,
      paddingHorizontal: layout.horizontalPadding,
    },
    headerRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 8,
      paddingVertical: 4,
      gap: layout.isSmallPhone ? 4 : 8,
    },
    brandLockup: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-start",
      gap: layout.isSmallPhone ? 5 : 7,
      minWidth: 0,
    },
    brandLogo: { width: layout.isSmallPhone ? 26 : 30, height: layout.isSmallPhone ? 26 : 30 },
    brandCopy: { alignItems: "flex-start", minWidth: 0 },
    brandName: { color: colors.text, fontFamily: fonts.display, fontSize: layout.isSmallPhone ? 15 : 17, fontWeight: "800", letterSpacing: layout.isSmallPhone ? 1.2 : 2 },
    brandSubtitle: { color: colors.accent, fontSize: layout.isSmallPhone ? 6.5 : 7, fontWeight: "800", letterSpacing: 1, marginTop: 1 },
    headerActions: { flexDirection: "row", alignItems: "center", gap: layout.isSmallPhone ? 4 : 8, flexShrink: 0 },
    becomeArtistText: { color: colors.accent, fontSize: 12, fontWeight: "700" },
    headerNav: { width: "100%", marginBottom: 4 },
    headerNavContent: { minWidth: "100%", flexDirection: "row", alignItems: "center", gap: layout.isSmallPhone ? 4 : 8, paddingHorizontal: 2 },
    headerNavItem: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: layout.isSmallPhone ? 4 : 6, justifyContent: "center", paddingHorizontal: layout.isSmallPhone ? 8 : 12, borderRadius: RADIUS.pill },
    headerNavItemInteractive: { backgroundColor: colors.surface },
    headerNavText: { color: colors.textMuted, fontSize: layout.isSmallPhone ? 11 : 12, fontWeight: "700" },
    navLoginBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      minHeight: 40,
      paddingHorizontal: layout.isSmallPhone ? 8 : 10,
      borderRadius: 18,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    navLoginText: {
      color: colors.text,
      fontSize: layout.isSmallPhone ? 11 : 12,
      fontWeight: "700",
      display: layout.isSmallPhone ? "none" : "flex",
    },
    becomeArtistPill: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      minHeight: 40,
      backgroundColor: colors.accent,
      paddingHorizontal: layout.isSmallPhone ? 8 : 10,
      borderRadius: 18,
      elevation: 2,
      shadowColor: colors.accent,
      shadowOpacity: 0.2,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 2 },
    },
    becomeArtistPillText: {
      color: colors.accentText,
      fontSize: layout.isSmallPhone ? 11 : 12,
      fontWeight: "800",
      display: layout.isSmallPhone ? "none" : "flex",
    },
    artistInviteBanner: {
      backgroundColor: colors.surface,
      borderWidth: 1.5,
      borderColor: colors.accent,
      borderRadius: 16,
      padding: 16,
      marginBottom: 16,
      elevation: 2,
      shadowColor: colors.accent,
      shadowOpacity: 0.12,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
    },
    artistInviteLeft: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginBottom: 12,
    },
    artistInviteCopy: { flex: 1, minWidth: 0 },
    artistInviteIconCircle: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: colors.background,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: colors.border,
    },
    artistInviteTitle: {
      color: colors.text,
      fontSize: 15,
      fontWeight: "800",
    },
    artistInviteSub: {
      color: colors.textMuted,
      fontSize: 12,
      lineHeight: 16,
      marginTop: 2,
    },
    artistInviteCta: {
      backgroundColor: colors.accent,
      borderRadius: 10,
      paddingVertical: 10,
      paddingHorizontal: 16,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      alignSelf: "flex-start",
    },
    artistInviteCtaText: {
      color: colors.accentText,
      fontSize: 13,
      fontWeight: "800",
    },
    galleryStatus: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 10, marginBottom: 2 },
    galleryStatusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#5FA779" },
    galleryStatusText: { flex: 1, minWidth: 0, color: colors.textMuted, fontSize: 11, lineHeight: 16, fontWeight: "600" },
    profileButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", overflow: "hidden" },
    profileImage: { width: 40, height: 40, borderRadius: 20 },
    profileInitial: { fontSize: 15, fontWeight: "800" },
    searchWrap: {
      flex: 1, flexDirection: "row", alignItems: "center",
      backgroundColor: colors.surface, borderRadius: RADIUS.pill,
      paddingHorizontal: layout.isSmallPhone ? 10 : 14, height: 44, borderWidth: 1, borderColor: colors.border,
    },
    searchIcon: { marginRight: layout.isSmallPhone ? 6 : 8 },
    searchInput: { flex: 1, color: colors.text, fontSize: 14 },
    clearSearchBtn: { marginLeft: 4 },
    searchRow: { flexDirection: "row", alignItems: "center", gap: layout.isSmallPhone ? 6 : 10, marginTop: 10 },
    filterButton: {
      width: 44, height: 44, borderRadius: RADIUS.md, borderWidth: 1, borderColor: colors.border,
      alignItems: "center", justifyContent: "center", backgroundColor: colors.surface,
    },
    filterBadge: { position: "absolute", top: -5, right: -5, backgroundColor: colors.accent, borderRadius: 8, minWidth: 18, height: 18, alignItems: "center", justifyContent: "center", paddingHorizontal: 5 },
    filterBadgeText: { color: colors.accentText, fontSize: 10, fontWeight: "700" },
    filterBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" },
    filterModal: { maxHeight: "80%", minHeight: 320, backgroundColor: colors.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 16 },
    filterModalHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingBottom: 14, borderBottomWidth: 1, borderColor: colors.border },
    filterModalTitle: { color: colors.text, fontSize: 17, fontWeight: "700" },
    filterModalHint: { color: colors.textMuted, fontSize: 12, paddingHorizontal: 20, paddingTop: 12, lineHeight: 18 },
    filterModalContent: { paddingHorizontal: 20, paddingBottom: 20 },
    filterSectionLabel: { color: colors.textMuted, fontSize: 11, fontWeight: "700", textTransform: "uppercase", marginTop: 18, marginBottom: 8, letterSpacing: 0.5 },
    filterChipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    filterChip: {
      borderWidth: 1, borderColor: colors.border, borderRadius: 20,
      paddingVertical: 9, paddingHorizontal: 15,
    },
    filterChipSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
    filterChipText: { color: colors.textMuted, fontSize: 12 },
    filterChipTextSelected: { color: colors.accentText, fontWeight: "700" },
    filterClearButton: { marginHorizontal: 20, marginBottom: 20, padding: 14, alignItems: "center", borderWidth: 1, borderColor: colors.border, borderRadius: 12 },
    filterClearButtonText: { color: colors.textMuted, fontSize: 14, fontWeight: "600" },
    productList: { flex: 1, width: "100%", marginTop: 2 },
    listContent: { paddingTop: 12, paddingBottom: 28 },
    discoveryHeader: { width: "100%", paddingBottom: 8 },
    welcomeHero: {
      flexDirection: "row",
      backgroundColor: colors.surface,
      borderRadius: 24,
      padding: layout.isPhone ? 16 : 24,
      marginTop: 12,
      marginBottom: 30,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: "hidden",
      position: "relative",
    },
    editorialHero: { alignItems: "stretch", minHeight: layout.isPhone ? 0 : 360, gap: layout.isPhone ? 20 : 32, backgroundColor: colors.background },
    editorialHeroMobile: { flexDirection: "column" },
    heroContent: { flex: 1, justifyContent: "center", zIndex: 1, minWidth: 0 },
    heroContentMobile: { flexGrow: 0, flexShrink: 0, flexBasis: "auto", width: "100%" },
    heroEyebrow: { color: colors.accent, fontSize: 10, fontWeight: "800", letterSpacing: 1.5, lineHeight: 16 },
    heroTitle: { color: colors.text, fontFamily: fonts.display, fontSize: layout.isPhone ? 30 : 42, lineHeight: layout.isPhone ? 36 : 50, fontWeight: "700", marginTop: 10 },
    heroSubtitle: { color: colors.textMuted, fontSize: layout.isPhone ? 14 : 16, lineHeight: layout.isPhone ? 22 : 25, marginTop: 12, maxWidth: 480 },
    heroActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 12 },
    heroButton: { alignSelf: "flex-start", minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, backgroundColor: colors.accent, borderRadius: RADIUS.pill, paddingVertical: 10, paddingHorizontal: 16, marginTop: 10 },
    heroButtonText: { color: colors.accentText, fontSize: 12, fontWeight: "800" },
    heroSecondaryButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, marginTop: 10, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: colors.border },
    heroSecondaryButtonText: { color: colors.text, fontSize: 12, fontWeight: "700" },
    heroArtwork: { width: "42%", minHeight: 310, borderRadius: 18, overflow: "hidden", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, justifyContent: "center" },
    heroArtworkMobile: { width: "100%", minHeight: 260 },
    heroArtworkImage: { width: "100%", height: 310, backgroundColor: colors.surface },
    heroArtworkCaption: { paddingHorizontal: 14, paddingVertical: 11, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
    heroArtworkTitle: { color: colors.text, fontFamily: fonts.display, fontSize: 15, fontWeight: "700" },
    heroArtworkArtist: { color: colors.textMuted, fontSize: 11, marginTop: 3 },
    heroArtworkAvailability: { color: colors.accent, fontSize: 12, fontWeight: "800", marginTop: 6 },
    heroImageFallback: { flex: 1, minHeight: 240, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
    sectionTitle: { color: colors.text, fontSize: 16, fontWeight: "800", marginBottom: 9 },
    homeSection: { marginBottom: 28 },
    homeCategoryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    homeCategoryChip: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 14, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    homeCategoryChipSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
    homeCategoryText: { color: colors.text, fontSize: 12, fontWeight: "700" },
    homeCategoryTextSelected: { color: colors.accentText },
    featuredArtistRail: { gap: 12, paddingVertical: 2, paddingRight: 8 },
    featuredArtistCard: { width: 152, minHeight: 150, alignItems: "center", justifyContent: "center", padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    featuredArtistAvatar: { width: 68, height: 68, borderRadius: 34, marginBottom: 9 },
    featuredArtistAvatarFallback: { alignItems: "center", justifyContent: "center", backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
    featuredArtistInitial: { color: colors.accent, fontFamily: fonts.display, fontSize: 25, fontWeight: "700" },
    featuredArtistName: { width: "100%", color: colors.text, fontSize: 12, fontWeight: "800", textAlign: "center" },
    featuredArtistLocation: { width: "100%", color: colors.textMuted, fontSize: 10, textAlign: "center", marginTop: 4 },
    artistLoading: { alignSelf: "flex-start", marginVertical: 14 },
    sectionEmptyText: { color: colors.textMuted, fontSize: 13, lineHeight: 19, paddingVertical: 12 },
    aboutSection: { padding: layout.isPhone ? 16 : 20, marginBottom: 24, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
    aboutText: { color: colors.textMuted, fontSize: 13, lineHeight: 20 },
    artworksHeading: { marginTop: 10, marginBottom: 12 },
    artworksSubtitle: { color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: -4 },
    storiesSection: { marginBottom: 16 },
    storiesRail: { gap: 14, paddingVertical: 3, paddingHorizontal: 2 },
    storyArtistButton: { width: 70, alignItems: "center", gap: 5 },
    storyRing: { width: 62, height: 62, borderRadius: 31, borderWidth: 2, borderColor: colors.accent, padding: 3, position: "relative" },
    storyAvatar: { width: "100%", height: "100%", borderRadius: 28 },
    storyAvatarFallback: { width: "100%", height: "100%", borderRadius: 28, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
    storyAvatarInitial: { color: colors.accent, fontSize: 21, fontWeight: "800" },
    storyVideoBadge: { position: "absolute", right: -2, bottom: -1, width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent, borderWidth: 2, borderColor: colors.background },
    storyArtistLabel: { maxWidth: 70, color: colors.textMuted, fontSize: 10, fontWeight: "700", textAlign: "center" },
    storiesEmpty: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.surface },
    storiesEmptyText: { flex: 1, color: colors.textMuted, fontSize: 12 },
    storyBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.92)", justifyContent: "center", alignItems: "center", padding: 14 },
    storyViewer: { width: "100%", height: layout.isSmallPhone ? "86%" : layout.isPhone ? "90%" : "90%", maxWidth: 480, maxHeight: 850, borderRadius: layout.isPhone ? 14 : 20, overflow: "hidden", backgroundColor: "#111111", position: "relative" },
    storyMedia: { ...StyleSheet.absoluteFill, width: "100%", height: "100%" },
    storyMediaFallback: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
    storyTextStatus: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", padding: 30, backgroundColor: "#17121B" },
    storyTextStatusBody: { color: "#FFFFFF", fontSize: 22, lineHeight: 30, fontWeight: "700", textAlign: "center", marginTop: 16 },
    storyTopOverlay: { position: "absolute", top: 0, left: 0, right: 0, paddingTop: 12, paddingHorizontal: 12, backgroundColor: "rgba(0,0,0,0.35)" },
    storyProgressRow: { flexDirection: "row", gap: 4, marginBottom: 12 },
    storyProgressTrack: { flex: 1, height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.42)", overflow: "hidden" },
    storyProgressFill: { width: 0, height: "100%", backgroundColor: "#FFFFFF" },
    storyProgressComplete: { width: "100%" },
    storyArtistHeader: { flexDirection: "row", alignItems: "center", gap: 9, paddingBottom: 10 },
    storyHeaderAvatar: { width: 34, height: 34, borderRadius: 17 },
    storyHeaderAvatarFallback: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent },
    storyHeaderInitial: { color: colors.accentText, fontWeight: "800" },
    storyArtistName: { color: "#FFFFFF", fontSize: 14, fontWeight: "800", maxWidth: "48%" },
    storyPublishedAt: { flex: 1, color: "rgba(255,255,255,0.78)", fontSize: 11 },
    storyPreviousArea: { position: "absolute", top: 60, bottom: 110, left: 0, width: "35%" },
    storyNextArea: { position: "absolute", top: 60, bottom: 110, right: 0, width: "65%" },
    storyBottomOverlay: { position: "absolute", left: 0, right: 0, bottom: 0, padding: 16, paddingTop: 36, gap: 10, backgroundColor: "rgba(0,0,0,0.62)" },
    storyCaption: { color: "#FFFFFF", fontSize: 14, lineHeight: 20 },
    storyActions: { flexDirection: "row", alignItems: "center", gap: 20 },
    storyActionButton: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36 },
    storyActionText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" },
    storyActionError: { color: "#FFD4D4", fontSize: 12 },
    storyShopButton: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, alignSelf: "stretch", minHeight: 46, borderRadius: 24, backgroundColor: colors.accent },
    storyShopText: { color: colors.accentText, fontSize: 13, fontWeight: "800" },
    storyCommentsPanel: { padding: 10, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.55)", gap: 8 },
    storyCommentsList: { maxHeight: 130 },
    storyComment: { paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(255,255,255,0.2)" },
    storyCommentAuthor: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
    storyCommentBody: { color: "#FFFFFF", fontSize: 12, marginTop: 2 },
    storyCommentAge: { color: "rgba(255,255,255,0.65)", fontSize: 10, marginTop: 2 },
    storyCommentsEmpty: { color: "rgba(255,255,255,0.8)", fontSize: 12, paddingVertical: 4 },
    storyCommentComposer: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, borderWidth: 1, borderColor: "rgba(255,255,255,0.35)", borderRadius: 22 },
    storyCommentInput: { flex: 1, color: "#FFFFFF", fontSize: 13, paddingVertical: 8 },
    moodRow: { gap: 8, paddingBottom: 16 },
    moodChip: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: RADIUS.pill, paddingVertical: 9, paddingHorizontal: 12 },
    moodChipSelected: { borderColor: colors.accent, backgroundColor: colors.surface },
    moodText: { color: colors.text, fontSize: 11, fontWeight: "700" },
    trustBanner: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: 12, marginBottom: 15 },
    commissionCta: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, backgroundColor: colors.accent, padding: 14, marginBottom: 18 },
    commissionCtaTitle: { color: colors.accentText, fontSize: 13, fontWeight: "800" },
    commissionCtaText: { color: colors.accentText, opacity: 0.82, fontSize: 11, marginTop: 3 },
    trustTitle: { color: colors.text, fontSize: 12, fontWeight: "800" },
    trustText: { color: colors.textMuted, fontSize: 11, marginTop: 3 },
    footer: { width: "100%", marginTop: 16, paddingTop: 20, paddingBottom: 32, borderTopWidth: 1, borderTopColor: colors.border, flexDirection: layout.isPhone ? "column" : "row", alignItems: layout.isPhone ? "stretch" : "center", justifyContent: "space-between", gap: 14 },
    footerBrand: { flexDirection: "row", alignItems: "center", gap: 8 },
    footerLogo: { width: 28, height: 28 },
    footerBrandName: { color: colors.text, fontFamily: fonts.display, fontSize: 15, fontWeight: "800", letterSpacing: 1.2 },
    footerLinks: { width: layout.isPhone ? "100%" : undefined, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: layout.isPhone ? 0 : 4 },
    footerLink: { minHeight: 44, justifyContent: "center", paddingHorizontal: layout.isPhone ? 2 : 8, width: layout.isPhone ? "50%" : undefined },
    footerLinkText: { color: colors.textMuted, fontSize: layout.isPhone ? 13 : 11, fontWeight: "600" },
    interactiveOutline: { borderColor: colors.accent },
    productRow: { columnGap: listGap, justifyContent: "space-between" },
    resultsText: { color: colors.textMuted, fontSize: 12, fontWeight: "600", marginBottom: 10 },
    skeletonGrid: { flexDirection: "row", flexWrap: "wrap", columnGap: listGap, paddingTop: 12 },
    ratingRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6 },
    ratingText: { color: colors.text, fontSize: 12, fontWeight: "700" },
    ratingCount: { color: colors.textMuted, fontSize: 11 },
    clearSearchAction: { marginTop: 16, borderWidth: 1, borderRadius: 999, paddingVertical: 9, paddingHorizontal: 20 },
    clearSearchActionText: { color: colors.text, fontSize: 13, fontWeight: "700" },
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
    cardImageFallback: { width: "100%", aspectRatio: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
    soldOverlay: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, justifyContent: "center", alignItems: "center" },
    soldBadge: {
      backgroundColor: "#B0524F",
      paddingHorizontal: 18,
      paddingVertical: 8,
      borderRadius: RADIUS.sm,
      transform: [{ rotate: "-6deg" }],
    },
    soldBadgeText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800", letterSpacing: 1.5, textTransform: "uppercase" },
    heartButton: {
      position: "absolute", top: 10, right: 10,
      backgroundColor: "rgba(0,0,0,0.5)",
      borderRadius: 20, width: 36, height: 36,
      alignItems: "center", justifyContent: "center",
      borderWidth: 1, borderColor: "rgba(255,255,255,0.15)",
    },
    originalBadge: { position: "absolute", left: 9, top: 9, flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(42,105,78,0.92)", borderRadius: 999, paddingVertical: 5, paddingHorizontal: 8 },
    originalBadgeText: { color: "#FFFFFF", fontSize: 9, fontWeight: "800" },
    cardBody: { padding: 12 },
    cardHeader: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 },
    cardArtist: { color: colors.textMuted, fontSize: 11, fontWeight: "600" },
    cardCategory: { color: colors.accent, fontSize: 10, marginTop: 1, textTransform: "uppercase", fontWeight: "700", letterSpacing: 0.4 },
    cardTitle: { color: colors.text, fontFamily: fonts.display, fontSize: 15, fontWeight: "700", lineHeight: 19, marginTop: 2 },
    cardFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 10 },
    cardPrice: { color: colors.accent, fontSize: 14, fontWeight: "800", letterSpacing: 0.2 },
    regionTag: { flexDirection: "row", alignItems: "center", gap: 3, maxWidth: 100 },
    regionTagText: { color: colors.textMuted, fontSize: 10 },
    cardSocialActions: { flexDirection: "row", borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border, paddingVertical: 8, marginTop: 10 },
    cardSocialAction: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 3, paddingVertical: 3 },
    cardSocialText: { color: colors.textMuted, fontSize: layout.isSmallPhone ? 9.5 : 10, fontWeight: "600" },
    emptyWrap: { alignItems: "center", justifyContent: "center", paddingTop: 100, paddingHorizontal: 40 },
    emptyTitle: { color: colors.textMuted, fontSize: 14, marginTop: 14, textAlign: "center", fontWeight: "500" },
    loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center", paddingTop: 80 },
  });
}
