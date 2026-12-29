import axios, { AxiosError, AxiosRequestConfig, AxiosResponse, InternalAxiosRequestConfig } from "axios";
import * as SecureStore from "expo-secure-store";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

const normalizeApiBaseUrl = (raw?: string) => {
  // Strip all whitespace, accidental newlines, or spaces
  const sanitized = (raw || "").replace(/\s+/g, "").replace(/\/+$/, "");
  if (!sanitized) {
    return "https://api-production-167a1dfd.up.railway.app/api";
  }
  // A packaged app must never try to call a developer's private LAN address.
  // Older APKs may still contain the local .env value, so fall back to the
  // production API at runtime when that happens.
  if (
    /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(sanitized) ||
    /your-ngrok-url\.ngrok-free\.app/i.test(sanitized)
  ) {
    return "https://api-production-167a1dfd.up.railway.app/api";
  }
  return sanitized.endsWith("/api") ? sanitized : `${sanitized}/api`;
};

const BASE_URL = normalizeApiBaseUrl(process.env.EXPO_PUBLIC_API_BASE_URL);
const configuredApiOrigin = (process.env.EXPO_PUBLIC_API_ORIGIN || "").trim().replace(/\/+$/, "");
const API_ORIGIN =
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(configuredApiOrigin) ||
  /your-ngrok-url\.ngrok-free\.app/i.test(configuredApiOrigin)
  ? BASE_URL.replace(/\/api\/?$/, "")
  : (configuredApiOrigin || BASE_URL.replace(/\/api\/?$/, ""));

export const getPublicProductUrl = (slug: string) =>
  `${API_ORIGIN}/api/catalog/art/${encodeURIComponent(slug)}/`;

const ACCESS_KEY = "access_token";
const REFRESH_KEY = "refresh_token";

const storage = {
  getItem: (key: string): Promise<string | null> =>
    Platform.OS === "web" ? AsyncStorage.getItem(key) : SecureStore.getItemAsync(key),
  setItem: (key: string, value: string): Promise<void> =>
    Platform.OS === "web"
      ? AsyncStorage.setItem(key, value)
      : (SecureStore.setItemAsync(key, value) as unknown as Promise<void>),
  deleteItem: (key: string): Promise<void> =>
    Platform.OS === "web"
      ? AsyncStorage.removeItem(key)
      : (SecureStore.deleteItemAsync(key) as unknown as Promise<void>),
};

export const getAccessToken = () => storage.getItem(ACCESS_KEY);

// Paginated endpoints answer with {count, next, previous, results};
// plain arrays pass through unchanged, so callers can use one helper.
export const unwrapList = <T,>(data: T[] | { results: T[] }): T[] =>
  Array.isArray(data) ? data : data.results;

type NetworkListener = (isOnline: boolean) => void;
const networkListeners = new Set<NetworkListener>();

export const subscribeToNetworkStatus = (listener: NetworkListener) => {
  networkListeners.add(listener);
  return () => {
    networkListeners.delete(listener);
  };
};

export const emitNetworkStatus = (isOnline: boolean) => {
  networkListeners.forEach((cb) => {
    try {
      cb(isOnline);
    } catch {}
  });
};

export const api = axios.create({
  baseURL: BASE_URL,
  timeout: 45000,
});

let isRefreshing = false;
let refreshQueue: ((token: string | null) => void)[] = [];
let consecutiveNetworkFailures = 0;
type AuthRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean;
  skipAuth?: boolean;
};

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  // The public catalogue must remain a simple browser GET.  Sending either a
  // Bearer token or the ngrok header makes browsers send a CORS OPTIONS
  // preflight before the request.
  const skipAuth = (config as AuthRequestConfig).skipAuth;
  const token = skipAuth ? null : await storage.getItem(ACCESS_KEY);
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  if (API_ORIGIN.includes("ngrok")) {
    config.headers["ngrok-skip-browser-warning"] = "true";
  }
  return config;
});

