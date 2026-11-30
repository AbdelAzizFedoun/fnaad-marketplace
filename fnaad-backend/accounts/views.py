from rest_framework import generics, permissions, status
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from .serializers import RegisterSerializer, MeSerializer, PushTokenSerializer, WebPushSubscriptionSerializer
from .serializers import ChangePasswordSerializer, UpdateProfileSerializer
from .models import User, ArtistProfile, PasswordResetCode
from .serializers import RegisterSerializer, MeSerializer, PushTokenSerializer, ChangePasswordSerializer, UpdateProfileSerializer, RequestPasswordResetSerializer, ConfirmPasswordResetSerializer, NotificationSerializer, PublicUserProfileSerializer
import logging
import uuid

from django.core.mail import send_mail
from django.shortcuts import get_object_or_404
from django.contrib.auth import authenticate
from django.db import transaction, IntegrityError
from django.db.models.deletion import ProtectedError
from rest_framework.views import APIView

logger = logging.getLogger(__name__)



class RegisterView(generics.CreateAPIView):
    serializer_class = RegisterSerializer
    permission_classes = [permissions.AllowAny]
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "register"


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
