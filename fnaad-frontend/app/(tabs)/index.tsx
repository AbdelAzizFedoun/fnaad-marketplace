import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image as NativeImage,
  type LayoutChangeEvent,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
  type DimensionValue,
} from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Image from "../../components/MediaImage";
import LanguageSwitcher from "../../components/LanguageSwitcher";
import OfflineBanner from "../../components/OfflineBanner";
import ShareSheet from "../../components/ShareSheet";
import IconWallpaper from "../../components/IconWallpaper";
import { ArtworkCard } from "../../components/ArtworkCard";
import { HomeFilterModal } from "../../components/HomeFilterModal";
import { StoryViewerModal } from "../../components/StoryViewerModal";
import { StoryComposerModal } from "../../components/StoryComposerModal";
import {
  CATEGORIES,
  MOODS,
  REGIONS,
  SORT_OPTIONS,
  formatPrice,
  type ArtistStory,
  type ArtistStoryComment,
  type ArtistStoryGroup,
  type FeaturedArtist,
  type Product,
  type SpotlightProduct,
} from "../../components/homeTypes";
import { RADIUS } from "../../components/shadow";
import { useAuth } from "../../context/AuthContext";
import { useLanguage } from "../../context/LanguageContext";
import { useNetwork } from "../../context/NetworkContext";
import { useTheme } from "../../context/ThemeContext";
import { useResponsiveLayout } from "../../hooks/useResponsiveLayout";
import {
  api,
  createStoryComment,
  getFavoriteIds,
  getFeaturedArtists,
  getStoryComments,
  deleteStory,
  publishStoryMedia,
  reportStory,
  recordStoryView,
  resolveMediaUrl,
  shareStoryToMyStory,
  toggleFavorite,
  toggleStoryLike,
  unwrapList,
} from "../../services/api";
import {
  getCatalogCache,
  getFavoriteIdsCache,
  saveCatalogCache,
  saveFavoriteIdsCache,
} from "../../services/offlineCache";
import { formatArtistPresence } from "../../services/presence";

type PaginatedResponse<T> = T[] | { count?: number; next?: string | null; results?: T[] };

function parsePaginatedProducts(data: PaginatedResponse<Product>) {
  if (Array.isArray(data)) {
    return { items: data, count: data.length, hasNext: false };
  }
  const items = Array.isArray(data?.results) ? data.results : [];
  const count = typeof data?.count === "number" ? data.count : items.length;
  return { items, count, hasNext: Boolean(data?.next) };
}

function buildProductsUrl(
  region: string,
  category: string,
  search: string,
  sort: string,
  mood: string,
  page: number
) {
  const params = new URLSearchParams();
  if (region) params.append("region", region);
  if (category) params.append("category", category);
  if (search) params.append("search", search);
  if (sort) params.append("sort", sort);
  if (mood) params.append("mood", mood);
  if (page > 1) params.append("page", String(page));
  const query = params.toString();
  return query ? `/catalog/products/?${query}` : "/catalog/products/";
}

