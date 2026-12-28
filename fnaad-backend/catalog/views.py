from rest_framework import generics, permissions, status, views as drf_views
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.parsers import JSONParser, MultiPartParser, FormParser
from rest_framework.parsers import MultiPartParser as MPParser, FormParser as FParser
from rest_framework import serializers as drf_serializers
from rest_framework.pagination import PageNumberPagination
from django.shortcuts import render, get_object_or_404
from django.core import signing
from django.urls import reverse
from django.contrib.auth import get_user_model
from django.db import connection, models
from django.db import transaction
from django.db.models.deletion import ProtectedError
from django.utils import timezone
from django.conf import settings
from rest_framework.exceptions import APIException, ValidationError
import logging
from datetime import timedelta
from .models import Product, ProductImage, Conversation, Message, MessageReaction, Favorite, Review, CommissionRequest, CommissionResponse, SiteSettings, ProductModerationEvent, CreationEvidence, SpotlightFeature, VoiceCall, VoiceCallSignal, UserReport
from social.models import Comment
from social.models import Comment, Like
from .serializers import ProductSerializer, PublicProductSerializer, ProductImageSerializer, ConversationSerializer, MessageSerializer, FavoriteSerializer, ProductCommentSerializer, ReviewSerializer, CommissionRequestSerializer, CommissionResponseSerializer, CustomerProfileSerializer, SiteSettingsSerializer, AdminArtistSerializer, FeaturedArtistSerializer, ArtistPublicSerializer, ArtistPrivateSerializer
from .models import Product
from django.db.models import Avg, Count, Exists, OuterRef, Subquery, Value
from django.db.models.functions import Coalesce

from billing.models import Subscription
from .visibility import public_artist_subscription_filter
logger = logging.getLogger(__name__)


class VideoProbeUnavailableApiException(APIException):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE


class StandardResultsPagination(PageNumberPagination):
    """Default pagination for public lists: 20 rows per page,
    clients may request up to 100 with ?page_size=."""

    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100

from accounts.models import (
    ArtistFollow,
    ArtistProfile,
    ArtistStudioPhoto,
    ArtistStudioStoryComment,
    ArtistStudioStoryLike,
    ArtistStudioStoryView,
    Notification,
)
from .models import Product, ProductImage, Conversation, Message
from .serializers import (
    ArtistStudioPhotoSerializer,
    ArtistStudioStoryCommentSerializer,
    ArtistStoryAnalyticsSerializer,
    ArtistStoryUploadSerializer,
    ArtistStudioStoryViewSerializer,
    ArtistStorySerializer,
    ProductSerializer,
    ProductImageSerializer,
    ConversationSerializer,
    MessageSerializer,
    CreationEvidenceSerializer,
)
from .image_utils import generate_product_thumbnail, compute_image_hashes
from .duplication import find_potential_copy
from accounts.push import send_push_notification, send_silent_push, send_web_push, create_notification
from .permissions import IsSuperAdmin
from .studio_media import InvalidStudioVideo, VideoProbeUnavailable, probe_video_duration

