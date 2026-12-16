from rest_framework import generics, permissions, status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from .serializers import RegisterSerializer, MeSerializer, PushTokenSerializer, WebPushSubscriptionSerializer
from .serializers import ChangePasswordSerializer, UpdateProfileSerializer
from .models import User, ArtistProfile, PasswordResetCode
from .serializers import RegisterSerializer, MeSerializer, PushTokenSerializer, ChangePasswordSerializer, UpdateProfileSerializer, RequestPasswordResetSerializer, ConfirmPasswordResetSerializer, NotificationSerializer, PublicUserProfileSerializer
import logging
import uuid
from datetime import timedelta

from django.core.mail import send_mail
from django.shortcuts import get_object_or_404
from django.contrib.auth import authenticate
from django.conf import settings
from django.db import transaction, IntegrityError
from django.db.models.deletion import ProtectedError
from django.utils import timezone
from django.utils.text import slugify
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport.requests import Request as GoogleAuthRequest
from google.oauth2.id_token import verify_oauth2_token
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

logger = logging.getLogger(__name__)

from .serializers import GoogleAuthSerializer



class RegisterView(generics.CreateAPIView):
    serializer_class = RegisterSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "register"


class GoogleAuthView(generics.GenericAPIView):
    serializer_class = GoogleAuthSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "google_auth"

    def post(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        client_ids = settings.GOOGLE_OAUTH_CLIENT_IDS
        if not client_ids:
            return Response(
                {"detail": "Google sign-in is not configured on the server."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        try:
            claims = verify_oauth2_token(
                serializer.validated_data["id_token"],
                GoogleAuthRequest(),
                audience=list(client_ids),
            )
        except TransportError:
            logger.exception("Google token verification service is unavailable.")
            return Response(
                {"detail": "Google sign-in is temporarily unavailable. Please try again."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except (GoogleAuthError, ValueError):
            return Response(
                {"detail": "The Google sign-in credential is invalid or expired."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        if claims.get("email_verified") not in (True, "true"):
            return Response(
                {"detail": "Google must verify your email address before you can sign in."},
                status=status.HTTP_401_UNAUTHORIZED,
            )
        email = str(claims.get("email", "")).strip().lower()
        if not email:
            return Response(
                {"detail": "Google did not provide a verified email address."},
                status=status.HTTP_401_UNAUTHORIZED,
            )

        user = User.objects.filter(email__iexact=email).first()
        if user is not None:
            if not user.is_active:
                return Response(
                    {"detail": "This account is unavailable. Contact support for help."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            if user.is_paused:
                return Response(
                    {"detail": "This account is paused. Reactivate it before signing in."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            return self._token_response(user, created=False)

        profile = serializer.validated_data
        role = profile.get("role")
        if role is None:
            return Response({"requires_profile": True}, status=status.HTTP_200_OK)
        if role == User.ROLE_ARTIST and not profile.get("phone_number"):
            return Response(
                {"phone_number": ["Artists must provide a phone number for Mobile Money setup."]},
                status=status.HTTP_400_BAD_REQUEST,
            )

        name = str(claims.get("name", "")).strip()
        username = self._unique_username(email, name)
        try:
            with transaction.atomic():
                user = User.objects.create_user(
                    username=username,
                    email=email,
                    phone_number=profile.get("phone_number"),
                    password=None,
                    role=role,
                    first_name=str(claims.get("given_name", ""))[:150],
                    last_name=str(claims.get("family_name", ""))[:150],
                )
                if role == User.ROLE_ARTIST:
                    user.is_artist = True
                    user.save(update_fields=["is_artist"])
                    artist = ArtistProfile.objects.create(
                        user=user,
                        brand_name=name[:120] or username,
                        mobile_money_number=profile.get("phone_number") or "0000000000",
                        mobile_money_provider="orange",
                        region=profile["region"],
                        national_id_number=profile["national_id_number"],
                    )
                    now = timezone.now()
                    artist.free_trial_started_at = now
                    artist.free_trial_ends_at = now + timedelta(days=30)
                    artist.save(
                        update_fields=["free_trial_started_at", "free_trial_ends_at"]
                    )
        except IntegrityError:
            user = User.objects.filter(email__iexact=email).first()
            if user is None:
                return Response(
                    {"detail": "Could not create the account. Please try again."},
                    status=status.HTTP_409_CONFLICT,
                )
            if not user.is_active or user.is_paused:
                return Response(
                    {"detail": "This account is unavailable. Contact support for help."},
                    status=status.HTTP_403_FORBIDDEN,
                )
            return self._token_response(user, created=False)

        return self._token_response(user, created=True)

    @staticmethod
    def _unique_username(email, name):
        base = slugify(name or email.split("@", 1)[0])[:130] or "google-user"
        username = base
        while User.objects.filter(username__iexact=username).exists():
            username = f"{base[:130]}-{uuid.uuid4().hex[:8]}"
        return username

    @staticmethod
    def _token_response(user, *, created):
        from .presence import touch_user_last_seen

        touch_user_last_seen(user, force=True)
        refresh = RefreshToken.for_user(user)
        return Response(
            {
                "access": str(refresh.access_token),
                "refresh": str(refresh),
                "created": created,
            },
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


class MeView(generics.RetrieveAPIView):
    serializer_class = MeSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_object(self):
        return self.request.user


class FollowerProfileView(generics.RetrieveAPIView):
    serializer_class = PublicUserProfileSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_object(self):
        follower_id = self.kwargs["pk"]
        if not self.request.user.notifications.filter(
            notification_type="artist_follow",
            data__follower_id=follower_id,
        ).exists():
            from django.http import Http404

            raise Http404("Follower not found.")
        return get_object_or_404(
            User.objects.select_related("artist_profile"),
            pk=follower_id,
        )


class RegisterPushTokenView(generics.GenericAPIView):
    serializer_class = PushTokenSerializer
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response({"detail": "Token registered."}, status=status.HTTP_200_OK)


class RegisterWebPushView(generics.GenericAPIView):
    serializer_class = WebPushSubscriptionSerializer
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response({"detail": "Web push subscription registered."}, status=status.HTTP_200_OK)
    
class ChangePasswordView(generics.GenericAPIView):
    serializer_class = ChangePasswordSerializer
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response({"detail": "Password changed successfully."})


class UpdateProfileView(generics.UpdateAPIView):
    serializer_class = UpdateProfileSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_object(self):
        return self.request.user    


class DeleteAccountView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def delete(self, request, *args, **kwargs):
        # Anonymize instead of cascading through every historical message,
        # order, payment, and media relation. This makes deletion reliable
        # even when a user owns protected order records.
        user = request.user
        tombstone = uuid.uuid4().hex[:16]
        with transaction.atomic():
            User.objects.filter(pk=user.pk).update(
                username=f"deleted_{tombstone}",
                email=f"deleted_{tombstone}@deleted.invalid",
                phone_number=f"deleted_{tombstone}",
                first_name="", last_name="", profile_photo=None,
                expo_push_token=None, web_push_subscription={}, is_active=False,
            )
            artist_profile = ArtistProfile.objects.filter(user_id=user.pk).first()
            if artist_profile:
                ArtistProfile.objects.filter(pk=artist_profile.pk).update(
                    brand_name="Deleted artist", bio="", avatar=None, is_suspended=True,
                )
        return Response({"detail": "Account deleted successfully."}, status=status.HTTP_200_OK)

class PauseAccountView(APIView):
    permission_classes = [permissions.IsAuthenticated]
    def post(self, request):
        paused = bool(request.data.get("paused", True))
        request.user.is_paused = paused
        request.user.save(update_fields=["is_paused"])
        return Response({"paused": paused})

class ReactivateAccountView(APIView):
    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "login"
    def post(self, request):
        email = str(request.data.get("email", "")).strip().lower()
        password = request.data.get("password", "")
        user = User.objects.filter(email__iexact=email, is_paused=True, is_active=True).first()
        if not user or not user.check_password(password):
            return Response({"detail": "Invalid email or password."}, status=status.HTTP_400_BAD_REQUEST)
        user.is_paused = False
        user.save(update_fields=["is_paused"])
        return Response({"detail": "Account reactivated successfully."})


class NotificationListView(generics.ListAPIView):
    serializer_class = NotificationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return self.request.user.notifications.all()[:60]


class MarkNotificationsReadView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, *args, **kwargs):
        request.user.notifications.filter(is_read=False).update(is_read=True)
        return Response({"detail": "Notifications marked as read."})


class MarkNotificationReadView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, notification_id, *args, **kwargs):
        notification = get_object_or_404(request.user.notifications, pk=notification_id)
        if not notification.is_read:
            notification.is_read = True
            notification.save(update_fields=["is_read"])
        return Response({"detail": "Notification marked as read."})


class DeleteNotificationView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def delete(self, request, notification_id, *args, **kwargs):
        notification = get_object_or_404(request.user.notifications, pk=notification_id)
        notification.delete()
        return Response({"detail": "Notification deleted."})


class ClearNotificationsView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, *args, **kwargs):
        request.user.notifications.all().delete()
        return Response({"detail": "All notifications cleared."})


class RequestPasswordResetView(generics.GenericAPIView):
    serializer_class = RequestPasswordResetSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "password_reset"

    def post(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        email = serializer.validated_data["email"]

        user = User.objects.filter(email=email).first()
        if user is not None:
            reset_code = PasswordResetCode.objects.create(user=user)
            try:
                sent_count = send_mail(
                    subject="FNAAD password reset code",
                    message=f"Your reset code is: {reset_code.code}\n\nThis code expires in 15 minutes.",
                    from_email=None,
                    recipient_list=[email],
                    fail_silently=False,
                )
                if sent_count != 1:
                    raise RuntimeError("Password reset email was not accepted by the mail server.")
            except Exception:
                reset_code.delete()
                logger.exception("Unable to send password reset email.")
                return Response(
                    {"detail": "Unable to send the reset code right now. Please try again later."},
                    status=status.HTTP_503_SERVICE_UNAVAILABLE,
                )

        # Always return the same response, whether or not the email exists —
        # this prevents leaking which emails are registered
        return Response({"detail": "If an account exists with this email, a reset code has been sent."})


class ConfirmPasswordResetView(generics.GenericAPIView):
    serializer_class = ConfirmPasswordResetSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "password_reset_confirm"

    def post(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response({"detail": "Password reset successfully."})    
