self.addEventListener("push", (event) => {
  const payload = event.data ? event.data.json() : {};
  const data = payload.data || {};

  if (data.type === "voice_call_cancelled" || data.type === "voice_call_ended") {
    event.waitUntil(
      self.registration.getNotifications({ tag: `fnaad-call-${data.call_id}` })
        .then((list) => list.forEach((n) => n.close()))
    );
    return;
  }

  const isVoiceCall = data.type === "voice_call";
  event.waitUntil(self.registration.showNotification(payload.title || "FNAAD", {
    body: payload.body || "You have a new notification.",
    icon: "/assets/logo-icon.png",
    badge: "/assets/logo-icon.png",
    tag: isVoiceCall
      ? `fnaad-call-${data.call_id}`
      : `fnaad-notification-${data.notification_id || Date.now()}`,
    requireInteraction: isVoiceCall,
    renotify: isVoiceCall,
    silent: false,
    vibrate: isVoiceCall ? [1000, 500, 1000, 500, 1000] : [200, 100, 200],
    data,
    actions: isVoiceCall ? [{ action: "answer", title: "Answer" }, { action: "decline", title: "Decline" }] : [],
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  if (data.type === "voice_call" && data.conversation_id) {
    if (event.action === "decline") {
      if (data.decline_url && data.decline_token && String(data.decline_url).startsWith("https://")) {
        event.waitUntil(
          fetch(data.decline_url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify({ decline_token: data.decline_token }),
          }).catch(() => undefined)
        );
      }
      return;
    }
    const autoAccept = event.action === "answer" ? "&autoAccept=1" : "";
    const callIdParam = data.call_id ? `&callId=${encodeURIComponent(data.call_id)}` : "";
    event.waitUntil(
      self.clients.openWindow(`/conversation/${data.conversation_id}?incomingCall=1${autoAccept}${callIdParam}`)
    );
  } else if (data.product_id) {
    event.waitUntil(self.clients.openWindow(`/product/${data.product_id}`));
  } else {
    event.waitUntil(self.clients.openWindow("/notifications"));
  }
});