def product_public_view(request, slug):
    now = timezone.now()
    product = get_object_or_404(
        Product.objects.filter(
            public_artist_subscription_filter(now)
        ),
        public_slug=slug,
        status=Product.STATUS_APPROVED,
        is_public_visible=True,
    )
    images = list(product.images.all())
    primary_image = next((image for image in images if image.is_primary), None) or (images[0] if images else None)
    image_url = request.build_absolute_uri(primary_image.image.url) if primary_image else None

    response = render(request, "product_share.html", {
        "product": product,
        "image_url": image_url,
        "product_images": [
            request.build_absolute_uri(image.image.url)
            for image in images
        ],
        "web_product_url": f"https://fnaad-marketplace.fnaad-marketplace.workers.dev/product/{product.id}",
    })
    # Shared pages contain the current app/web handoff and social metadata;
    # never let a CDN or browser keep an older template after deployment.
    response["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    response["Pragma"] = "no-cache"
    return response

def user_is_artist(user):
    return bool(
        user
        and user.is_authenticated
        and (
            getattr(user, "role", None) in (user.ROLE_ARTIST, user.ROLE_SUPERADMIN)
            or getattr(user, "is_artist", False)
        )
    )


def get_artist_profile_for_user(user):
    if not user_is_artist(user):
        return None
    profile = getattr(user, "artist_profile", None)
    if profile is None:
        profile, _ = ArtistProfile.objects.get_or_create(
            user=user,
            defaults={
                "brand_name": user.username or (user.email.split("@")[0] if user.email else "Artist"),
                "mobile_money_number": user.phone_number or "0000000000",
                "mobile_money_provider": "orange",
            },
        )
    return profile


def public_story_queryset():
    now = timezone.now()
    queryset = ArtistStudioPhoto.objects.filter(
        author__is_active=True,
        author__is_paused=False,
    ).filter(
        models.Q(artist__isnull=True)
        | models.Q(
            artist__is_suspended=False,
            artist__user__is_active=True,
            artist__user__is_paused=False,
        )
    )
    return queryset.filter(
        _public_story_product_filter("product", now),
    ).filter(
        models.Q(reshared_story__isnull=True)
        | (
            models.Q(
                reshared_story__author__is_active=True,
                reshared_story__author__is_paused=False,
            )
            & (
                models.Q(reshared_story__artist__isnull=True)
                | models.Q(
                    reshared_story__artist__is_suspended=False,
                    reshared_story__artist__user__is_active=True,
                    reshared_story__artist__user__is_paused=False,
                )
            )
            & _public_story_product_filter("reshared_story__product", now)
        )
    )


def _public_story_product_filter(path, now):
    prefix = f"{path}__"
    return models.Q(**{f"{prefix}isnull": True}) | (
        models.Q(
            **{
                f"{prefix}status": Product.STATUS_APPROVED,
                f"{prefix}is_public_visible": True,
            }
        )
        & (
            models.Q(**{f"{prefix}public_visibility_expires_at__isnull": True})
            | models.Q(**{f"{prefix}public_visibility_expires_at__gte": now})
        )
        & public_artist_subscription_filter(now, prefix=f"{prefix}artist__")
    )


def _ensure_public_artwork_story(product):
    now = timezone.now()
    is_public = Product.objects.filter(
        pk=product.pk,
        status=Product.STATUS_APPROVED,
        is_public_visible=True,
    ).filter(
        models.Q(public_visibility_expires_at__isnull=True)
        | models.Q(public_visibility_expires_at__gte=now)
    ).filter(
        public_artist_subscription_filter(now)
    ).exists()
    if not is_public or not ProductImage.objects.filter(product_id=product.pk, image__gt="").exists():
        return None

    story, _ = ArtistStudioPhoto.objects.get_or_create(
        product_id=product.pk,
        defaults={
            "artist_id": product.artist_id,
            "author_id": product.artist.user_id,
        },
    )
    return story


def story_video_duration(video):
    if not video:
        return None
    try:
        duration_seconds = probe_video_duration(video)
    except InvalidStudioVideo as exc:
        raise ValidationError({"video": str(exc)}) from exc
    except VideoProbeUnavailable as exc:
        logger.warning("Video probe unavailable during story upload: %s", exc)
        return None
    if duration_seconds is not None and duration_seconds > 180:
        raise ValidationError({"video": "Videos must be 180 seconds or shorter."})
    return int(duration_seconds) if duration_seconds is not None else None


def notify_story_followers(story):
    if not story.artist_id:
        return
    media_label = "video" if story.video else "studio update"
    for follow in ArtistFollow.objects.select_related("user").filter(artist=story.artist):
        try:
            create_notification(
                follow.user,
                "New Studio update",
                f"{story.artist.brand_name} shared a new {media_label} from the studio.",
                "artist_new_studio_story",
                {"story_id": story.id, "artist_id": story.artist_id},
            )
            if getattr(follow.user, "expo_push_token", None):
                send_push_notification(follow.user.expo_push_token, "New Studio Story", f"{story.artist.brand_name} shared a new story.", {"type": "artist_new_studio_story", "story_id": story.id, "artist_id": story.artist_id})
        except Exception:
            logger.exception("Follower Studio notification failed for story %s", story.id)


def conversations_visible_to_user(user):
    artist_profile = get_artist_profile_for_user(user)
    query = models.Q(customer=user)

    if artist_profile is not None:
        query |= models.Q(product__artist=artist_profile)
        query |= models.Q(commission_response__artist=artist_profile)
        query |= models.Q(direct_artist=artist_profile)

    return Conversation.objects.filter(query, blocked_by__isnull=True).distinct()


def conversation_artist_profile(conversation):
    """The artist behind a conversation.

    A conversation either comes from a product or from a commission response,
    so `conversation.product` is None for commissions. Reading the artist
    through this helper keeps every caller null-safe.
    """
    if conversation.product_id is not None:
        return conversation.product.artist
    if conversation.direct_artist_id is not None:
        return conversation.direct_artist
    return conversation.commission_response.artist


class ArtistCallSearchView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        search = (request.query_params.get("search") or "").strip()
        if len(search) < 2:
            return Response([])
        artists = ArtistProfile.objects.filter(is_suspended=False).filter(
            models.Q(brand_name__icontains=search) | models.Q(user__username__icontains=search)
        ).select_related("user")[:20]
        return Response([{"id": artist.id, "username": artist.user.username, "brand_name": artist.brand_name, "avatar": request.build_absolute_uri(artist.avatar.url) if artist.avatar else None} for artist in artists if artist.user_id != request.user.id])


class StartArtistCallConversationView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        artist = get_object_or_404(ArtistProfile, pk=request.data.get("artist"), is_suspended=False)
        if artist.user_id == request.user.id:
            return Response({"detail": "You cannot call yourself."}, status=400)
        blocked = Conversation.objects.filter(
            direct_artist=artist,
            customer=request.user,
            blocked_by__isnull=False,
        ).first()
        if blocked:
            return Response({"detail": "This conversation is blocked."}, status=status.HTTP_403_FORBIDDEN)
        conversation, created = Conversation.objects.get_or_create(direct_artist=artist, customer=request.user, defaults={"status": Conversation.STATUS_NEGOTIATING})
        return Response({"id": conversation.id, "created": created}, status=201 if created else 200)


def conversation_artist_id(conversation):
    return conversation_artist_profile(conversation).id


def annotate_product_metrics(queryset):
    """Prefetch product images/artist and annotate counts via correlated subqueries."""
    evidence_counts = (
        CreationEvidence.objects.filter(product_id=OuterRef("pk"))
        .values("product_id")
        .annotate(total=Count("id"))
        .values("total")
    )
    review_counts = (
        Review.objects.filter(product_id=OuterRef("pk"))
        .values("product_id")
        .annotate(total=Count("id"))
        .values("total")
    )
    review_averages = (
        Review.objects.filter(product_id=OuterRef("pk"))
        .values("product_id")
        .annotate(avg=Avg("rating"))
        .values("avg")
    )
    favorite_counts = (
        Favorite.objects.filter(product_id=OuterRef("pk"))
        .values("product_id")
        .annotate(total=Count("id"))
        .values("total")
    )
    comment_counts = (
        Comment.objects.filter(product_id=OuterRef("pk"))
        .values("product_id")
        .annotate(total=Count("id"))
        .values("total")
    )
    return (
        queryset.select_related("artist", "artist__user")
        .prefetch_related("images")
        .annotate(
            annotated_originality_evidence_count=Coalesce(
                Subquery(evidence_counts, output_field=models.IntegerField()),
                0,
            ),
            annotated_review_count=Coalesce(
                Subquery(review_counts, output_field=models.IntegerField()),
                0,
            ),
            annotated_avg_rating=Subquery(
                review_averages,
                output_field=models.FloatField(),
            ),
            annotated_like_count=Coalesce(
                Subquery(favorite_counts, output_field=models.IntegerField()),
                0,
            ),
            annotated_comment_count=Coalesce(
                Subquery(comment_counts, output_field=models.IntegerField()),
                0,
            ),
        )
    )


def count_unread_conversations(user):
    """Count conversations where the latest message was sent by the other participant after last_read."""
    latest_message_qs = Message.objects.filter(conversation_id=OuterRef("pk")).order_by("-created_at", "-id")
    conversations = (
        conversations_visible_to_user(user)
        .select_related("product__artist", "direct_artist", "commission_response__artist")
        .annotate(
            latest_message_at=Subquery(latest_message_qs.values("created_at")[:1]),
            latest_message_sender_id=Subquery(latest_message_qs.values("sender_id")[:1]),
        )
    )
    artist_profile = get_artist_profile_for_user(user)
    unread_count = 0
    for conv in conversations:
        if conv.latest_message_at is None or conv.latest_message_sender_id == user.id:
            continue
        is_artist_side = artist_profile is not None and conversation_artist_id(conv) == artist_profile.id
        last_read = conv.artist_last_read_at if is_artist_side else conv.customer_last_read_at
        if last_read is None or conv.latest_message_at > last_read:
            unread_count += 1
    return unread_count


def expire_voice_call_if_stale(call, now=None):
    """Expire ringing/accepted calls past their timeout and notify caller on missed rings."""
    now = now or timezone.now()
    timeout_base = call.created_at if call.status == VoiceCall.STATUS_RINGING else call.last_activity_at
    timeout = 45 if call.status == VoiceCall.STATUS_RINGING else 60
    if timeout_base >= now - timedelta(seconds=timeout):
        return False
    call.status = VoiceCall.STATUS_EXPIRED
    call.save(update_fields=["status", "updated_at"])
    call.signals.all().delete()
    if getattr(call.recipient, "expo_push_token", None):
        send_silent_push(
            call.recipient.expo_push_token,
            {"type": "voice_call_cancelled", "call_id": call.id, "conversation_id": call.conversation_id},
        )
    create_notification(
        call.caller,
        "Appel manqué",
        f"{call.recipient.username} n'a pas répondu à votre appel.",
        "voice_call_missed",
        {"conversation_id": call.conversation_id, "call_id": call.id},
    )
    return True


class ProductListView(generics.ListAPIView):
    """
    Public list of approved artworks — this is what React Native
    will call to display the main gallery.
    Supports optional ?region=<region_code>, ?category=<category_code>,
    ?mood=<mood_code>, ?search=<text> (matches product title or artist brand name),
    and ?sort=<newest|price_low|price_high|rating|popular> (default: newest).
    """
    pagination_class = StandardResultsPagination
    serializer_class = PublicProductSerializer

    def get_queryset(self):
        now = timezone.now()

        queryset = Product.objects.filter(
            status=Product.STATUS_APPROVED,
            artist__is_suspended=False,
            is_public_visible=True,
        ).filter(public_artist_subscription_filter(now)).filter(
            models.Q(public_visibility_expires_at__isnull=True) | models.Q(public_visibility_expires_at__gte=now)
        )

        region = self.request.query_params.get("region")
        if region:
            queryset = queryset.filter(artist__region=region)

        category = self.request.query_params.get("category")
        if category:
            queryset = queryset.filter(category=category)

        mood = self.request.query_params.get("mood")
        if mood:
            if connection.vendor == "postgresql":
                queryset = queryset.filter(moods__contains=[mood])
            else:
                matching_ids = [
                    item.id
                    for item in queryset.only("id", "moods")
                    if isinstance(item.moods, list) and mood in item.moods
                ]
                queryset = queryset.filter(id__in=matching_ids)

        search = self.request.query_params.get("search")
        if search:
            queryset = queryset.filter(
                models.Q(title__icontains=search) | models.Q(artist__brand_name__icontains=search)
            )

        queryset = annotate_product_metrics(queryset)

        sort = self.request.query_params.get("sort", "newest")
        if sort == "price_low":
            queryset = queryset.order_by("price_xaf")
        elif sort == "price_high":
            queryset = queryset.order_by("-price_xaf")
        elif sort == "rating":
            queryset = queryset.order_by(
                Coalesce("annotated_avg_rating", Value(0.0, output_field=models.FloatField())).desc(),
                "-created_at",
            )
        elif sort == "popular":
            queryset = queryset.order_by("-annotated_like_count", "-created_at")
        else:
            queryset = queryset.order_by("-created_at")

        return queryset


class SpotlightListView(generics.ListAPIView):
    """Active artist- and admin-approved 24-hour showcase stories."""
    permission_classes = [permissions.AllowAny]
    pagination_class = None
    serializer_class = PublicProductSerializer

    def get_queryset(self):
        now = timezone.now()
        queryset = Product.objects.filter(
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
            artist__is_suspended=False,
        ).filter(
            public_artist_subscription_filter(now)
        ).filter(
            spotlight_feature__artist_approved=True,
            spotlight_feature__admin_approved=True,
            spotlight_feature__starts_at__lte=now,
            spotlight_feature__expires_at__gt=now,
        )
        return annotate_product_metrics(queryset).order_by(
            Coalesce("annotated_avg_rating", Value(0.0, output_field=models.FloatField())).desc(),
            "-annotated_review_count",
        )[:5]

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        ids = [item["id"] for item in response.data]
        expiries = {item.product_id: item.expires_at for item in SpotlightFeature.objects.filter(product_id__in=ids)}
        for item in response.data:
            expiry = expiries.get(item["id"])
            item["spotlight_expires_at"] = expiry.isoformat() if expiry else None
        return response




class ProductCreateView(generics.CreateAPIView):
    """
    Lets an authenticated artist create a new product.
    Status depends on SiteSettings.require_product_approval:
    pending (needs admin review) if enabled, approved immediately if disabled.
    Suspended artists cannot create new products.
    """
    serializer_class = ProductSerializer
    permission_classes = [permissions.IsAuthenticated]

    def perform_create(self, serializer):
        if not user_is_artist(self.request.user):
            raise PermissionDenied("Seuls les artistes peuvent creer des oeuvres.")

        artist_profile = getattr(self.request.user, "artist_profile", None)
        if artist_profile is None:
            artist_profile = ArtistProfile.objects.create(
                user=self.request.user,
                brand_name=self.request.user.username,
                mobile_money_number=self.request.user.phone_number or "0000000000",
                mobile_money_provider="orange",
            )

        if artist_profile.is_suspended:
            raise PermissionDenied("Your artist account has been suspended. Contact the FNAAD team.")

        from django.utils import timezone
        from datetime import timedelta
        subscription, _ = Subscription.objects.get_or_create(
            artist=artist_profile,
            defaults={"trial_end_date": timezone.now() + timedelta(days=30)},
        )
        if not subscription.is_active:
            raise PermissionDenied(
                "Your trial period has ended. Subscribe to continue publishing artworks."
            )

        site_settings = SiteSettings.get_solo()
        initial_status = (
            Product.STATUS_PENDING if site_settings.require_product_approval else Product.STATUS_APPROVED
        )

        now = timezone.now()
        serializer.save(
            artist=artist_profile,
            status=initial_status,
            is_public_visible=(initial_status == Product.STATUS_APPROVED),
            approved_at=now if initial_status == Product.STATUS_APPROVED else None,
        )
        _ensure_public_artwork_story(serializer.instance)

        if initial_status == Product.STATUS_APPROVED:
            try:
                send_push_notification(
                    self.request.user.expo_push_token,
                    title="Artwork published",
                    body=f"\"{serializer.instance.title}\" is now publicly visible.",
                    data={"type": "product_status", "product_id": serializer.instance.id, "status": "approved"},
                )
            except Exception:
                pass
            for follow in ArtistFollow.objects.select_related("user").filter(artist=artist_profile):
                try:
                    create_notification(
                        follow.user,
                        "New artwork from an artist you follow",
                        f'{artist_profile.brand_name} just published "{serializer.instance.title}".',
                        "artist_new_product",
                        {"product_id": serializer.instance.id, "artist_id": artist_profile.id},
                    )
                except Exception:
                    logger.exception("Follower notification failed for product %s", serializer.instance.id)

class PendingProductListView(generics.ListAPIView):
    """
    Staff-only list of products awaiting approval.
    """
    serializer_class = ProductSerializer
    permission_classes = [IsSuperAdmin]

    def get_queryset(self):
        return Product.objects.filter(status=Product.STATUS_PENDING)


class ProductApproveView(generics.UpdateAPIView):
    queryset = Product.objects.all()
    serializer_class = ProductSerializer
    permission_classes = [IsSuperAdmin]

    def patch(self, request, *args, **kwargs):
        from django.utils import timezone as tz

        product = self.get_object()
        new_status = request.data.get("status")

        if new_status not in [Product.STATUS_APPROVED, Product.STATUS_REJECTED]:
            return Response(
                {"detail": "Status must be 'approved' or 'rejected'."},
                status=400,
            )

        product.status = new_status

        if new_status == Product.STATUS_APPROVED:
            # Make the artwork immediately visible in the public gallery.
            product.is_public_visible = True
            product.approved_at = tz.now()
            product.flagged_as_copy = False
            product.copy_of = None
            product.copy_confidence = None
            product.rejection_reason = ""
            title, body = "Artwork approved", f"\"{product.title}\" is now publicly visible."
        else:
            # Rejected artworks must not appear in the gallery.
            product.is_public_visible = False
            product.approved_at = None
            title, body = "Artwork rejected", f"\"{product.title}\" was not approved."

        product.save(update_fields=["status", "is_public_visible", "approved_at", "flagged_as_copy", "copy_of", "copy_confidence", "rejection_reason"])
        if new_status == Product.STATUS_APPROVED:
            _ensure_public_artwork_story(product)

        create_notification(
            product.artist.user, title, body, "product_status",
            {"product_id": product.id, "status": new_status},
        )
        if new_status == Product.STATUS_APPROVED:
            for follow in ArtistFollow.objects.select_related("user").filter(artist=product.artist):
                try:
                    create_notification(
                        follow.user,
                        "New artwork from an artist you follow",
                        f'{product.artist.brand_name} just published "{product.title}".',
                        "artist_new_product",
                        {"product_id": product.id, "artist_id": product.artist_id},
                    )
                except Exception:
                    logger.exception("Follower notification failed for product %s", product.id)

        return Response(ProductSerializer(product, context={"request": request}).data)


class ProductImageUploadView(generics.CreateAPIView):
    """
    Lets the product's owning artist upload an image for it.
    Expects multipart form data: image=<file>, is_primary=<bool>, order=<int>
    """
    serializer_class = ProductImageSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def perform_create(self, serializer):
        product_id = self.kwargs["product_id"]
        product = Product.objects.get(id=product_id)

        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None or product.artist_id != artist_profile.id:
            raise PermissionDenied("You cannot modify this artwork.")

        product_image = serializer.save(product=product)
        generate_product_thumbnail(product_image)
        # Compute hashes
        try:
            if product_image.image:
                phash, dhash, sha256 = compute_image_hashes(product_image.image)
                if phash or dhash or sha256:
                    product_image.image_phash = phash
                    product_image.image_dhash = dhash
                    product_image.image_file_sha256 = sha256
                    product_image.save(update_fields=["image_phash", "image_dhash", "image_file_sha256"])
        except Exception:
            pass

        # Check for potential copies against approved products from other artists
        try:
            from .models import SiteSettings
            site_settings = SiteSettings.get_solo()
            # Scan every upload, including products that were auto-published
            # when manual approval is disabled. A match must be unpublished
            # immediately and routed to the admin copy-review queue.
            if site_settings.block_near_duplicates:
                orig_product, conf, reason = find_potential_copy(
                    product_image,
                    exclude_artist=artist_profile,
                    threshold=8,
                )
                if orig_product and conf >= 0.85:
                    product.status = Product.STATUS_PENDING
                    product.is_public_visible = False
                    product.approved_at = None
                    product.flagged_as_copy = True
                    product.copy_of = orig_product
                    product.copy_confidence = float(conf)
                    product.rejection_reason = (
                        f"Your artwork was identified as a possible copy of \"{orig_product.title}\" by "
                        f"{orig_product.artist.brand_name} (Product #{orig_product.id}) and is awaiting admin review."
                    )
                    product.save(
                        update_fields=[
                            "status",
                            "is_public_visible",
                            "approved_at",
                            "flagged_as_copy",
                            "copy_of",
                            "copy_confidence",
                            "rejection_reason",
                        ]
                    )
                    ProductModerationEvent.objects.create(
                        product=product, action=ProductModerationEvent.ACTION_FLAGGED_COPY,
                        reason=product.rejection_reason,
                        metadata={"matched_product_id": orig_product.id, "confidence": float(conf), "match_reason": reason},
                    )
                    try:
                        create_notification(
                            product.artist.user,
                            "Artwork held for copyright review",
                            product.rejection_reason,
                            "copy_review",
                            {"product_id": product.id, "status": Product.STATUS_PENDING, "flagged_as_copy": True},
                        )
                        # Notify the artist whose published work was matched.
                        create_notification(
                            orig_product.artist.user,
                            "Your artwork may have been copied",
                            f'Another submission was identified as a possible copy of "{orig_product.title}". '
                            "FNAAD has sent it to the admin team for review.",
                            "copyright_report",
                            {"product_id": product.id, "original_product_id": orig_product.id, "status": "under_review"},
                        )
                        User = get_user_model()
                        for admin_user in User.objects.filter(is_superuser=True, is_active=True):
                            create_notification(
                                admin_user,
                                "New copyright report",
                                f'A possible copy of "{orig_product.title}" was detected and requires review.',
                                "copyright_report_admin",
                                {"product_id": product.id, "original_product_id": orig_product.id, "status": "under_review"},
                            )
                        if hasattr(self.request.user, "expo_push_token") and self.request.user.expo_push_token:
                            send_push_notification(
                                self.request.user.expo_push_token,
                                title="Artwork rejected",
                                body=product.rejection_reason,
                                data={
                                    "type": "product_status",
                                    "product_id": product.id,
                                    "status": Product.STATUS_PENDING,
                                },
                            )
                    except Exception:
                        pass
        except Exception:
            pass

        _ensure_public_artwork_story(product)


class CreationEvidenceUploadView(generics.CreateAPIView):
    serializer_class = CreationEvidenceSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def perform_create(self, serializer):
        product = get_object_or_404(Product, id=self.kwargs["product_id"])
        artist_profile = get_artist_profile_for_user(self.request.user)
        if not artist_profile or product.artist_id != artist_profile.id:
            raise PermissionDenied("You cannot add evidence to this artwork.")
        serializer.save(product=product)
        if product.verification_level == Product.VERIFICATION_DECLARED:
            product.verification_level = Product.VERIFICATION_EVIDENCE
            product.save(update_fields=["verification_level"])


class ProductDetailView(generics.RetrieveAPIView):
    """
    Detail view for a single product.
    Approved products are public only while the artist's subscription or trial is active.
    The owning artist can also view their own product regardless of status
    (needed so they can load it into the edit screen even if pending/rejected).
    Anonymous visitors receive PublicProductSerializer so artist phone and
    Mobile Money numbers stay protected behind authentication.
    """
    permission_classes = [permissions.AllowAny]

    def get_serializer_class(self):
        if self.request.user and self.request.user.is_authenticated:
            return ProductSerializer
        return PublicProductSerializer

    def get_queryset(self):
        return annotate_product_metrics(Product.objects.all())

    def get_object(self):
        obj = super().get_object()
        user = self.request.user

        artist_profile = get_artist_profile_for_user(user) if user.is_authenticated else None
        is_owner = artist_profile is not None and obj.artist_id == artist_profile.id

        if obj.status == Product.STATUS_APPROVED:
            # Don't count the artist viewing their own product
            if not is_owner:
                is_subscription_public = Product.objects.filter(pk=obj.pk).filter(
                    public_artist_subscription_filter(timezone.now())
                ).exists()
                if not is_subscription_public:
                    from django.http import Http404
                    raise Http404("Product not found.")
                Product.objects.filter(id=obj.id).update(view_count=models.F("view_count") + 1)
                obj.refresh_from_db(fields=["view_count"])
            return obj

        if is_owner:
            return obj

        from django.http import Http404
        raise Http404("Product not found.")
    
class StartConversationView(generics.CreateAPIView):
    """
    Customer starts (or resumes) a conversation about a specific product.
    Expects: {"product": <product_id>}
    Returns the existing conversation if one already exists for this customer+product.
    """
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def create(self, request, *args, **kwargs):
        product_id = request.data.get("product")
        product = get_object_or_404(
            Product.objects.filter(
                public_artist_subscription_filter(timezone.now())
            ),
            id=product_id,
            status=Product.STATUS_APPROVED,
        )

        if product.artist.user_id == request.user.id:
            return Response(
                {"detail": "You cannot start a conversation with yourself."},
                status=400,
            )

        existing = Conversation.objects.filter(product=product, customer=request.user).first()
        if existing and existing.blocked_by_id:
            return Response({"detail": "This conversation is no longer available."}, status=status.HTTP_403_FORBIDDEN)

        conversation, created = Conversation.objects.get_or_create(
            product=product,
            customer=request.user,
        )
        serializer = self.get_serializer(conversation)
        return Response(serializer.data, status=201 if created else 200)


class StartCommissionConversationView(generics.CreateAPIView):
    """
    Customer starts (or resumes) a conversation about a commission response.
    Expects: {"commission_response": <response_id>}
    Returns the existing conversation if one already exists for this customer+response.
    Sends an initial message to start the conversation about the commission request.
    """
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def create(self, request, *args, **kwargs):
        response_id = request.data.get("commission_response")
        response = get_object_or_404(CommissionResponse, id=response_id)

        if response.commission.customer_id != request.user.id:
            return Response(
                {"detail": "Vous ne pouvez pas ouvrir une conversation pour cette demande."},
                status=403,
            )

        if response.artist.user_id == request.user.id:
            return Response(
                {"detail": "Vous ne pouvez pas ouvrir une conversation avec vous-meme."},
                status=400,
            )

        existing = Conversation.objects.filter(commission_response=response, customer=request.user).first()
        if existing and existing.blocked_by_id:
            return Response({"detail": "This conversation is no longer available."}, status=status.HTTP_403_FORBIDDEN)

        conversation, created = Conversation.objects.get_or_create(
            commission_response=response,
            customer=request.user,
        )

        if created:
            commission_title = response.commission.title
            initial_message = f"Hello, I am interested in continuing the conversation about your commission request \"{commission_title}\" on FNAAD."
            Message.objects.create(
                conversation=conversation,
                sender=request.user,
                message_type=Message.TYPE_TEXT,
                text=initial_message,
            )

            send_push_notification(
                response.artist.user.expo_push_token,
                title="New message",
                body=f"{request.user.username} started a conversation about \"{commission_title}\"",
                data={"type": "message", "conversation_id": conversation.id},
            )

        serializer = self.get_serializer(conversation)
        return Response(serializer.data, status=201 if created else 200)


class MyConversationsListView(generics.ListAPIView):
    """
    Lists conversations relevant to the logged-in user:
    - If customer: conversations they started
    - If artist: conversations about their products
    """
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return conversations_visible_to_user(self.request.user)


class ConversationDetailView(generics.RetrieveAPIView):
    """
    Fetch a single conversation with its full message history.
    Only accessible to the customer involved or the product's artist.
    """
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return conversations_visible_to_user(self.request.user)


class VoiceCallSerializer(drf_serializers.ModelSerializer):
    other_user_name = drf_serializers.SerializerMethodField()
    other_user_avatar = drf_serializers.SerializerMethodField()
    direction = drf_serializers.SerializerMethodField()
    class Meta:
        model = VoiceCall
        fields = ["id", "conversation", "caller", "recipient", "status", "created_at", "answered_at", "ended_at", "duration_seconds", "other_user_name", "other_user_avatar", "direction"]
        read_only_fields = fields

    def _other_user(self, obj):
        request = self.context.get("request")
        if request and request.user.id == obj.caller_id:
            return obj.recipient
        return obj.caller

    def get_other_user_name(self, obj):
        user = self._other_user(obj)
        artist = getattr(user, "artist_profile", None)
        return artist.brand_name if artist and artist.brand_name else user.username

    def get_other_user_avatar(self, obj):
        photo = getattr(self._other_user(obj), "profile_photo", None)
        return photo.url if photo and getattr(photo, "name", "") else None

    def get_direction(self, obj):
        request = self.context.get("request")
        return "outgoing" if request and request.user.id == obj.caller_id else "incoming"


class VoiceCallSignalSerializer(drf_serializers.ModelSerializer):
    class Meta:
        model = VoiceCallSignal
        fields = ["id", "signal_type", "payload", "created_at"]
        read_only_fields = fields


class VoiceCallStartView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        with transaction.atomic():
            # The visibility queryset uses DISTINCT because conversations can
            # match through more than one artist relationship. PostgreSQL does
            # not allow FOR UPDATE on a DISTINCT query, so authorize first and
            # lock the single conversation in a second query.
            visible_conversation = get_object_or_404(
                conversations_visible_to_user(request.user),
                pk=pk,
            )
            conversation = Conversation.objects.select_for_update().get(pk=visible_conversation.pk)
            recipient = (
                conversation_artist_profile(conversation).user
                if conversation.customer_id == request.user.id
                else conversation.customer
            )
            now = timezone.now()
            active_calls = VoiceCall.objects.filter(
                conversation=conversation,
                status__in=[VoiceCall.STATUS_RINGING, VoiceCall.STATUS_ACCEPTED],
            )
            stale_ids = list(
                active_calls.filter(
                    models.Q(status=VoiceCall.STATUS_RINGING, created_at__lt=now - timedelta(seconds=45))
                    | models.Q(status=VoiceCall.STATUS_ACCEPTED, last_activity_at__lt=now - timedelta(seconds=60))
                ).values_list("id", flat=True)
            )
            if stale_ids:
                active_calls.filter(id__in=stale_ids).update(status=VoiceCall.STATUS_EXPIRED, updated_at=now)
                VoiceCallSignal.objects.filter(call_id__in=stale_ids).delete()

            if active_calls.exists():
                return Response({"detail": "A call is already active."}, status=status.HTTP_409_CONFLICT)

            call = VoiceCall.objects.create(
                conversation=conversation,
                caller=request.user,
                recipient=recipient,
            )
        caller_name = (
            getattr(getattr(request.user, "artist_profile", None), "brand_name", None)
            or request.user.username
        )
        decline_token = signing.dumps(
            {"call_id": call.id, "recipient_id": recipient.id},
            salt="voice-call-decline",
        )
        decline_url = request.build_absolute_uri(
            reverse("voice-call-decline-by-token", args=[call.id])
        )
        if request.META.get("HTTP_X_FORWARDED_PROTO") == "https" and decline_url.startswith("http://"):
            decline_url = "https://" + decline_url[len("http://"):]
        create_notification(
            recipient,
            caller_name,
            "Incoming FNAAD voice call",
            "voice_call",
            {
                "call_id": call.id,
                "conversation_id": conversation.id,
                "caller_name": caller_name,
                "decline_token": decline_token,
                "decline_url": decline_url,
            },
        )
        return Response(VoiceCallSerializer(call).data, status=status.HTTP_201_CREATED)


class VoiceCallHistoryView(generics.ListAPIView):
    permission_classes = [permissions.IsAuthenticated]
    serializer_class = VoiceCallSerializer

    def get_queryset(self):
        return VoiceCall.objects.filter(
            models.Q(caller=self.request.user) | models.Q(recipient=self.request.user)
        ).select_related("caller", "recipient", "caller__artist_profile", "recipient__artist_profile").order_by("-created_at")[:100]


class ActiveVoiceCallView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        conversation = get_object_or_404(conversations_visible_to_user(request.user), pk=pk)
        call = VoiceCall.objects.filter(
            conversation=conversation,
            status__in=[VoiceCall.STATUS_RINGING, VoiceCall.STATUS_ACCEPTED],
        ).order_by("-created_at").first()
        if call is None:
            return Response(None)

        now = timezone.now()
        if expire_voice_call_if_stale(call, now=now):
            return Response(None)

        if call.status == VoiceCall.STATUS_ACCEPTED and call.last_activity_at < now - timedelta(seconds=10):
            VoiceCall.objects.filter(pk=call.pk).update(last_activity_at=now)
        return Response(VoiceCallSerializer(call, context={"request": request}).data)


class ActivitySummaryView(drf_views.APIView):
    """Consolidated polling endpoint for tab badges and incoming web calls."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        now = timezone.now()
        ringing_calls = list(
            VoiceCall.objects.filter(
                recipient=request.user,
                status=VoiceCall.STATUS_RINGING,
            )
            .select_related("caller", "recipient", "caller__artist_profile", "recipient__artist_profile")
            .order_by("-created_at")
        )
        active_incoming_calls = [
            call for call in ringing_calls if not expire_voice_call_if_stale(call, now=now)
        ]
        unread_notifications = Notification.objects.filter(
            user=request.user,
            is_read=False,
        ).count()
        unread_messages = count_unread_conversations(request.user)

        return Response({
            "unread_notifications": unread_notifications,
            "unread_messages": unread_messages,
            "incoming_calls": VoiceCallSerializer(
                active_incoming_calls,
                many=True,
                context={"request": request},
            ).data,
        })


class VoiceCallStatusView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def patch(self, request, call_id):
        call = get_object_or_404(
            VoiceCall.objects.filter(
                models.Q(caller=request.user) | models.Q(recipient=request.user),
            ),
            pk=call_id,
        )
        new_status = request.data.get("status")
        now = timezone.now()

        if new_status == VoiceCall.STATUS_ACCEPTED:
            if request.user.id != call.recipient_id or call.status != VoiceCall.STATUS_RINGING:
                return Response({"detail": "Only the recipient can accept a ringing call."}, status=status.HTTP_400_BAD_REQUEST)
        elif new_status == VoiceCall.STATUS_REJECTED:
            if request.user.id != call.recipient_id or call.status != VoiceCall.STATUS_RINGING:
                return Response({"detail": "Only the recipient can reject a ringing call."}, status=status.HTTP_400_BAD_REQUEST)
        elif new_status == VoiceCall.STATUS_ENDED:
            if call.status not in [VoiceCall.STATUS_RINGING, VoiceCall.STATUS_ACCEPTED]:
                return Response({"detail": "This call has already ended."}, status=status.HTTP_400_BAD_REQUEST)
        else:
            return Response({"status": "Choose accepted, rejected, or ended."}, status=status.HTTP_400_BAD_REQUEST)

        previous_status = call.status
        call.status = new_status
        call.last_activity_at = now
        update_fields = ["status", "last_activity_at", "updated_at"]
        if new_status == VoiceCall.STATUS_ACCEPTED and call.answered_at is None:
            call.answered_at = now
            update_fields.append("answered_at")
        if new_status in [VoiceCall.STATUS_REJECTED, VoiceCall.STATUS_ENDED]:
            call.ended_at = now
            update_fields.append("ended_at")
            if call.answered_at:
                call.duration_seconds = max(0, int((now - call.answered_at).total_seconds()))
                update_fields.append("duration_seconds")
        call.save(update_fields=update_fields)
        if new_status in [VoiceCall.STATUS_REJECTED, VoiceCall.STATUS_ENDED]:
            call.signals.all().delete()
        if previous_status == VoiceCall.STATUS_RINGING and new_status in [
            VoiceCall.STATUS_ACCEPTED,
            VoiceCall.STATUS_REJECTED,
            VoiceCall.STATUS_ENDED,
        ]:
            if getattr(call.recipient, "expo_push_token", None):
                send_silent_push(
                    call.recipient.expo_push_token,
                    {
                        "type": "voice_call_cancelled",
                        "call_id": call.id,
                        "conversation_id": call.conversation_id,
                    },
                )
            if getattr(call.recipient, "web_push_subscription", None):
                send_web_push(
                    call.recipient.web_push_subscription,
                    "",
                    "",
                    {
                        "type": "voice_call_cancelled",
                        "call_id": call.id,
                        "conversation_id": call.conversation_id,
                    },
                    ttl=30,
                )
        return Response(VoiceCallSerializer(call).data)


class VoiceCallDeclineByTokenView(drf_views.APIView):
    """Allow Android lock-screen Decline action to reject a ringing call without opening the app."""

    permission_classes = [permissions.AllowAny]

    def post(self, request, call_id):
        token = request.data.get("decline_token")
        if not token or not isinstance(token, str):
            return Response({"detail": "Missing decline_token."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            payload = signing.loads(token, salt="voice-call-decline", max_age=120)
        except signing.SignatureExpired:
            return Response({"detail": "Decline token expired."}, status=status.HTTP_400_BAD_REQUEST)
        except signing.BadSignature:
            return Response({"detail": "Invalid decline token."}, status=status.HTTP_403_FORBIDDEN)

        if payload.get("call_id") != call_id:
            return Response({"detail": "Token does not match call."}, status=status.HTTP_403_FORBIDDEN)

        call = get_object_or_404(VoiceCall, pk=call_id)
        if call.recipient_id != payload.get("recipient_id"):
            return Response({"detail": "Token does not match recipient."}, status=status.HTTP_403_FORBIDDEN)

        if call.status == VoiceCall.STATUS_RINGING:
            now = timezone.now()
            call.status = VoiceCall.STATUS_REJECTED
            call.last_activity_at = now
            call.ended_at = now
            call.save(update_fields=["status", "last_activity_at", "ended_at", "updated_at"])
            call.signals.all().delete()
        return Response({"status": call.status})


class VoiceCallSignalsView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def _get_call(self, request, call_id):
        return get_object_or_404(
            VoiceCall.objects.filter(
                models.Q(caller=request.user) | models.Q(recipient=request.user),
            ),
            pk=call_id,
        )

    def get(self, request, call_id):
        call = self._get_call(request, call_id)
        try:
            after_id = max(0, int(request.query_params.get("after_id", "0")))
        except (TypeError, ValueError) as exc:
            raise ValidationError({"after_id": "Must be a non-negative integer."}) from exc

        signals = call.signals.exclude(sender=request.user).filter(id__gt=after_id).order_by("id")[:100]
        if call.status == VoiceCall.STATUS_ACCEPTED and call.last_activity_at < timezone.now() - timedelta(seconds=10):
            VoiceCall.objects.filter(pk=call.pk).update(last_activity_at=timezone.now())
        return Response(VoiceCallSignalSerializer(signals, many=True).data)

    def post(self, request, call_id):
        call = self._get_call(request, call_id)
        signal_type = request.data.get("signal_type")
        payload = request.data.get("payload")
        if signal_type not in {VoiceCallSignal.TYPE_OFFER, VoiceCallSignal.TYPE_ANSWER, VoiceCallSignal.TYPE_CANDIDATE}:
            raise ValidationError({"signal_type": "Unsupported call signal."})
        if not isinstance(payload, dict):
            raise ValidationError({"payload": "Must be a JSON object."})
        if len(str(payload)) > 20000:
            raise ValidationError({"payload": "Call signal is too large."})
        if call.status not in [VoiceCall.STATUS_RINGING, VoiceCall.STATUS_ACCEPTED]:
            return Response({"detail": "This call is no longer active."}, status=status.HTTP_409_CONFLICT)
        if signal_type == VoiceCallSignal.TYPE_OFFER and request.user.id != call.caller_id:
            return Response({"detail": "Only the caller can send the offer."}, status=status.HTTP_403_FORBIDDEN)
        if signal_type == VoiceCallSignal.TYPE_ANSWER and request.user.id != call.recipient_id:
            return Response({"detail": "Only the recipient can send the answer."}, status=status.HTTP_403_FORBIDDEN)

        signal = VoiceCallSignal.objects.create(
            call=call,
            sender=request.user,
            signal_type=signal_type,
            payload=payload,
        )
        VoiceCall.objects.filter(pk=call.pk).update(last_activity_at=timezone.now())
        return Response(VoiceCallSignalSerializer(signal).data, status=status.HTTP_201_CREATED)


class SendMessageView(generics.CreateAPIView):
    serializer_class = MessageSerializer
    permission_classes = [permissions.IsAuthenticated]
    # Chat messages can contain JSON (text/location) or a file uploaded from
    # the mobile image/document picker.
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def perform_create(self, serializer):
        conversation_id = self.request.data.get("conversation")
        user = self.request.user
        conversation = get_object_or_404(conversations_visible_to_user(user), id=conversation_id)
        reply_to = serializer.validated_data.get("reply_to")

        if reply_to and reply_to.conversation_id != conversation.id:
            raise drf_serializers.ValidationError({
                "reply_to_id": "A reply must reference a message in this conversation."
            })

        message = serializer.save(conversation=conversation, sender=user)

        if user.id == conversation.customer_id:
            recipient = conversation_artist_profile(conversation).user
        else:
            recipient = conversation.customer

        sender_display = getattr(getattr(user, "artist_profile", None), "brand_name", None) or user.get_full_name() or user.username or "Un utilisateur"
        if message.message_type == Message.TYPE_IMAGE:
            body = f"{sender_display} vous a envoyé une image"
        elif message.message_type == Message.TYPE_DOCUMENT:
            body = f"{sender_display} vous a envoyé un document"
        elif message.message_type == Message.TYPE_LOCATION:
            body = f"{sender_display} a partagé sa position"
        elif message.message_type == getattr(Message, "TYPE_AUDIO", "audio"):
            body = f"{sender_display} vous a envoyé un message vocal"
        else:
            body = f"{sender_display}: {message.text[:100]}" if message.text else f"{sender_display} vous a envoyé un message"

        create_notification(
            recipient,
            title=f"Nouveau message de {sender_display}",
            body=body,
            notification_type="message",
            data={"conversation_id": conversation.id, "type": "message"},
        )


class ToggleMessageReactionView(generics.GenericAPIView):
    """Add, replace, or remove the current user's reaction on a message."""

    permission_classes = [permissions.IsAuthenticated]
    allowed_emojis = {
        "👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "🎉", "👏", "💯", "✨", "👀",
        "😍", "🥰", "🤩", "🥳", "😎", "🤝", "🙌", "💪", "🚀", "⭐", "💔", "🤔",
        "🤐", "😴", "🙄", "😇", "🤫", "🫡",
    }

    def post(self, request, pk):
        emoji = str(request.data.get("emoji", "")).strip()
        if emoji not in self.allowed_emojis:
            raise drf_serializers.ValidationError({"emoji": "Choose one of the supported reactions."})

        message = get_object_or_404(
            Message.objects.filter(conversation__in=conversations_visible_to_user(request.user)),
            pk=pk,
        )
        existing = MessageReaction.objects.filter(message=message, user=request.user).first()

        if existing and existing.emoji == emoji:
            existing.delete()
        elif existing:
            existing.emoji = emoji
            existing.save(update_fields=["emoji"])
        else:
            MessageReaction.objects.create(message=message, user=request.user, emoji=emoji)

        return Response(MessageSerializer(message, context={"request": request}).data)


class ForwardMessageView(generics.GenericAPIView):
    """Forward a visible message into another conversation owned by the user."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        source = get_object_or_404(
            Message.objects.filter(conversation__in=conversations_visible_to_user(request.user)), pk=pk
        )
        target_id = request.data.get("conversation_id")
        target = get_object_or_404(conversations_visible_to_user(request.user), id=target_id)
        if target.id == source.conversation_id:
            raise drf_serializers.ValidationError({"conversation_id": "Choose a different conversation."})

        forwarded = Message.objects.create(
            conversation=target, sender=request.user, message_type=source.message_type,
            text=source.text, latitude=source.latitude, longitude=source.longitude,
            image=source.image.name if source.image else None,
            document=source.document.name if source.document else None,
            audio=source.audio.name if source.audio else None,
            is_forwarded=True,
        )
        recipient = conversation_artist_profile(target).user if target.customer_id == request.user.id else target.customer
        sender_display = getattr(getattr(request.user, "artist_profile", None), "brand_name", None) or request.user.get_full_name() or request.user.username or "Un utilisateur"
        create_notification(
            recipient,
            title=f"Nouveau message de {sender_display}",
            body=f"{sender_display} vous a transféré un message",
            notification_type="message",
            data={"conversation_id": target.id, "type": "message"},
        )
        return Response(MessageSerializer(forwarded, context={"request": request}).data, status=status.HTTP_201_CREATED)


class ConversationMessagesDeleteView(generics.GenericAPIView):
    """Let a participant permanently unsend messages they authored (everyone) or hide any messages (me)."""
    permission_classes = [permissions.IsAuthenticated]

    def delete(self, request, pk):
        conversation = get_object_or_404(conversations_visible_to_user(request.user), id=pk)
        delete_type = request.data.get("delete_type") or request.query_params.get("delete_type") or "everyone"
        message_ids = request.data.get("message_ids")
        if message_ids is None and request.query_params.get("message_ids"):
            try:
                message_ids = [int(value) for value in request.query_params.get("message_ids", "").split(",") if value.strip()]
            except ValueError:
                return Response({"message_ids": "Provide comma-separated message IDs."}, status=status.HTTP_400_BAD_REQUEST)

        messages = conversation.messages.all()
        if message_ids is not None:
            if not isinstance(message_ids, list) or not all(isinstance(value, int) for value in message_ids):
                return Response({"message_ids": "Provide a list of message IDs."}, status=status.HTTP_400_BAD_REQUEST)
            messages = messages.filter(id__in=message_ids)

        if delete_type == "me":
            count = 0
            for message in messages:
                message.deleted_by.add(request.user)
                count += 1
            return Response({"deleted_count": count, "delete_type": "me"}, status=status.HTTP_200_OK)

        messages = messages.filter(sender=request.user)
        # Keep shared forwarded files alive; Django does not delete files when a FileField row is deleted.
        for message in messages:
            if message.image and not Message.objects.filter(image=message.image.name).exclude(id=message.id).exists():
                message.image.delete(save=False)
            if message.document and not Message.objects.filter(document=message.document.name).exclude(id=message.id).exists():
                message.document.delete(save=False)
            if message.audio and not Message.objects.filter(audio=message.audio.name).exclude(id=message.id).exists():
                message.audio.delete(save=False)

        deleted_count, _ = messages.delete()
        return Response({"deleted_count": deleted_count, "delete_type": "everyone"}, status=status.HTTP_200_OK)


class ConversationPinMessageView(generics.GenericAPIView):
    """Pin or unpin a message in the conversation."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        conversation = get_object_or_404(conversations_visible_to_user(request.user), id=pk)
        message_id = request.data.get("message_id")
        if not message_id:
            conversation.pinned_message = None
            conversation.save(update_fields=["pinned_message"])
            return Response({"pinned_message": None}, status=status.HTTP_200_OK)

        message = get_object_or_404(conversation.messages.all(), id=message_id)
        if conversation.pinned_message_id == message.id:
            conversation.pinned_message = None
            conversation.save(update_fields=["pinned_message"])
            return Response({"pinned_message": None}, status=status.HTTP_200_OK)
        else:
            conversation.pinned_message = message
            conversation.save(update_fields=["pinned_message"])
            return Response({
                "pinned_message": MessageSerializer(message, context={"request": request}).data
            }, status=status.HTTP_200_OK)

    def delete(self, request, pk):
        conversation = get_object_or_404(conversations_visible_to_user(request.user), id=pk)
        conversation.pinned_message = None
        conversation.save(update_fields=["pinned_message"])
        return Response({"pinned_message": None}, status=status.HTTP_200_OK)


class ConversationTypingView(generics.GenericAPIView):
    """Store a short-lived typing heartbeat for the other participant."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        conversation = get_object_or_404(conversations_visible_to_user(request.user), id=pk)
        is_typing = bool(request.data.get("is_typing", False))
        artist = conversation_artist_profile(conversation)
        field = "artist_typing_until" if request.user.id == artist.user_id else "customer_typing_until"
        setattr(conversation, field, timezone.now() + timedelta(seconds=6) if is_typing else None)
        conversation.save(update_fields=[field])
        return Response({"is_typing": is_typing})


class ConversationBlockView(generics.GenericAPIView):
    """Block the other participant and remove this chat from both inboxes."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        conversation = get_object_or_404(conversations_visible_to_user(request.user), id=pk)
        conversation.blocked_by = request.user
        conversation.customer_typing_until = None
        conversation.artist_typing_until = None
        conversation.save(update_fields=["blocked_by", "customer_typing_until", "artist_typing_until"])
        return Response({"blocked": True})


class BlockedConversationListView(generics.ListAPIView):
    """List conversations blocked by the current user only."""
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return Conversation.objects.filter(blocked_by=self.request.user).select_related(
            "customer", "product__artist", "product__artist__user",
            "commission_response__artist", "commission_response__artist__user",
        )


class ConversationUnblockView(generics.GenericAPIView):
    """Only the participant who blocked a conversation can restore it."""
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        conversation = get_object_or_404(Conversation, id=pk, blocked_by=request.user)
        conversation.blocked_by = None
        conversation.save(update_fields=["blocked_by"])
        return Response({"blocked": False})


class MessageEditView(generics.GenericAPIView):
    """Edit a sender's own text message while preserving its identity and replies."""
    permission_classes = [permissions.IsAuthenticated]

    def patch(self, request, pk):
        message = get_object_or_404(
            Message.objects.filter(
                conversation__in=conversations_visible_to_user(request.user),
                sender=request.user,
                message_type=Message.TYPE_TEXT,
            ),
            pk=pk,
        )
        text = str(request.data.get("text", "")).strip()
        if not text:
            raise drf_serializers.ValidationError({"text": "A message cannot be empty."})
        message.text = text
        message.edited_at = timezone.now()
        message.save(update_fields=["text", "edited_at"])
        return Response(MessageSerializer(message, context={"request": request}).data)


class UpdateConversationStatusView(generics.UpdateAPIView):
    """
    Updates a conversation's status.
    Customer can only set: confirmed, cancelled
    Artist can only set: delivered, cancelled
    Expects: PATCH {"status": "confirmed"}
    """
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return conversations_visible_to_user(self.request.user)

    def patch(self, request, *args, **kwargs):
        conversation = self.get_object()
        new_status = request.data.get("status")
        user = request.user
        artist_profile = get_artist_profile_for_user(user)

        is_artist = artist_profile is not None and conversation_artist_id(conversation) == artist_profile.id
        is_customer = conversation.customer_id == user.id

        allowed_for_customer = [Conversation.STATUS_CONFIRMED, Conversation.STATUS_CANCELLED]
        allowed_for_artist = [Conversation.STATUS_DELIVERED, Conversation.STATUS_CANCELLED]

        if is_customer and new_status in allowed_for_customer:
            pass
        elif is_artist and new_status in allowed_for_artist:
            pass
        else:
            return Response(
                {"detail": "You are not authorized to set this status."},
                status=403,
            )

        conversation.status = new_status
        conversation.save(update_fields=["status"])

        # Auto-mark product as sold when delivered
        if new_status == Conversation.STATUS_DELIVERED and conversation.product_id:
            product = conversation.product
            if not product.is_sold:
                product.is_sold = True
                if not product.sold_at:
                    product.sold_at = timezone.now()
                product.save(update_fields=["is_sold", "sold_at"])

        artist = conversation_artist_profile(conversation)
        recipient = (artist.user if artist else None) if is_customer else conversation.customer
        status_labels = dict(Conversation.STATUS_CHOICES) if hasattr(Conversation, "STATUS_CHOICES") else {}
        status_label = status_labels.get(new_status, new_status)

        if recipient and getattr(recipient, "expo_push_token", None):
            send_push_notification(
                recipient.expo_push_token,
                title="Order status updated",
                body=f"The order is now: {status_label}",
                data={"type": "order_status", "conversation_id": conversation.id, "status": new_status},
            )

        return Response(ConversationSerializer(conversation).data)


class MyProductsListView(generics.ListAPIView):
    """
    Lists all products belonging to the logged-in artist,
    regardless of status (pending, approved, rejected, hidden).
    """
    serializer_class = ProductSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None:
            return Product.objects.none()
        return annotate_product_metrics(Product.objects.filter(artist=artist_profile)).order_by("-created_at")


class UnreadMessageCountView(generics.GenericAPIView):
    """
    Returns the number of conversations with unread messages for the current user.
    Handles both customer-side and artist-side unread counts for dual-role users.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, *args, **kwargs):
        return Response({"unread_count": count_unread_conversations(request.user)})


class MarkConversationReadView(generics.UpdateAPIView):
    """
    Marks a conversation as read for the current user (customer or artist side).
    """
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return conversations_visible_to_user(self.request.user)

    def patch(self, request, *args, **kwargs):
        conversation = self.get_object()
        user = request.user
        artist_profile = get_artist_profile_for_user(user)

        from django.utils import timezone
        now = timezone.now()

        if artist_profile is not None and conversation_artist_id(conversation) == artist_profile.id:
            conversation.artist_last_read_at = now
        else:
            conversation.customer_last_read_at = now

        conversation.save()
        return Response(ConversationSerializer(conversation, context={"request": request}).data)


class ProductUpdateDeleteView(generics.RetrieveUpdateDestroyAPIView):
    """
    Lets the owning artist view, edit, or delete their own product.
    Editing resets status back to pending (re-moderation required),
    since the content changed after approval.
    """
    serializer_class = ProductSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None:
            return Product.objects.none()
        return Product.objects.filter(artist=artist_profile)

    def perform_update(self, serializer):
        site_settings = SiteSettings.get_solo()
        new_status = (
            Product.STATUS_PENDING if site_settings.require_product_approval else Product.STATUS_APPROVED
        )
        serializer.save(status=new_status)

    def perform_destroy(self, instance):
        # Hide the artwork before attempting the database delete. This makes
        # removal from every public gallery immediate, including products
        # whose order history prevents a hard delete.
        instance.is_public_visible = False
        instance.save(update_fields=["is_public_visible"])
        try:
            instance.delete()
        except ProtectedError:
            # Keep order history valid while removing the artwork from all
            # public galleries and artist listings.
            instance.status = Product.STATUS_HIDDEN
            instance.save(update_fields=["status"])

class ProductMarkSoldView(generics.UpdateAPIView):
    """
    Lets the owning artist mark their product as sold or available again.
    Expects: PATCH {"is_sold": true} or {"is_sold": false}
    """
    serializer_class = ProductSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None:
            return Product.objects.none()
        return Product.objects.filter(artist=artist_profile)

    def patch(self, request, *args, **kwargs):
        product = self.get_object()
        is_sold = request.data.get("is_sold")

        if is_sold is None:
            return Response(
                {"detail": "Field 'is_sold' is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        product.is_sold = bool(is_sold)
        if product.is_sold and not product.sold_at:
            product.sold_at = timezone.now()
        elif not product.is_sold:
            product.sold_at = None
        product.save()

        return Response(ProductSerializer(product).data)


class ArtistProductsListView(generics.ListAPIView):
    """
    Public list of approved products for a given artist.
    Artists can always view their own products.
    Other viewers only see products if the artist has an active subscription/trial,
    or if the artist has no subscription at all.
    """
    pagination_class = StandardResultsPagination
    serializer_class = PublicProductSerializer
    permission_classes = [permissions.AllowAny]

    def get_queryset(self):
        artist_id = self.kwargs["artist_id"]
        now = timezone.now()
        base_qs = annotate_product_metrics(
            Product.objects.filter(artist_id=artist_id, status=Product.STATUS_APPROVED)
        ).order_by("-created_at")

        if self.request.user.is_authenticated:
            artist_profile = get_artist_profile_for_user(self.request.user)
            if artist_profile is not None and artist_profile.id == artist_id:
                return base_qs

        return base_qs.filter(public_artist_subscription_filter(now))


class MyArtistProfileView(generics.RetrieveUpdateAPIView):
    """
    Lets a logged-in artist view and edit their own profile:
    brand_name, bio, avatar, region.
    """
    serializer_class = ArtistPrivateSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MPParser, FParser]

    def get_object(self):
        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None:
            from django.http import Http404
            raise Http404("Profil artiste introuvable.")
        return artist_profile


class MyArtistStudioPhotoListCreateView(generics.ListCreateAPIView):
    serializer_class = ArtistStudioPhotoSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def get_queryset(self):
        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None:
            raise PermissionDenied("Only artists can manage studio photos.")
        return ArtistStudioPhoto.objects.filter(
            artist=artist_profile,
            reshared_story__isnull=True,
            product__isnull=True,
        )

    def perform_create(self, serializer):
        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None:
            raise PermissionDenied("Only artists can manage studio photos.")
        video = serializer.validated_data.get("video")
        duration_seconds = story_video_duration(video)

        with transaction.atomic():
            locked_artist = ArtistProfile.objects.select_for_update().get(pk=artist_profile.pk)
            try:
                studio_media = serializer.save(
                    artist=locked_artist,
                    author=artist_profile.user,
                    duration_seconds=duration_seconds,
                )
            except Exception:
                logger.exception(
                    "Studio media persistence failed for artist %s",
                    locked_artist.pk,
                )
                raise

        notify_story_followers(studio_media)


class ArtistStoryListView(generics.ListCreateAPIView):
    serializer_class = ArtistStorySerializer
    permission_classes = [permissions.AllowAny]
    pagination_class = StandardResultsPagination

    def get_permissions(self):
        if self.request.method == "POST":
            return [permissions.IsAuthenticated()]
        return [permissions.AllowAny()]

    def get_serializer_class(self):
        if self.request.method == "POST":
            return ArtistStoryUploadSerializer
        return ArtistStorySerializer

    def get_queryset(self):
        like_counts = ArtistStudioStoryLike.objects.filter(
            story_id=OuterRef("pk")
        ).values("story_id").annotate(total=Count("id")).values("total")
        comment_counts = ArtistStudioStoryComment.objects.filter(
            story_id=OuterRef("pk")
        ).values("story_id").annotate(total=Count("id")).values("total")
        queryset = public_story_queryset().filter(
            created_at__gte=timezone.now() - timedelta(hours=24),
        ).select_related(
            "author",
            "artist",
            "product",
            "reshared_story__author",
            "reshared_story__artist",
            "reshared_story__product",
        ).annotate(
            # Correlated counts avoid joining likes and comments together,
            # which can multiply rows and make this home-screen endpoint slow.
            like_count=Coalesce(Subquery(like_counts, output_field=models.IntegerField()), 0),
            comments_count=Coalesce(Subquery(comment_counts, output_field=models.IntegerField()), 0),
        ).prefetch_related("product__images", "reshared_story__product__images")
        if self.request.user.is_authenticated:
            queryset = queryset.annotate(
                _liked_by_request_user=Exists(
                    ArtistStudioStoryLike.objects.filter(
                        story_id=OuterRef("pk"),
                        user=self.request.user,
                    )
                )
            )
        return queryset.order_by("-created_at", "-id")

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        artist = get_artist_profile_for_user(request.user)
        if artist and artist.is_suspended:
            raise PermissionDenied("Suspended artists cannot publish stories.")
        duration_seconds = story_video_duration(serializer.validated_data.get("video"))
        try:
            story = serializer.save(
                author=request.user,
                artist=artist,
                duration_seconds=duration_seconds,
            )
        except Exception:
            logger.exception("Story persistence failed for user %s", request.user.pk)
            raise
        notify_story_followers(story)
        response_data = ArtistStorySerializer(
            story,
            context=self.get_serializer_context(),
        ).data
        return Response(response_data, status=status.HTTP_201_CREATED)


class ArtistStoryShareView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        source = get_object_or_404(
            public_story_queryset().filter(
                created_at__gte=timezone.now() - timedelta(hours=24)
            ).select_related(
                "author",
                "artist",
                "product",
                "reshared_story__author",
                "reshared_story__artist",
                "reshared_story__product",
            ).prefetch_related(
                "product__images",
                "reshared_story__product__images",
            ),
            pk=pk,
        )
        original_story = source.reshared_story or source
        if original_story.author_id == request.user.id:
            return Response(
                {"detail": "You cannot reshare your own story."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        artist = get_artist_profile_for_user(request.user)
        if artist and artist.is_suspended:
            raise PermissionDenied("Suspended artists cannot publish stories.")
        caption = str(request.data.get("caption", "")).strip()
        if len(caption) > 160:
            raise ValidationError({"caption": "Captions must be 160 characters or fewer."})
        story = ArtistStudioPhoto.objects.create(
            author=request.user,
            artist=artist,
            reshared_story=original_story,
            caption=caption,
        )
        notify_story_followers(story)
        return Response(
            ArtistStorySerializer(
                story,
                context={"request": request},
            ).data,
            status=status.HTTP_201_CREATED,
        )


class ArtistStoryViewCreateView(drf_views.APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request, pk):
        story = get_object_or_404(
            public_story_queryset().filter(
                created_at__gte=timezone.now() - timedelta(hours=24)
            ),
            pk=pk,
        )
        serializer = ArtistStudioStoryViewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        viewer_key = (
            f"user:{request.user.id}"
            if request.user.is_authenticated
            else serializer.validated_data["viewer_key"]
        )
        view, _ = ArtistStudioStoryView.objects.get_or_create(
            story=story,
            viewer_key=viewer_key,
        )
        if serializer.validated_data.get("completed") and not view.completed:
            view.completed = True
            view.save(update_fields=["completed"])
        return Response({"views_count": story.story_views.count()})


class MyArtistStoryAnalyticsView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        artist = get_artist_profile_for_user(request.user)
        if artist is None:
            raise PermissionDenied("Only artists can view Studio Story analytics.")

        stories = list(
            ArtistStudioPhoto.objects.filter(
                artist=artist,
                reshared_story__isnull=True,
            )
            .exclude(models.Q(image="") & models.Q(video=""))
            .select_related("artist")
            .annotate(
                views_count=Count("story_views", distinct=True),
                unique_viewers=Count("story_views__viewer_key", distinct=True),
                completed_views=Count("story_views", filter=models.Q(story_views__completed=True), distinct=True),
                like_count=Count("story_likes", distinct=True),
                comments_count=Count("story_comments", distinct=True),
            )
            .order_by("-created_at", "-id")
        )
        serialized_stories = ArtistStoryAnalyticsSerializer(
            stories,
            many=True,
            context={"request": request},
        ).data
        return Response({
            "views_count": sum(story.views_count for story in stories),
            "like_count": sum(story.like_count for story in stories),
            "comments_count": sum(story.comments_count for story in stories),
            "unique_viewers": sum(story.unique_viewers for story in stories),
            "completed_views": sum(story.completed_views for story in stories),
            "completion_rate": round(sum(story.completed_views for story in stories) * 100 / sum(story.unique_viewers for story in stories), 1) if sum(story.unique_viewers for story in stories) else 0,
            "stories": serialized_stories,
        })


class ArtistStoryLikeView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        story = get_object_or_404(
            public_story_queryset(),
            pk=pk,
        )
        like, created = ArtistStudioStoryLike.objects.get_or_create(
            story=story,
            user=request.user,
        )
        if not created:
            like.delete()
            liked = False
        else:
            liked = True
            if story.author_id != request.user.id:
                create_notification(
                    story.author,
                    "New Studio Story like",
                    f"{request.user.username} liked your Studio Story.",
                    "story_like",
                    {"story_id": story.id, "artist_id": story.artist_id},
                )

        return Response({
            "liked": liked,
            "like_count": story.story_likes.count(),
        })


class ArtistStoryCommentListCreateView(generics.ListCreateAPIView):
    serializer_class = ArtistStudioStoryCommentSerializer
    pagination_class = StandardResultsPagination

    def get_permissions(self):
        if self.request.method == "POST":
            return [permissions.IsAuthenticated()]
        return [permissions.AllowAny()]

    def get_story(self):
        return get_object_or_404(
            public_story_queryset(),
            pk=self.kwargs["story_id"],
        )

    def get_queryset(self):
        return ArtistStudioStoryComment.objects.filter(
            story=self.get_story(),
        ).select_related("customer")

    def perform_create(self, serializer):
        story = self.get_story()
        comment = serializer.save(story=story, customer=self.request.user)
        if story.author_id != self.request.user.id:
            create_notification(
                story.author,
                "New Studio Story comment",
                f'{self.request.user.username} commented on your Studio Story: "{comment.text[:100]}"',
                "story_comment",
                {"story_id": story.id, "artist_id": story.artist_id},
            )


class MyArtistStudioPhotoDeleteView(generics.DestroyAPIView):
    serializer_class = ArtistStudioPhotoSerializer
    permission_classes = [permissions.IsAuthenticated]
    queryset = ArtistStudioPhoto.objects.all()

    def get_object(self):
        photo = super().get_object()
        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None or photo.artist_id != artist_profile.id:
            raise PermissionDenied("You cannot delete this studio photo.")
        return photo

    def perform_destroy(self, instance):
        if instance.image:
            instance.image.delete(save=False)
        if instance.video:
            instance.video.delete(save=False)
        instance.delete()


class StoryDeleteView(MyArtistStudioPhotoDeleteView):
    def get_object(self):
        story = get_object_or_404(ArtistStudioPhoto, pk=self.kwargs["pk"])
        if story.author_id != self.request.user.id:
            raise PermissionDenied("You cannot delete this story.")
        return story


class ArtistStoryReportView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        story = get_object_or_404(public_story_queryset(), pk=pk)
        if story.author_id == request.user.id:
            return Response(
                {"detail": "You cannot report your own story."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        reason = str(request.data.get("reason", "")).strip()
        if not reason:
            return Response({"detail": "Please specify the problem."}, status=status.HTTP_400_BAD_REQUEST)
        report = UserReport.objects.create(
            reporter=request.user,
            reported_user=story.author,
            story=story,
            reason=reason,
        )
        return Response({"id": report.id, "status": report.status}, status=status.HTTP_201_CREATED)


class CustomerProfileView(generics.RetrieveAPIView):
    """
    Artist-only: view a customer's profile - scoped so an artist can only
    see customers they've actually had a conversation with, not browse everyone.
    """
    serializer_class = CustomerProfileSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_object(self):
        from django.http import Http404

        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None:
            raise PermissionDenied("Seuls les artistes peuvent voir ce profil.")

        customer_id = self.kwargs["pk"]
        has_conversation = Conversation.objects.filter(
            customer_id=customer_id, product__artist=artist_profile
        ).exists()
        if not has_conversation:
            raise Http404("Client introuvable.")

        User = get_user_model()
        return get_object_or_404(User, id=customer_id)    

class ReportConversationView(generics.UpdateAPIView):
    """
    Lets either party (customer or artist) flag a conversation as problematic.
    Expects: PATCH {"reason": "..."}
    """
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return conversations_visible_to_user(self.request.user)

    def patch(self, request, *args, **kwargs):
        conversation = self.get_object()
        reason = request.data.get("reason", "").strip()

        if not reason:
            return Response({"detail": "Please specify the problem."}, status=400)

        from django.utils import timezone
        conversation.is_reported = True
        conversation.report_reason = reason
        conversation.reported_at = timezone.now()
        conversation.save()

        return Response(ConversationSerializer(conversation, context={"request": request}).data)


class AdminReportedConversationsListView(generics.ListAPIView):
    """
    Staff-only list of reported conversations, for dispute review.
    """
    serializer_class = ConversationSerializer
    permission_classes = [IsSuperAdmin]
    queryset = Conversation.objects.filter(is_reported=True).order_by("-reported_at")        

class UserReportCreateView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]
    def post(self, request):
        reported_user = get_object_or_404(get_user_model(), pk=request.data.get("user"))
        if reported_user == request.user:
            return Response({"detail": "You cannot report yourself."}, status=400)
        reason = str(request.data.get("reason", "")).strip()
        if not reason:
            return Response({"detail": "Please specify the problem."}, status=400)
        product = Product.objects.filter(pk=request.data.get("product")).first() if request.data.get("product") else None
        report = UserReport.objects.create(reporter=request.user, reported_user=reported_user, product=product, reason=reason)
        return Response({"id": report.id, "status": report.status}, status=201)

class AdminUserReportListView(generics.ListAPIView):
    permission_classes = [IsSuperAdmin]
    queryset = UserReport.objects.select_related("reporter", "reported_user", "product").all()
    def list(self, request, *args, **kwargs):
        data = [{
            "id": report.id,
            "reporter": report.reporter.username,
            "reported_user": report.reported_user.username,
            "product": report.product.title if report.product else None,
            "story": report.story_id,
            "reason": report.reason,
            "status": report.status,
            "created_at": report.created_at,
        } for report in self.get_queryset()]
        return Response(data)


class ToggleFavoriteView(generics.GenericAPIView):
    """
    POST {"product": <id>} — adds to favorites if not already favorited,
    removes if already favorited. Returns {"favorited": true/false}.
    """
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, *args, **kwargs):
        product_id = request.data.get("product")
        product = get_object_or_404(Product, id=product_id)

        favorite, created = Favorite.objects.get_or_create(user=request.user, product=product)
        if not created:
            favorite.delete()
            return Response({"favorited": False})

        if product.artist and product.artist.user != request.user:
            create_notification(
                product.artist.user,
                "New Like",
                f"{request.user.username} liked your artwork “{product.title}”.",
                "favorite",
                {"product_id": product.id},
            )

        return Response({"favorited": True})


class MyFavoritesListView(generics.ListAPIView):
    """
    Full list of the logged-in user's favorited products (with product details).
    """
    serializer_class = FavoriteSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return Favorite.objects.filter(user=self.request.user).order_by("-created_at")


class MyFavoriteIdsView(generics.GenericAPIView):
    """
    Lightweight endpoint: just the list of favorited product IDs,
    so the gallery can mark hearts as filled without fetching full product data again.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, *args, **kwargs):
        ids = list(Favorite.objects.filter(user=request.user).values_list("product_id", flat=True))
        return Response({"favorite_ids": ids})


