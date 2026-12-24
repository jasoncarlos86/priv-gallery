# Consolidated release — Batches 10 through 15

## Installation

Base: GitHub main at 4ce4b0680451c149841a6ed50d60ce62976f3464 (Batch 09).
Merge complete changed/new files into the existing repository. Do not delete
other files or folders. Back up Neon data and ImageKit first. Commit directly
to main and let the existing production deployment run. No npm dependencies
or environment variables required for the normal feature set. The Batch 09
graphite/jade theme and local Inter fonts are retained.

Suggested commit: feat: add smart discovery, moderation and media indexing

## Batch 10 — Search, tagging and smart collections

- My uploads and Discover/For you/Following search media names, captions and tags;
  community results also match creator and board text. Literal wildcard escaping.
- Filter by media type and exact tag. Click a tag to navigate to filtered discovery
  or the personal upload library. Save up to 20 private smart collections per member
  (query, tag, mode, type). They are dynamic filters, not duplicated media.
- Manage media lets the owner edit a caption and up to 20 tags. NFKC normalization,
  length limits and deduplication. Captions/tags belong to the asset and inherit
  its publication access. Suggestions use filename, type and orientation, not a
  generative AI service or content recognition. Never auto-publish tags.
- For you uses tags from up to 200 of the member's own recent uploads as a bounded
  additional affinity signal; existing visibility and ranking checks remain.

## Batch 11 — Activity and moderation

- Board workspace Activity page and periodically refreshed unread indicator.
  Derived from current registered-member likes/comments on owned community boards
  and current shared invitations; 90-day / 60-event window. Mark all read uses
  the database clock. No emails, push notifications or external queues. Admin
  environment-account likes/comments are not included in this derived feed.
- Comments can be reported; one pending report per comment, first reason retained.
  Admin → Boards → Comment reports dismisses or soft-removes the comment, with
  existing audit log. Board reporting remains intact. Author cannot report own
  comment; author, board owner and admin removal permissions remain.
- Hidden/deleted/unpublished boards and inactive database member reactions do not
  appear in the activity feed. Invitations revalidate board owner access.

## Batch 12 — Duplicate review

- Personal image fingerprints and exact byte verification (each original
  limited to 32 MiB); prior visual fingerprints continue to work.
- Video thumbnails in boards, with an overlay play indicator. Video thumbnail
  similarity compares up to 300 indexed personal videos; server validates
  provider identity before fetching a small signed thumbnail. Six assets per
  manual scan; compare six highest-scoring pairs. Review only.
- Compare 3 frames samples at 10%, 50% and 90% of duration in the member's
  browser, with fresh authorized URLs, CORS and supported codecs required.
  Checks frame hash distance, colour, duration and aspect ratio. Thirty-second
  timeout, no audio playback or additional video upload. This is an advisory
  comparison of candidates, not exhaustive video matching or proof of identity.
- Same-size video exact verification remains. No automatic delete or deduplication.

## Batch 13 — Storage migration preparation

- Existing folder manifests now include proposed deterministic root paths
  (ID encoded as hexadecimal, safe even when names differ only by case), logical
  folders, original rollback paths and stable IDs. Export remains read-only.
- Admin → Storage maintenance → Verify first 10 sources: load exported manifest,
  recheck provider identity and original path, recompute proposed target, report
  stale/mismatched records. Rate-limited and bounded; no provider writes.
- This is a preflight, NOT a physical move engine. Existing legacy gallery,
  folder locks, schedules, shares, covers, bookmarks, versions, archive/trash,
  admin tools and caches depend on physical paths. Proposed targets are not
  certified against existing root files. A complete live inventory, conflict
  check, logical ACL adapter across all path-dependent endpoints, migration
  journal, rollback and provider verification are required before any move.
  Do not manually flatten ImageKit. No live media, paths or permissions are changed.

## Batch 14 — Performance and index processing

- Atomic bounded jobs use row locks with SKIP LOCKED to claim pending thumbnails.
  Retry failed/stale claims after an hour. Index metadata only; no media writes.
- Admin → Boards → Storage maintenance → Media indexing shows totals, indexed
  and retrying/claimed, and can run the next image/video batch across accounts.
- Optional /api/cron/board-index endpoint uses existing CRON_SECRET with constant
  time comparison and is inert unless BOARD_INDEX_CRON=true. No schedule is
  added by default; existing Vercel cron remains unchanged. If desired, configure
  an approved scheduler to invoke the endpoint with Authorization: Bearer
  $CRON_SECRET. A call processes up to 3 images and 3 videos. Watch provider costs.
- GIN tag index, partial pending-index indexes, board reaction/report indexes;
  personal asset provider calls limited to four concurrent calls. Admin board
  moderation now requests only its selected dataset. Provider REST calls have
  per-attempt timeout and reject redirects. Original-byte verification rejects
  redirects. These are targeted optimizations, not a load-test performance claim.

## Batch 15 — Hardening, accessibility, operational checks

- Authenticated active-member checks on all new member endpoints; admin-only
  indexing/migration/moderation. Owner-only metadata edits; no access widening.
  JSON mutation guard, scoped rate limits on writes, parameterized queries.
- Native details, labelled filters, accessible status/alert messages, larger
  text consistent with Batch 09, visible video play affordance, dialog label,
  reduced-motion media query, responsive smart collection/activity panels.
- Additive columns only on existing board_assets, board_profiles and
  board_comments. Current format 6 backup exports those tables with SELECT *,
  including new columns; historical backup formats remain valid. No restore
  or destructive SQL is executed.

## Post-deploy smoke checklist

1. Sign in as two ordinary active members, an admin, and a restricted account.
   Signed-out/restricted access must fail. Private metadata must not appear
   on other members' search results or activity.
2. Edit captions/tags, search text and a literal percent/underscore, save a
   smart collection, reload, remove it. Verify private and shared visibility.
3. Publish a board, like/comment/report from another member; check unread,
   dismiss/remove in admin, mark read, switch to private and verify no exposure.
4. Upload two identical small images and videos, scan and verify byte identity.
   Compare 3 frames on a video pair with supported browser/provider CORS;
   different clips should not be treated as byte-identical.
5. Run admin image/video index batches; refresh stats; inspect provider logs.
   If cron enabled, test authorized call and confirm unauthenticated request fails.
6. Export a folder manifest, validate sample entries, check original paths
   unchanged. Check legacy locks, shares and files. Download a format 6 backup.
7. Test mobile/desktop menus, media modal keyboard navigation, focus, scroll,
   text sizing, zoom and reduced motion. No formal WCAG conformance claim.
8. Watch database/provider logs after initial additive DDL. If necessary,
   redeploy previous main commit; additive columns can remain safely. Do not
   run destructive database rollback or move any provider files.

## Verification and boundaries

TypeScript typecheck, automated tests and production build run locally.
The test suite includes tag/search validation, deterministic path planning,
frame distance, permission and contrast regression checks. Live Neon and
ImageKit credentials not available; no provider/SQL integration, physical
migration, production load test or rendered browser verification performed.
No repository push or deployment performed on the user's behalf.

Local verification result: 49/49 tests passed; Next.js production build and
TypeScript validation passed. Started the built server and confirmed 401 for
anonymous requests to metadata, activity, saved searches, video visual review,
admin index and cron routes; authorized cron request returned enabled:false
with opt-in unset. This smoke check does not exercise authenticated database
or provider operations.
