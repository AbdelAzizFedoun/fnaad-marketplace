import mimetypes
import base64
import tempfile
from datetime import timedelta
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, override_settings
from django.utils import timezone
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APIClient, APITestCase
from PIL import Image

from accounts.models import ArtistProfile, ArtistStudioPhoto, Notification, User
from accounts.models import (
    ArtistStudioStoryComment,
    ArtistStudioStoryLike,
    ArtistStudioStoryView,
)
from billing.models import Subscription
from social.models import Comment
from .studio_media import probe_video_duration
from .models import Conversation, CreationEvidence, Favorite, Message, Product, ProductImage, Review, SiteSettings, SpotlightFeature, UserReport, VoiceCall
from .serializers import ProductImageSerializer


class StudioVideoProbeTests(SimpleTestCase):
    @patch("catalog.studio_media.subprocess.run")
    @patch("catalog.studio_media.shutil.which", return_value="/usr/bin/ffmpeg")
    def test_probe_rewinds_temporary_uploaded_file(self, _which, run):
        run.return_value = SimpleNamespace(
            stderr="Duration: 00:01:00.00\nVideo: h264",
        )

        uploaded_file = SimpleNamespace(
            temporary_file_path=lambda: "studio-temp.mp4",
            seek=lambda position: setattr(uploaded_file, "position", position),
            position=123,
        )

        duration = probe_video_duration(uploaded_file)

        self.assertEqual(duration, 60.0)
        self.assertEqual(uploaded_file.position, 0)


class ProductImageUrlTests(SimpleTestCase):
    @override_settings(CLOUDINARY_STORAGE={"PREFIX": "fnaad"})
    def test_cloudinary_url_removes_repeated_storage_prefix(self):
        serializer = ProductImageSerializer()
        duplicate_url = (
            "https://res.cloudinary.com/example/image/upload/"
            "v1/fnaad/fnaad/products/artwork.jpg"
        )
        valid_url = (
            "https://res.cloudinary.com/example/image/upload/"
            "v1/fnaad/products/artwork.jpg"
        )
        other_host_url = (
            "https://cdn.example.com/image/upload/"
            "v1/fnaad/fnaad/products/artwork.jpg"
        )

        self.assertEqual(
            serializer._media_url(SimpleNamespace(url=duplicate_url)),
            valid_url,
        )
        self.assertEqual(
            serializer._media_url(SimpleNamespace(url=valid_url)),
            valid_url,
        )
        self.assertEqual(
            serializer._media_url(SimpleNamespace(url=other_host_url)),
            other_host_url,
        )