class ProductCommentListCreateView(generics.ListCreateAPIView):
    """Public discussion, with posting reserved for signed-in users."""
    pagination_class = StandardResultsPagination
    serializer_class = ProductCommentSerializer

    def get_permissions(self):
        return [permissions.IsAuthenticated()] if self.request.method == "POST" else [permissions.AllowAny()]

    def get_queryset(self):
        return Comment.objects.filter(
            product_id=self.kwargs["product_id"]
        ).select_related("customer")
    
    def perform_create(self, serializer):
        product = get_object_or_404(Product, id=self.kwargs["product_id"])
        serializer.save(product=product, customer=self.request.user)

        if product.artist and product.artist.user != self.request.user:
            create_notification(
                product.artist.user,
                "New Comment",
                f"{self.request.user.username} commented on your artwork “{product.title}”.",
                "comment",
                {"product_id": product.id, "comment": True},
            )

class ToggleProductLikeView(generics.GenericAPIView):
    """
    POST — toggles a like on/off for the current user on a product.
    Returns {"liked": true/false, "like_count": <int>}.
    """
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, *args, **kwargs):
        product = get_object_or_404(Product, id=self.kwargs["product_id"])
        like, created = Like.objects.get_or_create(customer=request.user, product=product)
        if not created:
            like.delete()
            liked = False
        else:
            liked = True
            
            if product.artist and product.artist.user != request.user:
                create_notification(
                    product.artist.user,
                    "New Like",
                    f"{request.user.username} liked your artwork “{product.title}”.",
                    "favorite",
                    {"product_id": product.id},
                )
        return Response({"liked": liked, "like_count": product.likes.count()})
    
