# Release 06: member boards and personal media

Base: GitHub main at f19baa88ac790d33c99bce4741ae8036df2d7e20 (Batch 05). All 27 previous changed blobs were verified against GitHub.

## What ships

- Gallery board quick-save action, redesigned rail, collapsible original library, and workspace at /gallery/boards.
- Virtual PostgreSQL boards: private, invited members, and community. **Community means active registered members with saving access only. No anonymous public boards.**
- Create, edit, delete (logical deletion), share link, invite/revoke viewers, search community boards and use a separate board media viewer. Deleting a board never deletes its files.
- Import old collections into private boards (idempotent snapshots). Make a private board from an accessible original folder. Original folder data, favourites, permissions, and locks remain unchanged.
- Legacy file references are visible only to the board owner and only after the original current folder/file ACL check. A community or shared board cannot publish them.
- Personal image/video upload, optional destination board, progress, separate private media catalogue, explicit per-asset audience controls, upload quotas and administrative moderation.
- New media uses one flat reserved ImageKit directory: /_privgallery_member_assets_v1. No provider folder per board. All legacy listing/access paths exclude this directory; board URLs are signed for five minutes. New assets stay private at ImageKit delivery level even if community-visible.
- Database backup format 3 includes new tables; existing format-2 backup validation remains supported.

## Before deployment

1. Export a current Neon backup and check ImageKit dashboard. Confirm the reserved directory /_privgallery_member_assets_v1 does not contain preexisting legacy media.
2. Confirm ImageKit's **Restrict unsigned URLs** setting is configured appropriately (see https://imagekit.io/docs/media-delivery-basic-security). Private files alone can allow named transformations; keep all asset delivery restricted to signed URLs. Existing legacy links must be smoke-tested before altering provider-wide settings.
3. Upload every file from this ZIP to its matching repository-relative path, including root middleware.ts. Commit once to main; Vercel deploys normally. No manual migration or new dependency/environment variable.
4. Tables are created on first board access. Existing data is not rewritten. No ImageKit assets are physically moved or deleted.

## Upload details and rollout

The browser receives one-time ImageKit Upload V2 JWT parameters bound to a generated path, private flag, no-overwrite policy and provider MIME/size checks. The server atomically reserves quota before issuing the token and verifies ImageKit file ID, expected path, private flag, media type and size before registration. Default quota is 1 GiB per active member, 25 MiB images and 100 MiB videos (JPEG, PNG, WebP, GIF, MP4, WebM, QuickTime). Admin > Boards > Upload quotas can disable uploads or change the quota. Upload V2 provider behavior must be validated on your ImageKit account; no fallback to unconstrained V1 credentials.

Unconfirmed uploads count toward quota pending administrator review; the browser can retry registration while the upload form stays open. No automatic physical deletion or quota recycling of unconfirmed objects is shipped. Existing native views, search, for-you, duplicates and auto-clean continue operating as before on the original library, not on personal assets.

## Production checks (use non-sensitive test files)

- Sign in as admin and a normal member, open My boards; create private, shared and community boards.
- Import one existing collection and one original folder. Compare existing access and confirm existing files/collections remain unchanged.
- Upload JPEG and MP4. Confirm the provider marks the files private and the correct IDs are stored. Test two users; try copying a private board link between them; expect 404. Test shared invitation, removal, and community members.
- Add legacy media to a community board; it must not show for any other member, even if allowed in their own legacy gallery. Verify old lock permissions, restricted accounts, suspended accounts and guest/pending accounts.
- Try community link while signed out: must redirect to sign-in and return to board only after authorised login. Verify unapproved/restricted user denial.
- Upload and explicitly set an asset to Community audience, add to a community board, then return asset audience to Only me. Other members must lose access on next API read. Previously issued signed links can remain valid up to five minutes.
- Check board reports and moderation, quotas, backup format 3 and existing gallery image/video viewer, Grok inbox and duplicates.
- Check mobile layout and an interrupted upload.

## Deliberately deferred

Physical flattening of the existing ImageKit library into root is not performed. The old path-based ACLs and legacy APIs are still active; moving media now would change access, signed links and metadata. The new system is additive and old media remains canonical until a verified mapping and complete ACL migration are implemented. Imports are snapshots, not live folder synchronisation. Personal-media permanent deletion, full-media duplicate matching, cross-owner resaving, editorial collaboration, automated reservation reconciliation, and merging personal assets into legacy For you/search are not included in this release. Shared users currently have viewing access only.

Local tests/build use synthetic fixtures; live Neon, ImageKit V2 uploads, provider signatures and browser rendering require the checks above.
