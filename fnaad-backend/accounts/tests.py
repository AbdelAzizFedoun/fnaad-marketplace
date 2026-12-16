from django.test import TestCase

from .models import ArtistProfile, User
from .serializers import RegisterSerializer


class RegisterPhoneNumberTests(TestCase):
    def test_customer_can_register_without_a_phone_number(self):
        serializer = RegisterSerializer(
            data={
                "username": "phone-optional-customer",
                "email": "phone-optional-customer@example.com",
                "password": "test-password",
                "role": User.ROLE_CUSTOMER,
            }
        )

        self.assertTrue(serializer.is_valid(), serializer.errors)
        user = serializer.save()

        self.assertIsNone(user.phone_number)

    def test_artist_registration_requires_a_phone_number(self):
        serializer = RegisterSerializer(
            data={
                "username": "phone-required-artist",
                "email": "phone-required-artist@example.com",
                "password": "test-password",
                "role": User.ROLE_ARTIST,
                "region": ArtistProfile.REGION_CENTRE,
                "national_id_number": "123456789",
            }
        )

        self.assertFalse(serializer.is_valid())
        self.assertIn("phone_number", serializer.errors)