class CreateReviewView(generics.CreateAPIView):
    """
    Customer submits a review for a delivered conversation.
    Expects: {"conversation": <id>, "rating": 1-5, "comment": "..."}
    """
    serializer_class = ReviewSerializer
    permission_classes = [permissions.IsAuthenticated]

    def perform_create(self, serializer):
        review = serializer.save(customer=self.request.user)
        conversation = review.conversation
        product = review.product
        if conversation.status == Conversation.STATUS_DELIVERED and product.status == Product.STATUS_APPROVED:
            feature, created = SpotlightFeature.objects.get_or_create(product=product)
            if created or not feature.artist_approved:
                feature.artist_approved = False
                feature.admin_approved = False
                feature.starts_at = None
                feature.expires_at = None
                feature.save()
                create_notification(
                    product.artist.user,
                    "Spotlight approval requested",
                    f"Your artwork {product.title} is eligible for a 24-hour FNAAD Spotlight story. Review and approve it in Artist Space.",
                    "spotlight_approval",
                    {"product_id": product.id},
                )


class MySpotlightFeaturesView(generics.ListAPIView):
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return SpotlightFeature.objects.filter(product__artist__user=self.request.user).select_related("product", "product__artist")

    def list(self, request, *args, **kwargs):
        items = []
        for feature in self.get_queryset()[:20]:
            items.append({"id": feature.id, "product_id": feature.product_id, "product_title": feature.product.title, "artist_approved": feature.artist_approved, "admin_approved": feature.admin_approved, "starts_at": feature.starts_at, "expires_at": feature.expires_at})
        return Response(items)