api.interceptors.response.use(
    (response: AxiosResponse) => {
    consecutiveNetworkFailures = 0;
    emitNetworkStatus(true);
    return response;
  },
  async (error: AxiosError) => {
    if (
      !error.response ||
      error.code === "ERR_NETWORK" ||
      error.code === "ECONNABORTED" ||
      error.message?.toLowerCase().includes("network")
    ) {
      // A single slow endpoint must not put the whole app into offline mode.
      // Require two consecutive transport failures; browser online/offline
      // events still update the state immediately when the device is offline.
      consecutiveNetworkFailures += 1;
      if (consecutiveNetworkFailures >= 2) emitNetworkStatus(false);
    }
    const originalRequest = error.config as AuthRequestConfig | undefined;

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      originalRequest._retry = true;

      if (isRefreshing) {
        return new Promise((resolve) => {
          refreshQueue.push((newToken) => {
            if (newToken) {
              originalRequest.headers.Authorization = `Bearer ${newToken}`;
              resolve(api(originalRequest));
            } else {
              resolve(Promise.reject(error));
            }
          });
        });
      }

      isRefreshing = true;

      try {
        const refreshToken = await storage.getItem(REFRESH_KEY);
        if (!refreshToken) throw new Error("No refresh token");

        const res = await axios.post(`${BASE_URL}/token/refresh/`, {
          refresh: refreshToken,
        });

        const newAccessToken = res.data.access;
        // Rotation hands out a new refresh token and blacklists
        // the old one, so it must be persisted — otherwise the
        // next refresh fails and the user gets logged out.
        if (res.data.refresh) {
          await storage.setItem(REFRESH_KEY, res.data.refresh);
        }
        await storage.setItem(ACCESS_KEY, newAccessToken);

        refreshQueue.forEach((cb) => cb(newAccessToken));
        refreshQueue = [];
        isRefreshing = false;

        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
        return api(originalRequest);
      } catch (refreshError) {
        refreshQueue.forEach((cb) => cb(null));
        refreshQueue = [];
        isRefreshing = false;

        await storage.deleteItem(ACCESS_KEY);
        await storage.deleteItem(REFRESH_KEY);

        return Promise.reject(refreshError);
      }
    }

    return Promise.reject(error);
  }
);

export const registerUser = (data: {
  username: string;
  email: string;
  phone_number: string;
  password: string;
  role: "customer" | "artist";
  region?: string;
  gender?: string;
  national_id_number?: string;
}) => api.post("/accounts/register/", data);

export const loginUser = async (email: string, password: string) => {
  const res = await api.post("/token/", { email, password });
  await storage.setItem(ACCESS_KEY, res.data.access);
  await storage.setItem(REFRESH_KEY, res.data.refresh);
  return res;
};

export const googleAuthUser = async (payload: {
  id_token: string;
  role?: "customer" | "artist";
  phone_number?: string | null;
  region?: string;
  national_id_number?: string;
}) => {
  const response = await api.post(
    "/accounts/google/",
    payload,
    { skipAuth: true } as AxiosRequestConfig
  );
  if (response.data.access && response.data.refresh) {
    await storage.setItem(ACCESS_KEY, response.data.access);
    await storage.setItem(REFRESH_KEY, response.data.refresh);
  }
  return response;
};

export const logoutUser = async () => {
  // Blacklist the refresh token server-side so it can no longer
  // mint new access tokens — a real logout, not just local cleanup.
  const refreshToken = await storage.getItem(REFRESH_KEY);
  if (refreshToken) {
    try {
      await axios.post(`${BASE_URL}/token/blacklist/`, { refresh: refreshToken });
    } catch {
      // Offline or already expired — local cleanup still applies.
    }
  }
  await storage.deleteItem(ACCESS_KEY);
  await storage.deleteItem(REFRESH_KEY);
};

export const deleteAccount = () => api.delete("/accounts/delete-account/");
export const pauseAccount = (paused = true) => api.post("/accounts/pause-account/", { paused });
export const reactivateAccount = (email: string, password: string) => api.post("/accounts/reactivate-account/", { email, password });

export const getStoredToken = () => storage.getItem(ACCESS_KEY);

export const isLoggedIn = async (): Promise<boolean> => {
  const token = await storage.getItem(ACCESS_KEY);
  return !!token;
};

export const restoreSession = async (): Promise<boolean> => {
  const token = await storage.getItem(ACCESS_KEY);
  return !!token;
};

export const getMe = () => api.get("/accounts/me/");

export const getProductDetail = (id: number, config?: { timeout?: number }) =>
  api.get(`/catalog/products/${id}/`, config);

export const createProduct = (data: {
  title: string;
  description: string;
  price_xaf: number | null;
  category: string;
  creation_method?: string;
  moods?: string[];
}) => api.post("/catalog/products/create/", data);

