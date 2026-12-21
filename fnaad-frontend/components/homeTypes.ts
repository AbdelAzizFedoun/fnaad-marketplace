import type { LanguageCode } from "../i18n/translations";

export type Product = {
  id: number;
  title: string;
  description: string | null;
  price_xaf: number | null;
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

export type SpotlightProduct = Product & {
  delivered_review_count?: number;
  spotlight_expires_at?: string | null;
};

export type FeaturedArtist = {
  id: number;
  brand_name: string;
  avatar: string | null;
  featured_artwork_image?: string | null;
  region?: string | null;
  region_display?: string | null;
  is_verified: boolean;
  is_artist_of_week?: boolean;
  artist_of_week_note?: string;
  approved_product_count?: number;
  is_online?: boolean;
  last_seen?: string | null;
};

export type ArtistStory = {
  id: number;
  author_id: number;
  author_name: string;
  author_avatar: string | null;
  author_artist_id: number | null;
  artist_id: number | null;
  artist_name: string | null;
  artist_avatar: string | null;
  product_id?: number | null;
  product_title?: string | null;
  product_price_xaf?: number | null;
  image: string | null;
  video: string | null;
  media_type: "image" | "video" | "text";
  caption: string;
  background_color: string;
  created_at: string;
  like_count: number;
  comments_count: number;
  liked_by_me: boolean;
  views_count?: number;
  reshared_from: {
    id: number;
    author_id: number;
    author_name: string;
    author_avatar: string | null;
    artist_id: number | null;
    artist_name: string | null;
    caption: string;
  } | null;
};

export type ArtistStoryGroup = {
  authorId: number;
  authorName: string;
  authorAvatar: string | null;
  authorArtistId: number | null;
  media: ArtistStory[];
};

export type ArtistStoryComment = {
  id: number;
  username: string;
  text: string;
  created_at: string;
};

export const CATEGORIES = [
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
] as const;

export const REGIONS = [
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
] as const;

export const SORT_OPTIONS = [
  { value: "newest", labelKey: "sort_newest" },
  { value: "price_low", labelKey: "sort_price_low" },
  { value: "price_high", labelKey: "sort_price_high" },
  { value: "rating", labelKey: "sort_rating" },
] as const;

export const MOODS = [
  { value: "african_heritage", labelKey: "mood_african_heritage", icon: "earth-outline" },
  { value: "calm", labelKey: "mood_calm", icon: "leaf-outline" },
  { value: "bold", labelKey: "mood_bold", icon: "flash-outline" },
  { value: "home_decor", labelKey: "mood_home_decor", icon: "home-outline" },
  { value: "joyful", labelKey: "mood_joyful", icon: "sunny-outline" },
  { value: "spiritual", labelKey: "mood_spiritual", icon: "sparkles-outline" },
  { value: "luxury", labelKey: "mood_luxury", icon: "diamond-outline" },
  { value: "minimal", labelKey: "mood_minimal", icon: "remove-outline" },
] as const;

export const LOCALE_MAP: Record<LanguageCode, string> = {
  fr: "fr-FR",
  en: "en-US",
  es: "es-ES",
  ar: "ar",
};

/** Format XAF prices using the active app language locale. */
export function formatPrice(value: number, language: LanguageCode): string {
  try {
    return value.toLocaleString(LOCALE_MAP[language] || "fr-FR");
  } catch {
    return value.toLocaleString("en-US");
  }
}