class CatalogPermissionTests(APITestCase):
    def setUp(self):
        self.client = APIClient()

        self.customer = User.objects.create_user(
            email="customer1@example.com",
            username="customer1",
            phone_number="+221000000001",
            password="pass12345",
            role=User.ROLE_CUSTOMER,
        )
        self.other_customer = User.objects.create_user(
            email="customer2@example.com",
            username="customer2",
            phone_number="+221000000002",
            password="pass12345",
            role=User.ROLE_CUSTOMER,
        )
        self.artist = User.objects.create_user(
            email="artist1@example.com",
            username="artist1",
            phone_number="+221000000003",
            password="pass12345",
            role=User.ROLE_ARTIST,
        )
        self.artist_profile = ArtistProfile.objects.create(
            user=self.artist,
            brand_name="Artist One",
            mobile_money_number="+221000000003",
            mobile_money_provider="orange",
            region=ArtistProfile.REGION_CENTRE,
        )
        self.buyer_artist = User.objects.create_user(
            email="artist2@example.com",
            username="artist2",
            phone_number="+221000000004",
            password="pass12345",
            role=User.ROLE_ARTIST,
        )
        self.buyer_artist_profile = ArtistProfile.objects.create(
            user=self.buyer_artist,
            brand_name="Artist Two",
            mobile_money_number="+221000000004",
            mobile_money_provider="mtn",
            region=ArtistProfile.REGION_LITTORAL,
        )
        self.staff = User.objects.create_user(
            email="staff1@example.com",
            username="staff1",
            phone_number="+221000000005",
            password="pass12345",
            role=User.ROLE_SUPERADMIN,
            is_staff=True,
        )

        self.product = Product.objects.create(
            artist=self.artist_profile,
            title="Approved artwork",
            description="Ready for buyers",
            price_xaf=5000,
            category=Product.CATEGORY_OTHER,
            status=Product.STATUS_APPROVED,
        )
        self.pending_product = Product.objects.create(
            artist=self.artist_profile,
            title="Pending artwork",
            price_xaf=6000,
            category=Product.CATEGORY_OTHER,
            status=Product.STATUS_PENDING,
        )

    def authenticate(self, user):
        self.client.force_authenticate(user)

    @patch("accounts.push.send_web_push")
    @patch("accounts.push.send_push_notification")
    def test_customer_like_notifies_artist_once_and_unlike_does_not_notify(
        self, send_push_notification, send_web_push
    ):
        self.artist.expo_push_token = "ExponentPushToken[test]"
        self.artist.web_push_subscription = {"endpoint": "https://push.example.test"}
        self.artist.save(update_fields=["expo_push_token", "web_push_subscription"])
        self.authenticate(self.customer)

        response = self.client.post(
            reverse("favorite-toggle"),
            {"product": self.product.id},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertTrue(response.data["favorited"])
        notification = Notification.objects.get(user=self.artist)
        self.assertEqual(notification.notification_type, "favorite")
        self.assertEqual(notification.title, "New Like")
        self.assertEqual(notification.data["product_id"], self.product.id)
        self.assertIn(self.customer.username, notification.body)
        expected_push_data = {
            "type": "favorite",
            "product_id": self.product.id,
            "notification_id": notification.id,
        }
        send_push_notification.assert_called_once_with(
            self.artist.expo_push_token,
            notification.title,
            notification.body,
            expected_push_data,
        )
        send_web_push.assert_called_once_with(
            self.artist.web_push_subscription,
            notification.title,
            notification.body,
            expected_push_data,
        )

        unlike_response = self.client.post(
            reverse("favorite-toggle"),
            {"product": self.product.id},
            format="json",
        )

        self.assertEqual(unlike_response.status_code, status.HTTP_200_OK)
        self.assertFalse(unlike_response.data["favorited"])
        self.assertEqual(Notification.objects.filter(user=self.artist).count(), 1)
        send_push_notification.assert_called_once()
        send_web_push.assert_called_once()

    def test_artist_liking_own_product_does_not_notify_themself(self):
        self.authenticate(self.artist)

        response = self.client.post(
            reverse("favorite-toggle"),
            {"product": self.product.id},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertFalse(Notification.objects.filter(user=self.artist).exists())

    @patch("accounts.push.send_web_push")
    @patch("accounts.push.send_push_notification")
    def test_product_comment_notifies_artist(self, send_push_notification, send_web_push):
        self.artist.expo_push_token = "ExponentPushToken[test]"
        self.artist.web_push_subscription = {"endpoint": "https://push.example.test"}
        self.artist.save(update_fields=["expo_push_token", "web_push_subscription"])
        self.authenticate(self.customer)

        response = self.client.post(
            reverse("product-comments", args=[self.product.id]),
            {"text": "Beautiful artwork"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        notification = Notification.objects.get(user=self.artist, notification_type="comment")
        self.assertEqual(notification.data["product_id"], self.product.id)
        self.assertIn(self.customer.username, notification.body)
        self.assertIn(self.product.title, notification.body)
        expected_push_data = {
            "type": "comment",
            "product_id": self.product.id,
            "comment": True,
            "notification_id": notification.id,
        }
        send_push_notification.assert_called_once_with(
            self.artist.expo_push_token,
            notification.title,
            notification.body,
            expected_push_data,
        )
        send_web_push.assert_called_once_with(
            self.artist.web_push_subscription,
            notification.title,
            notification.body,
            expected_push_data,
        )

    def test_follow_notification_includes_follower_and_opens_limited_profile(self):
        self.authenticate(self.customer)

        follow_response = self.client.post(
            reverse("artist-follow", args=[self.artist_profile.id]),
            format="json",
        )

        self.assertEqual(follow_response.status_code, status.HTTP_200_OK)
        notification = Notification.objects.get(
            user=self.artist,
            notification_type="artist_follow",
        )
        self.assertEqual(notification.data["follower_id"], self.customer.id)
        self.assertEqual(notification.data["artist_id"], self.artist_profile.id)

        self.authenticate(self.artist)
        profile_response = self.client.get(
            reverse("follower-profile", args=[self.customer.id])
        )

        self.assertEqual(profile_response.status_code, status.HTTP_200_OK)
        self.assertEqual(profile_response.data["username"], self.customer.username)
        self.assertEqual(profile_response.data["role"], User.ROLE_CUSTOMER)
        self.assertEqual(
            set(profile_response.data),
            {"id", "username", "profile_photo", "role", "artist_name"},
        )
        self.assertNotIn("email", profile_response.data)
        self.assertNotIn("phone_number", profile_response.data)

    def test_follower_profile_is_limited_to_followers_in_my_notifications(self):
        self.authenticate(self.artist)

        response = self.client.get(
            reverse("follower-profile", args=[self.customer.id])
        )

        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

    def test_artist_follower_profile_includes_artist_name_and_role(self):
        self.authenticate(self.buyer_artist)
        follow_response = self.client.post(
            reverse("artist-follow", args=[self.artist_profile.id]),
            format="json",
        )
        self.assertEqual(follow_response.status_code, status.HTTP_200_OK)

        self.authenticate(self.artist)
        profile_response = self.client.get(
            reverse("follower-profile", args=[self.buyer_artist.id])
        )

        self.assertEqual(profile_response.status_code, status.HTTP_200_OK)
        self.assertEqual(profile_response.data["role"], User.ROLE_ARTIST)
        self.assertEqual(profile_response.data["artist_name"], "Artist Two")

    def test_customer_cannot_create_product_or_gain_artist_profile(self):
        self.authenticate(self.customer)

        response = self.client.post(
            reverse("product-create"),
            {"title": "Customer product", "description": "Nope", "price_xaf": 5000},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertFalse(ArtistProfile.objects.filter(user=self.customer).exists())
        self.assertFalse(Product.objects.filter(title="Customer product").exists())

    def test_artist_can_create_product_and_it_starts_pending(self):
        artist_without_profile = User.objects.create_user(
            email="artist3@example.com",
            username="artist3",
            phone_number="+221000000006",
            password="pass12345",
            role=User.ROLE_ARTIST,
        )
        self.authenticate(artist_without_profile)

        response = self.client.post(
            reverse("product-create"),
            {
                "title": "New artwork",
                "description": "Fresh submission",
                "price_xaf": 5000,
                "status": Product.STATUS_APPROVED,
            },
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        product = Product.objects.get(title="New artwork")
        self.assertEqual(product.artist.user, artist_without_profile)
        self.assertEqual(product.status, Product.STATUS_PENDING)

    def test_artist_delete_removes_product_from_public_gallery(self):
        self.authenticate(self.artist)

        response = self.client.delete(
            reverse("product-edit", args=[self.product.id])
        )

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(Product.objects.filter(pk=self.product.id).exists())

        gallery_response = self.client.get(reverse("product-list"))
        self.assertEqual(gallery_response.status_code, status.HTTP_200_OK)
        results = gallery_response.data.get("results", gallery_response.data)
        self.assertNotIn(self.product.id, [item["id"] for item in results])

    def test_artist_can_upload_a_product_image(self):
        """The image upload endpoint must persist the multipart file, not only its row."""
        self.authenticate(self.artist)
        image = SimpleUploadedFile(
            "artwork.gif",
            base64.b64decode("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="),
            content_type="image/gif",
        )

        with tempfile.TemporaryDirectory() as media_root:
            with override_settings(MEDIA_ROOT=media_root):
                response = self.client.post(
                    reverse("product-image-upload", args=[self.pending_product.id]),
                    {"image": image, "is_primary": "true", "order": "0"},
                    format="multipart",
                )

                self.assertEqual(response.status_code, status.HTTP_201_CREATED)
                self.pending_product.refresh_from_db()
                saved_image = self.pending_product.images.get()
                self.assertTrue(saved_image.image.name)
                self.assertTrue(saved_image.thumbnail.name)
                self.assertEqual(mimetypes.guess_type(saved_image.thumbnail.name)[0], "image/webp")
                self.assertTrue(response.data["image"].endswith(saved_image.image.url))
                self.assertTrue(response.data["thumbnail"].endswith(saved_image.thumbnail.url))

    def test_published_artwork_creates_a_story_and_expired_subscription_hides_it(self):
        settings = SiteSettings.get_solo()
        settings.require_product_approval = False
        settings.block_near_duplicates = False
        settings.save(update_fields=["require_product_approval", "block_near_duplicates"])
        self.authenticate(self.artist)

        product_response = self.client.post(
            reverse("product-create"),
            {"title": "New public artwork", "description": "Fresh work", "price_xaf": 5000},
            format="json",
        )
        self.assertEqual(product_response.status_code, status.HTTP_201_CREATED)
        product = Product.objects.get(pk=product_response.data["id"])
        self.assertEqual(product.status, Product.STATUS_APPROVED)

        image = SimpleUploadedFile(
            "published-artwork.gif",
            base64.b64decode("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="),
            content_type="image/gif",
        )
        with tempfile.TemporaryDirectory() as media_root:
            with override_settings(MEDIA_ROOT=media_root):
                upload_response = self.client.post(
                    reverse("product-image-upload", args=[product.id]),
                    {"image": image, "is_primary": "true", "order": "0"},
                    format="multipart",
                )
                self.assertEqual(upload_response.status_code, status.HTTP_201_CREATED)

                story = ArtistStudioPhoto.objects.get(product=product)
                stories_response = self.client.get(reverse("artist-stories"))
                self.assertEqual(stories_response.status_code, status.HTTP_200_OK)
                story_data = next(
                    item for item in stories_response.data["results"] if item["id"] == story.id
                )
                self.assertEqual(story_data["product_id"], product.id)
                self.assertEqual(story_data["product_title"], product.title)
                self.assertEqual(story_data["media_type"], "image")
                self.assertTrue(story_data["image"])

                subscription = Subscription.objects.get(artist=self.artist_profile)
                subscription.trial_end_date = timezone.now() - timedelta(days=1)
                subscription.save(update_fields=["trial_end_date"])
                hidden_stories_response = self.client.get(reverse("artist-stories"))
                hidden_story_ids = {
                    item["id"] for item in hidden_stories_response.data["results"]
                }
                self.assertNotIn(story.id, hidden_story_ids)

    def test_pending_artwork_gets_a_story_only_after_approval(self):
        settings = SiteSettings.get_solo()
        settings.block_near_duplicates = False
        settings.save(update_fields=["block_near_duplicates"])
        self.authenticate(self.artist)
        image = SimpleUploadedFile(
            "pending-artwork.gif",
            base64.b64decode("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="),
            content_type="image/gif",
        )

        with tempfile.TemporaryDirectory() as media_root:
            with override_settings(MEDIA_ROOT=media_root):
                upload_response = self.client.post(
                    reverse("product-image-upload", args=[self.pending_product.id]),
                    {"image": image, "is_primary": "true", "order": "0"},
                    format="multipart",
                )
                self.assertEqual(upload_response.status_code, status.HTTP_201_CREATED)
                self.assertFalse(
                    ArtistStudioPhoto.objects.filter(product=self.pending_product).exists()
                )

                self.authenticate(self.staff)
                approval_response = self.client.patch(
                    reverse("product-approve", args=[self.pending_product.id]),
                    {"status": Product.STATUS_APPROVED},
                    format="json",
                )
                self.assertEqual(approval_response.status_code, status.HTTP_200_OK)
                story = ArtistStudioPhoto.objects.get(product=self.pending_product)

                self.client.patch(
                    reverse("product-approve", args=[self.pending_product.id]),
                    {"status": Product.STATUS_APPROVED},
                    format="json",
                )
                self.assertEqual(
                    ArtistStudioPhoto.objects.filter(product=self.pending_product).count(),
                    1,
                )
                self.assertEqual(story.author_id, self.artist.id)

    def test_conversation_participant_can_start_voice_call(self):
        conversation = Conversation.objects.create(
            product=self.product,
            customer=self.customer,
        )
        self.authenticate(self.customer)

        response = self.client.post(
            reverse("voice-call-start", args=[conversation.id]),
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["status"], "ringing")
        self.assertEqual(response.data["recipient"], self.artist.id)

    @patch("accounts.push.requests.post")
    def test_voice_call_push_uses_call_channel_and_decline_token(self, mock_post):
        mock_post.return_value.status_code = 200
        mock_post.return_value.text = "{}"
        mock_post.return_value.raise_for_status = lambda: None
        self.artist.expo_push_token = "ExponentPushToken[artist-test-token]"
        self.artist.save(update_fields=["expo_push_token"])

        conversation = Conversation.objects.create(
            product=self.product,
            customer=self.customer,
        )
        self.authenticate(self.customer)
        response = self.client.post(reverse("voice-call-start", args=[conversation.id]))
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        call_id = response.data["id"]

        self.assertTrue(mock_post.called)
        payload = mock_post.call_args.kwargs["json"]
        self.assertEqual(payload["channelId"], "voice_call")
        self.assertEqual(payload["sound"], "fnaad_ringtone.wav")
        self.assertEqual(payload["categoryId"], "voice_call")
        self.assertEqual(payload["ttl"], 45)
        self.assertEqual(payload["priority"], "high")
        self.assertIn("decline_token", payload["data"])
        self.assertIn("decline_url", payload["data"])

        # Unauthenticated background Decline action with valid signed token works.
        self.client.force_authenticate(user=None)
        decline_url = reverse("voice-call-decline-by-token", args=[call_id])
        bad_res = self.client.post(decline_url, {"decline_token": "tampered"}, format="json")
        self.assertEqual(bad_res.status_code, status.HTTP_403_FORBIDDEN)

        ok_res = self.client.post(
            decline_url,
            {"decline_token": payload["data"]["decline_token"]},
            format="json",
        )
        self.assertEqual(ok_res.status_code, status.HTTP_200_OK)
        self.assertEqual(ok_res.data["status"], "rejected")

    @patch("catalog.views.send_silent_push")
    def test_cancelling_ringing_call_sends_silent_cancel_push(self, mock_silent_push):
        self.artist.expo_push_token = "ExponentPushToken[artist-cancel-token]"
        self.artist.save(update_fields=["expo_push_token"])

        conversation = Conversation.objects.create(
            product=self.product,
            customer=self.customer,
        )
        self.authenticate(self.customer)
        start_res = self.client.post(reverse("voice-call-start", args=[conversation.id]))
        call_id = start_res.data["id"]

        patch_res = self.client.patch(
            reverse("voice-call-status", args=[call_id]),
            {"status": "ended"},
            format="json",
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)
        mock_silent_push.assert_called_once_with(
            self.artist.expo_push_token,
            {
                "type": "voice_call_cancelled",
                "call_id": call_id,
                "conversation_id": conversation.id,
            },
        )

    def test_public_gallery_and_detail_only_expose_approved_products(self):
        self.product.is_public_visible = True
        self.product.save(update_fields=["is_public_visible"])
        response = self.client.get(reverse("product-list"))
        products = response.data.get("results", response.data)
        product_ids = {item["id"] for item in products}

        self.assertIn(self.product.id, product_ids)
        self.assertNotIn(self.pending_product.id, product_ids)

        response = self.client.get(reverse("product-detail", args=[self.pending_product.id]))
        self.assertEqual(response.status_code, status.HTTP_404_NOT_FOUND)

        self.authenticate(self.artist)
        response = self.client.get(reverse("product-detail", args=[self.pending_product.id]))
        self.assertEqual(response.status_code, status.HTTP_200_OK)

    def test_expired_artist_subscription_hides_public_artwork(self):
        self.product.is_public_visible = True
        self.product.save(update_fields=["is_public_visible"])
        subscription = self.artist_profile.subscription
        subscription.status = Subscription.STATUS_ACTIVE
        subscription.current_period_end = timezone.now() - timedelta(minutes=1)
        subscription.save(update_fields=["status", "current_period_end"])

        gallery_response = self.client.get(reverse("product-list"))
        products = gallery_response.data.get("results", gallery_response.data)
        self.assertNotIn(self.product.id, {item["id"] for item in products})

        detail_response = self.client.get(reverse("product-detail", args=[self.product.id]))
        self.assertEqual(detail_response.status_code, status.HTTP_404_NOT_FOUND)

    def test_call_backdrop_uses_latest_approved_public_artwork(self):
        self.product.is_public_visible = True
        self.product.save(update_fields=["is_public_visible"])
        public_image = ProductImage.objects.create(
            product=self.product,
            image="products/public-artwork.png",
            thumbnail="products/thumbnails/public-artwork.webp",
            is_primary=True,
        )
        hidden_product = Product.objects.create(
            artist=self.artist_profile,
            title="Hidden artwork",
            price_xaf=9000,
            status=Product.STATUS_APPROVED,
            is_public_visible=False,
        )
        ProductImage.objects.create(
            product=hidden_product,
            image="products/hidden-artwork.png",
            is_primary=True,
        )

        response = self.client.get(
            reverse("artist-call-backdrop", args=[self.artist_profile.id])
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertTrue(response.data["image"].endswith(public_image.thumbnail.url))

    def test_artist_profile_includes_latest_public_featured_artwork(self):
        product = Product.objects.create(
            artist=self.artist_profile,
            title="Public profile artwork",
            price_xaf=12000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )
        image = ProductImage.objects.create(
            product=product,
            image="products/profile-artwork.png",
            thumbnail="products/thumbnails/profile-artwork.webp",
            is_primary=True,
        )

        response = self.client.get(
            reverse("artist-profile", args=[self.artist_profile.id])
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertTrue(
            response.data["featured_artwork_image"].endswith(image.thumbnail.url)
        )

    def test_legacy_customer_with_artist_profile_still_cannot_act_as_artist(self):
        legacy_profile = ArtistProfile.objects.create(
            user=self.customer,
            brand_name="Legacy Customer Profile",
            mobile_money_number="+221000000001",
            mobile_money_provider="orange",
        )
        legacy_product = Product.objects.create(
            artist=legacy_profile,
            title="Legacy pending",
            price_xaf=5000,
            status=Product.STATUS_PENDING,
        )
        self.authenticate(self.customer)

        mine_response = self.client.get(reverse("product-mine"))
        detail_response = self.client.get(reverse("product-detail", args=[legacy_product.id]))
        profile_response = self.client.get(reverse("artist-profile-me"))

        self.assertEqual(mine_response.status_code, status.HTTP_200_OK)
        self.assertEqual(mine_response.data, [])
        self.assertEqual(detail_response.status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(profile_response.status_code, status.HTTP_404_NOT_FOUND)

    def test_customer_can_use_own_conversation_but_cannot_deliver_or_see_others(self):
        self.authenticate(self.customer)

        start_response = self.client.post(
            reverse("conversation-start"),
            {"product": self.product.id},
            format="json",
        )
        self.assertEqual(start_response.status_code, status.HTTP_201_CREATED)
        conversation_id = start_response.data["id"]

        message_response = self.client.post(
            reverse("message-send"),
            {"conversation": conversation_id, "text": "Hello"},
            format="json",
        )
        self.assertEqual(message_response.status_code, status.HTTP_201_CREATED)

        deliver_response = self.client.patch(
            reverse("conversation-status", args=[conversation_id]),
            {"status": Conversation.STATUS_DELIVERED},
            format="json",
        )
        self.assertEqual(deliver_response.status_code, status.HTTP_403_FORBIDDEN)

        confirm_response = self.client.patch(
            reverse("conversation-status", args=[conversation_id]),
            {"status": Conversation.STATUS_CONFIRMED},
            format="json",
        )
        self.assertEqual(confirm_response.status_code, status.HTTP_200_OK)

        report_response = self.client.patch(
            reverse("conversation-report", args=[conversation_id]),
            {"reason": "Problem with this order"},
            format="json",
        )
        self.assertEqual(report_response.status_code, status.HTTP_200_OK)

        self.authenticate(self.other_customer)
        list_response = self.client.get(reverse("conversation-list"))
        self.assertEqual(list_response.status_code, status.HTTP_200_OK)
        self.assertEqual(list_response.data, [])

    def test_artist_seller_can_reply_and_deliver_but_not_confirm(self):
        conversation = Conversation.objects.create(
            product=self.product,
            customer=self.customer,
            status=Conversation.STATUS_CONFIRMED,
        )
        self.authenticate(self.artist)

        list_response = self.client.get(reverse("conversation-list"))
        self.assertEqual([item["id"] for item in list_response.data], [conversation.id])

        message_response = self.client.post(
            reverse("message-send"),
            {"conversation": conversation.id, "text": "On my way"},
            format="json",
        )
        self.assertEqual(message_response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Message.objects.get(conversation=conversation).sender, self.artist)

        confirm_response = self.client.patch(
            reverse("conversation-status", args=[conversation.id]),
            {"status": Conversation.STATUS_CONFIRMED},
            format="json",
        )
        self.assertEqual(confirm_response.status_code, status.HTTP_403_FORBIDDEN)

        deliver_response = self.client.patch(
            reverse("conversation-status", args=[conversation.id]),
            {"status": Conversation.STATUS_DELIVERED},
            format="json",
        )
        self.assertEqual(deliver_response.status_code, status.HTTP_200_OK)
        conversation.refresh_from_db()
        self.assertEqual(conversation.status, Conversation.STATUS_DELIVERED)

    def test_messages_can_reply_and_toggle_reactions_only_within_the_same_conversation(self):
        conversation = Conversation.objects.create(product=self.product, customer=self.customer)
        source_message = Message.objects.create(
            conversation=conversation,
            sender=self.customer,
            text="Can this be delivered this week?",
        )
        other_conversation = Conversation.objects.create(
            product=self.pending_product,
            customer=self.other_customer,
        )
        foreign_message = Message.objects.create(
            conversation=other_conversation,
            sender=self.other_customer,
            text="A message in another conversation",
        )

        self.authenticate(self.artist)
        reply_response = self.client.post(
            reverse("message-send"),
            {
                "conversation": conversation.id,
                "text": "Yes, I can.",
                "reply_to_id": source_message.id,
            },
            format="json",
        )
        self.assertEqual(reply_response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(reply_response.data["reply_to"]["id"], source_message.id)

        reaction_response = self.client.post(
            reverse("message-reaction", args=[source_message.id]),
            {"emoji": "❤️"},
            format="json",
        )
        self.assertEqual(reaction_response.status_code, status.HTTP_200_OK)
        self.assertEqual(reaction_response.data["reactions"], [
            {"emoji": "❤️", "count": 1, "reacted_by_me": True}
        ])

        remove_reaction_response = self.client.post(
            reverse("message-reaction", args=[source_message.id]),
            {"emoji": "❤️"},
            format="json",
        )
        self.assertEqual(remove_reaction_response.status_code, status.HTTP_200_OK)
        self.assertEqual(remove_reaction_response.data["reactions"], [])

        invalid_reply_response = self.client.post(
            reverse("message-send"),
            {
                "conversation": conversation.id,
                "text": "This should not be allowed.",
                "reply_to_id": foreign_message.id,
            },
            format="json",
        )
        self.assertEqual(invalid_reply_response.status_code, status.HTTP_400_BAD_REQUEST)

        self.authenticate(self.other_customer)
        forbidden_reaction_response = self.client.post(
            reverse("message-reaction", args=[source_message.id]),
            {"emoji": "👍"},
            format="json",
        )
        self.assertEqual(forbidden_reaction_response.status_code, status.HTTP_404_NOT_FOUND)

    def test_artist_can_act_as_customer_for_another_artists_product(self):
        self.authenticate(self.buyer_artist)

        start_response = self.client.post(
            reverse("conversation-start"),
            {"product": self.product.id},
            format="json",
        )
        self.assertEqual(start_response.status_code, status.HTTP_201_CREATED)
        conversation_id = start_response.data["id"]

        list_response = self.client.get(reverse("conversation-list"))
        self.assertEqual([item["id"] for item in list_response.data], [conversation_id])

        message_response = self.client.post(
            reverse("message-send"),
            {"conversation": conversation_id, "text": "I want to buy this"},
            format="json",
        )
        self.assertEqual(message_response.status_code, status.HTTP_201_CREATED)

        deliver_response = self.client.patch(
            reverse("conversation-status", args=[conversation_id]),
            {"status": Conversation.STATUS_DELIVERED},
            format="json",
        )
        self.assertEqual(deliver_response.status_code, status.HTTP_403_FORBIDDEN)

        confirm_response = self.client.patch(
            reverse("conversation-status", args=[conversation_id]),
            {"status": Conversation.STATUS_CONFIRMED},
            format="json",
        )
        self.assertEqual(confirm_response.status_code, status.HTTP_200_OK)

    def test_artist_cannot_start_conversation_with_self(self):
        self.authenticate(self.artist)

        response = self.client.post(
            reverse("conversation-start"),
            {"product": self.product.id},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

    def test_artist_profile_restricted_fields_are_read_only(self):
        self.authenticate(self.artist)

        response = self.client.patch(
            reverse("artist-profile-me"),
            {
                "brand_name": "Updated Artist",
                "region": ArtistProfile.REGION_EST,
                "gender": ArtistProfile.GENDER_FEMALE,
                "is_verified": True,
            },
            format="multipart",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.artist_profile.refresh_from_db()
        self.assertEqual(self.artist_profile.brand_name, "Updated Artist")
        self.assertEqual(self.artist_profile.region, ArtistProfile.REGION_CENTRE)
        self.assertEqual(self.artist_profile.gender, ArtistProfile.GENDER_UNSPECIFIED)
        self.assertFalse(self.artist_profile.is_verified)

    def test_staff_endpoints_are_admin_only(self):
        self.authenticate(self.customer)
        customer_response = self.client.get(reverse("admin-dashboard"))
        self.assertEqual(customer_response.status_code, status.HTTP_403_FORBIDDEN)

        self.authenticate(self.staff)
        staff_response = self.client.get(reverse("admin-dashboard"))
        self.assertEqual(staff_response.status_code, status.HTTP_200_OK)

    def test_approved_spotlight_disappears_from_admin_queue(self):
        feature = SpotlightFeature.objects.create(
            product=self.product,
            artist_approved=True,
        )
        self.authenticate(self.staff)

        pending_response = self.client.get(reverse("admin-spotlight"))
        self.assertEqual(pending_response.status_code, status.HTTP_200_OK)
        self.assertEqual([item["id"] for item in pending_response.data], [feature.id])

        approval_response = self.client.post(
            reverse("admin-spotlight-approve", args=[feature.id])
        )
        self.assertEqual(approval_response.status_code, status.HTTP_200_OK)

        refreshed_response = self.client.get(reverse("admin-spotlight"))
        self.assertEqual(refreshed_response.status_code, status.HTTP_200_OK)
        self.assertEqual(refreshed_response.data, [])

    def test_conversation_status_cannot_be_changed_by_generic_put(self):
        conversation = Conversation.objects.create(product=self.product, customer=self.customer)
        self.authenticate(self.customer)

        response = self.client.put(
            reverse("conversation-status", args=[conversation.id]),
            {"status": Conversation.STATUS_DELIVERED},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        conversation.refresh_from_db()
        self.assertEqual(conversation.status, Conversation.STATUS_NEGOTIATING)


class ArtistStudioPhotoApiTests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.artist_user = User.objects.create_user(
            email="studio-artist@example.com",
            username="studio-artist",
            phone_number="+221000000101",
            password="test-password",
            role=User.ROLE_ARTIST,
        )
        self.artist = ArtistProfile.objects.create(
            user=self.artist_user,
            brand_name="Studio Artist",
            mobile_money_number="+221000000101",
            mobile_money_provider="orange",
        )
        self.other_artist_user = User.objects.create_user(
            email="other-studio-artist@example.com",
            username="other-studio-artist",
            phone_number="+221000000102",
            password="test-password",
            role=User.ROLE_ARTIST,
        )
        self.other_artist = ArtistProfile.objects.create(
            user=self.other_artist_user,
            brand_name="Another Artist",
            mobile_money_number="+221000000102",
            mobile_money_provider="mtn",
        )
        self.customer = User.objects.create_user(
            email="studio-customer@example.com",
            username="studio-customer",
            phone_number="+221000000103",
            password="test-password",
            role=User.ROLE_CUSTOMER,
        )
        self.media_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.media_directory.cleanup)
        self.media_settings = override_settings(MEDIA_ROOT=self.media_directory.name)
        self.media_settings.enable()
        self.addCleanup(self.media_settings.disable)

    def make_photo_upload(self, name="studio.png"):
        image_buffer = BytesIO()
        Image.new("RGB", (2, 2), color="orange").save(image_buffer, format="PNG")
        return SimpleUploadedFile(name, image_buffer.getvalue(), content_type="image/png")

    def make_video_upload(self, name="studio.mp4"):
        return SimpleUploadedFile(name, b"studio video fixture", content_type="video/mp4")

    def test_artist_can_add_view_publicly_and_delete_studio_photo(self):
        self.client.force_authenticate(self.artist_user)
        response = self.client.post(
            reverse("artist-studio-photos"),
            {"image": self.make_photo_upload(), "caption": "Painting in my studio"},
            format="multipart",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        photo_id = response.data["id"]
        photo = self.artist.studio_photos.get(pk=photo_id)
        stored_image_name = photo.image.name
        self.assertEqual(photo.caption, "Painting in my studio")
        self.assertTrue(photo.image.storage.exists(stored_image_name))

        list_response = self.client.get(reverse("artist-studio-photos"))
        self.assertEqual(list_response.status_code, status.HTTP_200_OK)
        self.assertEqual(list_response.data[0]["id"], photo_id)

        public_response = self.client.get(reverse("artist-profile", args=[self.artist.pk]))
        self.assertEqual(public_response.status_code, status.HTTP_200_OK)
        self.assertEqual(public_response.data["studio_photos"][0]["caption"], "Painting in my studio")

        delete_response = self.client.delete(reverse("artist-studio-photo-delete", args=[photo_id]))
        self.assertEqual(delete_response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(photo.image.storage.exists(stored_image_name))
        self.assertFalse(self.artist.studio_photos.filter(pk=photo_id).exists())

    def test_public_stories_feed_includes_artist_and_media_details(self):
        photo = self.artist.studio_photos.create(
            image=self.make_photo_upload(),
            caption="At work in my studio",
        )
        self.other_artist.is_suspended = True
        self.other_artist.save(update_fields=["is_suspended"])
        self.other_artist.studio_photos.create(
            image=self.make_photo_upload("suspended-studio.png"),
            caption="Suspended artist studio",
        )

        response = self.client.get(reverse("artist-stories"))

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        story = response.data["results"][0]
        self.assertEqual(story["id"], photo.id)
        self.assertEqual(story["artist_id"], self.artist.id)
        self.assertEqual(story["artist_name"], self.artist.brand_name)
        self.assertEqual(story["caption"], "At work in my studio")
        self.assertEqual(story["media_type"], "image")
        self.assertEqual(story["author_id"], self.artist_user.id)
        self.assertEqual(story["author_name"], self.artist.brand_name)
        self.assertEqual(response.data["count"], 1)

    def test_customer_can_publish_and_reshare_stories_from_home(self):
        source = self.artist.studio_photos.create(
            image=self.make_photo_upload(),
            caption="Original artist story",
        )
        self.client.force_authenticate(self.customer)

        text_response = self.client.post(
            reverse("artist-stories"),
            {"caption": "Hello from my story"},
            format="json",
        )
        self.assertEqual(text_response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(text_response.data["author_id"], self.customer.id)
        self.assertEqual(text_response.data["author_name"], self.customer.username)
        self.assertIsNone(text_response.data["artist_id"])
        self.assertEqual(text_response.data["media_type"], "text")

        share_response = self.client.post(
            reverse("artist-story-share", args=[source.id]),
            {},
            format="json",
        )
        self.assertEqual(share_response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(share_response.data["author_id"], self.customer.id)
        self.assertEqual(share_response.data["artist_id"], self.artist.id)
        self.assertEqual(
            share_response.data["reshared_from"]["author_name"],
            self.artist.brand_name,
        )
        self.assertEqual(
            ArtistStudioPhoto.objects.get(pk=share_response.data["id"]).reshared_story_id,
            source.id,
        )

        feed = self.client.get(reverse("artist-stories"))
        self.assertEqual(feed.status_code, status.HTTP_200_OK)
        self.assertEqual(feed.data["count"], 3)

    def test_any_signed_in_user_can_report_and_delete_their_story(self):
        story = ArtistStudioPhoto.objects.create(
            author=self.customer,
            caption="A client story",
        )
        self.client.force_authenticate(self.artist_user)
        report_response = self.client.post(
            reverse("artist-story-report", args=[story.id]),
            {"reason": "Inappropriate content"},
            format="json",
        )
        self.assertEqual(report_response.status_code, status.HTTP_201_CREATED)
        report = UserReport.objects.get(pk=report_response.data["id"])
        self.assertEqual(report.story_id, story.id)
        self.assertEqual(report.reported_user_id, self.customer.id)

        self.client.force_authenticate(self.customer)
        delete_response = self.client.delete(reverse("story-delete", args=[story.id]))
        self.assertEqual(delete_response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(ArtistStudioPhoto.objects.filter(pk=story.id).exists())

    def test_public_stories_feed_returns_zero_interaction_counts(self):
        story = self.artist.studio_photos.create(
            image=self.make_photo_upload(),
            caption="No interactions yet",
        )

        response = self.client.get(reverse("artist-stories"))

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(len(response.data["results"]), 1)
        self.assertEqual(response.data["results"][0]["id"], story.id)
        self.assertEqual(response.data["results"][0]["like_count"], 0)
        self.assertEqual(response.data["results"][0]["comments_count"], 0)

    def test_public_stories_feed_keeps_counts_independent_and_paginated(self):
        older_story = self.artist.studio_photos.create(
            image=self.make_photo_upload("older-story.png"),
            caption="Older story",
        )
        newer_story = self.artist.studio_photos.create(
            image=self.make_photo_upload("newer-story.png"),
            caption="Newer story",
        )
        now = timezone.now()
        ArtistStudioPhoto.objects.filter(pk=older_story.pk).update(
            created_at=now - timedelta(hours=1)
        )
        ArtistStudioPhoto.objects.filter(pk=newer_story.pk).update(created_at=now)

        ArtistStudioStoryLike.objects.create(story=older_story, user=self.customer)
        ArtistStudioStoryLike.objects.create(story=older_story, user=self.artist_user)
        ArtistStudioStoryComment.objects.create(
            story=older_story,
            customer=self.customer,
            text="First comment",
        )
        ArtistStudioStoryComment.objects.create(
            story=older_story,
            customer=self.artist_user,
            text="Second comment",
        )
        ArtistStudioStoryLike.objects.create(story=newer_story, user=self.customer)
        ArtistStudioStoryComment.objects.create(
            story=newer_story,
            customer=self.customer,
            text="Newer comment",
        )

        response = self.client.get(reverse("artist-stories") + "?page_size=1")

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.data["count"], 2)
        self.assertEqual(len(response.data["results"]), 1)
        first_story = response.data["results"][0]
        self.assertEqual(first_story["id"], newer_story.id)
        self.assertEqual(first_story["like_count"], 1)
        self.assertEqual(first_story["comments_count"], 1)

        all_stories = self.client.get(reverse("artist-stories") + "?page_size=100")
        counts_by_id = {
            item["id"]: (item["like_count"], item["comments_count"])
            for item in all_stories.data["results"]
        }
        self.assertEqual(counts_by_id[older_story.id], (2, 2))
        self.assertEqual(counts_by_id[newer_story.id], (1, 1))

    def test_customer_can_like_and_comment_on_story_and_artist_is_notified(self):
        story = self.artist.studio_photos.create(
            image=self.make_photo_upload(),
            caption="At work in my studio",
        )
        self.client.force_authenticate(self.customer)

        like_response = self.client.post(reverse("artist-story-like", args=[story.id]))
        self.assertEqual(like_response.status_code, status.HTTP_200_OK)
        self.assertEqual(like_response.data, {"liked": True, "like_count": 1})
        self.assertTrue(
            ArtistStudioStoryLike.objects.filter(story=story, user=self.customer).exists()
        )
        like_notification = Notification.objects.get(
            user=self.artist_user,
            notification_type="story_like",
        )
        self.assertEqual(like_notification.data["story_id"], story.id)

        comment_response = self.client.post(
            reverse("artist-story-comments", args=[story.id]),
            {"text": "Beautiful work!"},
            format="json",
        )
        self.assertEqual(comment_response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(comment_response.data["username"], self.customer.username)
        self.assertTrue(
            ArtistStudioStoryComment.objects.filter(
                story=story,
                customer=self.customer,
                text="Beautiful work!",
            ).exists()
        )
        comment_notification = Notification.objects.get(
            user=self.artist_user,
            notification_type="story_comment",
        )
        self.assertEqual(comment_notification.data["story_id"], story.id)

        feed_response = self.client.get(reverse("artist-stories"))
        self.assertEqual(feed_response.data["results"][0]["like_count"], 1)
        self.assertEqual(feed_response.data["results"][0]["comments_count"], 1)
        self.assertTrue(feed_response.data["results"][0]["liked_by_me"])

        unlike_response = self.client.post(reverse("artist-story-like", args=[story.id]))
        self.assertEqual(unlike_response.data, {"liked": False, "like_count": 0})

    def test_public_can_read_story_comments_but_must_sign_in_to_post_or_like(self):
        story = self.artist.studio_photos.create(
            image=self.make_photo_upload(),
            caption="At work in my studio",
        )

        list_response = self.client.get(reverse("artist-story-comments", args=[story.id]))
        post_response = self.client.post(
            reverse("artist-story-comments", args=[story.id]),
            {"text": "Hello"},
            format="json",
        )
        like_response = self.client.post(reverse("artist-story-like", args=[story.id]))

        self.assertEqual(list_response.status_code, status.HTTP_200_OK)
        self.assertEqual(list_response.data["count"], 0)
        self.assertEqual(post_response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(like_response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_story_views_are_counted_once_per_viewer_and_artist_can_see_analytics(self):
        story = self.artist.studio_photos.create(
            image=self.make_photo_upload(),
            caption="At work in my studio",
        )
        viewer_key = "anonymous-viewer-123456"

        first_view = self.client.post(
            reverse("artist-story-view", args=[story.id]),
            {"viewer_key": viewer_key},
            format="json",
        )
        second_view = self.client.post(
            reverse("artist-story-view", args=[story.id]),
            {"viewer_key": viewer_key},
            format="json",
        )

        self.assertEqual(first_view.status_code, status.HTTP_200_OK)
        self.assertEqual(first_view.data["views_count"], 1)
        self.assertEqual(second_view.data["views_count"], 1)
        self.assertEqual(
            ArtistStudioStoryView.objects.filter(story=story).count(),
            1,
        )
        self.assertNotIn(
            "views_count",
            self.client.get(reverse("artist-stories")).data["results"][0],
        )

        self.client.force_authenticate(self.artist_user)
        analytics = self.client.get(reverse("artist-story-analytics"))
        self.assertEqual(analytics.status_code, status.HTTP_200_OK)
        self.assertEqual(analytics.data["views_count"], 1)
        self.assertEqual(analytics.data["stories"][0]["id"], story.id)
        self.assertEqual(analytics.data["stories"][0]["views_count"], 1)

        self.client.force_authenticate(self.customer)
        forbidden_analytics = self.client.get(reverse("artist-story-analytics"))
        self.assertEqual(forbidden_analytics.status_code, status.HTTP_403_FORBIDDEN)

    def test_stories_expire_from_home_feed_but_remain_in_public_studio_archive(self):
        recent_story = self.artist.studio_photos.create(
            image=self.make_photo_upload("recent-story.png"),
            caption="New story",
        )
        archived_story = self.artist.studio_photos.create(
            image=self.make_photo_upload("archived-story.png"),
            caption="Permanent archive",
        )
        ArtistStudioPhoto.objects.filter(pk=archived_story.pk).update(
            created_at=timezone.now() - timedelta(hours=25)
        )

        feed = self.client.get(reverse("artist-stories"))
        profile = self.client.get(reverse("artist-profile", args=[self.artist.pk]))

        self.assertEqual(feed.status_code, status.HTTP_200_OK)
        self.assertEqual(
            [story["id"] for story in feed.data["results"]],
            [recent_story.id],
        )
        self.assertEqual(profile.status_code, status.HTTP_200_OK)
        self.assertEqual(
            {story["id"] for story in profile.data["studio_photos"]},
            {recent_story.id, archived_story.id},
        )
        self.client.force_authenticate(self.artist_user)
        analytics = self.client.get(reverse("artist-story-analytics"))
        self.assertEqual(analytics.status_code, status.HTTP_200_OK)
        self.assertEqual(
            {story["id"] for story in analytics.data["stories"]},
            {recent_story.id, archived_story.id},
        )

    def test_customer_cannot_manage_artist_studio_photos(self):
        self.client.force_authenticate(self.customer)

        list_response = self.client.get(reverse("artist-studio-photos"))
        upload_response = self.client.post(
            reverse("artist-studio-photos"),
            {"image": self.make_photo_upload()},
            format="multipart",
        )

        self.assertEqual(list_response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(upload_response.status_code, status.HTTP_403_FORBIDDEN)

    def test_artist_cannot_delete_another_artists_studio_photo(self):
        self.client.force_authenticate(self.artist_user)
        photo = self.other_artist.studio_photos.create(
            image=self.make_photo_upload("private-studio.png"),
            caption="Private",
        )

        response = self.client.delete(
            reverse("artist-studio-photo-delete", args=[photo.id])
        )

        self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)
        self.assertTrue(self.other_artist.studio_photos.filter(pk=photo.id).exists())

    def test_studio_persistence_errors_are_logged_and_reraised(self):
        self.client.force_authenticate(self.artist_user)

        with patch(
            "catalog.views.ArtistStudioPhotoSerializer.save",
            side_effect=RuntimeError("storage failure"),
        ):
            with self.assertLogs("catalog.views", level="ERROR") as captured:
                with self.assertRaisesRegex(RuntimeError, "storage failure"):
                    self.client.post(
                        reverse("artist-studio-photos"),
                        {"caption": "Text status"},
                        format="multipart",
                    )

        self.assertIn("Studio media persistence failed", captured.output[0])
        self.assertIn("RuntimeError: storage failure", "\n".join(captured.output))

    @patch("catalog.views.probe_video_duration", return_value=120.0)
    def test_artist_can_upload_and_publicly_view_studio_video(self, _probe_video):
        self.client.force_authenticate(self.artist_user)
        response = self.client.post(
            reverse("artist-studio-photos"),
            {"video": self.make_video_upload(), "caption": "Work in progress"},
            format="multipart",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(response.data["media_type"], "video")
        self.assertEqual(response.data["duration_seconds"], 120)
        self.assertTrue(response.data["video"])
        self.assertIsNone(response.data["image"])

        public_response = self.client.get(reverse("artist-profile", args=[self.artist.pk]))
        self.assertEqual(public_response.status_code, status.HTTP_200_OK)
        self.assertEqual(public_response.data["studio_photos"][0]["media_type"], "video")
        self.assertTrue(public_response.data["studio_photos"][0]["video"])

    @patch("catalog.views.probe_video_duration", return_value=180.1)
    def test_studio_video_longer_than_three_minutes_is_rejected(self, _probe_video):
        self.client.force_authenticate(self.artist_user)
        response = self.client.post(
            reverse("artist-studio-photos"),
            {"video": self.make_video_upload()},
            format="multipart",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(self.artist.studio_photos.exists())

    @patch("catalog.views.probe_video_duration", return_value=60.0)
    def test_artist_can_upload_more_than_three_studio_videos(self, _probe_video):
        for index in range(3):
            self.artist.studio_photos.create(video=self.make_video_upload(f"studio-{index}.mp4"))
        self.client.force_authenticate(self.artist_user)

        response = self.client.post(
            reverse("artist-studio-photos"),
            {"video": self.make_video_upload("studio-extra.mp4")},
            format="multipart",
        )

        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        self.assertEqual(self.artist.studio_photos.filter(video__gt="").count(), 4)

    @patch("catalog.views.probe_video_duration", return_value=60.0)
    def test_deleting_studio_video_removes_its_file(self, _probe_video):
        self.client.force_authenticate(self.artist_user)
        upload_response = self.client.post(
            reverse("artist-studio-photos"),
            {"video": self.make_video_upload()},
            format="multipart",
        )
        video = self.artist.studio_photos.get(pk=upload_response.data["id"])
        stored_video_name = video.video.name

        response = self.client.delete(
            reverse("artist-studio-photo-delete", args=[video.pk])
        )

        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(video.video.storage.exists(stored_video_name))


class PublicCatalogPrivacyAndPerformanceTests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.customer = User.objects.create_user(
            email="privacy-customer@example.com",
            username="privacy-customer",
            phone_number="+237600000001",
            password="test-password",
            role=User.ROLE_CUSTOMER,
        )
        self.artist_user = User.objects.create_user(
            email="privacy-artist@example.com",
            username="privacy-artist",
            phone_number="+237699112233",
            password="test-password",
            role=User.ROLE_ARTIST,
        )
        self.artist = ArtistProfile.objects.create(
            user=self.artist_user,
            brand_name="Atelier Privacy",
            mobile_money_number="+237677889900",
            mobile_money_provider="mtn",
            region=ArtistProfile.REGION_CENTRE,
        )
        self.artist_a = self.artist
        artist_b_user = User.objects.create_user(
            email="privacy-artist-b@example.com",
            username="privacy-artist-b",
            phone_number="+237699112234",
            password="test-password",
            role=User.ROLE_ARTIST,
        )
        self.artist_b = ArtistProfile.objects.create(
            user=artist_b_user,
            brand_name="Atelier Privacy B",
            mobile_money_number="+237677889901",
            mobile_money_provider="orange",
            region=ArtistProfile.REGION_CENTRE,
        )
        self.product_a = Product.objects.create(
            artist=self.artist,
            title="Calm Horizons",
            price_xaf=15000,
            category=Product.CATEGORY_PAINTING,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
            moods=["calm", "warm"],
        )
        self.product_b = Product.objects.create(
            artist=self.artist,
            title="Bold Echoes",
            price_xaf=25000,
            category=Product.CATEGORY_ABSTRACT,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
            moods=["bold"],
        )
        Product.objects.create(
            artist=self.artist_b,
            title="Verified Artist Work",
            price_xaf=18000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )
        now = timezone.now()
        SpotlightFeature.objects.create(
            product=self.product_a,
            artist_approved=True,
            admin_approved=True,
            starts_at=now - timedelta(hours=1),
            expires_at=now + timedelta(hours=23),
        )
        self.media_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.media_directory.cleanup)
        self.media_settings = override_settings(MEDIA_ROOT=self.media_directory.name)
        self.media_settings.enable()
        self.addCleanup(self.media_settings.disable)

    def _assert_no_private_contact_fields(self, payload):
        self.assertNotIn("artist_phone", payload)
        self.assertNotIn("artist_mobile_money_number", payload)
        self.assertNotIn("artist_mobile_money_provider", payload)

    def test_public_list_endpoints_never_expose_artist_phone_or_mobile_money(self):
        for url in (
            reverse("product-list"),
            reverse("public-spotlight"),
            reverse("artist-products", args=[self.artist.id]),
        ):
            anon_res = self.client.get(url)
            self.assertEqual(anon_res.status_code, status.HTTP_200_OK)
            items = anon_res.data["results"] if isinstance(anon_res.data, dict) else anon_res.data
            self.assertGreaterEqual(len(items), 1)
            for item in items:
                self._assert_no_private_contact_fields(item)

        self.client.force_authenticate(self.customer)
        for url in (
            reverse("product-list"),
            reverse("public-spotlight"),
            reverse("artist-products", args=[self.artist.id]),
        ):
            auth_res = self.client.get(url)
            self.assertEqual(auth_res.status_code, status.HTTP_200_OK)
            items = auth_res.data["results"] if isinstance(auth_res.data, dict) else auth_res.data
            self.assertGreaterEqual(len(items), 1)
            for item in items:
                self._assert_no_private_contact_fields(item)

    def test_product_detail_redacts_contact_fields_for_anonymous_and_allows_authenticated(self):
        anon_res = self.client.get(reverse("product-detail", args=[self.product_a.id]))
        self.assertEqual(anon_res.status_code, status.HTTP_200_OK)
        self._assert_no_private_contact_fields(anon_res.data)

        self.client.force_authenticate(self.customer)
        auth_res = self.client.get(reverse("product-detail", args=[self.product_a.id]))
        self.assertEqual(auth_res.status_code, status.HTTP_200_OK)
        self.assertEqual(auth_res.data["artist_phone"], "+237699112233")
        self.assertEqual(auth_res.data["artist_mobile_money_number"], "+237677889900")
        self.assertEqual(auth_res.data["artist_mobile_money_provider"], "mtn")

    def test_product_list_metrics_annotations_are_accurate_and_constant_query_count(self):
        CreationEvidence.objects.create(
            product=self.product_a,
            evidence_file=SimpleUploadedFile("sketch.png", b"img-1", content_type="image/png"),
            note="Sketch",
        )
        CreationEvidence.objects.create(
            product=self.product_a,
            evidence_file=SimpleUploadedFile("studio.png", b"img-2", content_type="image/png"),
            note="Studio",
        )
        Favorite.objects.create(user=self.customer, product=self.product_a)
        Comment.objects.create(customer=self.customer, product=self.product_a, text="Beautiful work")
        conv = Conversation.objects.create(product=self.product_a, customer=self.customer)
        Review.objects.create(product=self.product_a, customer=self.customer, conversation=conv, rating=5)

        with self.assertNumQueries(3):
            res = self.client.get(reverse("product-list"))

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        by_id = {item["id"]: item for item in res.data["results"]}
        self.assertEqual(by_id[self.product_a.id]["originality_evidence_count"], 2)
        self.assertEqual(by_id[self.product_a.id]["like_count"], 1)
        self.assertEqual(by_id[self.product_a.id]["comment_count"], 1)
        self.assertEqual(by_id[self.product_a.id]["review_count"], 1)
        self.assertEqual(by_id[self.product_a.id]["average_rating"], 5.0)
        self.assertEqual(by_id[self.product_b.id]["originality_evidence_count"], 0)
        self.assertEqual(by_id[self.product_b.id]["review_count"], 0)
        self.assertIsNone(by_id[self.product_b.id]["average_rating"])

    def test_product_list_mood_filter_works_in_sqlite_and_postgres(self):
        res = self.client.get(reverse("product-list"), {"mood": "calm"})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual([item["id"] for item in res.data["results"]], [self.product_a.id])

    def test_public_featured_artists_endpoint_privacy_ordering_and_constant_queries(self):
        suspended_user = User.objects.create_user(
            email="suspended-artist@example.com",
            username="suspended-artist",
            phone_number="+237699000101",
            password="test-password",
            role=User.ROLE_ARTIST,
        )
        suspended_artist = ArtistProfile.objects.create(
            user=suspended_user,
            brand_name="Suspended Studio",
            mobile_money_number="+237699000101",
            mobile_money_provider="mtn",
            is_suspended=True,
        )
        Product.objects.create(
            artist=suspended_artist,
            title="Hidden Suspended Piece",
            price_xaf=15000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )

        paused_user = User.objects.create_user(
            email="paused-artist@example.com",
            username="paused-artist",
            phone_number="+237699000102",
            password="test-password",
            role=User.ROLE_ARTIST,
            is_paused=True,
        )
        paused_artist = ArtistProfile.objects.create(
            user=paused_user,
            brand_name="Paused Studio",
            mobile_money_number="+237699000102",
            mobile_money_provider="orange",
        )
        Product.objects.create(
            artist=paused_artist,
            title="Hidden Paused Piece",
            price_xaf=15000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )

        empty_user = User.objects.create_user(
            email="empty-artist@example.com",
            username="empty-artist",
            phone_number="+237699000103",
            password="test-password",
            role=User.ROLE_ARTIST,
        )
        ArtistProfile.objects.create(
            user=empty_user,
            brand_name="No Approved Works Studio",
            mobile_money_number="+237699000103",
            mobile_money_provider="mtn",
        )

        self.artist_b.is_verified = True
        self.artist_b.save(update_fields=["is_verified"])

        with self.assertNumQueries(1):
            res = self.client.get(reverse("public-artist-list"))

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual([item["id"] for item in res.data], [self.artist_b.id, self.artist_a.id])
        for item in res.data:
            self.assertNotIn("mobile_money_number", item)
            self.assertNotIn("mobile_money_provider", item)
            self.assertNotIn("phone_number", item)
            self.assertNotIn("national_id_number", item)
            self.assertGreaterEqual(item["approved_product_count"], 1)


class ActivitySummaryApiTests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.customer = User.objects.create_user(
            email="summary-customer@example.com",
            username="summary-customer",
            phone_number="+237600000011",
            password="test-password",
            role=User.ROLE_CUSTOMER,
        )
        self.artist_user = User.objects.create_user(
            email="summary-artist@example.com",
            username="summary-artist",
            phone_number="+237600000012",
            password="test-password",
            role=User.ROLE_ARTIST,
        )
        self.artist = ArtistProfile.objects.create(
            user=self.artist_user,
            brand_name="Summary Studio",
            mobile_money_number="+237600000012",
            mobile_money_provider="orange",
        )
        self.product = Product.objects.create(
            artist=self.artist,
            title="Summary Piece",
            price_xaf=12000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )
        self.conversation = Conversation.objects.create(
            product=self.product,
            customer=self.customer,
        )

    def test_activity_summary_requires_auth(self):
        res = self.client.get(reverse("activity-summary"))
        self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_activity_summary_returns_unread_counts_and_only_recipient_ringing_calls(self):
        Notification.objects.create(
            user=self.artist_user,
            title="Unread",
            body="New message",
            notification_type="message",
            is_read=False,
        )
        Notification.objects.create(
            user=self.artist_user,
            title="Read",
            body="Old",
            notification_type="message",
            is_read=True,
        )
        Message.objects.create(
            conversation=self.conversation,
            sender=self.customer,
            text="Is this available?",
        )
        fresh_call = VoiceCall.objects.create(
            conversation=self.conversation,
            caller=self.customer,
            recipient=self.artist_user,
            status=VoiceCall.STATUS_RINGING,
        )
        stale_call = VoiceCall.objects.create(
            conversation=self.conversation,
            caller=self.customer,
            recipient=self.artist_user,
            status=VoiceCall.STATUS_RINGING,
        )
        VoiceCall.objects.filter(pk=stale_call.pk).update(
            created_at=timezone.now() - timedelta(seconds=60)
        )

        # Caller should NOT see outgoing calls as incoming_calls
        self.client.force_authenticate(self.customer)
        caller_res = self.client.get(reverse("activity-summary"))
        self.assertEqual(caller_res.status_code, status.HTTP_200_OK)
        self.assertEqual(caller_res.data["unread_messages"], 0)
        self.assertEqual(caller_res.data["incoming_calls"], [])

        # Recipient sees unread notification, unread conversation, and only the fresh ringing call
        self.client.force_authenticate(self.artist_user)
        recipient_res = self.client.get(reverse("activity-summary"))
        self.assertEqual(recipient_res.status_code, status.HTTP_200_OK)
        self.assertEqual(recipient_res.data["unread_notifications"], 1)
        self.assertEqual(recipient_res.data["unread_messages"], 1)
        self.assertEqual([c["id"] for c in recipient_res.data["incoming_calls"]], [fresh_call.id])
        stale_call.refresh_from_db()
        self.assertEqual(stale_call.status, VoiceCall.STATUS_EXPIRED)


class FeaturedArtistsBackdropAndPresenceTests(APITestCase):
    def setUp(self):
        self.client = APIClient()
        self.media_directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.media_directory.cleanup)
        self.media_settings = override_settings(MEDIA_ROOT=self.media_directory.name)
        self.media_settings.enable()
        self.addCleanup(self.media_settings.disable)

        self.artist_one_user = User.objects.create_user(
            email="backdrop-artist-1@example.com",
            username="backdrop-artist-1",
            phone_number="+237699001101",
            password="test-password",
            role=User.ROLE_ARTIST,
        )
        self.artist_one = ArtistProfile.objects.create(
            user=self.artist_one_user,
            brand_name="Atelier One",
            mobile_money_number="+237699001101",
            mobile_money_provider="mtn",
            region=ArtistProfile.REGION_CENTRE,
            is_verified=True,
        )
        self.artist_two_user = User.objects.create_user(
            email="backdrop-artist-2@example.com",
            username="backdrop-artist-2",
            phone_number="+237699001102",
            password="test-password",
            role=User.ROLE_ARTIST,
        )
        self.artist_two = ArtistProfile.objects.create(
            user=self.artist_two_user,
            brand_name="Atelier Two",
            mobile_money_number="+237699001102",
            mobile_money_provider="orange",
            region=ArtistProfile.REGION_LITTORAL,
        )

    def _make_png(self, name="art.png"):
        buffer = BytesIO()
        Image.new("RGB", (20, 20), (180, 120, 60)).save(buffer, format="PNG")
        return SimpleUploadedFile(name, buffer.getvalue(), content_type="image/png")

    def test_featured_artists_include_latest_artwork_backdrop_and_last_seen_in_single_query(self):
        older_product = Product.objects.create(
            artist=self.artist_one,
            title="Older Work",
            price_xaf=15000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )
        ProductImage.objects.create(
            product=older_product,
            image=self._make_png("older.png"),
            is_primary=True,
        )
        latest_product = Product.objects.create(
            artist=self.artist_one,
            title="Latest Work",
            price_xaf=25000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )
        ProductImage.objects.create(
            product=latest_product,
            image=self._make_png("latest-secondary.png"),
            is_primary=False,
            order=1,
        )
        latest_primary = ProductImage.objects.create(
            product=latest_product,
            image=self._make_png("latest-primary.png"),
            thumbnail=self._make_png("latest-thumb.webp"),
            is_primary=True,
            order=0,
        )
        pending_product = Product.objects.create(
            artist=self.artist_one,
            title="Pending Work",
            price_xaf=30000,
            status=Product.STATUS_PENDING,
            is_public_visible=False,
        )
        ProductImage.objects.create(
            product=pending_product,
            image=self._make_png("pending.png"),
            is_primary=True,
        )

        artist_two_product = Product.objects.create(
            artist=self.artist_two,
            title="Two Work",
            price_xaf=18000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )
        two_image = ProductImage.objects.create(
            product=artist_two_product,
            image=self._make_png("two.png"),
            is_primary=True,
        )

        now = timezone.now()
        User.objects.filter(pk=self.artist_one_user.pk).update(last_seen=now - timedelta(seconds=20))
        User.objects.filter(pk=self.artist_two_user.pk).update(last_seen=now - timedelta(minutes=10))

        with self.assertNumQueries(1):
            res = self.client.get(reverse("public-artist-list"))

        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual([item["id"] for item in res.data], [self.artist_one.id, self.artist_two.id])

        first, second = res.data
        self.assertTrue(
            first["featured_artwork_image"].endswith(latest_primary.thumbnail.url),
            f"{first['featured_artwork_image']!r} did not match {latest_primary.thumbnail.url!r}",
        )
        self.assertTrue(first["is_online"])
        self.assertIsNotNone(first["last_seen"])

        self.assertTrue(second["featured_artwork_image"].endswith(two_image.image.url))
        self.assertFalse(second["is_online"])
        self.assertIsNotNone(second["last_seen"])

    def test_jwt_requests_and_login_update_last_seen_and_reflect_online_status(self):
        Product.objects.create(
            artist=self.artist_one,
            title="Live Piece",
            price_xaf=20000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )
        self.assertIsNone(self.artist_one_user.last_seen)

        token_res = self.client.post(
            reverse("token_obtain_pair"),
            {"email": "backdrop-artist-1@example.com", "password": "test-password"},
            format="json",
        )
        self.assertEqual(token_res.status_code, status.HTTP_200_OK)
        self.artist_one_user.refresh_from_db()
        first_seen = self.artist_one_user.last_seen
        self.assertIsNotNone(first_seen)

        # Simulate stale last_seen (> 30s ago) and send a JWT-authenticated request
        stale_time = timezone.now() - timedelta(seconds=75)
        User.objects.filter(pk=self.artist_one_user.pk).update(last_seen=stale_time)

        access_token = token_res.data["access"]
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {access_token}")
        summary_res = self.client.get(reverse("activity-summary"))
        self.assertEqual(summary_res.status_code, status.HTTP_200_OK)

        self.artist_one_user.refresh_from_db()
        self.assertGreater(self.artist_one_user.last_seen, stale_time)

        self.client.credentials()
        public_list_res = self.client.get(reverse("public-artist-list"))
        self.assertEqual(public_list_res.status_code, status.HTTP_200_OK)
        self.assertTrue(public_list_res.data[0]["is_online"])
        self.assertIsNotNone(public_list_res.data[0]["last_seen"])

        profile_res = self.client.get(reverse("artist-profile", args=[self.artist_one.id]))
        self.assertEqual(profile_res.status_code, status.HTTP_200_OK)
        self.assertTrue(profile_res.data["is_online"])
        self.assertIsNotNone(profile_res.data["last_seen"])
