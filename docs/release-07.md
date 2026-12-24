# Batch 07 — Community discovery, collaboration and recovery

Base: GitHub main commit 1c963d95296d78b64665ff1c6fbb91f0c7683869 (Batch 06). This archive contains complete new/modified files, not a diff. Merge the root-relative folders into the existing project, commit to main and deploy normally. No new environment variables or dependencies. Take your normal Neon and ImageKit backups before deployment.

## User experience

- Boards → For you: combines the existing taste-based gallery recommendations with eligible community media, favouring followed members/boards. Legacy results are resolved against current folder and file ACLs before signing URLs.
- Discover media: searchable direct community publications, deduplicated by asset ID.
- Following: direct uploads published by followed members or boards. Follow from published creator profiles and community-board detail. Profiles expose community boards only, not account details.
- Save a community upload to an owned board or a shared board where the owner has explicitly granted editor access. No binary copies; the save references its original publication.
- Shared board owners can switch an invited member between viewer and editor. Editors can only contribute published community media and remove their own contributions; they cannot change board settings, publish restricted legacy files, upload arbitrary assets into a collaborator's board, or invite others.
- Private legacy gallery saves still use existing owner-only reference and current media permissions.
- Duplicate hints on personal uploads use a browser SHA-256 claim or matching name/size/type, scoped to that uploader. Users may skip or deliberately keep a copy. The browser digest is not trusted proof of content identity, never used for deletion or ownership, and previous uploads have no stored digest until new uploads occur. No visual near-duplicate analysis for personal uploads in this release.

## Security and migration

Community remains available only to active signed-in members with saving access, not the open internet. An asset must be independently community-visible and present on a direct, active community board owned by its uploader. On each read, a repin revalidates that original publication plus provider file state. Removing the original item, making it private, hiding it, or suspending its owner stops new signed URLs for the repin. Previously issued signed URLs can remain valid for five minutes. Do not allow unsigned delivery for private uploads: https://imagekit.io/docs/media-delivery-basic-security

Schema changes are additive and initialise on first board API use. Existing invitations default to view-only. Backup format 4 adds board_follows and the new columns, while older format 2 and 3 manifests remain accepted. No old table or media file is deleted.

Physical flattening of legacy ImageKit paths is deliberately not executed. Legacy folder ACLs, locks, links, metadata, and path-dependent logic must be migrated and verified before any physical move. Moving everything into the ImageKit root prematurely could expose restricted files or break links. Batch 06 private snapshot imports remain available. Admin → Boards & uploads → Storage maintenance provides a **read-only** legacy folder inventory; it reflects the existing bounded, cached library traversal, not a guaranteed complete migration manifest. Do not treat it as authorization to move files. New member files continue to use the isolated flat storage prefix.

## Recovery

Admin → Boards & uploads → Storage maintenance displays unconfirmed reservations. Supply the actual ImageKit file ID for the reserved path. Recovery checks provider ID, exact path, private flag, media type and bytes, then atomically claims the reservation and registers a private asset, attaching to the original board if still eligible. It does not upload, move, delete or reduce quota. Reservations with no verified file remain reserved; do not release them merely because they expired. Automatic orphan deletion/quota release remains deferred until a safe provider reconciliation protocol is available.

## Production smoke test (required)

1. Sign in as two ordinary active members and an admin. Check that guest, pending and restricted accounts cannot access community APIs.
2. With member A, upload a test image and video, confirm both remain private by default. Change audience to community and attach to community board.
3. Member B can discover, follow, save to a private board, and view the item. Revoke the original publication; B must no longer obtain fresh signed URLs. Test administrator hiding and suspending A. Do not wait less than the five-minute signed URL lifetime when testing already-issued links.
4. Create shared board and invite B as viewer. B cannot add. Upgrade to editor; B can save direct public community content and remove their own saves. Downgrade/revoke B; writing must fail. Private assets and legacy ACLs remain unchanged.
5. Test mixed For you feed, pagination, search, following, creator profile and media viewer. The original gallery should remain functional.
6. Upload same file again; verify warning, skip and deliberate override; ensure only new uploads consume quota.
7. If an upload completion was interrupted, use the reservation path to locate the exact private provider file ID and recover. Invalid ID/path/size must fail. Confirm no second asset or extra quota charge.
8. Download backup format 4 and validate. Run inventory, then confirm no media paths have changed.

Local verification: TypeScript, 36 automated tests, production build. No live Neon or ImageKit credentials or production browser session were available, so provider/SQL integration and production UX are not verified here.
