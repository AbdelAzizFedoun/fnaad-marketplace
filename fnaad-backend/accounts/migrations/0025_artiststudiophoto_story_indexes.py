from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0024_merge_20261130_0854"),
    ]

    operations = [
        migrations.AddIndex(
            model_name="artiststudiophoto",
            index=models.Index(fields=["-created_at", "-id"], name="studio_photo_recent_idx"),
        ),
        migrations.AddIndex(
            model_name="artiststudiophoto",
            index=models.Index(fields=["artist", "-created_at"], name="studio_photo_artist_idx"),
        ),
    ]
