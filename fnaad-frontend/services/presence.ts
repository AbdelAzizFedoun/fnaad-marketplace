import { LOCALE_MAP } from "../components/homeTypes";
import type { LanguageCode } from "../i18n/translations";

export type ArtistPresenceDisplay = {
  isOnline: boolean;
  clockTime: string | null;
  shortLabel: string;
  detailLabel: string;
};

type FormatPresenceArgs = {
  isOnline?: boolean;
  lastSeen?: string | null;
  language: LanguageCode;
  nowMs?: number;
  t: (key: string, params?: Record<string, string>) => string;
};

/**
 * Formats an artist's live presence and last-seen time for discovery cards and profile headers.
 */
export function formatArtistPresence({
  isOnline,
  lastSeen,
  language,
  nowMs = Date.now(),
  t,
}: FormatPresenceArgs): ArtistPresenceDisplay | null {
  const seenMs = lastSeen ? Date.parse(lastSeen) : Number.NaN;
  const hasValidSeen = Number.isFinite(seenMs);
  const locale = LOCALE_MAP[language] || "fr-FR";

  let clockTime: string | null = null;
  if (hasValidSeen) {
    try {
      clockTime = new Date(seenMs).toLocaleTimeString(locale, {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
    } catch {
      const date = new Date(seenMs);
      clockTime = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    }
  }

  if (isOnline) {
    return {
      isOnline: true,
      clockTime,
      shortLabel: clockTime ? `LIVE · ${clockTime}` : "LIVE",
      detailLabel: clockTime
        ? t("artistOnlineAt", { time: clockTime }) || `LIVE · ${clockTime}`
        : `LIVE · ${t("online") || "Online"}`,
    };
  }

  if (!hasValidSeen) {
    return null;
  }

  const diffMinutes = Math.max(1, Math.floor((nowMs - seenMs) / 60_000));
  let shortLabel: string;
  if (diffMinutes < 60) {
    const relative = t("presenceMinutesAgo", { count: String(diffMinutes) }) || `${diffMinutes}m ago`;
    shortLabel = clockTime ? `${relative} · ${clockTime}` : relative;
  } else if (diffMinutes < 1440) {
    const hours = Math.floor(diffMinutes / 60);
    const relative = t("presenceHoursAgo", { count: String(hours) }) || `${hours}h ago`;
    shortLabel = clockTime ? `${relative} · ${clockTime}` : relative;
  } else {
    const days = Math.floor(diffMinutes / 1440);
    shortLabel = t("presenceDaysAgo", { count: String(days) }) || `${days}d ago`;
  }

  return {
    isOnline: false,
    clockTime,
    shortLabel,
    detailLabel: t("artistLastOnline", { value: shortLabel }) || `Last online ${shortLabel}`,
  };
}
