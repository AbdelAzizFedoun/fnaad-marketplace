import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { useRouter } from "expo-router";
import { registerWebPushSubscription, type VoiceCall } from "../services/api";
import {
  fetchActivitySummary,
  resetActivitySummaryCache,
  subscribeActivitySummary,
} from "../services/activitySummary";

const VAPID_PUBLIC_KEY = process.env.EXPO_PUBLIC_WEB_PUSH_VAPID_PUBLIC_KEY || "";

function toUint8Array(value: string) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
}

export function useWebIncomingCalls(isLoggedIn: boolean, currentUserId?: number | null) {
  const router = useRouter();
  const notifiedCalls = useRef<Set<number>>(new Set());

  useEffect(() => {
    if (!isLoggedIn) {
      resetActivitySummaryCache();
      notifiedCalls.current.clear();
      return;
    }
    if (Platform.OS !== "web" || typeof window === "undefined" || !("Notification" in window)) return;
    let active = true;
    if (VAPID_PUBLIC_KEY && "serviceWorker" in navigator && "PushManager" in window) {
      void navigator.serviceWorker.register("/sw.js").then(async (registration) => {
        if (Notification.permission === "default") await Notification.requestPermission();
        if (Notification.permission !== "granted") return;
        const appKey = toUint8Array(VAPID_PUBLIC_KEY);
        let subscription = await registration.pushManager.getSubscription();
        try {
          if (subscription) {
            await registerWebPushSubscription(subscription.toJSON());
          } else {
            subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
            await registerWebPushSubscription(subscription.toJSON());
          }
        } catch {
          // If an existing subscription was created with a different VAPID key, reset and re-subscribe.
          await subscription?.unsubscribe().catch(() => undefined);
          const fresh = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey });
          await registerWebPushSubscription(fresh.toJSON());
        }
      }).catch(() => undefined);
    }

    const handleCalls = (incomingCalls: VoiceCall[]) => {
      if (!active || Notification.permission !== "granted") return;
      for (const call of incomingCalls) {
        if (!call || call.status !== "ringing" || notifiedCalls.current.has(call.id)) continue;
        if (currentUserId != null && call.recipient !== currentUserId) continue;
        notifiedCalls.current.add(call.id);
        // Bring the recipient directly to the incoming-call controls, just
        // like a phone call, without requiring the Calls tab to be opened.
        router.push({ pathname: "/conversation/[id]", params: { id: String(call.conversation), incomingCall: "1" } });
        const notification = new Notification("Incoming FNAAD call", {
          body: call.other_user_name ? `${call.other_user_name} is calling you.` : "Someone is calling you. Click to answer.",
          tag: `fnaad-call-${call.id}`,
          requireInteraction: true,
          vibrate: [1000, 500, 1000, 500, 1000],
        } as NotificationOptions);
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          navigator.vibrate([1000, 500, 1000, 500, 1000]);
        }
        notification.onclick = () => {
          window.focus();
          router.push({ pathname: "/conversation/[id]", params: { id: String(call.conversation), incomingCall: "1" } });
          notification.close();
        };
      }
    };

    const unsubscribe = subscribeActivitySummary((summary) => {
      handleCalls(summary.incoming_calls || []);
    });

    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const summary = await fetchActivitySummary();
        handleCalls(summary.incoming_calls || []);
      } catch {
        // Background polling is best effort; the conversation screen remains authoritative.
      } finally {
        busy = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 8000);
    return () => {
      active = false;
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [currentUserId, isLoggedIn, router]);
}
