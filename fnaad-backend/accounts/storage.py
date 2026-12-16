from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.core.files.storage import storages

try:
    from cloudinary_storage.storage import VideoMediaCloudinaryStorage
except (ImportError, ImproperlyConfigured):
    VideoMediaCloudinaryStorage = None


def studio_video_storage():
    """Store studio videos as Cloudinary video resources, not images."""
    if VideoMediaCloudinaryStorage is not None and getattr(settings, "CLOUDINARY_URL", ""):
        return VideoMediaCloudinaryStorage()
    return storages["default"]