class CreateSpotlightRequestView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request):
        product = get_object_or_404(Product, pk=request.data.get("product_id"), artist__user=request.user)
        if product.status != Product.STATUS_APPROVED or not product.is_public_visible:
            return Response({"detail": "Only approved public artworks can request Spotlight."}, status=400)
        feature, created = SpotlightFeature.objects.get_or_create(product=product)
        if feature.admin_approved and feature.expires_at and feature.expires_at > timezone.now():
            return Response({"detail": "This artwork is already in Spotlight."}, status=400)
        feature.artist_approved = False
        feature.admin_approved = False
        feature.starts_at = None
        feature.expires_at = None
        feature.save(update_fields=["artist_approved", "admin_approved", "starts_at", "expires_at"])
        from accounts.models import User
        for admin_user in User.objects.filter(is_staff=True):
            create_notification(
                admin_user,
                "Demande Spotlight en attente",
                f"L'artiste {product.artist.brand_name} a demandé la mise en avant Spotlight de '{product.title}'.",
                "spotlight_request",
                {"feature_id": feature.id, "product_id": product.id}
            )
        return Response({"id": feature.id, "product_id": product.id, "product_title": product.title, "artist_approved": False, "admin_approved": False}, status=201 if created else 200)


class ArtistSpotlightApprovalView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        feature = get_object_or_404(SpotlightFeature.objects.select_related("product__artist"), pk=pk, product__artist__user=request.user)
        feature.artist_approved = True
        feature.artist_approved_at = timezone.now()
        feature.save(update_fields=["artist_approved", "artist_approved_at"])
        from accounts.models import User
        for admin_user in User.objects.filter(is_staff=True):
            create_notification(
                admin_user,
                "Approbation Spotlight par l'artiste",
                f"L'artiste {feature.product.artist.brand_name} a approuvé la sélection Spotlight de '{feature.product.title}'. En attente de validation admin.",
                "spotlight_request",
                {"feature_id": feature.id, "product_id": feature.product_id}
            )
        return Response({"approved": True, "detail": "Waiting for admin approval."})


