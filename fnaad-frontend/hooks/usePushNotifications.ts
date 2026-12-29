import { useEffect, useRef } from "react";
import * as Device from "expo-device";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { useRouter } from "expo-router";
import { NativeModules, Platform } from "react-native";
import { registerPushToken, updateVoiceCallStatus } from "../services/api";

type NotificationsModule = typeof import("expo-notifications");
const FnaadCallModule = Platform.OS === "android" ? NativeModules.FnaadCallModule : null;

export function dismissNativeCallNotification(callId?: number | null) {
  if (Platform.OS === "android" && callId && callId > 0) {
    try {
      FnaadCallModule?.dismissCallNotification?.(callId);
    } catch {
      // Best effort cleanup for native ringing notifications.
    }
  }
}

export function clearNativeCallScreenFlags() {
  if (Platform.OS === "android") {
    try {
      FnaadCallModule?.clearCallScreenFlags?.();
    } catch {
      // Best effort cleanup for lock-screen flags.
    }
  }
}

const isExpoGo =
  Constants.appOwnership === "expo" ||
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

const FALLBACK_PROJECT_ID = "ff4adf27-f236-4b71-a5f5-fc66d596dcd4";

async function loadNotifications(): Promise<NotificationsModule | null> {
  if (Platform.OS === "web") return null;
  if (Platform.OS === "android" && isExpoGo) {
    console.log("[PushNotifications] Push notifications disabled in Android Expo Go.");
    return null;
  }
  try {
    const mod = await import("expo-notifications");
    // Ensure notifications trigger banners and sounds while app is active or inactive
    mod.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    });
    return mod;
  } catch (error) {
    console.log("[PushNotifications] Failed to load expo-notifications:", error);
    return null;
  }
}

export function usePushNotifications(isLoggedIn: boolean) {
  const router = useRouter();
  const notificationListener = useRef<any>(undefined);
  const responseListener = useRef<any>(undefined);
  const handledResponseIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!isLoggedIn || Platform.OS === "web") return;
    if (Platform.OS === "android" && isExpoGo) return;

    let active = true;

    const handleNotificationResponse = (Notifications: NotificationsModule, response: any) => {
      if (!response) return;
      const responseKey = `${response.notification?.request?.identifier || ""}:${response.actionIdentifier || ""}`;
      if (responseKey !== ":" && handledResponseIds.current.has(responseKey)) return;
      if (responseKey !== ":") handledResponseIds.current.add(responseKey);

      const data = response.notification?.request?.content?.data;
      console.log("[PushNotifications] Notification response/tap:", data, "action:", response.actionIdentifier);
      if (!data) return;

      if (data.type === "voice_call" && data.conversation_id) {
        const callId = Number(data.call_id) || undefined;
        if (callId) dismissNativeCallNotification(callId);
        const identifier = response.notification?.request?.identifier;
        if (identifier) {
          void Notifications.dismissNotificationAsync(identifier).catch(() => undefined);
        }
        if (response.actionIdentifier === "DECLINE_CALL" && callId) {
          void updateVoiceCallStatus(callId, "rejected").catch(() => undefined);
          return;
        }
        const autoAccept = response.actionIdentifier === "ANSWER_CALL" ? "1" : "0";
        router.push({
          pathname: "/conversation/[id]",
          params: {
            id: String(data.conversation_id),
            incomingCall: "1",
            autoAccept,
            ...(callId ? { callId: String(callId) } : {}),
          },
        });
        return;
      }

      // Conversation / Message navigation
      const convId = data.conversation_id || data.conversationId;
      if (convId) {
        router.push({
          pathname: "/conversation/[id]",
          params: { id: String(convId) },
        });
        return;
      }

      // Follower navigation
      const followerId = Number(data.follower_id);
      if (data.type === "artist_follow" && Number.isInteger(followerId) && followerId > 0) {
        router.push({
          pathname: "/follower/[id]",
          params: { id: String(followerId) },
        });
        return;
      }

      // Product navigation
      const prodId = data.product_id || data.productId;
      if (prodId) {
        router.push({
          pathname: "/product/[id]",
          params: { id: String(prodId) },
        });
        return;
      }
    };

    void loadNotifications().then(async (Notifications) => {
      if (!Notifications || !active) return;

      try {
        await Notifications.setNotificationCategoryAsync("voice_call", [
          { identifier: "ANSWER_CALL", buttonTitle: "Answer", options: { opensAppToForeground: true } },
          { identifier: "DECLINE_CALL", buttonTitle: "Decline", options: { opensAppToForeground: false, isDestructive: true } },
        ]);
        const token = await registerForPushNotificationsAsync(Notifications);
        if (token && active) {
          console.log("[PushNotifications] Registered push token:", token);
          const uploadToken = async (attempt = 1): Promise<void> => {
            try {
              await registerPushToken(token);
              console.log("[PushNotifications] Token uploaded to backend successfully");
            } catch (err: any) {
              console.warn("[PushNotifications] Failed to upload push token (attempt " + attempt + "):", err?.message || err);
              if (active && attempt < 3) {
                setTimeout(() => {
                  if (active) void uploadToken(attempt + 1);
                }, 4000 * attempt);
              }
            }
          };
          void uploadToken();
        }

        // Handle cold-start notification taps (when the app was completely closed).
        const lastResponse = await Notifications.getLastNotificationResponseAsync();
        if (active && lastResponse) {
          handleNotificationResponse(Notifications, lastResponse);
        }

        notificationListener.current = Notifications.addNotificationReceivedListener((notification) => {
          console.log("[PushNotifications] Foreground notification received:", notification.request.content);
        });

        responseListener.current = Notifications.addNotificationResponseReceivedListener((response) => {
          handleNotificationResponse(Notifications, response);
        });
      } catch (err) {
        console.log("[PushNotifications] Setup error:", err);
      }
    });

    return () => {
      active = false;
      if (notificationListener.current) {
        notificationListener.current.remove();
      }
      if (responseListener.current) {
        responseListener.current.remove();
      }
    };
  }, [isLoggedIn, router]);
}

