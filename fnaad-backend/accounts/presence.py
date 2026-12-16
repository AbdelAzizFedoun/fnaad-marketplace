from datetime import timedelta

from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework_simplejwt.authentication import JWTAuthentication

# Write at most once every 30s per active user while keeping the online window
# strictly wider (90s) so active users never flicker offline between updates.
LAST_SEEN_UPDATE_INTERVAL = timedelta(seconds=30)
ONLINE_THRESHOLD_SECONDS = 90


def touch_user_last_seen(user, *, force=False, now=None):
    """Persist user.last_seen at most once per LAST_SEEN_UPDATE_INTERVAL."""
    if user is None or not getattr(user, "is_authenticated", False) or not getattr(user, "pk", None):
        return None
    current_time = now or timezone.now()
    last_seen = getattr(user, "last_seen", None)
    if force or last_seen is None or (current_time - last_seen) >= LAST_SEEN_UPDATE_INTERVAL:
        User = get_user_model()
        User.objects.filter(pk=user.pk).update(last_seen=current_time)
        user.last_seen = current_time
    return current_time


def is_user_online(user, *, now=None):
    """Return True when the user was active within ONLINE_THRESHOLD_SECONDS."""
    last_seen = getattr(user, "last_seen", None)
    if last_seen is None:
        return False
    current_time = now or timezone.now()
    return (current_time - last_seen) < timedelta(seconds=ONLINE_THRESHOLD_SECONDS)


class PresenceJWTAuthentication(JWTAuthentication):
    """JWT authentication that refreshes user.last_seen with a 30s throttle."""

    def authenticate(self, request):
        result = super().authenticate(request)
        if result is not None:
            user, _validated_token = result
            touch_user_last_seen(user)
        return result