class AdminSpotlightFeaturesView(generics.ListAPIView):
    permission_classes = [IsSuperAdmin]

    def get_queryset(self):
        return SpotlightFeature.objects.filter(
            artist_approved=True,
            admin_approved=False,
        ).select_related("product", "product__artist")

    def list(self, request, *args, **kwargs):
        return Response([{ "id": f.id, "product_id": f.product_id, "product_title": f.product.title, "artist_name": f.product.artist.brand_name, "artist_approved": f.artist_approved, "admin_approved": f.admin_approved } for f in self.get_queryset()[:50]])


class AdminSpotlightApprovalView(drf_views.APIView):
    permission_classes = [IsSuperAdmin]

    def post(self, request, pk):
        feature = get_object_or_404(SpotlightFeature, pk=pk, artist_approved=True)
        now = timezone.now()
        feature.admin_approved = True
        feature.admin_approved_at = now
        feature.starts_at = now
        feature.expires_at = now + timedelta(hours=24)
        feature.save(update_fields=["admin_approved", "admin_approved_at", "starts_at", "expires_at"])
        create_notification(
            feature.product.artist.user,
            "Spotlight approved",
            f"Your artwork {feature.product.title} is now featured in the FNAAD Spotlight for 24 hours.",
            "spotlight_approved",
            {"product_id": feature.product_id, "expires_at": feature.expires_at.isoformat()},
        )
        return Response({"approved": True, "starts_at": feature.starts_at, "expires_at": feature.expires_at})


