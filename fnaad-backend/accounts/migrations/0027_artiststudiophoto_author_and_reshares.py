import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def backfill_story_authors(apps, schema_editor):
    Story = apps.get_model("accounts", "ArtistStudioPhoto")
    database = schema_editor.connection.alias
    story_authors = Story.objects.using(database).filter(
        author__isnull=True
    ).values_list("pk", "artist__user_id")
    for story_id, author_id in story_authors.iterator():
        Story.objects.using(database).filter(pk=story_id).update(author_id=author_id)


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0026_user_phone_number_nullable"),
    ]

    operations = [
        migrations.RemoveConstraint(
            model_name="artiststudiophoto",
            name="studio_media_exactly_one_file",
        ),
        migrations.AddField(
            model_name="artiststudiophoto",
            name="author",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="stories",
                to=settings.AUTH_USER_MODEL,
            ),
        ),
        migrations.AddField(
            model_name="artiststudiophoto",
            name="reshared_story",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="reshares",
                to="accounts.artiststudiophoto",
            ),
        ),
        migrations.AddField(
            model_name="artiststudiophoto",
            name="background_color",
            field=models.CharField(default="#17121B", max_length=7),
        ),
        migrations.AlterField(
            model_name="artiststudiophoto",
            name="artist",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="studio_photos",
                to="accounts.artistprofile",
            ),
        ),
        migrations.RunPython(backfill_story_authors, migrations.RunPython.noop),
        migrations.AlterField(
            model_name="artiststudiophoto",
            name="author",
            field=models.ForeignKey(
                on_delete=django.db.models.deletion.CASCADE,
                related_name="stories",
                to=settings.AUTH_USER_MODEL,
            ),
        ),
        migrations.AddIndex(
            model_name="artiststudiophoto",
            index=models.Index(
                fields=["author", "-created_at"],
                name="studio_story_author_idx",
            ),
        ),
        migrations.AddConstraint(
            model_name="artiststudiophoto",
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(
                        image__isnull=False,
                        image__gt="",
                        video="",
                        reshared_story__isnull=True,
                    )
                    | models.Q(
                        image="",
                        video__gt="",
                        reshared_story__isnull=True,
                    )
                    | models.Q(
                        image="",
                        video="",
                        caption__gt="",
                        reshared_story__isnull=True,
                    )
                    | models.Q(
                        image="",
                        video="",
                        reshared_story__isnull=False,
                    )
                ),
                name="studio_media_exactly_one_file",
            ),
        ),
    ]
