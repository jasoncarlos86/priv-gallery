# Private Gallery — Handoff

_Last updated: 21 Dec 2026. Covers everything from the first setup to the latest round._

---

## 1. What this is

A private, invite-only photo / video / audio gallery.

- **Admin** uploads, organises, locks and files media; **users** browse only what they're allowed to see.
- Media lives in **ImageKit**; app data in **Neon Postgres**; the app runs on **Vercel** (free tier).
- A **Grok userscript** (Tampermonkey) can send pictures/videos with their prompts straight into a hidden gallery **Inbox**.
- Everything stays on free plans. Paid services were deliberately avoided.

- Repo: `jasoncarlos86/priv-gallery` — **private** (keep it that way; don't make it public to share files).
- Deployed on Vercel (the `…vercel.app` address in Vercel → Domains).
- Owner edits in **github.dev / vscode.dev** (no terminal); Vercel deploys on push.
- Docs: `README.md` (setup) and `docs/handoff.md` (this file).

---

## 2. Stack

| Part | Choice |
|---|---|
| Framework | Next.js 15.5 (App Router), TypeScript strict, `@/` alias |
| Hosting | Vercel free tier, Node runtime for all API routes |
| Media | ImageKit (`@imagekit/nodejs` for URL building; REST for the rest) |
| Database | Neon Postgres (`@neondatabase/serverless`), US East 2, **pgvector** enabled |
| Auth | `jose` JWT in httpOnly cookie `gallery_session`, **30 days, sliding** |
| Passwords | PBKDF2-SHA256, 310,000 iterations (`lib/hash.ts`) |
| Icons | `lucide-react` |
| Server images | `sharp` (duplicate fingerprints, app icons) |
| In-browser ML | transformers.js **3.7.6** (jsDelivr) + CLIP models from Hugging Face |
| Grok side | Tampermonkey userscript, currently **v11.0** (inbox protocol 3: `lib/inbox-place.ts` decides where each file goes, the script only follows) |

---

## 3. Environment variables (Vercel)

| Name | Purpose |
|---|---|
| `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT` | ImageKit |
| `IMAGEKIT_FOLDER` | Gallery root inside ImageKit (`/`) |
| `DATABASE_URL` | Neon |
| `SESSION_SECRET` | JWT signing |
| `USERS` | Admin account(s) `username:salt:hash` — env only, never in the DB |
| `GALLERY_TZ` | e.g. `Asia/Karachi` (camera-style names, dates) |
| `LINK_HOURS` | Optional 1–24 (default 2), signed-link block |
| `CRON_SECRET` | Protects the nightly auto-clean cron |

The **Grok inbox key** is not an env var: it's made in Settings and stored hashed in `app_settings`.

---

## 4. How the code is organised

```
middleware.ts            guards /gallery, /admin, /api/images, /api/admin, /api/me;
                         re-issues the 30-day cookie about once a day for active people
next.config.mjs          security headers + CSP
vercel.json              cron: auto-clean nightly "0 21 * * *" UTC

lib/
  imagekit.ts        ImageKit wrapper, signed URLs, posterPath, hidden paths
                     (TRASH, ARCHIVE, POSTERS, INBOX → isTrashPath; isInboxPath)
  db.ts · auth.ts · hash.ts · users.ts (getViewer, canSee)
  locks.ts           folder locks, grants, schedules, attempts
  filelocks.ts       per-file + per-group locks; lockShaper (blur/no-URL for those without access)
  groups.ts          named groups inside folders (+ description, lock), groupNamed, addToGroup
  inbox.ts           Grok inbox table, file_prompts, inbox key (hash), promptsMap
  settings.ts · account.ts · shares.ts · recent.ts · covers.ts · versions.ts
  library.ts         allFiles (whole library, 2-min cache), toItem
  walk.ts            allFolders, filesIn, pool
  tags.ts · autotag-groups.ts · embeds.ts · recommend.ts · notify.ts · engage.ts
  fingerprint.ts · autoclean.ts · archive.ts · trash.ts · devices.ts · taste.ts
  corner.ts          leftover from the abandoned "locked corner" (only used by the clean-up)
  clip-client.ts     browser: CLIP text/image embeddings
  poster-client.ts   browser: video frame → thumbnail (60 s timeout, first-frame fallback)
  autoindex-client.ts browser: embed + auto-tag fresh uploads

app/
  login/page.tsx + login.css     one box: glass sign-in | coloured sign-up (tabs on phones)
  s/[token]/page.tsx             public share page (tap to view)
  gallery/page.tsx               the gallery (all views go through it)
  gallery/*.tsx                  Tile, Lightbox, FolderBar, SearchBox, BellPanel, Comments,
                                 sheets (Upload, Lock, Group, Inbox, Share…), LockedStrip, PromptBox
  gallery/*.css                  tile.css, groups.css, locks.css, prompts.css, scrollrow.css…
  admin/                         Dashboard, Users, Activity, Reports, Settings (+ _lib panels)
  api/                           see §8
```

---

## 5. Access model

- **Admin** — from `USERS`. Sees everything, bypasses folder and file locks, sees prompts.
- **Users** — `gallery_users`: `status` (`active` / `suspended` / `pending`), `allowed_folders`, `restricted` (view-only), `expires_at` + action (lazy), `session_version` (bump = signed out everywhere), `approved_at` / `approved_seen_at`.
- `getViewer()` on every API call: allowed folders − locked folders not opened − scheduled folders not open. Pending users get guest folders only.
- **Sessions:** 30 days; the middleware renews the cookie roughly daily, so active people stay signed in. Every request is still checked against the DB.
- **Brute force:** logins 5 per user+IP / 20 per IP in 15 min; lock codes 5 per 15 min; security answers 5 per hour.
- **View-only** is best-effort (no download/share, watermark, blur on focus loss).

---

## 6. Media (ImageKit)

- Links are **signed**; turn on ImageKit's **"Restrict unsigned image URLs"** — blur, share expiry and locks depend on it.
- Hidden folders (never listed to users): `/_trash`, `/_archive`, `/_posters`, `/_inbox`.
- **Video thumbnails** are made in the browser (ImageKit's video processing is 403 on this plan): a frame ~3 s in, or the first frame if seeking is slow; stored at `/_posters/<sha1(path)[0:16]>.jpg`. Settings → Folders → Video thumbnails does the backlog (with a "try the failed ones again" slow pass). HEVC phone videos may need Safari.
- **ImageKit list lag:** new uploads/folders are remembered 15 min (`lib/recent.ts`) and merged into listings.
- Videos never go to ImageKit (`lib/video-rule.ts`): they go to Cloudflare R2 or are refused with the reason. Pictures and audio go browser → ImageKit first, 3 at a time.
- **Camera-style names on upload** (default on): `IMG_/VID_/AUD_YYYYMMDD_HHMMSS.ext` from the file's own date; clashes get `_2`, `_3` (never overwrites).

---

## 7. Database tables (created on demand)

**Users & auth:** `gallery_users`, `login_attempts`, `security_answers`, `reset_attempts`, `signup_ips`, `app_settings` (sign-ups, sign-in page, inbox key)

**Folders:** `folder_locks`, `folder_grants`, `lock_attempts`, `folder_schedules`, `folder_covers`, `recent_files`, `recent_folders`, `count_cache`

**Groups:** `file_groups` (folder, name, position, `description`, `lock_group_id`), `file_group_items` (one group per file)

**File locks:** `lock_groups` (code; one `is_default`), `file_locks` (file → lock), `lock_group_users` (via `admin` or `code`)

**Grok inbox & prompts:** `inbox_items` (note, source, `batch`, `batch_label`, `prompt`), `file_prompts` (file → prompt, kept exactly as written)

**Engagement:** `fav_lists`, `fav_items`, `dislikes`, `comments`, `comment_mutes`, `notifications`, `reports`, `user_seen`, `seen_items`

**Tracking:** `user_devices`, `file_views`, `dwell`, `taste_rollup`, `file_meta`, `activity_log` (90 days)

**Library tools:** `trash`, `archive`, `versions`, `image_hashes`, `video_sums`, `dup_ignores`, `autoclean_*`, `tags`, `file_tags`, `autotag_done`, `autotag_rejects`, `autotag_config`, `image_embeds` (pgvector), `signin_showcase`, `shares`

---

## 8. Features

### Gallery
- Sticky header: title, count, **👤 name** button (→ profile; icon only on phones), ? tour, bell, Admin (badge = reports + sign-ups), sign out.
- Folder cards row; second row: For you · **📥 Inbox** (admin) · **🔒 Locked** (admin) · New · Collections · Tags. Both rows **nudge sideways once per session** when they hold more than fits.
- Headings: **folder groups first** (admin's order, with description for admin), then months — labelled "· not in a group" in grouped folders.
- View keys: folder path, `new`, `foryou`, `fav:<id>`, `q:`, `smart:`, `tag:`, `sim:`, `locked:<all|id>`, `inbox`.
- **Select (admin):** Group… · Lock… · Unlock · Tag… · Move to… · Link as versions · Trash.

### Lightbox
Swipe/arrows, like, dislike, comments, collections, slideshow, Similar, Share, tags, versions, stats, cover, sign-in pick, report, trash. **On touch screens ← → walk through a picture's versions first**, then the next picture. **Admin:** a **Prompt** box above the comments (only when the file has one): exact text, copy icon with "Copied", "Show all" for long ones, "Copy all (n)" for versions.

### Groups inside folders
Made at upload, from Select → Group…, or from the Inbox. Heading tools (admin): 🔓/🔒 lock group, ✎ rename, ↑ ↓ order, 🗑 delete (files stay). A **version stack sits in its main file's group** (else any member's). Moving a file to another folder takes it out of its group.

### Locks
- **Folder locks** (code per folder) and **scheduled folders** (open at a time; teaser or hidden).
- **File locks:** files stay in place; for people without access they're blurred server-side, nameless, no URLs. Codes are lock groups (a default code in Settings, or new ones). Chosen users see them normally, no notice. Admin unlocks without a code.
- **Group locks:** a whole folder group carries a lock — files added later are locked too.
- Users see locked files of a section as **one faded row** with "🔒 N locked files · Tap to unlock"; one code opens every file with that code.
- Settings → Folders → **Locked files**: default code, codes in use (files, users without code, opened-by-code with "lock out"), change/delete, "Show in gallery", and "Move them back" for old corner folders. 🔒 Locked chip lists individually locked files (group locks are handled on the heading).

### Grok → Inbox
- Settings → System → **Grok inbox**: make/replace/turn off the key (shown once; can only add to the inbox).
- Script (v9.2): panel on post pages — **📤 gallery** scans the post, shows a picker (prompt dot: green = full prompt, amber = shortened), asks a **group name** (default `Grok · 20 Dec 2026 14:32 · <post id>`; remembered per post; same name = same group), uploads each file straight to ImageKit `/_inbox` with its **own prompt**, then tells the gallery.
- Prompts: the script listens (read-only) to Grok's page data at `document-start` for each picture's full prompt; falls back to image alt / page description (both shortened by Grok).
- Filmstrip marks: ✓ saved · ↑ sent · ✓↑ both · · partly · yellow ring = new since last scan. Saved-page tiles show `✓n ↑n`. Panel is draggable and foldable.
- Gallery **Inbox** (admin only, invisible elsewhere): grouped by send; Select → **File them…** → folder (or new) → "One group per Grok post" or a chosen/new group → camera-style names. Filing moves, renames, re-checks the file id, groups, keeps prompts, makes thumbnails, indexes for Similar/tags. **Discard** deletes for good.

### Discovery
New, Search (names & folders; **prompts too, admin only**), Smart search (CLIP text in browser), Similar (≥ 60%), For you (neighbours of loved files + taste centroid + folders/tags/popularity), Tags (manual + auto via CLIP).

### Accounts & sign-in
- **Sign-in page:** one box — glass "Welcome back" | coloured "New here?" side by side; phones get tabs inside the box. Moving backdrop from admin-picked pictures. CSS in `app/login/login.css`.
- **Sign-up** (off by default): username + password + confirm + **18+ checkbox** (checked server-side too); pending → guest folders; approval shows a 🎉 modal and opens folders without reload.
- Welcome window, profile page, security questions (only when sign-ups are on).

### Sharing, maintenance, admin
- 10-minute share links (once / anyone), revocable; locked and view-only files can't be shared.
- Upload, folders, trash (30 days), archive, duplicates, nightly auto-clean, versions, backups.
- Admin Settings, 4 tabs: **Folders** (Folders · Video thumbnails · Locked files) · **Tags** (Tags · Auto-tag) · **Clean-up** (Trash · Archive · Auto-clean) · **System** (Backup · Usage · Welcome · Sign-ups · Sign-in page · Shared links · Grok inbox). New features go into an existing tab.

### API routes worth knowing
`/api/images` (folders + listing, groups, locks) · `/api/search` · `/api/smartsearch` · `/api/similar` · `/api/foryou` · `/api/tags/items` · `/api/favorites/items` · `/api/versions` · `/api/whatsnew` · `/api/share`, `/api/share/[token]` · `/api/filelocks/unlock` · `/api/inbox/auth`, `/api/inbox/done` (key-protected, for the script) · `/api/admin/filelocks` · `/api/admin/groups` · `/api/admin/inbox` · `/api/admin/prompts` · `/api/admin/autotag` · `/api/admin/posters` · `/api/admin/signups` · `/api/admin/shares`

---

## 9. In-browser ML

Engine pinned to transformers.js 3.7.6 from jsDelivr; models `Xenova/clip-vit-base-patch32` (fast) / `…patch16`. If the version changes, update both `next.config.mjs` and `lib/clip-client.ts`. Pictures are read in the browser; nothing goes to third parties.

---

## 10. Conventions & gotchas

- **Full files, not line edits:** when a file changes, give the whole file. Exception: the huge `gallery/page.tsx` and `Lightbox.tsx` — small blocks are acceptable, but get the current file pasted first when unsure.
- **CSS stays out of JSX** — classes in `.css` files; inline `style` only for per-item data (aspect ratio, progress width, animation duration).
- **No TypeScript type guards** for view-key helpers (`(x): x is string`) — they narrow to `never`. Plain `boolean`.
- Always import every lucide icon used — a missing `Lock` silently becomes the browser's `Lock` class and breaks the build.
- In JSX, never put two elements inside a single `cond ? (…)` branch — add things **before** the condition.
- Next 15 route params are a Promise: `const { token } = await ctx.params`.
- APIs return `Cache-Control: private, no-store`.
- Failed builds leave the old version live; read the red line in Vercel → Deployments.
- Tables are created lazily; first use of a feature can be slow.

---

## 11. Decisions taken

- Admin identity stays in env. Expiry is lazy. No paid services. The gallery's own files live in one ImageKit account; it never spreads them over several (ImageKit's terms forbid extra accounts to get around plan limits). Boards are kept in the database, not in ImageKit folders: `file_places` maps each file to its board and name, `lib/gallery-client.ts` translates, `lib/flatten.ts` empties real folders into the top one (Settings, Empty ImageKit folders; then nightly). Back up the database: only it knows which file is on which board.
- Cloudflare R2: `lib/r2.ts` signs and calls, `lib/r2-store.ts` decides where a file goes, makes copies, moves and tidies. `file_places.real_path` starting with `/__r2/` means the file is there. Keep the bucket and its variables as long as it holds files.
- Free limits: `lib/guard.ts` reads usage (ImageKit usage API, Cloudflare GraphQL) after visits and nightly, keeps `usage_notices`, and saves the brake in `app_settings.r2_hold`. `lib/r2-hold.ts` holds it in memory because `url()` can't wait. Rules and lines are in `lib/guard-rules.ts`
- Hidden files: a lock group with `hides` (one, no code). `hiddenIdsFor` must be left out of every list and count people see; `lockShaper` still gives nothing away if one slips through
- Preview: `lib/view-as-client.ts` adds `x-view-as` to this tab's GETs, `seenBy` in `lib/users.ts` answers as that person, for the listed read-only endpoints only
- `lib/rescue.ts` finds out whether ImageKit refuses files (`probe`) and moves everything to R2 in half-minute steps after `/api/me` and `/api/admin/live`, one server at a time (`rescue_lease`)
- Friends' **own** accounts are set in the environment (`IMAGEKIT_*_2` to `_50`) and show as look-only `@name` folders (`lib/connected.ts`).
- Email dropped (password reset = security questions only).
- No online AI APIs for private pictures; ML runs in the browser.
- IRC dropped (Vercel can't hold a connection).
- shadcn/ui not adopted.
- "Locked corner" (hidden `_locked` subfolders) replaced by in-place file locks.
- Prompts are **admin-only** everywhere (lightbox, headings, search).
- Repo kept private; Claude reads files only when pasted (or attached via GitHub if available).

---

## 12. Known limits

- Copied links expire within hours; renamed files get new URLs.
- Blur / expiry / locks rely on "Restrict unsigned image URLs".
- Library-wide views use a 2-minute cache; grouped folders too (a file trashed from another device may linger 2 min).
- Prompts saved before 21 Dec 2026 lost their line breaks (stored collapsed); resend from Grok to restore.
- Whether Grok's page data contains every picture's full prompt can't be guaranteed from outside — check with `GROKDL.prompt()` on Grok.
- Group-locked files aren't listed in the 🔒 Locked chip.
- View-only can't stop screenshots.

---

## 13. Status at hand-off

**Confirmed working by the owner:** core gallery & admin; ImageKit migration; earlier features; welcome look; Similar + Smart search; share links; sign-in page pictures; Grok → Inbox sending and filing ("worked great").

**Delivered, waiting for a test / report:**
- **Lightbox build fix** — `PromptBox` line must sit after `<TagStrip …/>` and before `{showComments && …}`. ⚠ Last build failed here; confirm it's moved.
- Prompt box in the lightbox; `PromptDock.tsx` deleted and its 4 lines removed from `page.tsx`.
- Script v9.2 (full prompts from Grok data, picker dots, group name). Check the panel's "N prompts heard" and `GROKDL.prompt()`.
- Inbox filing into groups after the id re-check; version stacks following the main's group; "· not in a group" labels.
- Group locks + locked faded row; Locked view and filters.
- Video thumbnail timeout fix; 30-day sessions; touch version stepping; login redesign; header user button; row nudge; camera-style upload names; approval modal.

**Waiting on the owner:**
- **App icon / favicon:** owner will send a logo. Code for `/pwa-icon/[size]` (sharp, from `public/logo.png`) and the manifest change were given; also copy the logo to `app/icon.png` and `app/apple-icon.png`, delete `app/favicon.ico`.
- Paste `app/gallery/Lightbox.tsx` so future Lightbox changes can be full files.

**Ideas backlog:** inline-style clean-up across older components; group-locked files in the Locked chip; auto albums; "best first"; pop-up focus traps; Welcome panel on the Users page; multi-storage; captions.

---

## 14. Working with this project

1. Edit in github.dev / vscode.dev, commit → Vercel builds.
2. Watch Vercel → Deployments; paste any red line when asking for help.
3. Test with two browsers (admin + normal user) — prompts, locks and the Inbox look different for each.
4. Grok script: Tampermonkey → edit → paste the full new version → save → **refresh Grok**.
5. Neon → SQL Editor for checks, e.g. `SELECT count(*) FROM file_prompts;`
6. Weekly backup: Settings → System → Backup (contains password hashes — keep private).