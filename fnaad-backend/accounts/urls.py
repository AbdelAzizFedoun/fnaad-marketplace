from django.urls import path
from .views import RegisterView, GoogleAuthView, MeView, RegisterPushTokenView, ChangePasswordView, UpdateProfileView, DeleteAccountView, PauseAccountView, ReactivateAccountView
from .views import RegisterView, MeView, RegisterPushTokenView, RegisterWebPushView, ChangePasswordView, UpdateProfileView, RequestPasswordResetView, ConfirmPasswordResetView, NotificationListView, MarkNotificationReadView, MarkNotificationsReadView, DeleteNotificationView, ClearNotificationsView, FollowerProfileView

urlpatterns = [
    path("register/", RegisterView.as_view(), name="register"),
    path("google/", GoogleAuthView.as_view(), name="google-auth"),
    path("me/", MeView.as_view(), name="me"),
    path("followers/<int:pk>/profile/", FollowerProfileView.as_view(), name="follower-profile"),
    path("push-token/", RegisterPushTokenView.as_view(), name="register-push-token"),
    path("web-push/", RegisterWebPushView.as_view(), name="register-web-push"),
    path("change-password/", ChangePasswordView.as_view(), name="change-password"),
    path("update-profile/", UpdateProfileView.as_view(), name="update-profile"),
    path("delete-account/", DeleteAccountView.as_view(), name="delete-account"),
    path("pause-account/", PauseAccountView.as_view(), name="pause-account"),
    path("reactivate-account/", ReactivateAccountView.as_view(), name="reactivate-account"),
    path("request-password-reset/", RequestPasswordResetView.as_view(), name="request-password-reset"),
    path("confirm-password-reset/", ConfirmPasswordResetView.as_view(), name="confirm-password-reset"),
    path("notifications/", NotificationListView.as_view(), name="notifications"),
    path("notifications/read/", MarkNotificationsReadView.as_view(), name="notifications-read"),
    path("notifications/<int:notification_id>/read/", MarkNotificationReadView.as_view(), name="notification-read"),
    path("notifications/<int:notification_id>/", DeleteNotificationView.as_view(), name="notification-delete"),
    path("notifications/clear/", ClearNotificationsView.as_view(), name="notifications-clear"),
]
