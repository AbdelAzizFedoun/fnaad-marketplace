import requests
import json
import os
from pywebpush import webpush, WebPushException
from .models import Notification

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"

def _normalized_vapid_sub():
    email = (os.getenv("WEB_PUSH_VAPID_EMAIL") or "").strip()
    if not email:
        return ""
    if email.startswith("mailto:") or email.startswith("https://"):
        return email
    return f"mailto:{email}"


def send_web_push(subscription, title, body, data=None, ttl=None):
    sub_email = _normalized_vapid_sub()
    private_key = (os.getenv("WEB_PUSH_VAPID_PRIVATE_KEY") or "").strip()
    if not subscription or not private_key or not sub_email:
        return
    is_voice_call = bool(data and data.get("type") == "voice_call")
    effective_ttl = ttl if ttl is not None else (45 if is_voice_call else 3600)
    try:
        webpush(
            subscription_info=subscription,
            data=json.dumps({"title": title, "body": body, "data": data or {}}),
            vapid_private_key=private_key,
            vapid_claims={"sub": sub_email},
            ttl=effective_ttl,
            headers={"Urgency": "high"} if is_voice_call else {},
        )
        print(f"[web-push] success: type={(data or {}).get('type')}", flush=True)
    except WebPushException as exc:
        resp = getattr(exc, "response", None)
        status_code = getattr(resp, "status_code", None)
        resp_text = getattr(resp, "text", "") if resp is not None else ""
        print(f"[web-push] failed ({status_code}): {exc} body={resp_text}", flush=True)


def send_silent_push(token, data=None, ttl=30):
    """
    Sends a high-priority data-only push notification via Expo's push service
    (used for silent call-cancel signals so no extra alert banner is shown).
    """
    if not token:
        return

    payload = {
        "to": token,
        "priority": "high",
        "ttl": ttl,
        "data": data or {},
    }

    try:
        response = requests.post(
            EXPO_PUSH_URL,
            json=payload,
            headers={
                "Accept": "application/json",
                "Content-Type": "application/json",
            },
            timeout=5,
        )
        response.raise_for_status()
        print(f"[push] silent push success: status={response.status_code}", flush=True)
    except requests.RequestException as e:
        print(f"[push] silent push failed for {token}: {e}", flush=True)


def send_push_notification(token, title, body, data=None):
    """
    Sends a push notification via Expo's push service.
    `token` should be an Expo push token like ExponentPushToken[xxxxxxxx].
    Fails silently (logs) so a notification failure never breaks the calling view.
    """
    print(f"[push] attempting to send: token={token}, title={title}, body={body}", flush=True)
    
    if not token:
        print("[push] no token, skipping", flush=True)
        return

    is_voice_call = bool(data and data.get("type") == "voice_call")
    payload = {
        "to": token,
        "title": title,
        "body": body,
        "sound": "fnaad_ringtone.wav" if is_voice_call else "default",
        "channelId": "voice_call" if is_voice_call else "default",
        "priority": "high",
        "_displayInForeground": True,
        "data": data or {},
    }
    if is_voice_call:
        payload["categoryId"] = "voice_call"
        payload["ttl"] = 45

    try:
        print(f"[push] posting to {EXPO_PUSH_URL} with title='{title}'", flush=True)
        response = requests.post(
            EXPO_PUSH_URL,
            json=payload,
            headers={
                "Accept": "application/json",
                "Content-Type": "application/json",
            },
            timeout=5,
        )
        response.raise_for_status()
        print(f"[push] success! response status: {response.status_code}, response: {response.text}", flush=True)
    except requests.RequestException as e:
        print(f"[push] failed to send to {token}: {e}", flush=True)


def create_notification(user, title, body, notification_type, data=None):
    notification = Notification.objects.create(
        user=user, title=title, body=body, notification_type=notification_type, data=data or {}
    )
    push_data = {
        **(data or {}),
        "type": notification_type,
        "notification_id": notification.id,
    }
    if user and getattr(user, "expo_push_token", None):
        send_push_notification(user.expo_push_token, title, body, push_data)
    if user and getattr(user, "web_push_subscription", None):
        send_web_push(user.web_push_subscription, title, body, push_data)
    return notification