async function registerForPushNotificationsAsync(Notifications: NotificationsModule): Promise<string | null> {
  if (Platform.OS === "web") return null;

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: "default",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: "#D4AF37",
      sound: "default",
      enableVibrate: true,
      showBadge: true,
    });

    // Ensure native incoming-call channel exists with ringtone audio attributes & lockscreen visibility.
    try {
      FnaadCallModule?.ensureCallChannel?.();
    } catch {
      // Fallback via Expo notification channel API if running without updated native binary.
    }
    await Notifications.setNotificationChannelAsync("voice_call", {
      name: "Incoming Calls",
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 1000, 1000],
      lightColor: "#D4AF37",
      sound: "fnaad_ringtone.wav",
      enableVibrate: true,
      bypassDnd: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.NOTIFICATION_RINGTONE,
        contentType: Notifications.AndroidAudioContentType.SONIFICATION,
      },
      showBadge: true,
    });
  }

  if (!Device.isDevice) {
    console.log("[PushNotifications] Push notifications require a physical device.");
    return null;
  }

  const existingPermission = await Notifications.getPermissionsAsync();
  let permissionGranted = existingPermission.granted;

  if (!permissionGranted) {
    const requestedPermission = await Notifications.requestPermissionsAsync();
    permissionGranted = requestedPermission.granted;
  }

  if (!permissionGranted) {
    console.log("[PushNotifications] Push notification permission was not granted by user.");
    return null;
  }

  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ??
    (Constants as any).easConfig?.projectId ??
    FALLBACK_PROJECT_ID;

  try {
    const tokenResponse = await Notifications.getExpoPushTokenAsync({ projectId });
    return tokenResponse.data;
  } catch (e: any) {
    console.warn("[PushNotifications] Error fetching Expo push token:", e?.message || e);
    return null;
  }
}
