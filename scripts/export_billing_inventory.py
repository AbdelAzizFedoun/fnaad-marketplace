#!/usr/bin/env python3
"""Read-only, anonymized Billing inventory export.

This utility intentionally does not use Django settings or DATABASE_URL for its connection.
It accepts an explicit DSN, verifies a read-only PostgreSQL transaction, and
writes only allow-listed, anonymized fields to CSV files.

The output parent must be pre-secured and operator-controlled. Windows ACLs are
not changed by this utility; POSIX permission tightening is best effort where
supported. Schema validation checks required columns, not exact schema equality.
Cooperating publishers are serialized by an exclusive destination lock; the
output parent must remain exclusively controlled because forced termination or
non-cooperating writers can still leave an incomplete temporary directory.
Supply the same high-entropy salt through a protected secret mechanism for
repeatable exports; generate it with an operating-system CSPRNG and never echo,
log, or write it to export output.
Filesystem identity checks are best-effort safeguards and do not eliminate
every time-of-check/time-of-use race.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import hmac
import ipaddress
import os
import getpass
import secrets
import re
import shutil
import stat
import sys
import tempfile
from pathlib import Path
from typing import Any, Iterable

try:
    import psycopg
    from psycopg.conninfo import conninfo_to_dict
except ImportError as exc:  # pragma: no cover - depends on operator environment
    raise SystemExit("psycopg is required; install the existing backend requirements in an isolated environment.") from exc


TABLES = {
    "legacy_plans": "subscriptions_subscriptionplan",
    "legacy_subscriptions": "subscriptions_subscription",
    "legacy_product_payments": "subscriptions_productsubscriptionpayment",
    "billing_subscriptions": "billing_subscription",
    "billing_payments": "billing_subscriptionpayment",
}

REQUIRED_COLUMNS = {
    "subscriptions_subscriptionplan": {
        "id", "plan_type", "price", "billing_cycle_days", "price_per_product",
        "product_visibility_days", "is_active", "created_at", "updated_at",
    },
    "subscriptions_subscription": {
        "id", "artist_id", "plan_id", "status", "starts_at", "ends_at",
        "amount_paid", "transaction_reference", "auto_renew", "created_at", "updated_at",
    },
    "subscriptions_productsubscriptionpayment": {
        "id", "artist_id", "product_id", "plan_id", "status", "amount",
        "visibility_ends_at", "transaction_reference", "paid_at", "created_at", "updated_at",
    },
    "billing_subscription": {
        "id", "artist_id", "status", "trial_start_date", "trial_end_date",
        "current_period_end", "monthly_price_xaf", "last_payment_id", "registration_fee_paid",
    },
    "billing_subscriptionpayment": {
        "id", "subscription_id", "provider", "external_reference",
        "provider_transaction_id", "amount_xaf", "duration_months", "is_registration_fee",
        "status", "created_at", "updated_at",
    },
}

EXPORT_COLUMNS = {
    "legacy_plans": [
        "plan_key", "plan_type", "price", "billing_cycle_days", "price_per_product",
        "product_visibility_days", "is_active", "created_at", "updated_at",
    ],
    "legacy_subscriptions": [
        "subscription_key", "artist_key", "plan_key", "status", "starts_at", "ends_at",
        "amount_paid", "transaction_reference_key", "has_transaction_reference",
        "auto_renew", "created_at", "updated_at",
    ],
    "legacy_product_payments": [
        "payment_key", "artist_key", "product_key", "plan_key", "status", "amount",
        "visibility_ends_at", "transaction_reference_key", "has_transaction_reference",
        "paid_at", "created_at", "updated_at",
    ],
    "billing_subscriptions": [
        "subscription_key", "artist_key", "status", "trial_start_date", "trial_end_date",
        "current_period_end", "monthly_price_xaf", "last_payment_provider_key",
        "last_payment_external_key", "has_last_payment", "last_payment_semantics",
        "registration_fee_paid",
    ],
    "billing_payments": [
        "payment_key", "subscription_key", "provider", "external_reference_key",
        "provider_transaction_key", "has_external_reference", "has_provider_transaction",
        "amount_xaf", "duration_months", "is_registration_fee", "status", "created_at", "updated_at",
    ],
}


def anon(salt: bytes, namespace: str, value: Any) -> str | None:
    if value is None or value == "":
        return None
    message = f"{namespace}:{value}".encode("utf-8")
    return hmac.new(salt, message, hashlib.sha256).hexdigest()


def normalize_reference(value: Any) -> str | None:
    if value is None:
        return None
    normalized = str(value).strip()
    return normalized or None


def has_value(value: Any) -> bool:
    return normalize_reference(value) is not None


def table_name(schema: str, table: str) -> str:
    # Both values are validated before interpolation; values never come from row data.
    if not schema.replace("_", "").isalnum() or not table.replace("_", "").isalnum():
        raise ValueError("Unsafe schema or table identifier")
    return f'"{schema}"."{table}"'


def inspect_tables(cur: Any, schema: str) -> dict[str, set[str]]:
    cur.execute(
        """
        SELECT table_name, column_name
        FROM information_schema.columns
        WHERE table_schema = %s
          AND table_name = ANY(%s)
        ORDER BY table_name, ordinal_position
        """,
        (schema, list(TABLES.values())),
    )
    found: dict[str, set[str]] = {}
    for name, column in iter_rows(cur):
        found.setdefault(name, set()).add(column)

    for table in (TABLES[k] for k in ("legacy_plans", "legacy_subscriptions", "legacy_product_payments", "billing_subscriptions")):
        missing = REQUIRED_COLUMNS[table] - found.get(table, set())
        if missing:
            raise RuntimeError(f"Required table/columns missing for {table}: {sorted(missing)}")

    optional = TABLES["billing_payments"]
    if optional in found:
        missing = REQUIRED_COLUMNS[optional] - found[optional]
        if missing:
            raise RuntimeError(f"Optional table exists but has unexpected schema for {optional}: {sorted(missing)}")
    return found


def iter_rows(cur: Any, batch_size: int = 1000) -> Iterable[tuple[Any, ...]]:
    while True:
        batch = cur.fetchmany(batch_size)
        if not batch:
            return
        yield from batch


def rows(cur: Any, schema: str, table: str, columns: list[str]) -> Iterable[dict[str, Any]]:
    quoted = ", ".join(f'"{column}"' for column in columns)
    cur.execute(f"SELECT {quoted} FROM {table_name(schema, table)}")
    names = [description[0] for description in cur.description]
    for row in iter_rows(cur):
        yield dict(zip(names, row))


def _host_list(value: Any) -> list[str]:
    if value is None:
        return []
    entries = [entry.strip().lower() for entry in str(value).split(",")]
    return [entry[1:-1] if entry.startswith("[") and entry.endswith("]") else entry for entry in entries]


def _is_numeric_loopback(value: str) -> bool:
    try:
        return ipaddress.ip_address(value).is_loopback
    except ValueError:
        return False


def validate_tls(dsn: str) -> None:
    info = conninfo_to_dict(dsn)
    raw_host = info.get("host")
    hosts = _host_list(raw_host) or [""]
    hostaddrs = _host_list(info.get("hostaddr"))
    sslmode = (info.get("sslmode") or "prefer").strip().lower()
    if sslmode != "verify-full":
        raise SystemExit("PostgreSQL DSNs must specify sslmode=verify-full.")

    if hostaddrs and len(hostaddrs) != len(hosts):
        raise SystemExit("DSNs with hostaddr must provide one address for each host; ambiguous target lists are rejected.")

    if raw_host is not None and any(not host for host in hosts):
        raise SystemExit("DSNs must not contain empty host entries.")
    destinations = hosts + hostaddrs
    if any(not destination for destination in hostaddrs):
        raise SystemExit("DSNs must not contain empty hostaddr entries.")
    omitted_host_uses_local_socket = raw_host is None and not hostaddrs
    remote_destination = any(
        not (_is_numeric_loopback(destination) or (destination == "" and omitted_host_uses_local_socket))
        for destination in destinations
    )

    if remote_destination:
        sslrootcert = (info.get("sslrootcert") or "").strip()
        if not sslrootcert:
            raise SystemExit("Remote PostgreSQL DSNs must specify sslrootcert for certificate verification.")
        certificate_path = Path(sslrootcert).expanduser()
        if not certificate_path.is_file():
            raise SystemExit("The configured sslrootcert must be an existing certificate file.")
        try:
            with certificate_path.open("rb") as certificate_file:
                certificate_file.read(1)
        except OSError:
            raise SystemExit("The configured sslrootcert must be readable by the operator.") from None


def has_reparse_point(path: Path) -> bool:
    if not os.path.lexists(path):
        return False
    try:
        if path.is_symlink():
            return True
        if os.name == "nt":
            attributes = os.stat(path, follow_symlinks=False).st_file_attributes
            return bool(attributes & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400))
    except OSError:
        raise SystemExit("Could not safely inspect an output path component.") from None
    return False


def reject_reparse_points(path: Path) -> None:
    current = path
    while current != current.parent:
        if has_reparse_point(current):
            raise SystemExit("The output path cannot contain symbolic links, junctions, or reparse points.")
        current = current.parent


def path_identity(path: Path, directory: bool | None = None) -> tuple[int, int]:
    """Return a usable filesystem identity or fail closed."""
    try:
        metadata = os.stat(path, follow_symlinks=False)
    except OSError:
        raise SystemExit("Could not safely inspect an output path identity.") from None
    if directory is True and not stat.S_ISDIR(metadata.st_mode):
        raise SystemExit("The temporary output path is no longer a directory.")
    if directory is False and stat.S_ISDIR(metadata.st_mode):
        raise SystemExit("The publication lock path is unexpectedly a directory.")
    device = getattr(metadata, "st_dev", None)
    inode = getattr(metadata, "st_ino", None)
    if type(device) is not int or type(inode) is not int or device <= 0 or inode <= 0:
        raise SystemExit("The filesystem does not provide a usable path identity.")
    return device, inode


def assert_directory_identity(path: Path, expected: tuple[int, int]) -> None:
    reject_reparse_points(path)
    if path_identity(path, directory=True) != expected:
        raise SystemExit("The temporary output directory changed unexpectedly.")


def cleanup_temp_directory(path: Path | None, expected: tuple[int, int] | None) -> bool:
    if path is None or expected is None:
        return True
    try:
        if not os.path.lexists(path):
            return True
        if has_reparse_point(path):
            return False
        if path_identity(path, directory=True) != expected:
            return False
        shutil.rmtree(path)
        return True
    except (OSError, SystemExit):
        return False


def release_publish_lock(path: Path, expected: tuple[int, int], token: str) -> bool:
    try:
        if has_reparse_point(path) or path_identity(path, directory=False) != expected:
            return False
        if path.read_text(encoding="ascii") != token:
            return False
        path.unlink()
        return True
    except (OSError, SystemExit, UnicodeError):
        return False


def restrict_permissions(path: Path, directory: bool) -> None:
    """Apply POSIX permissions where supported; Windows ACLs must be pre-secured by the operator."""
    try:
        os.chmod(path, 0o700 if directory else 0o600)
    except OSError:
        if os.name != "nt":
            raise SystemExit("Could not apply restrictive output permissions.") from None


def validate_salt(salt_text: str) -> bytes:
    salt = salt_text.encode("utf-8")
    if len(salt) < 32:
        raise SystemExit("The HMAC salt must contain at least 32 bytes and is never written to output.")
    if not salt_text.strip() or salt_text != salt_text.strip():
        raise SystemExit("The HMAC salt must not be blank or padded with whitespace.")
    if len(set(salt)) == 1 or re.fullmatch(r"(?:password|pass|secret|test|change[-_ ]?me|local[-_ ]?validation)+", salt_text.lower()):
        raise SystemExit("The HMAC salt is an obvious placeholder; use high-entropy random material.")
    return salt


def connect_with_hidden_password(dsn: str) -> Any:
    info = conninfo_to_dict(dsn)
    if info.get("password"):
        raise SystemExit("The DSN must not contain a password; use the hidden database password prompt or libpq credentials.")
    password = getpass.getpass(
        "Database password (hidden; leave blank to use configured libpq credentials): "
    )
    connect_options = {key: value for key, value in info.items() if value is not None}
    if password:
        connect_options["password"] = password
    try:
        return psycopg.connect(**connect_options)
    except psycopg.Error:
        raise SystemExit("Database connection failed; no connection details were displayed.") from None


def write_csv(
    path: Path,
    columns: list[str],
    data: Iterable[dict[str, Any]],
    output_identity: tuple[int, int],
) -> int:
    count = 0
    assert_directory_identity(path.parent, output_identity)
    with path.open("x", encoding="utf-8", newline="") as handle:
        restrict_permissions(path, directory=False)
        writer = csv.DictWriter(handle, fieldnames=columns, extrasaction="raise")
        writer.writeheader()
        for item in data:
            writer.writerow({column: item.get(column) for column in columns})
            count += 1
    return count


def export(
    cur: Any,
    schema: str,
    output_dir: Path,
    output_identity: tuple[int, int],
    salt: bytes,
    available: dict[str, set[str]],
) -> dict[str, int | None]:
    counts: dict[str, int | None] = {}
    legacy_plans: dict[Any, str] = {}
    for row in rows(cur, schema, TABLES["legacy_plans"], sorted(REQUIRED_COLUMNS[TABLES["legacy_plans"]])):
        legacy_plans[row["id"]] = anon(salt, "legacy_plan", row["id"])
    # Re-query the plans after building the small plan-key map. The actual row
    # export remains streamed, even if a malformed database contains many plans.
    counts["subscriptions_subscriptionplan"] = write_csv(output_dir / "legacy_subscription_plans.csv", EXPORT_COLUMNS["legacy_plans"], (
        {
            "plan_key": legacy_plans[row["id"]], "plan_type": row["plan_type"], "price": row["price"],
            "billing_cycle_days": row["billing_cycle_days"], "price_per_product": row["price_per_product"],
            "product_visibility_days": row["product_visibility_days"], "is_active": row["is_active"],
            "created_at": row["created_at"], "updated_at": row["updated_at"],
        }
        for row in rows(cur, schema, TABLES["legacy_plans"], sorted(REQUIRED_COLUMNS[TABLES["legacy_plans"]]))
    ), output_identity)

    counts["subscriptions_subscription"] = write_csv(output_dir / "legacy_subscriptions.csv", EXPORT_COLUMNS["legacy_subscriptions"], (
        {"subscription_key": anon(salt, "legacy_subscription", r["id"]), "artist_key": anon(salt, "artist", r["artist_id"]),
         "plan_key": legacy_plans.get(r["plan_id"], anon(salt, "legacy_plan", r["plan_id"])), "status": r["status"],
         "starts_at": r["starts_at"], "ends_at": r["ends_at"], "amount_paid": r["amount_paid"],
         "transaction_reference_key": anon(salt, "legacy_subscription_reference", normalize_reference(r["transaction_reference"])),
         "has_transaction_reference": has_value(r["transaction_reference"]), "auto_renew": r["auto_renew"],
         "created_at": r["created_at"], "updated_at": r["updated_at"]}
        for r in rows(cur, schema, TABLES["legacy_subscriptions"], sorted(REQUIRED_COLUMNS[TABLES["legacy_subscriptions"]]))
    ), output_identity)

    counts["subscriptions_productsubscriptionpayment"] = write_csv(output_dir / "legacy_product_payments.csv", EXPORT_COLUMNS["legacy_product_payments"], (
        {"payment_key": anon(salt, "legacy_product_payment", r["id"]), "artist_key": anon(salt, "artist", r["artist_id"]),
         "product_key": anon(salt, "product", r["product_id"]), "plan_key": legacy_plans.get(r["plan_id"], anon(salt, "legacy_plan", r["plan_id"])),
         "status": r["status"], "amount": r["amount"], "visibility_ends_at": r["visibility_ends_at"],
         "transaction_reference_key": anon(salt, "legacy_product_payment_reference", normalize_reference(r["transaction_reference"])),
         "has_transaction_reference": has_value(r["transaction_reference"]), "paid_at": r["paid_at"],
         "created_at": r["created_at"], "updated_at": r["updated_at"]}
        for r in rows(cur, schema, TABLES["legacy_product_payments"], sorted(REQUIRED_COLUMNS[TABLES["legacy_product_payments"]]))
    ), output_identity)

    counts["billing_subscription"] = write_csv(output_dir / "billing_subscriptions.csv", EXPORT_COLUMNS["billing_subscriptions"], (
        {"subscription_key": anon(salt, "billing_subscription", r["id"]), "artist_key": anon(salt, "artist", r["artist_id"]),
         "status": r["status"], "trial_start_date": r["trial_start_date"], "trial_end_date": r["trial_end_date"],
         "current_period_end": r["current_period_end"], "monthly_price_xaf": r["monthly_price_xaf"],
         # billing.views.apply_payment_status stores provider_transaction_id or
         # external_reference here; the database does not record which one.
         "last_payment_provider_key": anon(salt, "provider_transaction", normalize_reference(r["last_payment_id"])),
         "last_payment_external_key": anon(salt, "billing_external_reference", normalize_reference(r["last_payment_id"])),
         "has_last_payment": has_value(r["last_payment_id"]),
         "last_payment_semantics": "provider_transaction_id_or_external_reference" if has_value(r["last_payment_id"]) else None,
         "registration_fee_paid": r["registration_fee_paid"]} for r in rows(cur, schema, TABLES["billing_subscriptions"], sorted(REQUIRED_COLUMNS[TABLES["billing_subscriptions"]]))
    ), output_identity)

    optional = TABLES["billing_payments"]
    if optional not in available:
        counts[optional] = None
        optional_path = output_dir / "billing_payments.csv"
        assert_directory_identity(output_dir, output_identity)
        with optional_path.open("x", encoding="utf-8", newline="") as handle:
            restrict_permissions(optional_path, directory=False)
            writer = csv.writer(handle)
            writer.writerow(["table_present", "row_count", "export_status"])
            writer.writerow([False, "", "complete"])
    else:
        counts[optional] = write_csv(output_dir / "billing_payments.csv", EXPORT_COLUMNS["billing_payments"], (
            {"payment_key": anon(salt, "billing_payment", r["id"]),
             "subscription_key": anon(salt, "billing_subscription", r["subscription_id"]), "provider": r["provider"],
             "external_reference_key": anon(salt, "billing_external_reference", normalize_reference(r["external_reference"])),
             "provider_transaction_key": anon(salt, "provider_transaction", normalize_reference(r["provider_transaction_id"])),
             "has_external_reference": has_value(r["external_reference"]),
             "has_provider_transaction": has_value(r["provider_transaction_id"]), "amount_xaf": r["amount_xaf"],
             "duration_months": r["duration_months"], "is_registration_fee": r["is_registration_fee"],
             "status": r["status"], "created_at": r["created_at"], "updated_at": r["updated_at"]}
            for r in rows(cur, schema, optional, sorted(REQUIRED_COLUMNS[optional]))
        ), output_identity)

    metadata = output_dir / "metadata.csv"
    assert_directory_identity(output_dir, output_identity)
    with metadata.open("x", encoding="utf-8", newline="") as handle:
        restrict_permissions(metadata, directory=False)
        writer = csv.writer(handle)
        writer.writerow(["table_name", "row_count", "table_present", "export_status"])
        writer.writerow(["__export__", "", "true", "complete"])
        for table, count in counts.items():
            writer.writerow([table, "" if count is None else count, count is not None, "complete"])
    return counts


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=__doc__
        + " Output parents must be operator-controlled; Windows ACLs are not changed by this utility."
    )
    parser.add_argument("--dsn-env", default="BILLING_EXPORT_DSN", help="Environment variable containing the explicit read-only DSN.")
    parser.add_argument(
        "--output-dir",
        required=True,
        type=Path,
        help="New output directory under a pre-secured, operator-controlled parent.",
    )
    parser.add_argument("--schema", default="public")
    parser.add_argument("--timeout-ms", type=int, default=60000)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.timeout_ms <= 0:
        raise SystemExit("--timeout-ms must be positive")
    salt_text = os.environ.get("BILLING_EXPORT_SALT")
    if not salt_text:
        salt_text = getpass.getpass(
            "HMAC salt (hidden; use at least 32 random bytes, not an ordinary password): "
        )
    salt = validate_salt(salt_text)
    if args.dsn_env == "DATABASE_URL":
        raise SystemExit("Refusing to read DATABASE_URL; use a separately provisioned read-only DSN.")
    dsn = os.environ.get(args.dsn_env)
    if not dsn:
        raise SystemExit(f"Set {args.dsn_env}; DATABASE_URL is never used.")
    if os.environ.get("DATABASE_URL") and dsn == os.environ["DATABASE_URL"]:
        raise SystemExit("Refusing to use the configured DATABASE_URL as the export DSN.")
    validate_tls(dsn)
    final_dir = Path(os.path.abspath(os.path.expanduser(str(args.output_dir))))
    repo_root = Path(__file__).resolve().parents[1]
    reject_reparse_points(final_dir.parent)
    if final_dir == repo_root or repo_root in final_dir.parents:
        raise SystemExit("Refusing to write an export inside the repository; choose an external directory.")
    if final_dir.exists():
        raise SystemExit(f"Refusing to overwrite existing export directory: {final_dir}")
    if not final_dir.parent.exists():
        raise SystemExit(f"Export parent directory does not exist: {final_dir.parent}")
    if not os.access(final_dir.parent, os.W_OK):
        raise SystemExit("The export parent directory is not writable by the operator.")

    reject_reparse_points(final_dir)
    lock_path = final_dir.parent / f".{final_dir.name}.publish.lock"
    reject_reparse_points(lock_path)
    lock_handle = None
    try:
        lock_handle = lock_path.open("x", encoding="ascii")
        lock_token = secrets.token_hex(32)
        lock_handle.write(lock_token)
        lock_handle.flush()
        lock_identity = path_identity(lock_path, directory=False)
        restrict_permissions(lock_path, directory=False)
    except FileExistsError:
        raise SystemExit("Another export is publishing to this destination; choose a different directory or remove a verified stale lock.") from None
    except OSError:
        if lock_handle is not None:
            lock_handle.close()
            try:
                lock_path.unlink()
            except OSError:
                pass
        raise SystemExit("Could not create the exclusive publication lock safely.") from None
    except BaseException:
        if lock_handle is not None:
            lock_handle.close()
            try:
                lock_path.unlink()
            except OSError:
                pass
        raise
    temp_dir: Path | None = None
    temp_identity: tuple[int, int] | None = None
    try:
        temp_dir = Path(tempfile.mkdtemp(prefix=f".{final_dir.name}.tmp-", dir=final_dir.parent))
        reject_reparse_points(temp_dir)
        temp_identity = path_identity(temp_dir, directory=True)
        restrict_permissions(temp_dir, directory=True)
        with connect_with_hidden_password(dsn) as conn:
            if not conn.info.ssl_in_use:
                raise RuntimeError("PostgreSQL connection is not using SSL; aborting")
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                    cur.execute(
                        "SELECT set_config('statement_timeout', %s, true)",
                        (f"{args.timeout_ms}ms",),
                    )
                    cur.execute("SHOW transaction_read_only")
                    if cur.fetchone()[0].lower() != "on":
                        raise RuntimeError("Database did not confirm a read-only transaction; aborting")
                    available = inspect_tables(cur, args.schema)
                    counts = export(cur, args.schema, temp_dir, temp_identity, salt, available)
        reject_reparse_points(final_dir.parent)
        reject_reparse_points(final_dir)
        assert_directory_identity(temp_dir, temp_identity)
        if final_dir.exists():
            raise SystemExit(f"Refusing to overwrite existing export directory: {final_dir}")
        os.rename(temp_dir, final_dir)
        restrict_permissions(final_dir, directory=True)
    except psycopg.Error:
        if not cleanup_temp_directory(temp_dir, temp_identity):
            sys.stderr.write("Warning: temporary export cleanup was skipped because the directory identity changed.\n")
        raise SystemExit("Database operation failed; no connection details were displayed.") from None
    except BaseException:
        if not cleanup_temp_directory(temp_dir, temp_identity):
            sys.stderr.write("Warning: temporary export cleanup was skipped because the directory identity changed.\n")
        raise
    finally:
        lock_handle.close()
        if not release_publish_lock(lock_path, lock_identity, lock_token):
            sys.stderr.write("Warning: publication lock was not removed because ownership could not be verified.\n")
    for table, count in counts.items():
        print(f"{table}: {'missing' if count is None else count}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