export const uploadProductImage = async (
  productId: number,
  image: { uri: string; fileName?: string | null; mimeType?: string | null; file?: File | null },
  order: number = 0,
  isPrimary: boolean = false
) => {
  const formData = new FormData();
  const fileName = image.fileName || `artwork-${Date.now()}.jpg`;
  const mimeType = image.mimeType || "image/jpeg";

  if (Platform.OS === "web") {
    let fileBlob: Blob | File | null = image.file || null;
    if (!fileBlob && image.uri) {
      try {
        const response = await fetch(image.uri);
        fileBlob = await response.blob();
      } catch (err) {
        console.warn("Could not fetch blob for image uri on web:", err);
      }
    }
    if (fileBlob) {
      formData.append("image", fileBlob, fileName);
    } else {
      formData.append("image", { uri: image.uri, name: fileName, type: mimeType } as any);
    }
  } else {
    formData.append("image", { uri: image.uri, name: fileName, type: mimeType } as any);
  }

  formData.append("is_primary", isPrimary ? "true" : "false");
  formData.append("order", String(order));

  // Let Axios add the multipart boundary that Django requires to read the file.
  const token = await storage.getItem(ACCESS_KEY);
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;

  return api.post(`/catalog/products/${productId}/images/`, formData, {
    headers,
  });
};

export const uploadCreationEvidence = async (
  productId: number,
  file: { uri: string; fileName?: string | null; mimeType?: string | null; file?: File | null },
  note = "",
) => {
  const formData = new FormData();
  const fileName = file.fileName || `creation-evidence-${Date.now()}.jpg`;
  const mimeType = file.mimeType || "image/jpeg";
  if (Platform.OS === "web") {
    const blob = file.file || await (await fetch(file.uri)).blob();
    formData.append("evidence_file", blob, fileName);
  } else {
    formData.append("evidence_file", { uri: file.uri, name: fileName, type: mimeType } as any);
  }
  formData.append("note", note);
  return api.post(`/catalog/products/${productId}/evidence/`, formData);
};
export const sendInquiry = (productId: number) =>
  api.post("/orders/create/", { product: productId });

export const getMyOrders = () => api.get("/orders/mine/");

export const getPendingProducts = () => api.get("/catalog/products/pending/");

export const approveProduct = (id: number, status: "approved" | "rejected") =>
  api.patch(`/catalog/products/${id}/approve/`, { status });

export const getAdminSpotlightFeatures = () => api.get("/catalog/admin/spotlight/");
export const approveAdminSpotlight = (id: number) => api.post(`/catalog/admin/spotlight/${id}/approve/`);
export const getMySpotlightFeatures = () => api.get("/catalog/spotlight/mine/");
export const approveMySpotlight = (id: number) => api.post(`/catalog/spotlight/${id}/approve/`);
export const requestSpotlight = (productId: number) => api.post("/catalog/spotlight/request/", { product_id: productId });

export const resolveMediaUrl = (path?: string | null) => {
  if (!path) return null;

  // Django may return an absolute URL built from its internal request host
  // (e.g. http:// behind Render's reverse proxy, or a local LAN address in dev).
  // Always rewrite to the correct public origin so images load in every env.
  try {
    // Parse relative paths against API_ORIGIN; absolute URLs are parsed as-is.
    const base = API_ORIGIN || "http://10.0.251.236:8000";
    const url = new URL(path, base);

    // Keep Cloudinary delivery URLs, but collapse the duplicate storage prefix
    // currently returned by the production API.
    if (url.hostname === "cloudinary.com" || url.hostname.endsWith(".cloudinary.com")) {
      url.pathname = url.pathname.replace(/\/fnaad\/(?:fnaad\/)+/g, "/fnaad/");
      return url.toString();
    }

    const apiHost = new URL(base).hostname;
    const isBackendHost =
      url.hostname === apiHost ||
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.hostname.endsWith(".railway.app") ||
      url.hostname.endsWith(".railway.internal") ||
      url.hostname.endsWith(".local") ||
      /^10\./.test(url.hostname) ||
      /^192\.168\./.test(url.hostname) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname);
    if (!isBackendHost) return url.toString();

    // ── Web: proxy /media/* through the Cloudflare Worker ─────────────────
    // The Railway backend returns `Access-Control-Allow-Origin: null` for
    // /media/ files, which makes browsers block cross-origin <img> loads.
    // Our worker.js intercepts /media/* requests and re-serves them with the
    // correct CORS header, so we simply use a root-relative path here.
    if (
      Platform.OS === "web" &&
      typeof window !== "undefined" &&
      url.pathname.startsWith("/media/")
    ) {
      return `${url.pathname}${url.search}`;
    }

    // Always use our known public origin – this fixes http→https and wrong host.
    return `${base.replace(/\/+$/, "")}${url.pathname}${url.search}`;
  } catch {
    // Malformed URL: return as-is so the caller's fallback UI still shows.
    return path;
  }
};

