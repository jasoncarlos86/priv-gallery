# Batch 08 — visual organisation, recommendations and storage preflight

Base: main at db3f0a6feda61d9b4cf7013b37bc2ae782c14ff8 (Batch 07). Merge complete changed files into the existing repository and push main. No additional dependencies or environment variables. Normal Neon and ImageKit backup before deployment.

## UI
- Discover / For you / Following now have image/video filters, compact/balanced/large masonry density, and less wasted header space.
- My profile: optional display name and bio, visible to eligible signed-in members only while the member has a published community board; no account details exposed. A member can edit their own profile even before publishing.
- Board owners can pin items to the start of a board and select accessible direct image references as covers. A cover is re-authorized on each card load; legacy covers remain owner-only, and original member media must meet board audience rules. Repins cannot be selected as covers. Pin-to-top is not arbitrary drag-and-drop reordering.
- The board viewer obtains newly authorized delivery URLs when opened or navigating. It shows loading/unavailability rather than reusing expired or revoked links.
- My uploads → Similar images: server-generated 64-bit difference hash plus mean RGB from a bounded signed thumbnail. Compare only the uploader's own visible indexed images. Check aspect ratios when known. Six thumbnails per scan, up to 300 indexed images compared, eight pairs returned. Failed thumbnails may retry after one hour. Results are advisory; video perceptual matching and exact verification of personal upload bytes are not included. Existing client SHA warning remains.

## Recommendation ranking
Legacy recommendations still run through original taste ranking and current ACL checks. Community For you now incorporates followed creators/boards, downranks already saved assets, spaces repeated creators and equal indexed visual fingerprints, then uses stable freshness/file-ID tie-breaks. The same asset is selected once per feed query. Offset pagination can still shift when publications/interactions change; this is not a snapshot feed. Following prioritizes newest eligible community media. Image/video filtering applies to both sources.

## Storage and migration
- Gallery → Make board from this folder uses a stable source key and a fresh bounded direct folder walk. Repeated imports from Batch 08 onward return the existing board without overwriting it. Older Batch 06/07 folder snapshot boards have no recorded source association; cannot safely deduplicate them retroactively. Existing ACL/file locks are revalidated when viewing references. Original images, shares, folders and favourites remain in place.
- Admin → Boards & uploads → Storage maintenance: read-only inventory with basename collision groups, per-folder JSON manifest export of IDs, existing paths and media metadata, capped to 20 pages (500 per page). The overview uses the existing bounded library traversal. A manifest reflects paginated provider observations, not a transactionally verified global storage inventory. If partial, it includes the next offset.
- Find matching files scans up to 3,000 provider entries under the isolated member storage prefix against the current page of unconfirmed reservations; a candidate is not considered recovered until the existing exact provider ID/path/private flag/type/size validation succeeds. Unknown matches and expired reservations remain reserved. No file deletion or quota release.
- Audit quotas compares existing usage rows to the sum of all sessions plus unmatched registered assets; one-click repair raises undercounts only, with atomic greatest() so concurrent reservations cannot be lowered. Excess reservations require manual review. Missing usage rows are not repaired automatically.
- Physical legacy ImageKit root flattening is intentionally NOT executed. Existing access and URL logic still requires real folder paths. Before a future physical migration, a verified logical ACL/path mapping, complete manifest, backup, rollback plan and live provider tests are necessary. Do not manually move old paths before these are in place.

## Schema and backup
Additive columns for cover, pin order, and visual indexing; new board_profiles table. Format 5 includes new profiles; v2–4 backup manifest validation remains supported. Schema initializes on first board API usage. Nothing is removed from existing tables.

## Production checks
1. Verify old gallery, locks, shares, favourites and existing boards.
2. Import a folder twice and confirm new imports reuse one board. Ensure restricted folder items remain inaccessible after revocation.
3. Choose a cover and pin an item. Test a community board as another member: a legacy cover must never appear to non-owners; withdrawn community assets must not render fresh links.
4. Open viewer after leaving page idle for more than five minutes; signed URL should refresh. Withdraw publication and check viewer refuses a new URL.
5. Filter Discover/For you by image and video; compare mixed feed and Following. Test profile edit and guest/restricted access.
6. Upload two resized versions of an image, then scan Similar images. Confirm only own images appear; no file is deleted. Test video is not indexed.
7. Audit quotas and find unconfirmed provider matches. Use a test reservation and verify recovery does not create a second file or charge a second quota.
8. Export inventory manifest and verify no paths have changed. Download and validate backup v5.
9. Check ImageKit signed delivery settings: https://imagekit.io/docs/media-delivery-basic-security

Automated typecheck, tests and production build run locally; no live Neon/ImageKit credentials, no production browser test, no production migration performed. Watch provider API/SQL logs on first production use.
