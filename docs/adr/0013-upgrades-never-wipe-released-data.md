### Upgrades never wipe released data

Status: accepted. Reverses the development-phase wipe policy from issue #75.

During development (issue #75), a database with an older schema was deleted and recreated empty on the next launch. That was fine while only developers ran the app. Since PR #201, every code merge publishes a public Windows installer, and v1.0.0 (schema v7) is out. From here on, installing a newer Vajra must keep the shop's data.

- **Schema v7 and newer (v1.0.0 onward) is never wiped.** An older released database is upgraded step by step through `MIGRATIONS` in `src/main/schema-migrations.ts`. If a step is missing, the app refuses to open and leaves the file untouched. A database from a newer app also fails loudly, as before.
- **Older than v7, or unversioned with tables, is still wiped.** Only pre-release alpha builds wrote those. None ran in a shop, and they never promised to keep data, so migrations for them would be code that never runs.
- **A schema bump ships with its migration, in the same change.** A unit test checks that every version from v7 up to `SCHEMA_VERSION` has a step, so a bump without one fails CI before it reaches a release. The same test pins the v7 floor, because moving it up would quietly bring the wipe back for real shops.

This fits ADR-0001 and does not contradict it. Zero retention keeps the data at stake small: the Product Master, Customer Master, Settings, the current Opening Stock and the open Business Day. But none of it can be rebuilt. The Opening Stock came from a day that is already purged, and the masters would have to be retyped. A small amount of data is still worth keeping.

#### Consequences

- Changing `SCHEMA` means bumping `SCHEMA_VERSION` and adding `MIGRATIONS[old]` that turns an old database into what a fresh one at the new version looks like.
- The test proves a step exists, not that it is correct. Each migration's PR should show it working on a database from the previous release.
- Never raise `OLDEST_RELEASED_SCHEMA`.
