from .presence import LAST_SEEN_UPDATE_INTERVAL as LAST_SEEN_INTERVAL, touch_user_last_seen


class UpdateLastSeenMiddleware:
    """
    Updates a session-authenticated user's last_seen timestamp, at most
    once per interval. JWT requests update via PresenceJWTAuthentication.
    """
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)

        user = getattr(request, "user", None)
        touch_user_last_seen(user)

        return response