class ProductReviewsListView(generics.ListAPIView):
    """
    Public list of reviews for a given product.
    """
    pagination_class = StandardResultsPagination
    serializer_class = ReviewSerializer
    permission_classes = [permissions.AllowAny]

    def get_queryset(self):
        product_id = self.kwargs["product_id"]
        return Review.objects.filter(product_id=product_id).order_by("-created_at")


class MyReviewableConversationsView(generics.ListAPIView):
    """
    Lists the logged-in customer's delivered conversations that
    haven't been reviewed yet — used to show "rate this order" prompts.
    """
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        reviewed_ids = Review.objects.filter(customer=self.request.user).values_list("conversation_id", flat=True)
        return Conversation.objects.filter(
            customer=self.request.user,
            status=Conversation.STATUS_DELIVERED,
        ).exclude(id__in=reviewed_ids)        

class MyArtistAnalyticsView(generics.GenericAPIView):
    """
    Artist-only dashboard: views, favorites, ratings, and response rate
    across all of the logged-in artist's products.
    """
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, *args, **kwargs):
        artist_profile = get_artist_profile_for_user(request.user)
        if artist_profile is None:
            return Response({"detail": "Profil artiste introuvable."}, status=404)

        products = Product.objects.filter(artist=artist_profile)

        total_views = sum(p.view_count for p in products)
        total_favorites = Favorite.objects.filter(product__artist=artist_profile).count()

        all_reviews = Review.objects.filter(product__artist=artist_profile)
        review_count = all_reviews.count()
        average_rating = (
            round(sum(r.rating for r in all_reviews) / review_count, 1) if review_count else None
        )

        conversations = Conversation.objects.filter(product__artist=artist_profile)
        total_conversations = conversations.count()
        responded_conversations = conversations.filter(
            messages__sender__artist_profile=artist_profile
        ).distinct().count()
        response_rate = (
            round((responded_conversations / total_conversations) * 100, 1)
            if total_conversations else None
        )

        per_product = [
            {
                "id": p.id,
                "title": p.title,
                "view_count": p.view_count,
                "favorite_count": p.favorited_by.count(),
                "average_rating": (
                    round(sum(r.rating for r in p.reviews.all()) / p.reviews.count(), 1)
                    if p.reviews.count() else None
                ),
                "review_count": p.reviews.count(),
            }
            for p in products
        ]

        return Response({
            "total_views": total_views,
            "total_favorites": total_favorites,
            "average_rating": average_rating,
            "review_count": review_count,
            "total_conversations": total_conversations,
            "response_rate": response_rate,
            "products": per_product,
        })    

class CreateCommissionRequestView(generics.CreateAPIView):
    """
    Customer posts a new commission request.
    """
    serializer_class = CommissionRequestSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def perform_create(self, serializer):
        commission = serializer.save(customer=self.request.user)
        # Notify all active artists so they don't miss out on requests
        matching_artists = ArtistProfile.objects.filter(is_suspended=False)
        for artist in matching_artists:
            create_notification(
                artist.user,
                "New artwork request",
                f"{commission.customer.username} is looking for {commission.get_category_display().lower()}: “{commission.title}”.",
                "commission_request",
                {"commission_id": commission.id},
            )


class MyCommissionRequestsView(generics.ListAPIView):
    """
    Customer's own commission requests, with all responses included.
    """
    serializer_class = CommissionRequestSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return CommissionRequest.objects.filter(customer=self.request.user).order_by("-created_at")


class OpenCommissionRequestsListView(generics.ListAPIView):
    """
    Artists browse open commission requests.
    Supports optional ?category=<code> and ?region=<code> filters.
    """
    pagination_class = StandardResultsPagination
    serializer_class = CommissionRequestSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        queryset = CommissionRequest.objects.filter(status=CommissionRequest.STATUS_OPEN)

        category = self.request.query_params.get("category")
        if category:
            queryset = queryset.filter(category=category)

        region = self.request.query_params.get("region")
        if region:
            queryset = queryset.filter(region=region)

        return queryset.order_by("-created_at")


class RespondToCommissionView(generics.CreateAPIView):
    """
    Artist responds to a commission request with a message and optional price.
    Expects: {"commission": <id>, "message": "...", "proposed_price_xaf": <int, optional>}
    """
    serializer_class = CommissionResponseSerializer
    permission_classes = [permissions.IsAuthenticated]

    def perform_create(self, serializer):
        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None:
            raise PermissionDenied("Only artists can respond to requests.")

        commission_id = self.request.data.get("commission")
        commission = get_object_or_404(CommissionRequest, id=commission_id, status=CommissionRequest.STATUS_OPEN)

        response = serializer.save(commission=commission, artist=artist_profile)

        create_notification(
            commission.customer,
            "New response to your request",
            f"{artist_profile.brand_name} is interested in \"{commission.title}\"",
            "commission_response",
            {"commission_id": commission.id},
        )


class UpdateCommissionStatusView(generics.UpdateAPIView):
    """
    Customer updates their own commission request's status.
    Expects: PATCH {"status": "in_progress" | "completed" | "cancelled"}
    """
    serializer_class = CommissionRequestSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return CommissionRequest.objects.filter(customer=self.request.user)

    def patch(self, request, *args, **kwargs):
        commission = self.get_object()
        new_status = request.data.get("status")

        allowed = [
            CommissionRequest.STATUS_IN_PROGRESS,
            CommissionRequest.STATUS_COMPLETED,
            CommissionRequest.STATUS_CANCELLED,
        ]
        if new_status not in allowed:
            return Response({"detail": "Invalid status."}, status=400)

        commission.status = new_status
        commission.save()
        return Response(CommissionRequestSerializer(commission).data)        

class SiteSettingsView(generics.RetrieveUpdateAPIView):
    """
    Staff-only: view/update global site settings — currently just
    whether new products require manual admin approval before going live.
    """
    serializer_class = SiteSettingsSerializer
    permission_classes = [IsSuperAdmin]

    def get_object(self):
        return SiteSettings.get_solo()


