from django.conf import settings
from django.contrib.auth.models import AbstractUser, BaseUserManager
from django.core.validators import RegexValidator
from django.db import models
from .storage import studio_video_storage


class UserManager(BaseUserManager):
    def _create_user(self, email, phone_number, password, role=None, **extra_fields):
        if not email:
            raise ValueError("L'email est requis")
        email = self.normalize_email(email)
        user = self.model(
            email=email,
            phone_number=phone_number,
            role=role or "customer",
            **extra_fields
        )
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user(self, email, phone_number=None, password=None, role=None, **extra_fields):
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(email, phone_number, password, role, **extra_fields)

    def create_superuser(self, email, phone_number=None, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("role", "superadmin")
        return self._create_user(email, phone_number, password, extra_fields.pop("role"), **extra_fields)


class User(AbstractUser):
    ROLE_CUSTOMER = "customer"
    ROLE_ARTIST = "artist"
    ROLE_SUPERADMIN = "superadmin"

    ROLE_CHOICES = [
        (ROLE_CUSTOMER, "Client"),
        (ROLE_ARTIST, "Artiste"),
        (ROLE_SUPERADMIN, "Super Admin"),
    ]

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["username"]

    email = models.EmailField(unique=True)
    phone_number = models.CharField(max_length=20, unique=True, blank=True, null=True)
    profile_photo = models.ImageField(upload_to="users/profile_photos/", null=True, blank=True)
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default=ROLE_CUSTOMER)
    is_artist = models.BooleanField(default=False)
    date_joined_platform = models.DateTimeField(auto_now_add=True)
    last_seen = models.DateTimeField(null=True, blank=True)
    expo_push_token = models.CharField(max_length=255, blank=True, null=True)
    web_push_subscription = models.JSONField(default=dict, blank=True)
    is_paused = models.BooleanField(default=False)

    objects = UserManager()

    def __str__(self):
        return f"{self.email} ({self.role})"


class ArtistProfile(models.Model):
    REGION_ADAMAOUA = "adamaoua"
    REGION_CENTRE = "centre"
    REGION_EST = "est"
    REGION_EXTREME_NORD = "extreme_nord"
    REGION_LITTORAL = "littoral"
    REGION_NORD = "nord"
    REGION_NORD_OUEST = "nord_ouest"
    REGION_OUEST = "ouest"
    REGION_SUD = "sud"
    REGION_SUD_OUEST = "sud_ouest"

    REGION_CHOICES = [
        (REGION_ADAMAOUA, "Adamaoua"),
        (REGION_CENTRE, "Centre"),
        (REGION_EST, "East"),
        (REGION_EXTREME_NORD, "Far North"),
        (REGION_LITTORAL, "Littoral"),
        (REGION_NORD, "North"),
        (REGION_NORD_OUEST, "Northwest"),
        (REGION_OUEST, "West"),
        (REGION_SUD, "South"),
        (REGION_SUD_OUEST, "Southwest"),
    ]

    GENDER_MALE = "male"
    GENDER_FEMALE = "female"
    GENDER_UNSPECIFIED = "unspecified"

    GENDER_CHOICES = [
        (GENDER_MALE, "Male"),
        (GENDER_FEMALE, "Female"),
        (GENDER_UNSPECIFIED, "Prefer not to say"),
    ]

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name="artist_profile")
    brand_name = models.CharField(max_length=120)
    bio = models.TextField(blank=True)
    artistic_practice = models.CharField(max_length=120, blank=True)
    instagram_handle = models.CharField(max_length=60, blank=True)
    portfolio_url = models.URLField(blank=True)
    avatar = models.ImageField(upload_to="artists/avatars/", null=True, blank=True)
    region = models.CharField(max_length=20, choices=REGION_CHOICES, null=True, blank=True)
    gender = models.CharField(max_length=20, choices=GENDER_CHOICES, default=GENDER_UNSPECIFIED)
    mobile_money_number = models.CharField(max_length=20)
    mobile_money_provider = models.CharField(
        max_length=20,
        choices=[("orange", "Orange Money"), ("mtn", "MTN MoMo")],
    )
    is_verified = models.BooleanField(default=False)
    verified_at = models.DateTimeField(null=True, blank=True)
    national_id_number = models.CharField(
        max_length=20,
        blank=True,
        validators=[RegexValidator(r'^\d{9,}$', 'The National ID number must have at least 9 digits.')],
        help_text="Cameroon National ID Card (CNI) number — at least 9 digits.",
    )
    is_suspended = models.BooleanField(default=False)
    suspended_at = models.DateTimeField(null=True, blank=True)
    suspension_reason = models.CharField(max_length=255, blank=True)
    copy_strikes = models.PositiveIntegerField(default=0)
    is_artist_of_week = models.BooleanField(default=False)
    artist_of_week_note = models.CharField(max_length=255, blank=True)
    # Free trial tracking for newly registered artists
    free_trial_started_at = models.DateTimeField(null=True, blank=True)
    free_trial_ends_at = models.DateTimeField(null=True, blank=True)
    free_trial_expired_notified_3days = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.brand_name