export const isNgrokMediaUrl = (uri: string) => {
  if (!API_ORIGIN.includes("ngrok")) return false;

  try {
    return new URL(uri).origin === API_ORIGIN;
  } catch {
    return false;
  }
};

export const fetchNgrokMedia = async (uri: string, signal: AbortSignal): Promise<Blob | null> => {
  try {
    const response = await fetch(uri, {
      headers: { "ngrok-skip-browser-warning": "true" },
      signal,
    });
    if (!response.ok) {
      console.warn(`[MediaImage] Media fetch failed (${response.status}): ${uri}`);
      return null;
    }

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.startsWith("image/")) {
      // ngrok returned an HTML error page — tunnel is down or URL changed
      console.warn(`[MediaImage] Expected image, got "${contentType}" for: ${uri}`);
      return null;
    }

    return response.blob();
  } catch (err: unknown) {
    // AbortError is expected on component unmount — don't warn for those
    if (err instanceof Error && err.name === "AbortError") throw err;
    console.warn(`[MediaImage] fetch error for ${uri}:`, err);
    return null;
  }
};



export const startConversation = (productId: number) =>
  api.post("/catalog/conversations/start/", { product: productId });
export const searchArtistsForCall = (search: string) => api.get<{ id: number; username: string; brand_name: string; avatar: string | null }[]>("/catalog/artists/call-search/", { params: { search } });
export const startArtistCallConversation = (artist: number) => api.post<{ id: number }>("/catalog/conversations/start-artist-call/", { artist });

export type VoiceCall = {
  id: number;
  conversation: number;
  caller: number;
  recipient: number;
  status: "ringing" | "accepted" | "rejected" | "ended" | "expired";
  created_at: string;
  answered_at?: string | null;
  ended_at?: string | null;
  duration_seconds?: number | null;
  other_user_name?: string;
  other_user_avatar?: string | null;
  direction?: "incoming" | "outgoing";
};

export type VoiceCallSignal = {
  id: number;
  signal_type: "offer" | "answer" | "candidate";
  payload: Record<string, unknown>;
  created_at: string;
};

export const startVoiceCall = (conversationId: number) =>
  api.post<VoiceCall>(`/catalog/conversations/${conversationId}/voice-calls/`);
export const getVoiceCallHistory = () => api.get<VoiceCall[]>("/catalog/voice-calls/history/");

export const getActiveVoiceCall = (conversationId: number) =>
  api.get<VoiceCall | null>(`/catalog/conversations/${conversationId}/voice-calls/active/`);

export const updateVoiceCallStatus = (
  callId: number,
  status: "accepted" | "rejected" | "ended",
) => api.patch<VoiceCall>(`/catalog/voice-calls/${callId}/status/`, { status });

export const getVoiceCallSignals = (callId: number, afterId: number) =>
  api.get<VoiceCallSignal[]>(`/catalog/voice-calls/${callId}/signals/`, { params: { after_id: afterId } });

export const sendVoiceCallSignal = (
  callId: number,
  signalType: VoiceCallSignal["signal_type"],
  payload: Record<string, unknown>,
) => api.post<VoiceCallSignal>(`/catalog/voice-calls/${callId}/signals/`, {
  signal_type: signalType,
  payload,
});

export const startCommissionConversation = (commissionResponseId: number) =>
  api.post("/catalog/conversations/start-commission/", { commission_response: commissionResponseId });

export const getMyConversations = () => api.get("/catalog/conversations/");
export const getUnreadMessageCount = () => api.get("/catalog/conversations/unread-count/");

export type ActivitySummary = {
  unread_notifications: number;
  unread_messages: number;
  incoming_calls: VoiceCall[];
};

export const getActivitySummary = () => api.get<ActivitySummary>("/catalog/activity/summary/");

export const getConversationDetail = (id: number) =>
  api.get(`/catalog/conversations/${id}/`);