class PublicArtistListView(generics.ListAPIView):
    """Public featured artists list across the entire approved catalog."""

    serializer_class = FeaturedArtistSerializer
    permission_classes = [permissions.AllowAny]
    pagination_class = None

    def get_queryset(self):
        now = timezone.now()
        approved_products = (
            Product.objects.filter(
                artist_id=OuterRef("pk"),
                status=Product.STATUS_APPROVED,
                is_public_visible=True,
            )
            .filter(
                models.Q(public_visibility_expires_at__isnull=True)
                | models.Q(public_visibility_expires_at__gte=now)
            )
            .filter(public_artist_subscription_filter(now))
            .values("artist_id")
            .annotate(total=Count("id"))
            .values("total")
        )
        featured_artwork_images = (
            ProductImage.objects.filter(
                product__artist_id=OuterRef("pk"),
                product__status=Product.STATUS_APPROVED,
                product__is_public_visible=True,
            )
            .filter(
                models.Q(product__public_visibility_expires_at__isnull=True)
                | models.Q(product__public_visibility_expires_at__gte=now)
            )
            .filter(public_artist_subscription_filter(now, prefix="product__artist__"))
            .filter(models.Q(thumbnail__gt="") | models.Q(image__gt=""))
            .annotate(
                preferred_image=models.Case(
                    models.When(thumbnail__gt="", then=models.F("thumbnail")),
                    default=models.F("image"),
                    output_field=models.CharField(),
                )
            )
            .order_by("-product__created_at", "-product_id", "-is_primary", "order", "id")
            .values("preferred_image")[:1]
        )
        queryset = (
            ArtistProfile.objects.filter(
                is_suspended=False,
                user__is_active=True,
                user__is_paused=False,
            )
            .select_related("user")
            .annotate(
                approved_product_count=Coalesce(
                    Subquery(approved_products, output_field=models.IntegerField()),
                    0,
                ),
                featured_artwork_path=Subquery(
                    featured_artwork_images,
                    output_field=models.CharField(),
                ),
            )
            .filter(approved_product_count__gt=0)
        )
        region = self.request.query_params.get("region")
        if region:
            queryset = queryset.filter(region=region)

        try:
            limit = int(self.request.query_params.get("limit", 12))
        except (TypeError, ValueError):
            limit = 12
        limit = max(1, min(limit, 24))

        return queryset.order_by(
            "-is_artist_of_week",
            "-is_verified",
            "-approved_product_count",
            "-created_at",
        )[:limit]


class ArtistCallBackdropView(drf_views.APIView):
    permission_classes = [permissions.AllowAny]

    def get(self, request, artist_id):
        artist = get_object_or_404(
            ArtistProfile.objects.filter(
                is_suspended=False,
                user__is_active=True,
                user__is_paused=False,
            ),
            pk=artist_id,
        )
        now = timezone.now()
        product_image = (
            ProductImage.objects.filter(
                product__artist=artist,
                product__status=Product.STATUS_APPROVED,
                product__is_public_visible=True,
            )
            .filter(
                models.Q(product__public_visibility_expires_at__isnull=True)
                | models.Q(product__public_visibility_expires_at__gte=now)
            )
            .filter(public_artist_subscription_filter(now, prefix="product__artist__"))
            .filter(models.Q(thumbnail__gt="") | models.Q(image__gt=""))
            .order_by("-product__created_at", "-product_id", "-is_primary", "order", "id")
            .first()
        )
        if product_image is None:
            return Response({"image": None})

        image_data = ProductImageSerializer(product_image, context={"request": request}).data
        return Response({"image": image_data["thumbnail"] or image_data["image"]})


class ArtistProfileDetailView(generics.RetrieveAPIView):
    """
    Public artist profile — shows only public info.
    """
    serializer_class = ArtistPublicSerializer
    permission_classes = [permissions.AllowAny]

    def get_queryset(self):
        return ArtistProfile.objects.select_related("user")


class ArtistFollowToggleView(drf_views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, pk):
        artist = get_object_or_404(ArtistProfile, pk=pk)
        follow, created = ArtistFollow.objects.get_or_create(artist=artist, user=request.user)
        if not created:
            follow.delete()
            following = False
        else:
            following = True
            create_notification(
                artist.user,
                "New follower",
                f"{request.user.username} started following your artist profile.",
                "artist_follow",
                {"artist_id": artist.id, "follower_id": request.user.id},
            )
        return Response({"following": following, "follower_count": artist.followers.count()})

    def get(self, request, pk):
        artist = get_object_or_404(ArtistProfile, pk=pk)
        return Response({"following": ArtistFollow.objects.filter(artist=artist, user=request.user).exists(), "follower_count": artist.followers.count()})


class AdminArtistListView(generics.ListAPIView):
    """
    Staff-only list of all artists with full personal info.
    """
    serializer_class = AdminArtistSerializer
    permission_classes = [IsSuperAdmin]
    queryset = ArtistProfile.objects.all().select_related("user").order_by("-created_at")


class AdminArtistVerifyView(generics.UpdateAPIView):
    """
    Staff-only verify/unverify an artist.
    """
    serializer_class = AdminArtistSerializer
    permission_classes = [IsSuperAdmin]
    queryset = ArtistProfile.objects.all()

    def patch(self, request, *args, **kwargs):
        artist = self.get_object()
        is_verified = request.data.get("is_verified")
        if is_verified is None:
            return Response({"detail": "is_verified is required."}, status=400)
        artist.is_verified = bool(is_verified)
        artist.verified_at = timezone.now() if artist.is_verified else None
        artist.save(update_fields=["is_verified", "verified_at"])
        return Response(AdminArtistSerializer(artist, context={"request": request}).data)


class AdminArtistSuspendView(generics.UpdateAPIView):
    """
    Staff-only suspend/unsuspend an artist.
    """
    serializer_class = AdminArtistSerializer
    permission_classes = [IsSuperAdmin]
    queryset = ArtistProfile.objects.all()

    def patch(self, request, *args, **kwargs):
        artist = self.get_object()
        is_suspended = request.data.get("is_suspended")
        reason = request.data.get("reason", "")
        if is_suspended is None:
            return Response({"detail": "is_suspended is required."}, status=400)
        artist.is_suspended = bool(is_suspended)
        artist.suspended_at = timezone.now() if artist.is_suspended else None
        artist.suspension_reason = reason if artist.is_suspended else ""
        artist.save(update_fields=["is_suspended", "suspended_at", "suspension_reason"])
        return Response(AdminArtistSerializer(artist, context={"request": request}).data)


class ProductImageDeleteView(generics.DestroyAPIView):
    queryset = ProductImage.objects.all()
    permission_classes = [permissions.IsAuthenticated]

    def get_object(self):
        obj = super().get_object()
        artist_profile = get_artist_profile_for_user(self.request.user)
        if artist_profile is None or obj.product.artist_id != artist_profile.id:
            raise PermissionDenied("Vous ne pouvez pas supprimer cette image.")
        return obj


class AdminDashboardStatsView(drf_views.APIView):
    permission_classes = [IsSuperAdmin]

    def get(self, request, *args, **kwargs):
        from django.db.models import Q
        from billing.models import Subscription
        from django.contrib.auth import get_user_model
        User = get_user_model()

        total_products = Product.objects.count()
        pending_products = Product.objects.filter(status=Product.STATUS_PENDING).count()
        approved_products = Product.objects.filter(status=Product.STATUS_APPROVED).count()
        rejected_products = Product.objects.filter(status=Product.STATUS_REJECTED).count()

        total_artists = ArtistProfile.objects.count()
        total_customers = User.objects.filter(role=User.ROLE_CUSTOMER).count()

        total_conversations = Conversation.objects.count()
        negotiating = Conversation.objects.filter(status=Conversation.STATUS_NEGOTIATING).count()
        confirmed = Conversation.objects.filter(status=Conversation.STATUS_CONFIRMED).count()
        delivered = Conversation.objects.filter(status=Conversation.STATUS_DELIVERED).count()
        cancelled = Conversation.objects.filter(status=Conversation.STATUS_CANCELLED).count()

        top_artists = []
        for artist in ArtistProfile.objects.annotate(pcount=Count("products")).order_by("-pcount")[:5]:
            top_artists.append({
                "brand_name": artist.brand_name,
                "product_count": artist.products.count(),
            })

        artists_by_region = []
        for region_code, region_label in ArtistProfile.REGION_CHOICES:
            count = ArtistProfile.objects.filter(region=region_code).count()
            if count:
                artists_by_region.append({
                    "region": region_code,
                    "region_display": region_label,
                    "count": count,
                })

        products_by_category = []
        for category_code, category_label in Product.CATEGORY_CHOICES:
            count = Product.objects.filter(category=category_code).count()
            if count:
                products_by_category.append({
                    "category": category_code,
                    "category_display": category_label,
                    "count": count,
                })

        total_subscriptions = Subscription.objects.count()
        trial_count = Subscription.objects.filter(status=Subscription.STATUS_TRIAL).count()
        active_count = Subscription.objects.filter(status=Subscription.STATUS_ACTIVE).count()
        expired_count = Subscription.objects.filter(status=Subscription.STATUS_EXPIRED).count()
        cancelled_count = Subscription.objects.filter(status=Subscription.STATUS_CANCELLED).count()

        return Response({
            "products": {
                "total": total_products,
                "pending": pending_products,
                "approved": approved_products,
                "rejected": rejected_products,
                "copy_reports": Product.objects.filter(flagged_as_copy=True).count(),
            },
            "users": {
                "total_artists": total_artists,
                "total_customers": total_customers,
            },
            "orders": {
                "total_conversations": total_conversations,
                "negotiating": negotiating,
                "confirmed": confirmed,
                "delivered": delivered,
                "cancelled": cancelled,
            },
            "top_artists": top_artists,
            "artists_by_region": artists_by_region,
            "products_by_category": products_by_category,
            "subscription_stats": {
                "total_artists": total_subscriptions,
                "trial_count": trial_count,
                "active_count": active_count,
                "expired_count": expired_count,
                "cancelled_count": cancelled_count,
            },
        })


class RegistrationStatsView(drf_views.APIView):
    """
    Registration analytics for the admin panel: how many clients and
    artists have signed up, the sign-up trend, and where artists are
    located. Clients do not carry a region on their profile, so the
    region breakdown covers artists only.
    """
    permission_classes = [IsSuperAdmin]

    def get(self, request, *args, **kwargs):
        from django.contrib.auth import get_user_model
        from django.utils import timezone
        from datetime import timedelta

        User = get_user_model()
        now = timezone.now()

        customers = User.objects.filter(role=User.ROLE_CUSTOMER)
        artists = User.objects.filter(role=User.ROLE_ARTIST)
        total_customers = customers.count()
        total_artists = artists.count()
        total_members = total_customers + total_artists

        def _count_since(queryset, days):
            return queryset.filter(
                date_joined_platform__gte=now - timedelta(days=days)
            ).count()

        # Every region is listed — even with zero artists — so the table
        # doubles as a coverage map of the marketplace.
        artists_by_region = []
        for region_code, region_label in ArtistProfile.REGION_CHOICES:
            count = ArtistProfile.objects.filter(region=region_code).count()
            artists_by_region.append({
                "region": region_code,
                "region_display": region_label,
                "count": count,
                "share_pct": round(count * 100 / total_artists, 1) if total_artists else 0,
            })
        artists_by_region.sort(key=lambda entry: entry["count"], reverse=True)

        # Day-by-day sign-ups for the last two weeks.
        trend = []
        for offset in range(13, -1, -1):
            day = (now - timedelta(days=offset)).date()
            trend.append({
                "date": day.isoformat(),
                "customers": customers.filter(date_joined_platform__date=day).count(),
                "artists": artists.filter(date_joined_platform__date=day).count(),
            })

        return Response({
            "totals": {
                "customers": total_customers,
                "artists": total_artists,
                "total_members": total_members,
                "artist_share_pct": round(total_artists * 100 / total_members, 1) if total_members else 0,
            },
            "recent": {
                "customers_last_7d": _count_since(customers, 7),
                "artists_last_7d": _count_since(artists, 7),
                "customers_last_30d": _count_since(customers, 30),
                "artists_last_30d": _count_since(artists, 30),
            },
            "artists_by_region": artists_by_region,
            "trend": trend,
        })


class ResumeCancelledConversationView(generics.GenericAPIView):
    """
    A customer who cancelled a conversation can resume it instead of starting a
    brand-new one (which would violate the unique (product, customer) constraint).

    PATCH /catalog/conversations/<id>/resume/  →  { "status": "negotiating" }
    """
    permission_classes = [permissions.IsAuthenticated]

    def patch(self, request, pk, *args, **kwargs):
        conversation = get_object_or_404(conversations_visible_to_user(request.user), id=pk)
        if conversation.customer_id != request.user.id:
            return Response({"detail": "Only the customer can resume a conversation."}, status=403)
        if conversation.status != Conversation.STATUS_CANCELLED:
            return Response({"detail": "This conversation is not cancelled."}, status=400)
        conversation.status = Conversation.STATUS_NEGOTIATING
        conversation.cancelled_at = None
        conversation.save(update_fields=["status", "cancelled_at"])
        return Response({"status": conversation.status, "resumed": True})