class ArtistStudioPhoto(models.Model):
    artist = models.ForeignKey(
        ArtistProfile,
        on_delete=models.CASCADE,
        related_name="studio_photos",
        null=True,
        blank=True,
    )
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="stories",
    )
    reshared_story = models.ForeignKey(
        "self",
        on_delete=models.CASCADE,
        related_name="reshares",
        null=True,
        blank=True,
    )
    product = models.OneToOneField(
        "catalog.Product",
        on_delete=models.CASCADE,
        related_name="artwork_story",
        null=True,
        blank=True,
    )
    image = models.ImageField(upload_to="artists/studio/", null=True, blank=True)
    video = models.FileField(storage=studio_video_storage, upload_to="artists/studio/videos/", blank=True)
    duration_seconds = models.PositiveSmallIntegerField(null=True, blank=True)
    caption = models.CharField(max_length=160, blank=True)
    background_color = models.CharField(max_length=7, default="#17121B")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["-created_at", "-id"], name="studio_photo_recent_idx"),
            models.Index(fields=["artist", "-created_at"], name="studio_photo_artist_idx"),
            models.Index(fields=["author", "-created_at"], name="studio_story_author_idx"),
        ]
        constraints = [
            models.CheckConstraint(
                condition=(
                    models.Q(image__isnull=False, image__gt="", video="", reshared_story__isnull=True)
                    | models.Q(image="", video__gt="", reshared_story__isnull=True)
                    | models.Q(image="", video="", caption__gt="", reshared_story__isnull=True)
                    | models.Q(image="", video="", reshared_story__isnull=False)
                    | models.Q(image="", video="", reshared_story__isnull=True, product__isnull=False)
                ),
                name="studio_media_exactly_one_file",
            ),
        ]

    def save(self, *args, **kwargs):
        if not self.author_id and self.artist_id:
            self.author_id = self.artist.user_id
        super().save(*args, **kwargs)


class ArtistStudioStoryLike(models.Model):
    story = models.ForeignKey(
        ArtistStudioPhoto,
        on_delete=models.CASCADE,
        related_name="story_likes",
    )
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="studio_story_likes",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["story", "user"], name="unique_studio_story_like")
        ]


class ArtistStudioStoryComment(models.Model):
    story = models.ForeignKey(
        ArtistStudioPhoto,
        on_delete=models.CASCADE,
        related_name="story_comments",
    )
    customer = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="studio_story_comments",
    )
    text = models.CharField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]


class ArtistStudioStoryView(models.Model):
    story = models.ForeignKey(
        ArtistStudioPhoto,
        on_delete=models.CASCADE,
        related_name="story_views",
    )
    viewer_key = models.CharField(max_length=64)
    completed = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["story", "viewer_key"], name="unique_studio_story_viewer")
        ]


class ArtistFollow(models.Model):
    artist = models.ForeignKey(ArtistProfile, on_delete=models.CASCADE, related_name="followers")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="followed_artists")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["artist", "user"], name="unique_artist_follow")]


class Notification(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="notifications")
    title = models.CharField(max_length=140)
    body = models.CharField(max_length=400)
    notification_type = models.CharField(max_length=40)
    data = models.JSONField(default=dict, blank=True)
    is_read = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.user.username}: {self.title}"

import random
import string
from django.utils import timezone
from datetime import timedelta


def generate_reset_code():
    return "".join(random.choices(string.digits, k=6))


class PasswordResetCode(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="reset_codes")
    code = models.CharField(max_length=6, default=generate_reset_code)
    created_at = models.DateTimeField(auto_now_add=True)
    used = models.BooleanField(default=False)

    def is_valid(self):
        expiry = self.created_at + timedelta(minutes=15)
        return not self.used and timezone.now() < expiry

    def __str__(self):
        return f"Code for {self.user.username} ({'used' if self.used else 'active'})"