export const deleteConversationMessages = (conversationId: number, messageIds?: number[], deleteType: "everyone" | "me" = "everyone") =>
  api.delete(`/catalog/conversations/${conversationId}/messages/`, {
    data: {
      ...(messageIds ? { message_ids: messageIds } : {}),
      delete_type: deleteType,
    },
    params: {
      ...(messageIds?.length ? { message_ids: messageIds.join(",") } : {}),
      delete_type: deleteType,
    },
  });

export const pinConversationMessage = (conversationId: number, messageId?: number | null) =>
  api.post(`/catalog/conversations/${conversationId}/pin/`, { message_id: messageId });

export const unpinConversationMessage = (conversationId: number) =>
  api.delete(`/catalog/conversations/${conversationId}/pin/`);

export const sendMessage = (conversationId: number, text: string, replyToId?: number) =>
  api.post("/catalog/messages/send/", {
    conversation: conversationId,
    text,
    ...(replyToId ? { reply_to_id: replyToId } : {}),
  });

export const toggleMessageReaction = (messageId: number, emoji: string) =>
  api.post(`/catalog/messages/${messageId}/reaction/`, { emoji });

export const editMessage = (messageId: number, text: string) =>
  api.patch(`/catalog/messages/${messageId}/`, { text });

export const forwardMessage = (messageId: number, conversationId: number) =>
  api.post(`/catalog/messages/${messageId}/forward/`, { conversation_id: conversationId });

export const setConversationTyping = (conversationId: number, isTyping: boolean) =>
  api.post(`/catalog/conversations/${conversationId}/typing/`, { is_typing: isTyping });

export const blockConversation = (conversationId: number) =>
  api.post(`/catalog/conversations/${conversationId}/block/`);

export const getBlockedConversations = () => api.get("/catalog/conversations/blocked/");

export const unblockConversation = (conversationId: number) =>
  api.post(`/catalog/conversations/${conversationId}/unblock/`);

export const updateConversationStatus = (
  conversationId: number,
  status: "confirmed" | "cancelled" | "delivered"
) => api.patch(`/catalog/conversations/${conversationId}/status/`, { status });

export const sendLocationMessage = (conversationId: number, latitude: number, longitude: number, replyToId?: number) =>
  api.post("/catalog/messages/send/", {
    conversation: conversationId,
    message_type: "location",
    latitude,
    longitude,
    ...(replyToId ? { reply_to_id: replyToId } : {}),
  });

export const sendImageMessage = async (
  conversationId: number,
  image: { uri: string; fileName?: string | null; mimeType?: string | null; file?: File | null },
  replyToId?: number,
) => {
  const formData = new FormData();
  const fileName = image.fileName || `message-image-${Date.now()}.jpg`;
  const mimeType = image.mimeType || "image/jpeg";
  formData.append("image", Platform.OS === "web" && image.file
    ? image.file
    : ({ uri: image.uri, name: fileName, type: mimeType } as any));
  formData.append("message_type", "image");
  formData.append("conversation", String(conversationId));
  if (replyToId) formData.append("reply_to_id", String(replyToId));

  const token = await storage.getItem(ACCESS_KEY);
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;

  return api.post("/catalog/messages/send/", formData, {
    headers,
  });
};

export const sendDocumentMessage = async (
  conversationId: number,
  document: { uri: string; fileName?: string | null; mimeType?: string | null; file?: File | null },
  replyToId?: number,
) => {
  const formData = new FormData();
  const fileName = document.fileName || `message-doc-${Date.now()}`;
  const mimeType = document.mimeType || "application/octet-stream";
  formData.append("document", Platform.OS === "web" && document.file
    ? document.file
    : ({ uri: document.uri, name: fileName, type: mimeType } as any));
  formData.append("message_type", "document");
  formData.append("conversation", String(conversationId));
  if (replyToId) formData.append("reply_to_id", String(replyToId));

  const token = await storage.getItem(ACCESS_KEY);
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;

  return api.post("/catalog/messages/send/", formData, {
    headers,
  });
};

