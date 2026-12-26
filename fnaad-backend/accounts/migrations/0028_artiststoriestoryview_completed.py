from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("accounts", "0027_artiststudiophoto_author_and_reshares")]
    operations = [migrations.AddField(model_name="artiststudiostoryview", name="completed", field=models.BooleanField(default=False))]
