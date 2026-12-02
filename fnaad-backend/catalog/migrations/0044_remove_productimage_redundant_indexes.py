from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("catalog", "0043_alter_userreport_options"),
    ]

    operations = [
        migrations.RemoveIndex(
            model_name="productimage",
            name="catalog_pro_image_f_4d659a_idx",
        ),
        migrations.RemoveIndex(
            model_name="productimage",
            name="catalog_pro_image_p_501aae_idx",
        ),
    ]
