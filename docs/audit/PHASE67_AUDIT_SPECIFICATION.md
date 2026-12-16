# FNAAD Marketplace — Phase 67 Audit Specification (Step 1)

> **Scope:** Static source-derived audit specification produced in Phase 67B (Step 1). Reconciles the 113-entry migration manifest, defines the source-derived expected-index and constraint inventory (referring to [phase67_migration_manifest.json](phase67_migration_manifest.json) and [phase67_expected_index_inventory.json](phase67_expected_index_inventory.json)), documents the dynamic SQL assessment of [scripts/export_billing_inventory.py](../../scripts/export_billing_inventory.py), and specifies testable lock-security and Windows NTFS ACL acceptance criteria.
> **Non-Modification Guarantees:** No Django models, Django migrations, `fnaad-backend/config/settings.py`, `.env*`, frontend files, Phase 66 PowerShell scripts, or `scripts/export_billing_inventory.py` SQL/lock implementations were modified; no Phase 67 PowerShell script was created or executed; no database, test, or migration command was run.

---

## 1. Reconciled 113-Entry Migration Manifest

Machine-readable manifest: [phase67_migration_manifest.json](phase67_migration_manifest.json).

### Discrepancies Corrected from `fnaad_phase66M_readonly_audit.ps1`
Direct inspection of `fnaad-backend/*/migrations/*.py` and installed `venv` migration packages confirms **113 unique migrations across 12 apps**. The two `catalog` discrepancies in `GROUPS["catalog"]` of [fnaad_phase66M_readonly_audit.ps1](file:///C:/Users/FEDOUN%20ABDEL-AZIZ/AppData/Local/Temp/fnaad_phase66M_readonly_audit.ps1#L72) are corrected as follows:

| App | Incorrect Phase66M Manifest Entry | Actual Repository Migration File | Source Evidence |
|---|---|---|---|
| `catalog` | `0019_productmoderationevent` | `0019_message_edited_at` | `fnaad-backend/catalog/migrations/0019_message_edited_at.py` (`Message.edited_at`; `ProductModerationEvent` is `0029_productmoderationevent`) |
| `catalog` | `0020_message_reply_to_messagereaction` | `0020_conversation_typing_and_block` | `fnaad-backend/catalog/migrations/0020_conversation_typing_and_block.py` (`reply_to`/`MessageReaction` are in `0018_message_reply_to_messagereaction`) |

### Preserved Branches & Exclusions
- **`accounts` parallel `0007_*` entries & merge preserved:**
  - `0007_alter_user_email` (depends on `0006_alter_user_email`, followed by `0008_passwordresetcode`).
  - `0007_user_web_push_subscription` (depends on `0022_remove_artiststudiophoto_studio_media_exactly_one_file_and_more`).
  - Merged with `0023_user_is_paused` in `0024_merge_20261130_0854`, followed by `0025_artiststudiophoto_story_indexes` (**26 migrations** total in `accounts`).
- **Explicit exclusions preserved:**
  - `billing.0008_alter_subscription_monthly_price_xaf`: does not exist in `fnaad-backend/billing/migrations/` (`0001`–`0007`, **7 migrations**).
  - `authtoken.*`: `rest_framework.authtoken` is absent from `INSTALLED_APPS` (`fnaad-backend/config/settings.py:88-111`).
- **Counts across all 12 apps:** `admin` (3), `auth` (12), `contenttypes` (2), `sessions` (1), `token_blacklist` (12; upstream skips `0009`), `accounts` (26), `billing` (7), `catalog` (44), `orders` (2), `social` (2), `storefront` (1), `subscriptions` (1) = **113 unique entries**.

---

## 2. Source-Derived Expected-Index & Constraint Inventory

Machine-readable inventory: [phase67_expected_index_inventory.json](phase67_expected_index_inventory.json).

### Summary & Coverage
- **7 Custom FNAAD Apps (`accounts`, `billing`, `catalog`, `orders`, `social`, `storefront`, `subscriptions`):**
  - **39 tables** (36 declared concrete models + 3 auto-created M2M tables: `accounts_user_groups`, `accounts_user_user_permissions`, `catalog_message_deleted_by`). Deleted `social_review` (`social/migrations/0002_delete_review.py`) must **not** exist.
  - **141 expected indexes:** 39 primary keys, 25 unique constraints/indexes (5 via `OneToOneField`), 63 non-unique FK supporting indexes, 3 explicit `Meta.indexes`, 3 non-unique `db_index=True` field indexes, and 8 PostgreSQL `varchar_pattern_ops` (`*_like`) companion indexes.
- **5 Framework & Installed Third-Party Apps (`admin`, `auth`, `contenttypes`, `sessions`, `token_blacklist`):**
  - **8 tables** (`django_admin_log`, `auth_permission`, `auth_group`, `auth_group_permissions`, `django_content_type`, `django_session`, `token_blacklist_outstandingtoken`, `token_blacklist_blacklistedtoken`).
  - `auth_user`, `auth_user_groups`, and `auth_user_user_permissions` are **absent** because `AUTH_USER_MODEL = 'accounts.User'` (`fnaad-backend/config/settings.py:451`) swaps out `auth.User`.
  - **24 expected indexes:** 8 primary keys, 6 unique constraints/indexes (1 via `OneToOneField`: `token_blacklist_blacklistedtoken.token_id`), 6 non-unique FK supporting indexes, 1 `db_index=True` (`django_session.expire_date`), and 3 `varchar_pattern_ops` (`*_like`) companion indexes (`auth_group.name`, `django_session.session_key`, `token_blacklist_outstandingtoken.jti`).
- **Expression & Conditional Indexes:** **0** across all 12 apps (`indexprs IS NULL`, `indpred IS NULL`).
- **Total:** **47 app tables** (plus Django's internal `django_migrations` table with `django_migrations_pkey`) and **165 expected indexes**, plus **2 intentionally removed indexes** and **1 deleted table**.

### Classification & Failure-Severity Policy
| Classification | Scope | Missing Index Severity |
|---|---|---|
| `Integrity requirement` | Primary keys, `unique=True`, `OneToOneField`, `unique_together`, `UniqueConstraint`, implicit M2M `UNIQUE` | **Integrity failure (`STOP` / `FAIL`)** |
| `Foreign-key performance requirement` | Auto-generated single-column `ForeignKey` indexes (`unique=False`) | **Performance gap (never an integrity failure)** |
| `Explicit performance requirement` | `Meta.indexes`, `db_index=True`, and Django PG backend `varchar_pattern_ops` `*_like` companion indexes | **Performance gap (never an integrity failure)** |
| `Optional performance requirement` | Future/non-mandatory tuning indexes (currently 0 in source) | **Performance gap / advisory** |
| `Intentionally removed/redundant index` | `catalog_pro_image_f_4d659a_idx`, `catalog_pro_image_p_501aae_idx` (`catalog.0044`) | **Must NOT exist** |

### Key Source-Confirmed Rules (`fnaad-backend/venv/Lib/site-packages/django`)
1. **`OneToOneField` vs. Composite Unique FK Indexing:**
   - `ForeignKey.__init__` defaults `db_index=True` (`django/db/models/fields/related.py:1027`), while `OneToOneField.__init__` forces `unique=True` (`related.py:1278-1280`).
   - `BaseDatabaseSchemaEditor._field_should_be_indexed` returns `field.db_index and not field.unique` (`django/db/backends/base/schema.py:1694-1695`).
   - Therefore, all 6 `OneToOneField` columns (`accounts_artistprofile.user_id`, `billing_subscription.artist_id`, `catalog_spotlightfeature.product_id`, `orders_payment.order_id`, `storefront_storefrontsettings.artist_id`, `token_blacklist_blacklistedtoken.token_id`) have **only** a `UNIQUE` index and **no** second non-unique FK index. Conversely, `ForeignKey` columns inside composite `unique_together`, `UniqueConstraint`, or `Meta.indexes` still have `field.unique == False`, so Django still emits their single-column FK index.
2. **Known Index Migrations (`accounts.0025`, `catalog.0028`, `catalog.0044`):**
   - `accounts/migrations/0025_artiststudiophoto_story_indexes.py` adds `studio_photo_recent_idx` on `("-created_at", "-id")` and `studio_photo_artist_idx` on `("artist_id", "-created_at")` (without suppressing the existing `artist_id` FK index).
   - `catalog/migrations/0028_product_copy_confidence_product_copy_of_and_more.py` added `db_index=True` on `ProductImage.image_file_sha256` and `ProductImage.image_phash` **and** redundantly added explicit `Meta.indexes` `catalog_pro_image_f_4d659a_idx` and `catalog_pro_image_p_501aae_idx`.
   - `catalog/migrations/0044_remove_productimage_redundant_indexes.py` removed those two explicit `Meta.indexes` while retaining `db_index=True` (and thus retaining both plain btree indexes and both `varchar_pattern_ops` companion indexes).
3. **`varchar_pattern_ops` Companion Index Behavior (Source-Confirmed vs. Inferred):**
   - **Source-confirmed:** `DatabaseSchemaEditor._create_like_index_sql` (`django/db/backends/postgresql/schema.py:83-120`) creates a non-unique `varchar_pattern_ops` (`_like`) index whenever `db_type.startswith("varchar")` and `(field.db_index or field.unique)` (provided it is not an array type or non-deterministic `db_collation`). Because `Field.unique` returns `self._unique or self.primary_key` (`django/db/models/fields/__init__.py:924-926`), `sessions.Session.session_key` (`CharField(40, primary_key=True)`) also receives a `_like` index. `EmailField`, `CharField`, and `SlugField` all map to `varchar(...)` (`django/db/backends/postgresql/base.py:101,118`). `UUIDField` (`uuid`) and `DateTimeField` (`timestamptz`) do not trigger `_like`. `unique_together`, `UniqueConstraint`, and `Meta.indexes` do **not** call `_field_indexes_sql` and never create `_like` indexes.
   - **Inferred (pending live `pg_indexes` inspection):** Pre-`RenameField` constraint/index names on `billing_subscriptionpayment.provider_transaction_id` (renamed from `campay_reference` in `billing.0005`) and `token_blacklist_outstandingtoken.jti` (renamed from `jti_hex` in `token_blacklist.0006`) are inferred to retain pre-rename column substrings unless recreated fresh, and database collations are inferred deterministic because no field sets `db_collation`.
4. **Identifier Name Determinability:**
   - Explicit names (`studio_photo_recent_idx`, `studio_photo_artist_idx`, `catalog_voi_convers_ddcb4c_idx`, `unique_studio_story_like`, `unique_studio_story_viewer`, `unique_artist_follow`, `studio_media_exactly_one_file`), `<table>_pkey` PK names (all 47 table names <= 40 chars, within PostgreSQL's 63-byte `NAMEDATALEN - 1`), and `CreateModel` inline `<table>_<col>_key` names (all <= 50 chars) are determinable directly from source. Auto-generated `_uniq`, `_idx`, and `_like` MD5-suffixed names (`base/schema.py:1489-1519`, `1894-1904`) are matched structurally by `(table, ordered_columns, indisunique, opclass, indpred, indexprs)`.

---

## 3. Dynamic SQL Assessment (`scripts/export_billing_inventory.py`)

### Complete Trace of All `cur.execute(...)` Calls
| Location | SQL Expression | Interpolated / Parameterized Elements | Provenance Classification |
|---|---|---|---|
| `inspect_tables` (lines `133-142`) | Multi-line constant `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = %s AND table_name = ANY(%s) ORDER BY table_name, ordinal_position` | Bind parameters `(schema, list(TABLES.values()))` | Fixed source constant SQL + psycopg parameter binding |
| `rows` (lines `168-170`) | `f"SELECT {quoted} FROM {table_name(schema, table)}"` | `quoted`: `", ".join(f'"{column}"' for column in columns)`<br>`table_name`: `f'"{schema}"."{table}"'` after `.replace("_", "").isalnum()` check (lines `125-129`) | **`table` & `columns`:** Selected exclusively from fixed source allow-lists (`TABLES`, `sorted(REQUIRED_COLUMNS[...])`) across all 6 call sites (lines `364, 375, 385, 395, 408, 431`).<br>**`schema`:** Runtime CLI operator argument (`args.schema`, default `"public"`, line `458`), validated by `schema.replace("_", "").isalnum()` and double-quoted. |
| `main` (line `534`) | `"SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY"` | None | Fixed source constant transaction-control statement |
| `main` (lines `535-538`) | `"SELECT set_config('statement_timeout', %s, true)"` | Bind parameter `(f"{args.timeout_ms}ms",)` (`timeout_ms > 0` `int`, lines `459, 465`) | Fixed source constant SQL + psycopg parameter binding |
| `main` (line `539`) | `"SHOW transaction_read_only"` | None | Fixed source constant read-only verification statement |

### Assessment & Conclusion
1. **No SQL injection vulnerability demonstrated:** All 6 call sites of `rows()` pass fixed module-level constant values from `TABLES` and `REQUIRED_COLUMNS`. No database row data (`r[...]`, `row[...]`) or network input ever reaches SQL structure or identifiers. The only runtime-controlled identifier (`args.schema`, supplied by the CLI operator) is gated by `schema.replace("_", "").isalnum()`, which blocks quotes (`"`), semicolons (`;`), whitespace, SQL comments (`--`, `/*`), and schema-separators (`.`), and is double-quoted as `"{schema}"`. Furthermore, execution occurs inside a verified `REPEATABLE READ, READ ONLY` transaction on a read-only database role.
2. **Static-analysis / defense-in-depth limitation (why `Phase66M` flagged it):**
   - `rows()` uses an f-string (`ast.JoinedStr`) with manual `f'"{...}"'` quoting instead of `psycopg.sql.SQL`/`psycopg.sql.Identifier`, relies on callers to pass only `REQUIRED_COLUMNS` rather than enforcing `table in REQUIRED_COLUMNS` and `set(columns) <= REQUIRED_COLUMNS[table]` inside `rows()`, and accepts Unicode alphanumerics via `.isalnum()` on `args.schema`.
   - Separately, `fnaad_phase66M_readonly_audit.ps1:155` contained an AST-checker bug that rejected lines `534` (`SET TRANSACTION ... READ ONLY`) and `539` (`SHOW transaction_read_only`) because it only allowed literals starting with `SELECT`/`WITH`.
3. **Step 1 Action:** **No SQL behavior change is made to `scripts/export_billing_inventory.py` in Step 1** because no concrete vulnerability exists under the audited call graph. Any future migration to `psycopg.sql.Identifier` + strict ASCII regex `^[A-Za-z_][A-Za-z0-9_]*$` + in-function `REQUIRED_COLUMNS` guard is strictly a hardening improvement for a separately authorized implementation step.

---

## 4. Testable Lock-Security Acceptance Criteria (Specification Only)

*No lock redesign has been implemented in Step 1. These acceptance criteria define the required target security properties and test assertions for future lock hardening, explicitly separating kernel guarantees from best-effort mitigations.*

| ID | Area | Required Acceptance Criteria (Testable) | Guarantee vs. Best-Effort Mitigation |
|---|---|---|---|
| **LC-1** | **Exclusive lock creation** | Creating `.{dest}.publish.lock` must use OS atomic exclusive creation (`O_CREAT \| O_EXCL` on POSIX; `CreateFileW` with `CREATE_NEW` on Windows) so two concurrent runs cannot both acquire the lock; second run must fail closed on `FileExistsError` without modifying or deleting the lock. | **OS atomic guarantee** at the final path component (`EEXIST` / `ERROR_FILE_EXISTS`), assuming a trusted parent directory. |
| **LC-2** | **Symlink & reparse-point protection** | Reject symlinks, junctions, and NTFS mount/reparse points on every component of `final_dir.parent`, `final_dir`, `temp_dir`, and `lock_path`. POSIX must pass `os.O_NOFOLLOW`; Windows must pass `FILE_FLAG_OPEN_REPARSE_POINT` and check `GetFileInformationByHandleEx(FileAttributeTagInfo)` (`FILE_ATTRIBUTE_REPARSE_POINT` forbidden) + `GetFinalPathNameByHandleW`. | **Leaf guarantee** via `O_NOFOLLOW` / `FILE_FLAG_OPEN_REPARSE_POINT`. **Ancestor-component checks are best-effort** against an active writer with parent/ancestor rename permissions (hence restrictive parent ACLs are mandatory). |
| **LC-3** | **File-handle identity verification** | Lock and temp identities `(st_dev, st_ino)` / `(dwVolumeSerialNumber, nFileIndexHigh, nFileIndexLow)` must be captured from the **opened descriptor/handle** (`os.fstat(lock_fd)` / `GetFileInformationByHandle(handle)`), verifying `S_ISREG` (or non-directory on Windows) and positive IDs — never via post-open pathname `os.stat(lock_path)`. | **Proves handle/inode identity**, NOT that the directory entry `lock_path` stays linked to that handle unless parent modification/deletion is blocked (e.g., Windows `dwShareMode=0` + restrictive parent ACLs). |
| **LC-4** | **Ownership-token verification** | Write a CSPRNG token (`secrets.token_hex(32)`), flush, and `os.fsync` / `FlushFileBuffers` via the exclusive handle, retaining `(lock_handle, lock_identity, lock_token)` in memory. Lock remains open throughout export and publication. | **Guarantee against cooperating-publisher confusion** when paired with exclusive creation and `dwShareMode=0` (Windows) / `0o600` (POSIX). |
| **LC-5** | **Concurrent publisher contention** | Test: two processes targeting the same `final_dir` concurrently — exactly one acquires lock and publishes `final_dir`; the loser exits non-zero (`FileExistsError`), leaves `lock_path` untouched, creates no orphan `final_dir`, and never deletes the winner's lock. | **Guarantee** for cooperating exporters. |
| **LC-6** | **Pre-publication revalidation & no-replace publish** | Immediately before publishing `temp_dir -> final_dir`: re-verify non-reparse parent & `temp_dir` handle identity, re-verify `lock_handle` still resolves to the same lock identity/path & token, verify `not os.path.lexists(final_dir)`, and perform atomic **no-replace** directory rename (`MoveFileExW(src, dst, 0)` / `os.rename` on Windows; `renameat2(RENAME_NOREPLACE)` / `renameatx_np(RENAME_EXCL)` on POSIX, failing closed if unsupported). Never rely solely on `final_dir.exists()`. | **Windows `MoveFileExW(..., 0)` & Linux `RENAME_NOREPLACE` / macOS `RENAME_EXCL` guarantee atomic no-replace at the target name.** Parent-path resolution above the leaf remains dependent on exclusive parent ACLs. |
| **LC-7** | **Safe lock & error-path cleanup** | Setup failure after exclusive creation must never invoke blind `lock_path.unlink()`. Cleanup must either dispose directly via the verified open handle (`SetFileInformationByHandle(FileDispositionInfo)` on Windows while `lock_handle` is still open) or (on POSIX) re-verify `parent_fd`-pinned `(st_dev, st_ino) == lock_identity` and `lock_token` match before `os.unlink(..., dir_fd=parent_fd)`. If verification fails, refuse deletion and emit a warning/non-zero failure. | **Windows handle disposition prevents unlinking a swapped file.** On POSIX, `O_NOFOLLOW` + `dir_fd` + pre-unlink check narrows the race, though `unlinkat` remains path-by-name inside `dir_fd` and relies on `0o700` parent isolation. |
| **LC-8** | **Stale lock & temp-directory handling** | Hard termination (`SIGKILL` / Task Manager) leaves `.{dest}.publish.lock` and `.{dest}.tmp-*` on disk; subsequent runs must fail closed and require explicit operator inspection/removal (never auto-break stale locks). `cleanup_temp_directory()` must verify non-reparse and exact `temp_identity` before `rmtree`, skipping cleanup and warning if identity changed. | **Fail-closed guarantee** preventing overwrite of partial state or cross-directory `rmtree`. |
| **LC-9** | **Windows NTFS ACL limitations & requirements** | **Mandatory statement:** `os.chmod()` on Windows only toggles the legacy DOS read-only bit, and `os.access(..., os.W_OK)` does not evaluate NTFS ACLs; **neither proves or enforces NTFS ACL security.** Production/operator acceptance requires `final_dir.parent` on an `NTFS` (`FILE_PERSISTENT_ACLS`) volume, `SE_DACL_PROTECTED` set (inheritance disabled), owner = current operator SID (or `Administrators`/`SYSTEM`), and `ACCESS_ALLOWED_ACE` entries restricted strictly to operator SID + `SYSTEM` + `Administrators` (zero permissions for `Users`, `Authenticated Users`, `Everyone`, or untrusted principals). Inspection errors or ambiguous/NULL DACLs must fail closed. | **External host precondition / Win32 `GetSecurityInfo` verification required.** Without exclusive parent NTFS ACLs, all user-space path checks remain vulnerable to local same-host races. |
| **LC-10** | **POSIX permission behavior** | On POSIX, lock files and CSVs must be created atomically with mode `0o600` at `os.open()` time (eliminating any post-open `os.chmod()` umask window), and `temp_dir` / `final_dir` created with `0o700` inside a `0o700` operator-owned `final_dir.parent`. Any failure to verify or enforce `0o700`/`0o600` fails closed. | **Atomic creation-mode guarantee** on POSIX filesystems honoring `umask`-masked `mode` (subject to kernel `umask`, or `os.chmod` tightening if `umask` masks group/other bits — note `0o600` never loses owner bits under standard `0o022`/`0o077` umasks). |
