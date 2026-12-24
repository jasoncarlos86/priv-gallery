# Batch 09 — editorial theme and board collaboration

## Install

This is a cumulative changed-files release against GitHub main at
db3f0a6feda61d9b4cf7013b37bc2ae782c14ff8 (Batch 07). It also contains all
Batch 08 changes, documented in docs/release-08.md.

1. Take a normal database and ImageKit backup.
2. Extract the ZIP locally and merge all included directories into the existing
   repository root, replacing matching files and adding new ones. Do not replace
   entire directories or delete other existing files. Include public/fonts.
3. In vscode.dev, review changes in Source Control and commit and push main.
   Suggested message: feat: redesign gallery and add board collaboration tools
4. Watch the production build and logs on first access to boards.

No additional npm packages or environment variables. Additive board schema
initialization runs through the existing board API. Nothing is deleted or moved
in ImageKit. Board visibility remains limited to eligible registered members
and existing gallery authorization must still apply.

## Design

- Graphite background #101318, raised surfaces #1c222b, jade accent #8fe2bf,
  text #f3f5f7, secondary #b4becb, visible keyboard focus.
- Locally hosted Inter regular/bold from the Inter Project
  (https://github.com/rsms/inter); original SIL OFL license in public/fonts.
  No external font calls. Gallery and boards navigation is 15px on desktop;
  admin navigation is 16px. Larger headings and form controls, stronger contrast.
- Organized admin sidebar groups, compact boards navigation, collapsible mobile
  menus, less prominent legacy paths, refined gallery toolbar and board cards.
- Media management actions collapse into a disclosure per card.
  Gallery header remains media-first and board viewer gets fresh authorized URLs.
- Main colour pairs have a contrast regression test; this is not a full
  accessibility certification.

## Features

- Board owners can reorder unpinned items using drag/drop or the Earlier/Later
  buttons. Pinned items stay above manually ordered items. New unordered
  items are shown before manually ordered items. Load further pages before
  moving items outside the visible page. Storage and legacy ACL stay unchanged.
- Active members can like and comment on community boards. Comments are plain
  text, rate-limited and removable by their author, board owner or an active
  administrator. No access for anonymous users or private/shared boards.
  Existing board reporting remains; notifications and comment-specific reporting
  are not included.
- My uploads → Duplicate review includes Batch 08 similar-image scanning plus
  exact video review. Video candidates are from up to 500 recent personal
  videos, pairs of the same size, at most 30 pairs; verification hashes both
  originals, each up to 32 MiB, after revalidating provider ownership/path.
  This does not detect re-encoded or cropped video duplicates and never deletes.
- Admin → Boards & uploads overview counts active boards, community boards,
  personal uploads, registered bytes, pending reservations and comments.
  These are database counts, not provider billing/health telemetry.
- Backup format 6 adds board_reactions and board_comments. Previous versions
  2–5 remain supported by the manifest validator. Manual order is stored on
  board_items. The application does not automatically restore or modify existing
  production data.

## Production smoke test

- Check navigation text on gallery, boards and admin at desktop and phone widths.
  Open/collapse mobile menus; check keyboard navigation and focus indication.
- Verify all font files load (Network tab) and gallery header remains compact;
  inspect image and video viewer including Escape and next/previous.
- Create a private board, add two images, reorder both ways, refresh, pin one and
  verify pin stays first. Test denial when a nonowner tries to reorder.
- With two active accounts, publish a board; like/unlike/comment and remove
  comments; return the board to private and verify the second account loses
  access. Verify signed-out users cannot access it.
- Upload small identical videos under 32 MiB; review and verify exact match,
  and test different files of equal size. Confirm neither file is deleted.
- Review old gallery locks/shares, Batch 08 import idempotence, quota/preflight
  tools and profile visibility. Export and validate a format 6 backup.
- Check database/provider logs and confirm existing file IDs and paths are
  unchanged. See docs/release-08.md for more checks.

## Scope and verification

Local TypeScript checking, automated tests and production build passed. The
local Chromium executable was unavailable, so visual browser checks could not
be run. No live Neon/ImageKit integration testing, production migration or
deployment was performed. Physical root flattening, background jobs,
notifications and full video perceptual matching remain future tasks.
