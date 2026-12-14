from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse
from rest_framework.test import APIClient

from accounts.models import ArtistProfile
from catalog.models import Product, ProductImage


class FeaturedArtistArtworkTests(TestCase):
    def test_featured_artist_uses_primary_image_from_latest_public_artwork(self):
        user = get_user_model().objects.create_user(
            email="artist-artwork@example.com",
            username="artist-artwork",
            phone_number="+237699001101",
            password="test-password",
            role=get_user_model().ROLE_ARTIST,
        )
        artist = ArtistProfile.objects.create(
            user=user,
            brand_name="Atelier One",
            mobile_money_number="+237699001101",
            mobile_money_provider="orange",
            region=ArtistProfile.REGION_CENTRE,
        )
        old_product = Product.objects.create(
            artist=artist,
            title="Older Work",
            price_xaf=15000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )
        ProductImage.objects.create(
            product=old_product,
            image="products/older.png",
            is_primary=True,
        )
        latest_product = Product.objects.create(
            artist=artist,
            title="Latest Work",
            price_xaf=25000,
            status=Product.STATUS_APPROVED,
            is_public_visible=True,
        )
        ProductImage.objects.create(
            product=latest_product,
            image="products/latest-secondary.png",
            is_primary=False,
            order=0,
        )
        ProductImage.objects.create(
            product=latest_product,
            image="products/latest-primary.png",
            thumbnail="products/thumbnails/latest-primary.webp",
            is_primary=True,
            order=1,
        )

        response = APIClient().get(reverse("public-artist-list"))

        self.assertEqual(response.status_code, 200)
        self.assertIn(
            "products/thumbnails/latest-primary.webp",
            response.data[0]["featured_artwork_image"],
        )
