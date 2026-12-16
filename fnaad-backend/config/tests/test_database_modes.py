import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parents[2]
SETTINGS_PROBE = (
    "import os; from pathlib import Path; "
    "_synthetic=Path(os.environ['SYNTHETIC_CERT_PATH']); "
    "_expected=Path('E:/FNAAD-local/server.crt'); "
    "_missing=os.getenv('MISSING_CERT') == '1'; "
    "_unreadable=os.getenv('UNREADABLE_CERT') == '1'; "
    "_is_file=Path.is_file; _open=Path.open; "
    "Path.is_file=lambda self: False if self == _expected and _missing else (_synthetic.is_file() if self == _expected else _is_file(self)); "
    "Path.open=lambda self,*a,**k: (_ for _ in ()).throw(OSError('synthetic unreadable certificate')) if self == _expected and _unreadable else (_synthetic.open(*a,**k) if self == _expected else _open(self,*a,**k)); "
    "import config.settings as settings; "
    "db=settings.DATABASES['default']; "
    "print(db['ENGINE'], db['NAME'], db.get('HOST', ''), db.get('PORT', ''), "
    "db.get('OPTIONS', {}).get('sslmode'))"
)


class DatabaseModeSettingsTests(unittest.TestCase):
    def _run_settings_probe(self, **overrides):
        env = os.environ.copy()
        for name in list(env):
            if name.upper().startswith("PG"):
                env.pop(name, None)
        env.update(
            {
                "PYTHON_DOTENV_DISABLED": "true",
                "FNAAD_ENV": "billing_export_test",
                "DB_ENGINE": "django.db.backends.postgresql",
                "DB_NAME": "fnaad_billing_export_test",
                "DB_USER": "fnaad_billing_export_owner",
                "DB_PASSWORD": "synthetic-password",
                "DB_HOST": "127.0.0.1",
                "DB_PORT": "55432",
                "DB_SSLMODE": "verify-full",
                "DB_SSLROOTCERT": "E:/FNAAD-local/server.crt",
                "SYNTHETIC_CERT_PATH": self.certificate.name,
                "DB_CONN_MAX_AGE": "0",
                "SECRET_KEY": "synthetic-test-secret-key",
                "DATABASE_URL": "",
                "LOCAL_SQLITE": "false",
            }
        )
        env.update(overrides)
        return subprocess.run(
            [sys.executable, "-c", SETTINGS_PROBE],
            cwd=BACKEND_DIR,
            env=env,
            capture_output=True,
            text=True,
            check=False,
            timeout=15,
        )

    def setUp(self):
        self.certificate = tempfile.NamedTemporaryFile(
            mode="wb", suffix=".crt", delete=False
        )
        self.certificate.write(b"synthetic certificate")
        self.certificate.close()

    def tearDown(self):
        Path(self.certificate.name).unlink(missing_ok=True)

    def test_valid_disposable_mode_is_accepted_without_connecting(self):
        result = self._run_settings_probe()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("django.db.backends.postgresql fnaad_billing_export_test", result.stdout)

    def test_invalid_disposable_values_are_rejected(self):
        cases = {
            "DB_NAME": "other",
            "DB_USER": "other",
            "DB_HOST": "10.0.0.1",
            "DB_PORT": "5432",
            "DB_ENGINE": "django.db.backends.sqlite3",
            "DB_SSLMODE": "require",
            "DB_SSLROOTCERT": str(Path(self.certificate.name).with_name("missing.crt")),
            "DB_PASSWORD": "",
            "SECRET_KEY": "",
            "DATABASE_URL": "postgresql://synthetic.invalid/db",
            "LOCAL_SQLITE": "true",
            "DB_CONN_MAX_AGE": "not-an-integer",
            "FNAAD_ENV": "unknown",
            "MISSING_CERT": "1",
            "UNREADABLE_CERT": "1",
        }
        for variable, value in cases.items():
            with self.subTest(variable=variable):
                result = self._run_settings_probe(**{variable: value})
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("ImproperlyConfigured", result.stderr)

    def test_required_disposable_variables_are_not_silently_defaulted(self):
        required = (
            "DB_ENGINE",
            "DB_NAME",
            "DB_USER",
            "DB_PASSWORD",
            "DB_HOST",
            "DB_PORT",
            "DB_SSLMODE",
            "DB_SSLROOTCERT",
            "SECRET_KEY",
        )
        for variable in required:
            with self.subTest(variable=variable):
                result = self._run_settings_probe(**{variable: ""})
                self.assertNotEqual(result.returncode, 0)

    def test_existing_sqlite_mode_still_rejects_missing_explicit_opt_in(self):
        result = self._run_settings_probe(FNAAD_ENV="sqlite", LOCAL_SQLITE="false")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("ImproperlyConfigured", result.stderr)

    def test_existing_sqlite_mode_still_accepts_explicit_opt_in(self):
        result = self._run_settings_probe(
            FNAAD_ENV="sqlite",
            LOCAL_SQLITE="true",
            DB_NAME="synthetic.sqlite3",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("django.db.backends.sqlite3", result.stdout)

    def test_existing_local_mode_still_requires_its_fixed_database(self):
        result = self._run_settings_probe(FNAAD_ENV="local", DB_NAME="fnaad_billing_export_test")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("ImproperlyConfigured", result.stderr)

    def test_existing_local_mode_still_accepts_its_fixed_database(self):
        result = self._run_settings_probe(
            FNAAD_ENV="local",
            DB_NAME="fnaad_local",
            DB_USER="fnaad_app",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("django.db.backends.postgresql fnaad_local", result.stdout)

    def test_existing_production_selector_still_requires_explicit_secret(self):
        result = self._run_settings_probe(
            FNAAD_ENV="production",
            DATABASE_URL="postgresql://synthetic.invalid/db",
            SECRET_KEY="",
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("ImproperlyConfigured", result.stderr)

    def test_existing_production_selector_still_accepts_database_url(self):
        result = self._run_settings_probe(
            FNAAD_ENV="production",
            DATABASE_URL="postgresql://synthetic-user:synthetic-password@synthetic.invalid/synthetic-db",
            SECRET_KEY="synthetic-production-secret-key",
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("synthetic-db", result.stdout)


if __name__ == "__main__":
    unittest.main()
