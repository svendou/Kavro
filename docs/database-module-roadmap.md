# Database Module Completion Plan

> Historical archive (v0.7.5 audit baseline). Current releases track changes in `RELEASE_NOTES.md`.

This document is the acceptance contract for the database module work following the v0.7.5 audit.

## Delivery rules

- Work is performed on the release branch in `/opt/Kavro`.
- A release is allowed only after `npm run build`, frontend tests, Rust tests, and the two-axis code review pass.
- Fix releases use the patch version. A feature release is reserved for the completed session architecture and query work.
- Plaintext credentials must never be written to logs or GitHub sync payloads; optional SSH password migration requires explicit user consent and AES-256-GCM encryption.

## Phase 1: correctness gate

The selector search must search every category and show a stable empty state. The picker must be a real flex column with one scrolling content region and no legacy selector CSS. Saved profiles receive stable IDs and support connect, edit, duplicate, delete, and context actions. Editing host or port preserves password and TLS. SQL Server empty tables return an empty result. Proxy host validation accepts IPv4, DNS, and bracketed IPv6 consistently.

Acceptance: focused UI tests cover search, profile actions, and form preservation. Rust tests cover empty SQL Server output and host validation.

## Phase 2: connection and query core

Introduce a Rust session registry keyed by profile ID. Sessions reuse authenticated connections where the driver permits it, expire after an idle timeout, and are explicitly closed on disconnect. SSH and HTTP forwarding accept connections in a loop, support proxy authorization, and expose TLS requirements to the UI. Read-only SQL validation becomes lexical rather than prefix-based. It accepts comments, one CTE, SHOW, DESCRIBE, and EXPLAIN, while rejecting multiple statements and embedded NUL bytes. Pagination uses an explicit page size and avoids wrapping queries that produce duplicate column names.

Acceptance: integration-style Rust tests cover session reuse, tunnel reconnect, SQL lexical cases, and pagination parameters.

## Phase 3: engine coverage

MongoDB uses the configured authentication database and does not force direct connections. PostgreSQL exposes schema selection. Oracle sorts before limiting and supports accessible schemas. Redis scans until the cursor closes, preserves binary keys as encoded values, pairs hash fields and values, returns sorted-set scores, and marks truncated values. ClickHouse identifiers are quoted safely. SQL Server empty and non-empty JSON results are both supported. Binary SQL values are represented as typed previews rather than lossy UTF-8.

Acceptance: deterministic unit tests cover each engine-specific conversion and boundary condition.

## Phase 4: workbench experience

Results support copy, formatted JSON/long-text inspection, column sizing, and CSV/JSON export. The SQL editor uses CodeMirror SQL language support, query history, and a visible execute shortcut. All supported engines expose columns and basic indexes where the backend can provide them. Preview-only empty states describe the actual action. Multiple connections can be kept in tabs. Password storage is opt-in and uses the existing system keyring integration.

Acceptance: keyboard and narrow-window UI checks, export tests, and an accessibility pass.

## Explicit non-goals until the session core is stable

- Arbitrary write queries against remote databases.
- Silent credential migration or plaintext password persistence.
- A broad abstraction that claims support for an engine without a tested driver path.

