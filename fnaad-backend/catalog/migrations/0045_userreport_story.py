import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("accounts", "0027_artiststudiophoto_author_and_reshares"),
        ("catalog", "0044_remove_productimage_redundant_indexes"),
    ]

    operations = [
        migrations.AddField(
            model_name="userreport",
            name="story",
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.CASCADE,
                related_name="user_reports",
                to="accounts.artiststudiophoto",
            ),
        ),
    ]