function SkeletonCard({ cardWidth, colors }: { cardWidth: DimensionValue; colors: ReturnType<typeof useTheme>["colors"] }) {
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
  const { language, t } = useLanguage();
  const { colors, fonts, mode } = useTheme();
  const layout = useResponsiveLayout();
  const styles = useMemo(() => createStyles(colors, layout, fonts, mode), [colors, layout, fonts, mode]);
  const productColumns = layout.productColumns;
  const cardWidth: DimensionValue =
    productColumns === 1 ? "100%" : (`${(100 - (productColumns - 1) * 2) / productColumns}%` as DimensionValue);

  const productsListRef = useRef<FlatList<Product>>(null);
  const sectionOffsets = useRef<Record<string, number>>({});
  const requestSeqRef = useRef(0);
  const featuredArtistsFetchingRef = useRef(false);
  const recordedStoryViews = useRef(new Set<number>());

  const [activeHomeControl, setActiveHomeControl] = useState<string | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [filtering, setFiltering] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const [selectedRegion, setSelectedRegion] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [selectedSort, setSelectedSort] = useState("newest");
  const [selectedMood, setSelectedMood] = useState("");
  const [searchText, setSearchText] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [favoriteIds, setFavoriteIds] = useState<Set<number>>(new Set());
  const [shareProduct, setShareProduct] = useState<Product | null>(null);
  const [filterVisible, setFilterVisible] = useState(false);

  const [spotlight, setSpotlight] = useState<SpotlightProduct[]>([]);
  const [remoteFeaturedArtists, setRemoteFeaturedArtists] = useState<FeaturedArtist[]>([]);
  const [stories, setStories] = useState<ArtistStory[]>([]);
  const [viewedStoryIds, setViewedStoryIds] = useState<Set<number>>(new Set());
  const [activeStoryAuthorId, setActiveStoryAuthorId] = useState<number | null>(null);
  const [activeStoryIndex, setActiveStoryIndex] = useState(0);
  const [storyComposerVisible, setStoryComposerVisible] = useState(false);
  const [storyComments, setStoryComments] = useState<ArtistStoryComment[]>([]);
  const [storyCommentsVisible, setStoryCommentsVisible] = useState(false);
  const [storyCommentsLoading, setStoryCommentsLoading] = useState(false);
  const [storyCommentText, setStoryCommentText] = useState("");
  const [storyCommentSending, setStoryCommentSending] = useState(false);
  const [storyLikeSaving, setStoryLikeSaving] = useState(false);
  const [storyActionSaving, setStoryActionSaving] = useState(false);
  const [storyActionError, setStoryActionError] = useState("");

  // Tick once per minute rather than once per second so Home never re-renders on every second.
  const [minuteTick, setMinuteTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setMinuteTick(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const activeFilterCount = [
    selectedRegion,
    selectedCategory,
    selectedMood,
    selectedSort !== "newest",
  ].filter(Boolean).length;

  const hasActiveSearchOrFilter = Boolean(debouncedSearch || activeFilterCount > 0);

  const storyAuthors = useMemo<ArtistStoryGroup[]>(() => {
    const storiesByAuthor = new Map<number, ArtistStory[]>();
    for (const story of stories) {
      const authorStories = storiesByAuthor.get(story.author_id) || [];
      authorStories.push(story);
      storiesByAuthor.set(story.author_id, authorStories);
    }
    return Array.from(storiesByAuthor, ([authorId, media]) => ({
      authorId,
      authorName: media[0].author_name,
      authorAvatar: media[0].author_avatar,
      authorArtistId: media[0].author_artist_id,
      media: [...media].sort((a, b) => a.created_at.localeCompare(b.created_at)),
    }));
  }, [stories]);

  useEffect(() => {
    AsyncStorage.getItem("fnaad_viewed_story_ids").then((value) => {
      if (!value) return;
      try {
        const ids = JSON.parse(value);
        if (Array.isArray(ids)) setViewedStoryIds(new Set(ids.filter((id) => Number.isFinite(id))));
      } catch {
        // Ignore an invalid local cache; stories will simply appear unseen.
      }
    });
  }, []);

  const activeStoryGroupIndex = storyAuthors.findIndex((author) => author.authorId === activeStoryAuthorId);
  const activeStoryGroup = activeStoryGroupIndex >= 0 ? storyAuthors[activeStoryGroupIndex] : undefined;
  const activeStory = activeStoryGroup?.media[activeStoryIndex];

  const fallbackArtworkByArtist = useMemo(() => {
    const map = new Map<number, string>();
    for (const product of products) {
      if (!product.artist_id || map.has(product.artist_id)) continue;
      const primary = product.images?.find((image) => image.is_primary) || product.images?.[0];
      const path = primary?.thumbnail || primary?.image;
      if (path) map.set(product.artist_id, path);
    }
    return map;
  }, [products]);

  const featuredArtists = useMemo<FeaturedArtist[]>(() => {
    if (remoteFeaturedArtists.length > 0) {
      return remoteFeaturedArtists;
    }
    const newestFirst = [...products].sort((a, b) => {
      const aTime = Date.parse(a.created_at || "") || 0;
      const bTime = Date.parse(b.created_at || "") || 0;
      return bTime - aTime;
    });
    return Array.from(
      new Map(
        newestFirst
          .filter((product) => product.artist_id && product.artist_name)
          .map((product) => {
            const primary = product.images?.find((image) => image.is_primary) || product.images?.[0];
            return [
              product.artist_id,
              {
                id: product.artist_id,
                brand_name: product.artist_name,
                avatar: product.artist_avatar,
                featured_artwork_image: primary?.thumbnail || primary?.image || null,
                region: product.artist_region,
                region_display: product.artist_region_display,
                is_verified: product.artist_is_verified,
              } satisfies FeaturedArtist,
            ];
          })
      ).values()
    ).slice(0, 8);
  }, [remoteFeaturedArtists, products]);

  const activeSpotlights = useMemo(
    () =>
      spotlight.filter((item) => {
        if (!item.spotlight_expires_at) return true;
        const expiresAt = new Date(item.spotlight_expires_at).getTime();
        return !Number.isFinite(expiresAt) || expiresAt > minuteTick;
      }),
    [spotlight, minuteTick]
  );

  const dailyDiscovery = useMemo(() => {
    const dayNumber = Math.floor(new Date(minuteTick).setHours(0, 0, 0, 0) / 86_400_000);
    const productsWithImages = products.filter((product) => product.images?.some((image) => image.image));
    const pool: SpotlightProduct[] = activeSpotlights.length
      ? activeSpotlights
      : productsWithImages.length
        ? productsWithImages
        : products;
    if (!pool.length) return null;
    return pool[((dayNumber % pool.length) + pool.length) % pool.length];
  }, [activeSpotlights, products, minuteTick]);

  const discoveryImage = dailyDiscovery?.images?.find((image) => image.is_primary) || dailyDiscovery?.images?.[0];

  const scrollToSection = useCallback((section: string) => {
    if (section === "home") {
      productsListRef.current?.scrollToOffset({ offset: 0, animated: true });
      return;
    }
    const offset = sectionOffsets.current[section];
    if (offset === undefined && section === "about") {
      productsListRef.current?.scrollToEnd({ animated: true });
      return;
    }
    productsListRef.current?.scrollToOffset({
      offset: offset === undefined ? 0 : Math.max(0, offset - 8),
      animated: true,
    });
  }, []);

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
        await Promise.all(
          items
            .slice(0, 6)
            .flatMap((item) =>
              (item.images || [])
                .slice(0, 2)
                .map((image) => (image.image ? NativeImage.prefetch(resolveMediaUrl(image.image)!) : Promise.resolve(false)))
            )
        );
      } catch {
        // Spotlight fallback uses regular catalog artworks when unavailable.
      }
    };
    void loadSpotlight();
  }, []);

  const loadFeaturedArtists = useCallback(async () => {
    if (featuredArtistsFetchingRef.current) return;
    featuredArtistsFetchingRef.current = true;
    try {
      const res = await getFeaturedArtists({ limit: 12 });
      const items = unwrapList<FeaturedArtist>(res.data);
      if (items.length > 0) {
        setRemoteFeaturedArtists(items);
      }
    } catch {
      // Offline / transient network failures fall back to products already in memory/cache.
    } finally {
      featuredArtistsFetchingRef.current = false;
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadFeaturedArtists();
      const timer = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        void loadFeaturedArtists();
      }, 30_000);
      return () => clearInterval(timer);
    }, [loadFeaturedArtists])
  );

  useFocusEffect(
    useCallback(() => {
      let isActive = true;
      api
        .get("/catalog/stories/?page_size=50", { timeout: 15000 })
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
      const author = storyAuthors.find((item) => item.authorId === story.author_id);
      if (author) {
        setActiveStoryAuthorId(author.authorId);
        setActiveStoryIndex(Math.max(0, author.media.findIndex((item) => item.id === story.id)));
      }
    }
    router.setParams({ storyId: undefined });
  }, [router, storyIdParam, stories, storyAuthors]);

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
        setViewedStoryIds((current) => {
          const next = new Set(current);
          next.add(activeStory.id);
          void AsyncStorage.setItem("fnaad_viewed_story_ids", JSON.stringify([...next]));
          return next;
        });
        setStories((current) =>
          current.map((story) =>
            story.id === activeStory.id ? { ...story, views_count: data.views_count } : story
          )
        );
      })
      .catch((error) => {
        recordedStoryViews.current.delete(activeStory.id);
        console.warn("Unable to record Studio Story view:", error.message);
      });
  }, [activeStory?.id]);

  useEffect(() => {
    getCatalogCache().then((cached) => {
      if (cached && cached.length > 0) {
        setProducts(cached);
        setTotalCount(cached.length);
        setInitialLoading(false);
      }
    });
    getFavoriteIdsCache().then((cachedIds) => {
      if (cachedIds && cachedIds.length > 0) {
        setFavoriteIds(new Set(cachedIds));
      }
    });
  }, []);

  const fetchProductsPage = useCallback(
    async (
      region: string,
      category: string,
      search: string,
      sort: string,
      mood: string,
      page: number,
      modeType: "initial" | "filter" | "refresh" | "more"
    ) => {
      const seq = modeType === "more" ? requestSeqRef.current : ++requestSeqRef.current;
      if (modeType === "filter") setFiltering(true);
      if (modeType === "more") setLoadingMore(true);
      if (modeType === "refresh") setRefreshing(true);

      const url = buildProductsUrl(region, category, search, sort, mood, page);
      if (page === 1) setApiError(null);

      try {
        const res = await api.get(url, { skipAuth: true } as any);
        if (seq !== requestSeqRef.current) return;

        const { items, count, hasNext } = parsePaginatedProducts(res.data);
        if (page === 1) {
          setProducts(items);
          setTotalCount(count);
          if (!region && !category && !search && !mood && sort === "newest") {
            saveCatalogCache(items);
          }
        } else {
          setProducts((prev) => {
            const seen = new Set(prev.map((item) => item.id));
            return [...prev, ...items.filter((item) => !seen.has(item.id))];
          });
          setTotalCount(count);
        }
        setNextPage(hasNext ? page + 1 : null);
        setApiError(null);
      } catch (err: any) {
        if (seq !== requestSeqRef.current) return;
        console.log("API error:", err.message);
        if (page === 1) setApiError(err.message || "Network error");
      } finally {
        if (seq === requestSeqRef.current) {
          setInitialLoading(false);
          setFiltering(false);
          setLoadingMore(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const timeout = setTimeout(() => setDebouncedSearch(searchText.trim()), 350);
    return () => clearTimeout(timeout);
  }, [searchText]);

  useEffect(() => {
    const isInitialLoad = initialLoading && products.length === 0;
    void fetchProductsPage(
      selectedRegion,
      selectedCategory,
      debouncedSearch,
      selectedSort,
      selectedMood,
      1,
      isInitialLoad ? "initial" : "filter"
    );
  }, [selectedRegion, selectedCategory, debouncedSearch, selectedSort, selectedMood, fetchProductsPage]);

  const onRefresh = useCallback(() => {
    void loadFeaturedArtists();
    void fetchProductsPage(
      selectedRegion,
      selectedCategory,
      debouncedSearch,
      selectedSort,
      selectedMood,
      1,
      "refresh"
    );
  }, [loadFeaturedArtists, selectedRegion, selectedCategory, debouncedSearch, selectedSort, selectedMood, fetchProductsPage]);

  const loadMoreProducts = useCallback(() => {
    if (loadingMore || filtering || initialLoading || refreshing || nextPage == null) return;
    void fetchProductsPage(
      selectedRegion,
      selectedCategory,
      debouncedSearch,
      selectedSort,
      selectedMood,
      nextPage,
      "more"
    );
  }, [
    loadingMore,
    filtering,
    initialLoading,
    refreshing,
    nextPage,
    selectedRegion,
    selectedCategory,
    debouncedSearch,
    selectedSort,
    selectedMood,
    fetchProductsPage,
  ]);

  const loadFavoriteIds = useCallback(() => {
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
  }, [loggedIn]);

  useFocusEffect(
    useCallback(() => {
      loadFavoriteIds();
    }, [loadFavoriteIds])
  );

  const handleToggleFavorite = useCallback(
    (productId: number) => {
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
        if (next.has(productId)) next.delete(productId);
        else next.add(productId);
        return next;
      });
      setProducts((prev) =>
        prev.map((product) =>
          product.id === productId
            ? { ...product, like_count: Math.max(0, (product.like_count || 0) + (wasFavorited ? -1 : 1)) }
            : product
        )
      );

      toggleFavorite(productId).catch((err) => {
        console.log("Failed to toggle favorite:", err.message);
        loadFavoriteIds();
        setProducts((prev) =>
          prev.map((product) =>
            product.id === productId
              ? { ...product, like_count: Math.max(0, (product.like_count || 0) + (wasFavorited ? 1 : -1)) }
              : product
          )
        );
      });
    },
    [loggedIn, isOnline, favoriteIds, notifyOffline, router, t, loadFavoriteIds]
  );

  const handleOpenProduct = useCallback(
    (productId: number) => {
      router.push(`/product/${productId}`);
    },
    [router]
  );

  const clearAllFilters = useCallback(() => {
    setSelectedRegion("");
    setSelectedCategory("");
    setSelectedMood("");
    setSelectedSort("newest");
    setSearchText("");
    setDebouncedSearch("");
  }, []);

  const updateStory = (storyId: number, update: Partial<ArtistStory>) => {
    setStories((current) => current.map((story) => (story.id === storyId ? { ...story, ...update } : story)));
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
      updateStory(activeStory.id, { liked_by_me: data.liked, like_count: data.like_count });
    } catch (error: any) {
      setStoryActionError(error?.response?.data?.detail || t("storyLikeFailed"));
    } finally {
      setStoryLikeSaving(false);
    }
  };

  const openStoryComments = async () => {
    if (!activeStory) return;
    const willOpen = !storyCommentsVisible;
    setStoryCommentsVisible(willOpen);
    if (!willOpen) return;
    setStoryCommentsLoading(true);
    setStoryActionError("");
    try {
      const { data } = await getStoryComments(activeStory.id);
      setStoryComments(unwrapList<ArtistStoryComment>(data));
    } catch (error: any) {
      setStoryActionError(error?.response?.data?.detail || t("storyCommentsFailed"));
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
      updateStory(activeStory.id, { comments_count: activeStory.comments_count + 1 });
    } catch (error: any) {
      setStoryActionError(
        error?.response?.data?.text?.[0] || error?.response?.data?.detail || t("storyCommentFailed")
      );
    } finally {
      setStoryCommentSending(false);
    }
  };

  const shareActiveStory = () => {
    if (!activeStory) return;
    const mediaUrl = resolveMediaUrl(activeStory.media_type === "video" ? activeStory.video : activeStory.image);
    Share.share({
      message: `${activeStory.author_name} on FNAAD${activeStory.caption ? `: ${activeStory.caption}` : ""}${mediaUrl ? ` ${mediaUrl}` : ""}`,
    }).catch((error) => {
      setStoryActionError(error.message || t("storyShareFailed"));
    });
  };

  const reshareActiveStory = async () => {
    if (!activeStory || storyLikeSaving) return;
    if (!loggedIn) {
      router.push("/login");
      return;
    }
    if (!isOnline) {
      notifyOffline(t("offlineActionComment") || "share a story");
      return;
    }
    setStoryLikeSaving(true);
    setStoryActionError("");
    try {
      const { data } = await shareStoryToMyStory(activeStory.id);
      setStories((current) => [data, ...current.filter((story) => story.id !== data.id)]);
      setStoryActionError(t("storyAddedToMyStory"));
    } catch (error: any) {
      setStoryActionError(error?.response?.data?.detail || t("storyShareFailed"));
    } finally {
      setStoryLikeSaving(false);
    }
  };

  const submitStoryReport = async (reason: string) => {
    if (!activeStory || storyActionSaving) return;
    if (!loggedIn) {
      router.push("/login");
      return;
    }
    setStoryActionSaving(true);
    setStoryActionError("");
    try {
      await reportStory(activeStory.id, reason);
      setStoryActionError(t("storyReported"));
    } catch (error: any) {
      setStoryActionError(error?.response?.data?.detail || t("storyReportFailed"));
    } finally {
      setStoryActionSaving(false);
    }
  };

  const deleteActiveStory = async () => {
    if (!activeStory || storyActionSaving) return;
    setStoryActionSaving(true);
    setStoryActionError("");
    try {
      await deleteStory(activeStory.id);
      setStories((current) => current.filter((story) => story.id !== activeStory.id));
      setActiveStoryAuthorId(null);
    } catch (error: any) {
      setStoryActionError(error?.response?.data?.detail || t("storyDeleteFailed"));
    } finally {
      setStoryActionSaving(false);
    }
  };

  const handlePreviousStory = useCallback(() => {
    if (activeStoryIndex > 0) {
      setActiveStoryIndex((idx) => idx - 1);
      return;
    }
    if (activeStoryGroupIndex > 0) {
      const prevAuthor = storyAuthors[activeStoryGroupIndex - 1];
      setActiveStoryAuthorId(prevAuthor.authorId);
      setActiveStoryIndex(Math.max(0, prevAuthor.media.length - 1));
      return;
    }
    setActiveStoryAuthorId(null);
  }, [activeStoryIndex, activeStoryGroupIndex, storyAuthors]);

  const handleNextStory = useCallback(() => {
    if (activeStory && activeStoryGroup && activeStoryIndex === activeStoryGroup.media.length - 1) {
      recordStoryView(activeStory.id, true).catch(() => undefined);
    }
    if (activeStoryGroup && activeStoryIndex < activeStoryGroup.media.length - 1) {
      setActiveStoryIndex((idx) => idx + 1);
      return;
    }
    if (activeStoryGroupIndex >= 0 && activeStoryGroupIndex < storyAuthors.length - 1) {
      const nextAuthor = storyAuthors[activeStoryGroupIndex + 1];
      setActiveStoryAuthorId(nextAuthor.authorId);
      setActiveStoryIndex(0);
      return;
    }
    setActiveStoryAuthorId(null);
  }, [activeStoryGroup, activeStoryIndex, activeStoryGroupIndex, storyAuthors]);

  if (initializing) {
    return (
      <View style={styles.loadingWrap}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  const activeCategoryLabel = CATEGORIES.find((c) => c.value === selectedCategory)?.labelKey;
  const activeRegionEntry = REGIONS.find((r) => r.value === selectedRegion);
  const activeRegionLabel = activeRegionEntry && "label" in activeRegionEntry ? activeRegionEntry.label : undefined;
  const activeMoodLabel = MOODS.find((m) => m.value === selectedMood)?.labelKey;
  const activeSortLabel = selectedSort !== "newest" ? SORT_OPTIONS.find((s) => s.value === selectedSort)?.labelKey : undefined;

  return (
    <View style={styles.container}>
      <IconWallpaper variant="home" color={colors.accent} />
      <OfflineBanner onRetry={onRefresh} />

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
              <Text style={styles.brandSubtitle} numberOfLines={1}>{t("galleryTagline")}</Text>
            </View>
          </Pressable>

          <View style={styles.headerActions}>
            {loggedIn ? (
              <Pressable
                style={styles.profileButton}
                onPress={() => router.push("/(tabs)/profile")}
                accessibilityRole="button"
                accessibilityLabel={t("openProfile")}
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
              <>
                <Pressable
                  onPress={() => router.push("/login")}
                  style={styles.navLoginBtn}
                  accessibilityRole="button"
                  accessibilityLabel={t("loginBtn")}
                >
                  <Ionicons name="log-in-outline" size={16} color={colors.accent} />
                  {!layout.isSmallPhone && <Text style={styles.navLoginText}>{t("loginBtn")}</Text>}
                </Pressable>
                <Pressable
                  onPress={() => router.push("/role-select")}
                  style={styles.becomeArtistPill}
                  accessibilityRole="button"
                  accessibilityLabel={t("homeJoinArtist")}
                >
                  <Ionicons name="color-palette-outline" size={14} color={colors.accentText} />
                  {!layout.isSmallPhone && <Text style={styles.becomeArtistPillText}>{t("join")}</Text>}
                </Pressable>
                <Pressable
                  onPress={() => router.push("/settings")}
                  style={styles.settingsHeaderBtn}
                  accessibilityRole="button"
                  accessibilityLabel={t("settingsTitle")}
                >
                  <Ionicons name="settings-outline" size={17} color={colors.text} />
                </Pressable>
              </>
            )}
            <LanguageSwitcher />
          </View>
        </View>

        {!layout.isPhone && (
          <View style={styles.headerNav}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.headerNavContent}>
              {[
                { key: "navHome", section: "home", icon: "home-outline" },
                { key: "navDiscover", section: "artworks", icon: "compass-outline" },
                { key: "navCategories", section: "categories", icon: "grid-outline" },
                { key: "artistsNav", section: "artists", icon: "people-outline" },
                { key: "navAbout", section: "about", icon: "information-circle-outline" },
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
                  <Ionicons name={item.icon as any} size={16} color={colors.textMuted} />
                  <Text style={styles.headerNavText}>{t(item.key)}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        )}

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
          <Pressable
            style={styles.filterButton}
            onPress={() => setFilterVisible(true)}
            accessibilityRole="button"
            accessibilityLabel={t("filtersTitle")}
          >
            <Ionicons name="options-outline" size={20} color={colors.accent} />
            {activeFilterCount > 0 && (
              <View style={styles.filterBadge}>
                <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
              </View>
            )}
          </Pressable>
        </View>

        <View style={styles.galleryStatus}>
          {activeSpotlights.length > 0
            ? <View style={styles.galleryStatusDot} />
            : <Ionicons name={dailyDiscovery ? "sparkles-outline" : "time-outline"} size={12} color={colors.accent} />}
          <Text style={styles.galleryStatusText} numberOfLines={1}>
            {activeSpotlights.length
              ? t("todayAtFnaad", { count: String(activeSpotlights.length) })
              : dailyDiscovery
                ? t("dailyDiscoveryStatus")
                : t("dailyDiscoveryEmptySubtitle")}
          </Text>
        </View>

        <HomeFilterModal
          visible={filterVisible}
          onClose={() => setFilterVisible(false)}
          selectedRegion={selectedRegion}
          onSelectRegion={setSelectedRegion}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          selectedMood={selectedMood}
          onSelectMood={setSelectedMood}
          selectedSort={selectedSort}
          onSelectSort={setSelectedSort}
          onClearAll={clearAllFilters}
          colors={colors}
          t={t}
        />

        <StoryViewerModal
          visible={activeStoryAuthorId !== null && !!activeStory}
          activeStory={activeStory}
          activeStoryGroup={activeStoryGroup}
          activeStoryIndex={activeStoryIndex}
          storyComments={storyComments}
          storyCommentsVisible={storyCommentsVisible}
          storyCommentsLoading={storyCommentsLoading}
          storyCommentText={storyCommentText}
          storyCommentSending={storyCommentSending}
          storyLikeSaving={storyLikeSaving}
          storyActionSaving={storyActionSaving}
          storyActionError={storyActionError}
          colors={colors}
          layout={layout}
          t={t}
          onClose={() => setActiveStoryAuthorId(null)}
          onPrevious={handlePreviousStory}
          onNext={handleNextStory}
          onToggleLike={() => void handleToggleStoryLike()}
          onToggleComments={() => void openStoryComments()}
          onChangeCommentText={setStoryCommentText}
          onSubmitComment={() => void submitStoryComment()}
          onShare={shareActiveStory}
          onReshare={() => void reshareActiveStory()}
          onReport={(reason) => void submitStoryReport(reason)}
          onDelete={() => void deleteActiveStory()}
          isStoryOwner={!!activeStory && activeStory.author_id === user?.id}
          canReshare={!!activeStory && activeStory.author_id !== user?.id}
          onVisitArtist={(artistId) => {
            setActiveStoryAuthorId(null);
            router.push(`/artist/${artistId}`);
          }}
          onVisitArtwork={(productId) => {
            setActiveStoryAuthorId(null);
            router.push(`/product/${productId}`);
          }}
        />

        <StoryComposerModal
          visible={storyComposerVisible}
          colors={colors}
          layout={layout}
          t={t}
          onClose={() => setStoryComposerVisible(false)}
          onPublish={async (media, caption, backgroundColor, onUploadProgress) => {
            if (!loggedIn) {
              router.push("/login");
              throw new Error(t("storyPublishFailed"));
            }
            if (!isOnline) {
              notifyOffline(t("offlineActionComment") || "post a story");
              throw new Error(t("storyPublishFailed"));
            }
            const { data } = await publishStoryMedia(media, caption, backgroundColor, onUploadProgress);
            setStories((current) => [data, ...current.filter((story) => story.id !== data.id)]);
          }}
        />

        {initialLoading && products.length === 0 ? (
          <View style={styles.skeletonGrid}>
            {Array.from({ length: 6 }).map((_, index) => (
              <SkeletonCard key={index} cardWidth={cardWidth} colors={colors} />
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
            onEndReached={loadMoreProducts}
            onEndReachedThreshold={0.4}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
            ListHeaderComponent={
              <View style={styles.discoveryHeader}>
                {!hasActiveSearchOrFilter && (loggedIn || storyAuthors.length > 0) && (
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
                        {!loggedIn ? (
                          <Pressable
                            style={styles.heroSecondaryButton}
                            onPress={() => router.push("/role-select")}
                            accessibilityRole="button"
                          >
                            <Text style={styles.heroSecondaryButtonText}>{t("homeJoinArtist")}</Text>
                          </Pressable>
                        ) : user?.is_artist ? (
                          <Pressable
                            style={styles.heroSecondaryButton}
                            onPress={() => router.push("/add-product")}
                            accessibilityRole="button"
                          >
                            <Text style={styles.heroSecondaryButtonText}>{t("publishArtwork")}</Text>
                          </Pressable>
                        ) : (
                          <Pressable
                            style={styles.heroSecondaryButton}
                            onPress={() => router.push("/request-commission")}
                            accessibilityRole="button"
                          >
                            <Text style={styles.heroSecondaryButtonText}>{t("requestCommissionTitle")}</Text>
                          </Pressable>
                        )}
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
                          resizeMode="cover"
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
                            <Text style={styles.heroArtworkAvailability}>
                              {`${formatPrice(dailyDiscovery.price_xaf, language)} XAF`}
                            </Text>
                          ) : (
                            <Text style={styles.heroArtworkAvailability}>{t("priceOnRequest")}</Text>
                          )}
                        </View>
                      ) : null}
                    </Pressable>
                  </View>
                )}

                <View onLayout={recordSectionOffset("categories")} style={styles.compactSection}>
                  {!hasActiveSearchOrFilter && <Text style={styles.sectionTitle}>{t("homeCategoriesTitle")}</Text>}
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.horizontalChipRail}>
                    {CATEGORIES.map((category) => {
                      const active = selectedCategory === category.value;
                      return (
                        <Pressable
                          key={category.value || "all"}
                          onHoverIn={() => setActiveHomeControl(`category-${category.value}`)}
                          onHoverOut={() => setActiveHomeControl(null)}
                          style={({ pressed }) => [
                            styles.homeCategoryChip,
                            active && styles.homeCategoryChipSelected,
                            (pressed || activeHomeControl === `category-${category.value}`) && styles.interactiveOutline,
                          ]}
                          onPress={() => {
                            setSelectedCategory(active && category.value !== "" ? "" : category.value);
                          }}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                        >
                          <Text style={[styles.homeCategoryText, active && styles.homeCategoryTextSelected]}>
                            {t(category.labelKey)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                </View>

                {!hasActiveSearchOrFilter && (
                  <View style={styles.storiesSection}>
                    <Text style={styles.sectionTitle}>{t("studioStoriesTitle")}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.storiesRail}>
                      {loggedIn && (
                        <Pressable
                          style={styles.storyArtistButton}
                          onPress={() => setStoryComposerVisible(true)}
                          accessibilityRole="button"
                          accessibilityLabel={t("yourStory")}
                        >
                          <View style={[styles.storyRing, styles.addStoryRing]}>
                            {user?.profile_photo ? (
                              <Image source={{ uri: resolveMediaUrl(user.profile_photo)! }} style={styles.storyAvatar} />
                            ) : (
                              <View style={styles.storyAvatarFallback}>
                                <Ionicons name="add" size={26} color={colors.accent} />
                              </View>
                            )}
                            <View style={styles.addStoryBadge}>
                              <Ionicons name="add" size={13} color={colors.accentText} />
                            </View>
                          </View>
                          <Text style={styles.storyArtistLabel} numberOfLines={1}>{t("yourStory")}</Text>
                        </Pressable>
                      )}
                      {storyAuthors.map((author) => (
                        <Pressable
                          key={author.authorId}
                          style={styles.storyArtistButton}
                          onPress={() => {
                            setActiveStoryAuthorId(author.authorId);
                            setActiveStoryIndex(0);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={t("viewStory", { author: author.authorName })}
                        >
                          <View style={[
                            styles.storyRing,
                            author.media.some((story) => !viewedStoryIds.has(story.id))
                              ? styles.storyRingUnseen
                              : styles.storyRingSeen,
                          ]}>
                            {author.media.slice(0, 4).map((story, index) => (
                              <View
                                key={`segment-${story.id}`}
                                style={[
                                  styles.storyRingSegment,
                                  index === 0 && styles.storyRingSegmentTop,
                                  index === 1 && styles.storyRingSegmentRight,
                                  index === 2 && styles.storyRingSegmentBottom,
                                  index === 3 && styles.storyRingSegmentLeft,
                                  viewedStoryIds.has(story.id) && styles.storyRingSegmentSeen,
                                ]}
                              />
                            ))}
                            {author.authorAvatar ? (
                              <Image source={{ uri: resolveMediaUrl(author.authorAvatar)! }} style={styles.storyAvatar} />
                            ) : (
                              <View style={styles.storyAvatarFallback}>
                                <Text style={styles.storyAvatarInitial}>{author.authorName.slice(0, 1).toUpperCase()}</Text>
                              </View>
                            )}
                            {author.media.some((story) => story.media_type === "video") && (
                              <View style={styles.storyVideoBadge}>
                                <Ionicons name="play" size={10} color={colors.accentText} />
                              </View>
                            )}
                          </View>
                          <Text style={styles.storyArtistLabel} numberOfLines={1}>{author.authorName}</Text>
                        </Pressable>
                      ))}
                    </ScrollView>
                  </View>
                )}

                {!hasActiveSearchOrFilter && featuredArtists.length > 0 && (
                  <View onLayout={recordSectionOffset("artists")} style={styles.homeSection}>
                    <Text style={styles.sectionTitle}>{t("homeArtistsTitle")}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.featuredArtistRail}>
                      {featuredArtists.map((artist) => {
                        const backdropPath =
                          artist.featured_artwork_image ||
                          fallbackArtworkByArtist.get(artist.id) ||
                          artist.avatar;
                        const backdropUrl = resolveMediaUrl(backdropPath || undefined);
                        const presence = formatArtistPresence({
                          isOnline: artist.is_online,
                          lastSeen: artist.last_seen,
                          language,
                          nowMs: minuteTick,
                          t,
                        });
                        return (
                          <Pressable
                            key={artist.id}
                            onHoverIn={() => setActiveHomeControl(`artist-${artist.id}`)}
                            onHoverOut={() => setActiveHomeControl(null)}
                            style={({ pressed }) => [
                              styles.featuredArtistCard,
                              artist.is_artist_of_week && styles.featuredArtistCardHighlight,
                              (pressed || activeHomeControl === `artist-${artist.id}`) && styles.interactiveOutline,
                            ]}
                            onPress={() => router.push(`/artist/${artist.id}`)}
                            accessibilityRole="button"
                            accessibilityLabel={
                              presence
                                ? `${t("meetArtist")}: ${artist.brand_name}, ${presence.detailLabel}`
                                : `${t("meetArtist")}: ${artist.brand_name}`
                            }
                          >
                            {backdropUrl ? (
                              <View pointerEvents="none" style={styles.featuredArtistBackdrop}>
                                <Image
                                  source={{ uri: backdropUrl }}
                                  style={styles.featuredArtistBackdropImage}
                                  resizeMode="cover"
                                  blurRadius={Platform.OS === "web" ? 4 : 6}
                                />
                                <View style={styles.featuredArtistBackdropScrim} />
                              </View>
                            ) : (
                              <View pointerEvents="none" style={styles.featuredArtistBackdropFallback}>
                                <Text style={styles.featuredArtistBackdropMonogram}>
                                  {artist.brand_name.slice(0, 1).toUpperCase()}
                                </Text>
                              </View>
                            )}

                            <View style={styles.featuredArtistForeground}>
                              <View style={styles.featuredArtistAvatarWrap}>
                                {artist.avatar ? (
                                  <Image
                                    source={{ uri: resolveMediaUrl(artist.avatar)! }}
                                    style={[
                                      styles.featuredArtistAvatar,
                                      artist.is_online && styles.featuredArtistAvatarLive,
                                    ]}
                                  />
                                ) : (
                                  <View
                                    style={[
                                      styles.featuredArtistAvatar,
                                      styles.featuredArtistAvatarFallback,
                                      artist.is_online && styles.featuredArtistAvatarLive,
                                    ]}
                                  >
                                    <Text style={styles.featuredArtistInitial}>
                                      {artist.brand_name.slice(0, 1).toUpperCase()}
                                    </Text>
                                  </View>
                                )}
                                {artist.is_online && <View style={styles.featuredArtistCornerDot} />}
                              </View>

                              <View style={styles.featuredArtistNameRow}>
                                <Text style={styles.featuredArtistName} numberOfLines={1}>
                                  {artist.brand_name}
                                </Text>
                                {artist.is_verified && <Ionicons name="checkmark-circle" size={13} color="#5FA779" />}
                              </View>

                              {presence ? (
                                presence.isOnline ? (
                                  <View style={styles.artistLiveBadge}>
                                    <View style={styles.artistLiveDot} />
                                    <Text style={styles.artistLiveText} numberOfLines={1}>
                                      {presence.shortLabel}
                                    </Text>
                                  </View>
                                ) : (
                                  <View style={styles.artistLastSeenBadge}>
                                    <Ionicons name="time-outline" size={10} color={colors.textMuted} />
                                    <Text style={styles.artistLastSeenText} numberOfLines={1}>
                                      {presence.shortLabel}
                                    </Text>
                                  </View>
                                )
                              ) : null}

                              {artist.region_display ? (
                                <Text style={styles.featuredArtistLocation} numberOfLines={1}>
                                  {artist.region_display}
                                </Text>
                              ) : null}
                            </View>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>
                )}

                {!hasActiveSearchOrFilter && (
                  <>
                    <Text style={styles.sectionTitle}>{t("findYourMood")}</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.moodRow}>
                      {MOODS.map((mood) => {
                        const selected = selectedMood === mood.value;
                        return (
                          <Pressable
                            key={mood.value}
                            style={[styles.moodChip, selected && styles.moodChipSelected]}
                            onPress={() => setSelectedMood(selected ? "" : mood.value)}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                          >
                            <Ionicons
                              name={mood.icon as any}
                              size={16}
                              color={selected ? colors.accentText : colors.accent}
                            />
                            <Text style={[styles.moodText, selected && styles.moodTextSelected]}>
                              {t(mood.labelKey)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>

                    <View style={styles.trustBanner}>
                      <Ionicons name="shield-checkmark-outline" size={20} color={colors.accent} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.trustTitle}>{t("originalArtMaker")}</Text>
                        <Text style={styles.trustText}>{t("passportAvailable")}</Text>
                      </View>
                    </View>

                    {user?.is_artist ? (
                      <Pressable style={styles.commissionCta} onPress={() => router.push("/(tabs)/artist")}>
                        <Ionicons name="color-palette-outline" size={20} color={colors.accentText} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.commissionCtaTitle}>{t("openStudio")}</Text>
                          <Text style={styles.commissionCtaText}>{t("publishArtwork")}</Text>
                        </View>
                        <Ionicons name="arrow-forward" size={17} color={colors.accentText} />
                      </Pressable>
                    ) : (
                      <Pressable style={styles.commissionCta} onPress={() => router.push(loggedIn ? "/request-commission" : "/login")}>
                        <Ionicons name="create-outline" size={20} color={colors.accentText} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.commissionCtaTitle}>{t("requestCommissionTitle")}</Text>
                          <Text style={styles.commissionCtaText}>{t("requestCommissionSubtitle")}</Text>
                        </View>
                        <Ionicons name="arrow-forward" size={17} color={colors.accentText} />
                      </Pressable>
                    )}
                  </>
                )}

                {hasActiveSearchOrFilter && (
                  <View style={styles.activeFiltersBar}>
                    <Text style={styles.resultsText}>
                      {t("resultsFound", { count: String(totalCount) })}
                    </Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.activeChipsRail}>
                      {debouncedSearch ? (
                        <Pressable style={styles.activeChip} onPress={() => setSearchText("")}>
                          <Text style={styles.activeChipText}>“{debouncedSearch}”</Text>
                          <Ionicons name="close" size={13} color={colors.accentText} />
                        </Pressable>
                      ) : null}
                      {activeCategoryLabel ? (
                        <Pressable style={styles.activeChip} onPress={() => setSelectedCategory("")}>
                          <Text style={styles.activeChipText}>{t(activeCategoryLabel)}</Text>
                          <Ionicons name="close" size={13} color={colors.accentText} />
                        </Pressable>
                      ) : null}
                      {activeRegionLabel ? (
                        <Pressable style={styles.activeChip} onPress={() => setSelectedRegion("")}>
                          <Text style={styles.activeChipText}>{activeRegionLabel}</Text>
                          <Ionicons name="close" size={13} color={colors.accentText} />
                        </Pressable>
                      ) : null}
                      {activeMoodLabel ? (
                        <Pressable style={styles.activeChip} onPress={() => setSelectedMood("")}>
                          <Text style={styles.activeChipText}>{t(activeMoodLabel)}</Text>
                          <Ionicons name="close" size={13} color={colors.accentText} />
                        </Pressable>
                      ) : null}
                      {activeSortLabel ? (
                        <Pressable style={styles.activeChip} onPress={() => setSelectedSort("newest")}>
                          <Text style={styles.activeChipText}>{t(activeSortLabel)}</Text>
                          <Ionicons name="close" size={13} color={colors.accentText} />
                        </Pressable>
                      ) : null}
                      <Pressable style={styles.clearAllInlineBtn} onPress={clearAllFilters}>
                        <Text style={styles.clearAllInlineText}>{t("filterClearAll")}</Text>
                      </Pressable>
                    </ScrollView>
                  </View>
                )}

                <View onLayout={recordSectionOffset("artworks")} style={styles.artworksHeading}>
                  <View style={styles.artworksTitleRow}>
                    <Text style={styles.sectionTitle}>{t("homeArtworksTitle")}</Text>
                    {filtering && <ActivityIndicator size="small" color={colors.accent} />}
                  </View>
                  {!hasActiveSearchOrFilter && <Text style={styles.artworksSubtitle}>{t("homeArtworksSubtitle")}</Text>}
                </View>
              </View>
            }
            ListFooterComponent={
              <View>
                {loadingMore && (
                  <View style={styles.loadingMoreWrap}>
                    <ActivityIndicator size="small" color={colors.accent} />
                    <Text style={styles.loadingMoreText}>{t("loadingMoreArtworks")}</Text>
                  </View>
                )}

                {!hasActiveSearchOrFilter && (
                  <View onLayout={recordSectionOffset("about")} style={styles.aboutSection}>
                    <Text style={styles.sectionTitle}>{t("navAbout")}</Text>
                    <Text style={styles.aboutText}>{t("homeAboutDescription")}</Text>
                    {!loggedIn && (
                      <Pressable
                        style={styles.aboutJoinButton}
                        onPress={() => router.push("/role-select")}
                        accessibilityRole="button"
                      >
                        <Text style={styles.aboutJoinButtonText}>{t("joinAsArtistBannerTitle")} · {t("homeJoinArtist")}</Text>
                        <Ionicons name="arrow-forward" size={14} color={colors.accentText} />
                      </Pressable>
                    )}
                  </View>
                )}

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
                    <Pressable onPress={() => router.push("/how-it-works")} style={styles.footerLink} accessibilityRole="button">
                      <Text style={styles.footerLinkText}>{t("howFnaadWorks")}</Text>
                    </Pressable>
                    <Pressable onPress={() => router.push("/terms")} style={styles.footerLink} accessibilityRole="button">
                      <Text style={styles.footerLinkText}>{t("footerTerms")}</Text>
                    </Pressable>
                    <Pressable onPress={() => router.push("/privacy")} style={styles.footerLink} accessibilityRole="button">
                      <Text style={styles.footerLinkText}>{t("footerPrivacy")}</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            }
            ListEmptyComponent={() => {
              if (filtering) {
                return (
                  <View style={styles.skeletonGrid}>
                    {Array.from({ length: 4 }).map((_, index) => (
                      <SkeletonCard key={index} cardWidth={cardWidth} colors={colors} />
                    ))}
                  </View>
                );
              }
              if (apiError) {
                return (
                  <View style={styles.emptyWrap}>
                    <Ionicons name="cloud-offline-outline" size={48} color={colors.accent} />
                    <Text style={[styles.emptyTitle, { color: colors.text, fontWeight: "700", fontSize: 16, marginTop: 12 }]}>
                      {t("homeArtworksErrorTitle")}
                    </Text>
                    <Text style={styles.emptyErrorSubtitle}>
                      {t("homeArtworksErrorDescription")}
                    </Text>
                    <Pressable onPress={onRefresh} style={styles.retryButton}>
                      <Text style={styles.retryButtonText}>{t("retry")}</Text>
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
                  {hasActiveSearchOrFilter ? (
                    <Pressable onPress={clearAllFilters} style={[styles.clearSearchAction, { borderColor: colors.border }]}>
                      <Text style={styles.clearSearchActionText}>{t("filterClearAll")}</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            }}
            renderItem={({ item }) => (
              <ArtworkCard
                item={item}
                cardWidth={cardWidth}
                isFavorited={favoriteIds.has(item.id)}
                isSmallPhone={layout.isSmallPhone}
                colors={colors}
                fonts={fonts}
                mode={mode}
                language={language}
                t={t}
                onPress={handleOpenProduct}
                onToggleFavorite={handleToggleFavorite}
                onShare={setShareProduct}
              />
            )}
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
  fonts: ReturnType<typeof useTheme>["fonts"],
  mode: "light" | "dark"
) {
  const listGap = layout.isTablet ? 14 : 0;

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
      gap: layout.isSmallPhone ? 6 : 10,
    },
    brandLockup: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "flex-start",
      gap: layout.isSmallPhone ? 6 : 8,
      minWidth: 0,
    },
    brandLogo: { width: layout.isSmallPhone ? 28 : 32, height: layout.isSmallPhone ? 28 : 32 },
    brandCopy: { flex: 1, alignItems: "flex-start", minWidth: 0 },
    brandName: {
      color: colors.text,
      fontFamily: fonts.display,
      fontSize: layout.isSmallPhone ? 16 : 18,
      fontWeight: "800",
      letterSpacing: layout.isSmallPhone ? 1.2 : 2,
    },
    brandSubtitle: {
      color: colors.accent,
      fontSize: layout.isSmallPhone ? 10 : 11,
      fontWeight: "700",
      marginTop: 1,
    },
    headerActions: { flexDirection: "row", alignItems: "center", gap: layout.isSmallPhone ? 6 : 8, flexShrink: 0 },
    headerNav: { width: "100%", marginBottom: 4 },
    headerNavContent: { minWidth: "100%", flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 2 },
    headerNavItem: { minHeight: 38, flexDirection: "row", alignItems: "center", gap: 6, justifyContent: "center", paddingHorizontal: 12, borderRadius: RADIUS.pill },
    headerNavItemInteractive: { backgroundColor: colors.surface },
    headerNavText: { color: colors.textMuted, fontSize: 12, fontWeight: "700" },
    navLoginBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      minWidth: 38,
      minHeight: 38,
      paddingHorizontal: layout.isSmallPhone ? 9 : 12,
      borderRadius: 19,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    navLoginText: { color: colors.text, fontSize: 12, fontWeight: "700" },
    becomeArtistPill: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      minWidth: 38,
      minHeight: 38,
      backgroundColor: colors.accent,
      paddingHorizontal: layout.isSmallPhone ? 9 : 12,
      borderRadius: 19,
    },
    becomeArtistPillText: { color: colors.accentText, fontSize: 12, fontWeight: "800" },
    settingsHeaderBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      alignItems: "center",
      justifyContent: "center",
    },
    profileButton: { width: 38, height: 38, borderRadius: 19, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", overflow: "hidden" },
    profileImage: { width: 38, height: 38, borderRadius: 19 },
    profileInitial: { fontSize: 15, fontWeight: "800" },
    searchRow: { flexDirection: "row", alignItems: "center", gap: layout.isSmallPhone ? 6 : 10, marginTop: 6 },
    searchWrap: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      backgroundColor: colors.surface,
      borderRadius: RADIUS.pill,
      paddingHorizontal: layout.isSmallPhone ? 10 : 14,
      height: 44,
      borderWidth: 1,
      borderColor: colors.border,
    },
    searchIcon: { marginRight: layout.isSmallPhone ? 6 : 8 },
    searchInput: { flex: 1, color: colors.text, fontSize: 14 },
    clearSearchBtn: { marginLeft: 4 },
    filterButton: {
      width: 44,
      height: 44,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.surface,
    },
    filterBadge: {
      position: "absolute",
      top: -5,
      right: -5,
      backgroundColor: colors.accent,
      borderRadius: 8,
      minWidth: 18,
      height: 18,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 5,
    },
    filterBadgeText: { color: colors.accentText, fontSize: 10, fontWeight: "700" },
    galleryStatus: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 8, marginBottom: 2 },
    galleryStatusDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#5FA779" },
    galleryStatusText: { flex: 1, minWidth: 0, color: colors.textMuted, fontSize: 11, lineHeight: 16, fontWeight: "600" },
    productList: { flex: 1, width: "100%", marginTop: 2 },
    listContent: { paddingTop: 10, paddingBottom: 28 },
    discoveryHeader: { width: "100%", paddingBottom: 4 },
    welcomeHero: {
      flexDirection: "row",
      backgroundColor: colors.surface,
      borderRadius: 24,
      padding: layout.isPhone ? 16 : 24,
      marginTop: 8,
      marginBottom: 22,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: "hidden",
      position: "relative",
    },
    editorialHero: { alignItems: "stretch", minHeight: layout.isPhone ? 0 : 340, gap: layout.isPhone ? 18 : 30, backgroundColor: colors.background },
    editorialHeroMobile: { flexDirection: "column" },
    heroContent: { flex: 1, justifyContent: "center", zIndex: 1, minWidth: 0 },
    heroContentMobile: { flexGrow: 0, flexShrink: 0, flexBasis: "auto", width: "100%" },
    heroEyebrow: { color: colors.accent, fontSize: 10, fontWeight: "800", letterSpacing: 1.5, lineHeight: 16 },
    heroTitle: { color: colors.text, fontFamily: fonts.display, fontSize: layout.isPhone ? 28 : 40, lineHeight: layout.isPhone ? 34 : 48, fontWeight: "700", marginTop: 8 },
    heroSubtitle: { color: colors.textMuted, fontSize: layout.isPhone ? 14 : 16, lineHeight: layout.isPhone ? 21 : 24, marginTop: 10, maxWidth: 480 },
    heroActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, marginTop: 14 },
    heroButton: { alignSelf: "flex-start", minHeight: 42, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 7, backgroundColor: colors.accent, borderRadius: RADIUS.pill, paddingVertical: 10, paddingHorizontal: 16 },
    heroButtonText: { color: colors.accentText, fontSize: 12, fontWeight: "800" },
    heroSecondaryButton: { minHeight: 42, justifyContent: "center", paddingHorizontal: 14, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    heroSecondaryButtonText: { color: colors.text, fontSize: 12, fontWeight: "700" },
    heroArtwork: { width: "42%", minHeight: 290, borderRadius: 18, overflow: "hidden", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, justifyContent: "center" },
    heroArtworkMobile: { width: "100%", minHeight: 240 },
    heroArtworkImage: { width: "100%", height: layout.isPhone ? 220 : 280, backgroundColor: colors.surface },
    heroArtworkCaption: { paddingHorizontal: 14, paddingVertical: 11, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
    heroArtworkTitle: { color: colors.text, fontFamily: fonts.display, fontSize: 15, fontWeight: "700" },
    heroArtworkArtist: { color: colors.textMuted, fontSize: 11, marginTop: 3 },
    heroArtworkAvailability: { color: colors.accent, fontSize: 12, fontWeight: "800", marginTop: 6 },
    heroImageFallback: { flex: 1, minHeight: 220, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
    sectionTitle: { color: colors.text, fontSize: 16, fontWeight: "800", marginBottom: 9 },
    compactSection: { marginBottom: 18 },
    horizontalChipRail: { gap: 8, paddingRight: 8 },
    homeSection: { marginBottom: 22 },
    homeCategoryChip: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "center", paddingHorizontal: 14, borderRadius: RADIUS.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
    homeCategoryChipSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
    homeCategoryText: { color: colors.text, fontSize: 12, fontWeight: "700" },
    homeCategoryTextSelected: { color: colors.accentText },
    featuredArtistRail: { gap: 12, paddingVertical: 2, paddingRight: 8 },
    featuredArtistCard: {
      width: 156,
      minHeight: 164,
      alignItems: "center",
      justifyContent: "center",
      padding: 13,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
      overflow: "hidden",
      position: "relative",
    },
    featuredArtistCardHighlight: {
      borderColor: colors.accent,
    },
    featuredArtistBackdrop: {
      ...StyleSheet.absoluteFill,
    },
    featuredArtistBackdropImage: {
      ...StyleSheet.absoluteFill,
      width: "100%",
      height: "100%",
      opacity: mode === "dark" ? 0.36 : 0.34,
      transform: [{ scale: 1.08 }],
    },
    featuredArtistBackdropScrim: {
      ...StyleSheet.absoluteFill,
      backgroundColor: mode === "dark" ? "rgba(18, 15, 24, 0.42)" : "rgba(255, 255, 255, 0.44)",
    },
    featuredArtistBackdropFallback: {
      ...StyleSheet.absoluteFill,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(201, 162, 75, 0.08)",
    },
    featuredArtistBackdropMonogram: {
      color: colors.accent,
      fontFamily: fonts.display,
      fontSize: 96,
      fontWeight: "800",
      opacity: 0.1,
    },
    featuredArtistForeground: {
      width: "100%",
      alignItems: "center",
      zIndex: 1,
    },
    featuredArtistAvatarWrap: {
      position: "relative",
      marginBottom: 8,
    },
    featuredArtistAvatar: {
      width: 60,
      height: 60,
      borderRadius: 30,
      borderWidth: 2,
      borderColor: colors.surface,
    },
    featuredArtistAvatarLive: {
      borderColor: "#39D98A",
    },
    featuredArtistCornerDot: {
      position: "absolute",
      right: 1,
      bottom: 1,
      width: 13,
      height: 13,
      borderRadius: 7,
      backgroundColor: "#39D98A",
      borderWidth: 2,
      borderColor: colors.surface,
    },
    featuredArtistAvatarFallback: {
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.background,
    },
    featuredArtistInitial: { color: colors.accent, fontFamily: fonts.display, fontSize: 22, fontWeight: "700" },
    featuredArtistNameRow: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, width: "100%" },
    featuredArtistName: { flexShrink: 1, color: colors.text, fontSize: 12, fontWeight: "800", textAlign: "center" },
    artistLiveBadge: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "center",
      gap: 4,
      marginTop: 5,
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: "#173D2A",
      maxWidth: "100%",
    },
    artistLiveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#39D98A" },
    artistLiveText: { color: "#79F2B4", fontSize: 9.5, fontWeight: "800", letterSpacing: 0.4, flexShrink: 1 },
    artistLastSeenBadge: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "center",
      gap: 3,
      marginTop: 5,
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: mode === "dark" ? "rgba(26, 23, 32, 0.78)" : "rgba(255, 255, 255, 0.78)",
      borderWidth: 1,
      borderColor: colors.border,
      maxWidth: "100%",
    },
    artistLastSeenText: { color: colors.textMuted, fontSize: 9.5, fontWeight: "700", flexShrink: 1 },
    featuredArtistLocation: { width: "100%", color: colors.textMuted, fontSize: 10, fontWeight: "600", textAlign: "center", marginTop: 4 },
    storiesSection: { marginBottom: 20 },
    storiesRail: { gap: 14, paddingVertical: 3, paddingHorizontal: 2 },
    storyArtistButton: { width: 70, alignItems: "center", gap: 5 },
    storyRing: { width: 62, height: 62, borderRadius: 31, borderWidth: 2, padding: 3, position: "relative" },
    storyRingUnseen: { borderColor: colors.accent },
    storyRingSeen: { borderColor: colors.border },
    storyRingSegment: { position: "absolute", backgroundColor: colors.accent, borderRadius: 3, zIndex: 2 },
    storyRingSegmentSeen: { backgroundColor: colors.border },
    storyRingSegmentTop: { width: 16, height: 3, top: -2, left: 21 },
    storyRingSegmentRight: { width: 3, height: 16, right: -2, top: 21 },
    storyRingSegmentBottom: { width: 16, height: 3, bottom: -2, left: 21 },
    storyRingSegmentLeft: { width: 3, height: 16, left: -2, top: 21 },
    addStoryRing: { borderColor: colors.border },
    addStoryBadge: { position: "absolute", right: -3, bottom: -3, width: 22, height: 22, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent, borderWidth: 2, borderColor: colors.background },
    storyAvatar: { width: "100%", height: "100%", borderRadius: 28 },
    storyAvatarFallback: { width: "100%", height: "100%", borderRadius: 28, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
    storyAvatarInitial: { color: colors.accent, fontSize: 21, fontWeight: "800" },
    storyVideoBadge: { position: "absolute", right: -2, bottom: -1, width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent, borderWidth: 2, borderColor: colors.background },
    storyArtistLabel: { maxWidth: 70, color: colors.textMuted, fontSize: 10, fontWeight: "700", textAlign: "center" },
    moodRow: { gap: 8, paddingBottom: 16 },
    moodChip: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: RADIUS.pill, paddingVertical: 9, paddingHorizontal: 13 },
    moodChipSelected: { borderColor: colors.accent, backgroundColor: colors.accent },
    moodText: { color: colors.text, fontSize: 12, fontWeight: "700" },
    moodTextSelected: { color: colors.accentText },
    trustBanner: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: 12, marginBottom: 14 },
    trustTitle: { color: colors.text, fontSize: 12, fontWeight: "800" },
    trustText: { color: colors.textMuted, fontSize: 11, marginTop: 3 },
    commissionCta: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, backgroundColor: colors.accent, padding: 14, marginBottom: 18 },
    commissionCtaTitle: { color: colors.accentText, fontSize: 13, fontWeight: "800" },
    commissionCtaText: { color: colors.accentText, opacity: 0.85, fontSize: 11, marginTop: 3 },
    activeFiltersBar: { marginBottom: 14, gap: 8 },
    resultsText: { color: colors.textMuted, fontSize: 12, fontWeight: "700" },
    activeChipsRail: { gap: 8, alignItems: "center" },
    activeChip: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: colors.accent, borderRadius: RADIUS.pill, paddingVertical: 6, paddingHorizontal: 11 },
    activeChipText: { color: colors.accentText, fontSize: 11, fontWeight: "700" },
    clearAllInlineBtn: { borderWidth: 1, borderColor: colors.border, borderRadius: RADIUS.pill, paddingVertical: 6, paddingHorizontal: 11, backgroundColor: colors.surface },
    clearAllInlineText: { color: colors.textMuted, fontSize: 11, fontWeight: "700" },
    artworksHeading: { marginTop: 6, marginBottom: 12 },
    artworksTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    artworksSubtitle: { color: colors.textMuted, fontSize: 12, lineHeight: 18, marginTop: -4 },
    aboutSection: { padding: layout.isPhone ? 16 : 20, marginTop: 12, marginBottom: 16, borderRadius: 16, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 10 },
    aboutText: { color: colors.textMuted, fontSize: 13, lineHeight: 20 },
    aboutJoinButton: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: colors.accent, borderRadius: RADIUS.pill, paddingVertical: 9, paddingHorizontal: 14 },
    aboutJoinButtonText: { color: colors.accentText, fontSize: 12, fontWeight: "800" },
    loadingMoreWrap: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 16 },
    loadingMoreText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
    footer: { width: "100%", marginTop: 12, paddingTop: 20, paddingBottom: 32, borderTopWidth: 1, borderTopColor: colors.border, flexDirection: layout.isPhone ? "column" : "row", alignItems: layout.isPhone ? "stretch" : "center", justifyContent: "space-between", gap: 14 },
    footerBrand: { flexDirection: "row", alignItems: "center", gap: 8 },
    footerLogo: { width: 28, height: 28 },
    footerBrandName: { color: colors.text, fontFamily: fonts.display, fontSize: 15, fontWeight: "800", letterSpacing: 1.2 },
    footerLinks: { width: layout.isPhone ? "100%" : undefined, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: layout.isPhone ? 0 : 4 },
    footerLink: { minHeight: 44, justifyContent: "center", paddingHorizontal: layout.isPhone ? 2 : 8, width: layout.isPhone ? "50%" : undefined },
    footerLinkText: { color: colors.textMuted, fontSize: layout.isPhone ? 13 : 11, fontWeight: "600" },
    interactiveOutline: { borderColor: colors.accent },
    productRow: { columnGap: listGap, justifyContent: "space-between" },
    skeletonGrid: { flexDirection: "row", flexWrap: "wrap", columnGap: listGap, justifyContent: "space-between", paddingTop: 12 },
    clearSearchAction: { marginTop: 16, borderWidth: 1, borderRadius: 999, paddingVertical: 9, paddingHorizontal: 20 },
    clearSearchActionText: { color: colors.text, fontSize: 13, fontWeight: "700" },
    retryButton: { marginTop: 16, backgroundColor: colors.accent, borderRadius: 999, paddingHorizontal: 22, paddingVertical: 10 },
    retryButtonText: { color: colors.accentText, fontSize: 13, fontWeight: "700" },
    emptyWrap: { alignItems: "center", justifyContent: "center", paddingTop: 64, paddingBottom: 40, paddingHorizontal: 32 },
    emptyTitle: { color: colors.textMuted, fontSize: 14, marginTop: 14, textAlign: "center", fontWeight: "600" },
    emptyErrorSubtitle: { textAlign: "center", color: colors.textMuted, fontSize: 13, marginTop: 6, lineHeight: 18, maxWidth: 280 },
    loadingWrap: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
  });
}