export const sendAudioMessage = async (conversationId: number, audioUri: string) => {
  const formData = new FormData();
  const timestamp = Date.now();
  if (Platform.OS === "web") {
    const response = await fetch(audioUri);
    if (!response.ok) throw new Error("Could not read the voice recording.");
    const audioBlob = await response.blob();
    const mimeType = (audioBlob.type || "audio/webm").split(";")[0];
    const extension = mimeType === "audio/mp4" ? "m4a" : mimeType.split("/")[1] || "webm";
    formData.append("audio", audioBlob, `voice-note-${timestamp}.${extension}`);
  } else {
    const extension = audioUri.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() || "m4a";
    const mimeType = extension === "3gp" ? "audio/3gpp" : extension === "webm" ? "audio/webm" : "audio/mp4";
    formData.append("audio", ({ uri: audioUri, name: `voice-note-${timestamp}.${extension}`, type: mimeType } as any));
  }
  formData.append("message_type", "audio");
  formData.append("conversation", String(conversationId));
  const token = await storage.getItem(ACCESS_KEY);
  return api.post("/catalog/messages/send/", formData, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
};

export const getMyProducts = () => api.get("/catalog/products/mine/");

export const markConversationRead = (conversationId: number) =>
  api.patch(`/catalog/conversations/${conversationId}/read/`, {});

export const updateProduct = (
  id: number,
  data: { title: string; description: string; price_xaf: number | null; category: string }
) => api.put(`/catalog/products/${id}/edit/`, data);

export const deleteProduct = (id: number) => api.delete(`/catalog/products/${id}/edit/`);

export const deleteProductImage = (imageId: number) =>
  api.delete(`/catalog/images/${imageId}/delete/`);

export const getAdminDashboard = () => api.get("/catalog/admin/dashboard/");

export const getAdminArtists = () => api.get("/catalog/admin/artists/");

export const getAdminSubscriptions = () => api.get("/billing/admin/subscriptions/");

export const activateSubscription = (subscriptionId: number, data: { action: string; days?: number }) =>
  api.patch(`/billing/admin/subscriptions/${subscriptionId}/activate/`, data);

export const verifyArtist = (artistId: number, isVerified: boolean) =>
  api.patch(`/catalog/admin/artists/${artistId}/verify/`, { is_verified: isVerified });

export const getFeaturedArtists = (params?: { region?: string; limit?: number }) =>
  api.get("/catalog/artists/", { params, skipAuth: true } as any);

export const getArtistProfile = (artistId: number) => api.get(`/catalog/artists/${artistId}/`);

export const getArtistCallBackdrop = (artistId: number) =>
  api.get<{ image: string | null }>(`/catalog/artists/${artistId}/call-backdrop/`);

export const getArtistProducts = (artistId: number, config?: { timeout?: number }) =>
  api.get(`/catalog/artists/${artistId}/products/`, config);
export const getArtistFollowStatus = (artistId: number) => api.get(`/catalog/artists/${artistId}/follow/`);
export const toggleArtistFollow = (artistId: number) => api.post(`/catalog/artists/${artistId}/follow/`);
export const getFollowerProfile = (userId: number) => api.get(`/accounts/followers/${userId}/profile/`);
export const getMyStudioPhotos = () => api.get("/catalog/artists/me/studio/");
export const getMyStudioStoryAnalytics = () =>
  api.get("/catalog/artists/me/stories/analytics/");
type StoryUploadMedia = {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
  file?: File | null;
  type: "image" | "video" | "text";
};

const uploadStoryMedia = async (
  endpoint: string,
  media: StoryUploadMedia,
  caption: string,
  backgroundColor?: string,
  onUploadProgress?: (progress: number) => void
) => {
  const formData = new FormData();
  const token = await storage.getItem(ACCESS_KEY);
  const uploadConfig = {
    timeout: 300_000,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    onUploadProgress: (event: { loaded: number; total?: number }) => {
      if (event.total) onUploadProgress?.(Math.round((event.loaded / event.total) * 100));
    },
  };
  if (media.type !== "text") {
    const name = media.fileName || (media.type === "video" ? "studio-video.mp4" : "studio-photo.jpg");
    const type = media.mimeType || (media.type === "video" ? "video/mp4" : "image/jpeg");
    if (Platform.OS === "web" && media.file) formData.append(media.type, media.file, name);
    else if (Platform.OS === "web") {
      // Expo web can return a URI without a File object. Convert it to a real
      // Blob so Django receives a multipart upload instead of a plain string.
      const response = await fetch(media.uri);
      const blob = await response.blob();
      formData.append(media.type, blob, name);
    } else formData.append(media.type, { uri: media.uri, name, type } as any);
  }
  formData.append("caption", caption);
  if (backgroundColor) formData.append("background_color", backgroundColor);
  return api.post(endpoint, formData, uploadConfig);
};

export const uploadStudioMedia = (
  media: StoryUploadMedia,
  caption: string,
  onUploadProgress?: (progress: number) => void
) => uploadStoryMedia("/catalog/artists/me/studio/", media, caption, undefined, onUploadProgress);

export const publishStoryMedia = (
  media: StoryUploadMedia,
  caption: string,
  backgroundColor: string,
  onUploadProgress?: (progress: number) => void
) => uploadStoryMedia("/catalog/stories/", media, caption, backgroundColor, onUploadProgress);
export const deleteStudioPhoto = (photoId: number) =>
  api.delete(`/catalog/artists/me/studio/${photoId}/`);

export const getMyArtistProfile = () => api.get("/catalog/artists/me/");

export const updateMyArtistProfile = (data: {
  brand_name: string;
  bio: string;
  artistic_practice: string;
  instagram_handle: string;
  portfolio_url: string;
  avatarUri?: string | null;
  national_id_number?: string;
}) => {
  const formData = new FormData();
  formData.append("brand_name", data.brand_name);
  formData.append("bio", data.bio);
  formData.append("artistic_practice", data.artistic_practice);
  formData.append("instagram_handle", data.instagram_handle);
  formData.append("portfolio_url", data.portfolio_url);
  if (data.national_id_number !== undefined) {
    formData.append("national_id_number", data.national_id_number);
  }
  if (data.avatarUri) {
    formData.append("avatar", {
      uri: data.avatarUri,
      name: "avatar.jpg",
      type: "image/jpeg",
    } as any);
  }
  // Attach auth header directly for multipart request (in case interceptors are not applied for some environments)
  const attachHeaders = async () => {
    const token = await storage.getItem(ACCESS_KEY);
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    return api.patch("/catalog/artists/me/", formData, { headers });
  };

  return attachHeaders();
};

export const reportConversation = (conversationId: number, reason: string) =>
  api.patch(`/catalog/conversations/${conversationId}/report/`, { reason });

export const getReportedConversations = () => api.get("/catalog/admin/reported-conversations/");

export const suspendArtist = (artistId: number, isSuspended: boolean, reason?: string) =>
  api.patch(`/catalog/admin/artists/${artistId}/suspend/`, {
    is_suspended: isSuspended,
    reason: reason || "",
  });

export const markProductSold = (id: number, isSold: boolean) =>
  api.patch(`/catalog/products/${id}/mark-sold/`, { is_sold: isSold });

export const changePassword = (oldPassword: string, newPassword: string) =>
  api.post("/accounts/change-password/", { old_password: oldPassword, new_password: newPassword });

export const updateProfile = async (data: {
  username: string;
  email: string;
  phone_number: string;
  profilePhoto?: { uri: string; fileName?: string | null; mimeType?: string | null; file?: File | null } | null;
}) => {
  if (!data.profilePhoto) {
    return api.patch("/accounts/update-profile/", {
      username: data.username,
      email: data.email,
      phone_number: data.phone_number,
    });
  }

  const formData = new FormData();
  formData.append("username", data.username);
  formData.append("email", data.email);
  formData.append("phone_number", data.phone_number);
  const photo = data.profilePhoto;
  formData.append("profile_photo", Platform.OS === "web" && photo.file
    ? photo.file
    : ({ uri: photo.uri, name: photo.fileName || "profile-photo.jpg", type: photo.mimeType || "image/jpeg" } as any));
  return api.patch("/accounts/update-profile/", formData);
};

export const registerPushToken = (token: string) =>
  api.post("/accounts/push-token/", { expo_push_token: token });
export const registerWebPushSubscription = (subscription: PushSubscriptionJSON) =>
  api.post("/accounts/web-push/", { subscription });

export const getNotifications = () => api.get("/accounts/notifications/");
export const markNotificationsRead = () => api.post("/accounts/notifications/read/");
export const markNotificationRead = (notificationId: number) =>
  api.post(`/accounts/notifications/${notificationId}/read/`);

export const deleteNotification = (notificationId: number) =>
  api.delete(`/accounts/notifications/${notificationId}/`);

export const clearNotifications = () => api.post("/accounts/notifications/clear/");

export const toggleFavorite = (productId: number) =>
  api.post("/catalog/favorites/toggle/", { product: productId });

export const getFavoriteIds = () => api.get("/catalog/favorites/ids/");

export const getProductComments = (productId: number) =>
  api.get(`/catalog/products/${productId}/comments/`);

export const createProductComment = (productId: number, text: string) =>
  api.post(`/catalog/products/${productId}/comments/`, { text });

export const toggleStoryLike = (storyId: number) =>
  api.post(`/catalog/stories/${storyId}/like/`);

export const shareStoryToMyStory = (storyId: number) =>
  api.post(`/catalog/stories/${storyId}/share/`);

export const reportStory = (storyId: number, reason: string) =>
  api.post(`/catalog/stories/${storyId}/report/`, { reason });

export const deleteStory = (storyId: number) =>
  api.delete(`/catalog/stories/${storyId}/`);

export const getStoryComments = (storyId: number) =>
  api.get(`/catalog/stories/${storyId}/comments/`);

export const createStoryComment = (storyId: number, text: string) =>
  api.post(`/catalog/stories/${storyId}/comments/`, { text });

const createStoryViewerKey = () =>
  `viewer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

export const recordStoryView = async (storyId: number, completed = false) => {
  const storageKey = "fnaad_story_viewer_key";
  let viewerKey = await AsyncStorage.getItem(storageKey);
  if (!viewerKey) {
    viewerKey = createStoryViewerKey();
    await AsyncStorage.setItem(storageKey, viewerKey);
  }
  return api.post(`/catalog/stories/${storyId}/view/`, { viewer_key: viewerKey, completed });
};

export const getMyFavorites = () => api.get("/catalog/favorites/");

export const createReview = (data: { conversation: number; rating: number; comment: string }) =>
  api.post("/catalog/reviews/create/", data);

export const getProductReviews = (productId: number) =>
  api.get(`/catalog/products/${productId}/reviews/`);

export const getReviewableConversations = () =>
  api.get("/catalog/conversations/reviewable/");

export const getMyArtistAnalytics = () => api.get("/catalog/artists/me/analytics/");

export const resumeConversation = (conversationId: number) =>
  api.patch(`/catalog/conversations/${conversationId}/resume/`);

export const createCommissionRequest = (data: {
  title: string;
  description: string;
  category: string;
  budget_xaf?: number;
  region?: string;
  referenceImage?: { uri: string; fileName?: string | null; mimeType?: string | null; file?: File | null };
}) => {
  if (!data.referenceImage) return api.post("/catalog/commissions/create/", data);
  const formData = new FormData();
  formData.append("title", data.title);
  formData.append("description", data.description);
  formData.append("category", data.category);
  if (data.budget_xaf != null) formData.append("budget_xaf", String(data.budget_xaf));
  if (data.region) formData.append("region", data.region);
  const image = data.referenceImage;
  const fileName = image.fileName || `commission-reference-${Date.now()}.jpg`;
  formData.append("reference_image", Platform.OS === "web" && image.file ? image.file : ({ uri: image.uri, name: fileName, type: image.mimeType || "image/jpeg" } as any));
  return api.post("/catalog/commissions/create/", formData);
};

export const getMyCommissionRequests = () => api.get("/catalog/commissions/mine/");

export const getOpenCommissionRequests = (params?: { category?: string; region?: string }) => {
  const query = new URLSearchParams();
  if (params?.category) query.append("category", params.category);
  if (params?.region) query.append("region", params.region);
  const qs = query.toString();
  return api.get(`/catalog/commissions/open/${qs ? `?${qs}` : ""}`);
};

export const respondToCommission = (data: {
  commission: number;
  message: string;
  proposed_price_xaf?: number;
}) => api.post("/catalog/commissions/respond/", data);

export const updateCommissionStatus = (id: number, status: "in_progress" | "completed" | "cancelled") =>
  api.patch(`/catalog/commissions/${id}/status/`, { status });

export const getCustomerProfile = (id: number) => api.get(`/catalog/customers/${id}/`);

export const getMySubscription = () => api.get("/billing/me/");

export const getSubscriptionPlans = () => api.get("/billing/plans/");

export const startSubscriptionPayment = (planId: number, phoneNumber?: string) =>
  api.post("/billing/campay/start/", {
    plan_id: planId,
    ...(phoneNumber ? { phone_number: phoneNumber } : {}),
  });

export const confirmSubscriptionPayment = (externalReference: string) =>
  api.post("/billing/campay/confirm/", { external_reference: externalReference });

export const getSubscriptionPaymentStatus = (externalReference: string) =>
  api.get(`/billing/campay/payments/${externalReference}/`);

export const requestPasswordReset = (email: string) =>
  api.post("/accounts/request-password-reset/", { email });

export const confirmPasswordReset = (email: string, code: string, newPassword: string) =>
  api.post("/accounts/confirm-password-reset/", { email, code, new_password: newPassword });
