# Private Gallery — Handoff

_Last updated: 20 Dec 2026. Covers everything built from the first setup to the latest round._

---

## 1. What this is

A private, invite-only photo / video / audio gallery.

- **Admin** uploads and organises media; **users** browse what they're allowed to see.
- Media lives in **ImageKit**; app data lives in **Neon Postgres**; the app runs on **Vercel** (free tier).
- Everything is built to stay on free plans. Paid services were deliberately avoided.

- Repo: https://github.com/jasoncarlos86/priv-gallery (public)
- Live: https://priv-gallery-lovat.vercel.app
- Owner edits code in **github.dev** (browser, no terminal) and deploys through Vercel on push.

---

## 2. Stack

| Part | Choice |
|---|---|
| Framework | Next.js 15.5 (App Router), TypeScript strict, `@/` path alias |
| Hosting | Vercel free tier (Node runtime for all API routes) |
| Media | ImageKit (`@imagekit/nodejs` 7.x for URL building; REST API called directly for everything else) |
| Database | Neon Postgres, `@neondatabase/serverless`, region AWS US East 2 (Ohio); **pgvector** enabled |
| Auth | `jose` JWT in an httpOnly cookie `gallery_session`, 8 hours |
| Passwords | PBKDF2-SHA256, 310,000 iterations (`lib/hash.ts`) |
| Icons | `lucide-react` |
| Image processing (server) | `sharp` (duplicate fingerprints) |
| In-browser ML | transformers.js **3.7.6** from jsDelivr, CLIP models from Hugging Face |

---

## 3. Environment variables (Vercel)

| Name | Purpose |
|---|---|
| `IMAGEKIT_PUBLIC_KEY`, `IMAGEKIT_PRIVATE_KEY`, `IMAGEKIT_URL_ENDPOINT` | ImageKit |
| `IMAGEKIT_FOLDER` | Gallery root inside ImageKit (`/`) |
| `DATABASE_URL` | Neon |
| `SESSION_SECRET` | JWT signing |
| `USERS` | The admin account(s): `username:salt:hash` (env only, never in the DB, can't be deleted from the UI) |
| `GALLERY_TZ` | e.g. `Asia/Karachi` |
| `LINK_HOURS` | Optional, 1–24 (default 2): signed-link lifetime block |
| `CRON_SECRET` | Protects the nightly auto-clean cron |

No email service is configured (see §12).

---

## 4. How the code is organised

```
middleware.ts              protects /gallery, /admin, /api/images, /api/admin, /api/me
next.config.mjs            security headers + CSP (strict; admin pages slightly wider)
vercel.json                cron: auto-clean nightly "0 21 * * *" UTC
types/imagekit.d.ts        type shape for files that `import type ImageKit from 'imagekit'`

lib/
  imagekit.ts       ImageKit client wrapper (REST + signed URLs), urlsFor, posterPath, hidden paths
  db.ts             q`` tagged queries, ensureSchema
  auth.ts           session create/read, cookie options
  hash.ts           hashPassword / checkPassword
  users.ts          getViewer (who's asking, folder access, locks, pending), canSee
  locks.ts          folder locks, grants, schedules, attempts
  filelocks.ts      per-file locks: groups, users, lockShaper (blur for those without access)
  settings.ts       app_settings (sign-ups, sign-in page), signup schema, showcase table
  account.ts        welcome / own password / security questions tables + rules
  library.ts        allFiles (whole library, 2-min cache), toItem
  walk.ts           allFolders, filesIn, pool
  recent.ts         just-uploaded files & folders until ImageKit's list catches up
  covers.ts         folder card covers (random or admin-pinned)
  versions.ts       version groups
  tags.ts           tags, file_tags, auto-tag tables
  autotag-groups.ts label groups parser + scoring (browser & server)
  embeds.ts         pgvector table, current model, query decode
  recommend.ts      "For you" ranking
  notify.ts         reply / @mention notifications
  engage.ts         dislikes, comments, mutes, notifications, file_meta
  shares.ts         10-minute public links
  fingerprint.ts, autoclean.ts, archive.ts, trash.ts  duplicates & clean-up
  devices.ts, taste.ts  tracking (views, dwell, devices) and taste scores
  clip-client.ts    browser: load CLIP, embed text/images, pack vectors
  poster-client.ts  browser: grab a video frame, upload as thumbnail
  autoindex-client.ts browser: index fresh uploads (embedding + auto tags)
  corner.ts         leftover from the abandoned "locked corner" approach (used only for clean-up)

app/
  login/page.tsx           sign-in, forgot password, create account; optional moving backdrop
  s/[token]/page.tsx       public share page (tap to view)
  gallery/page.tsx         the gallery (big file; all views route through it)
  gallery/profile/page.tsx user's account page
  gallery/*.tsx            Tile, Lightbox, FolderBar, SearchBox, BellPanel, Comments, sheets…
  admin/                   Dashboard, Users, Activity, Reports, Settings (+ _lib panels)
  api/                     see §8
```

---

## 5. Access model

**Admin** — from `USERS` env. Sees everything, bypasses folder locks and file locks.

**Users** — rows in `gallery_users`:
- `status`: `active` | `suspended` | `pending` (signed up, awaiting approval)
- `allowed_folders` (JSON list; null = all), `restricted` (view-only), `expires_at` + `expire_action` (suspend/delete, applied lazily)
- `session_version` — bumping it signs the user out everywhere

**getViewer()** (`lib/users.ts`) runs on every API call and returns the viewer's effective folder list: allowed folders, minus folder locks they haven't opened, minus scheduled folders not yet open. Pending users get only the **guest folders** (and are view-only).

**View-only** is best-effort: no copy/download/share, watermark, blur on focus loss.

**Brute force**: 5 wrong logins per username+IP or 20 per IP in 15 min → locked out. Folder/file codes: 5 wrong per 15 min. Security answers: 5 wrong per hour.

---

## 6. Media (ImageKit)

- `lib/imagekit.ts` wraps everything. Links are **signed** with an expiry block (`LINK_HOURS`); each link lives between 1× and 2× that. The gallery refreshes its links after ~50 min.
- **Recommended:** ImageKit setting **"Restrict unsigned image URLs" = ON**. Blurred previews, share expiry and file locks depend on it.
- Hidden folders (never listed): `/_trash`, `/_archive`, `/_posters` (video thumbnails). `isTrashPath()` covers all three.
- **Video thumbnails**: ImageKit's video processing returns 403 on this plan, so the browser makes a JPG from a frame and uploads it to `/_posters/<sha1(path) first 16 hex>.jpg`. New uploads get one automatically; Settings → Folders → Video thumbnails does the backlog.
- **ImageKit list lag**: uploads and new folders can take seconds–minutes to appear in ImageKit's list. `lib/recent.ts` remembers them for 15 minutes and merges them into folder listings.
- Upload limits (free plan): 25 MB images/audio, 100 MB video. Uploads go browser → ImageKit directly (3 at a time).
- ImageKit's REST endpoints used: `GET /v1/files`, `GET /v1/files/:id/details`, `POST /v1/files/move`, `PUT /v1/files/rename`, `POST|DELETE /v1/folder`, `DELETE /v1/files/:id`, `POST /v1/files/purge`.

---

## 7. Database tables (all created on demand, `CREATE … IF NOT EXISTS`)

**Users & auth**: `gallery_users` (+ welcome_seen_at, password_set_at, sq_set_at, sq_nag_closed_at, signup_note, approved_at, approved_seen_at), `login_attempts`, `security_answers`, `reset_attempts`, `signup_ips`, `app_settings`

**Folders**: `folder_locks`, `folder_grants`, `lock_attempts`, `folder_schedules`, `folder_covers` (pinned flag), `recent_files`, `recent_folders`, `count_cache`

**File locks**: `lock_groups`, `file_locks`, `lock_group_users`

**Engagement**: `fav_lists`, `fav_items`, `dislikes`, `comments` (parent_id for replies), `comment_mutes`, `notifications`, `reports`, `user_seen`, `seen_items`

**Tracking & taste**: `user_devices`, `file_views`, `dwell`, `taste_rollup`, `file_meta`, `activity_log` (90-day pruning)

**Library tools**: `trash`, `archive`, `versions`, `image_hashes`, `video_sums`, `dup_ignores`, `autoclean_*`, `tags`, `file_tags` (source manual/auto, score), `autotag_done`, `autotag_rejects`, `autotag_config` (groups, threshold, model), `image_embeds` (pgvector 512-d, HNSW cosine index), `signin_showcase`, `shares`

---

## 8. Features

### Gallery (`/gallery`)
- Sticky header: title, count, username (→ profile), **?** (tour), bell, Admin button (badge = open reports + pending sign-ups), sign out.
- **Folder cards** row (cover, count; 🔒 locked, 📅 scheduled, ⏳ "after approval" for pending users), ‹ › arrows on desktop.
- Second row: **For you**, **New**, **🔒 Locked** (admin), **Collections**, **Tags**.
- Tools: search box (✨ smart toggle), All/Images/Videos/Audio, sort, masonry/grid, Upload, Select.
- Month headings when sorted by date. Infinite scroll, scroll/lightbox position restored on reload.
- Views share one "folder" key: folder path, `new`, `foryou`, `fav:<id>`, `q:<text>`, `smart:<text>`, `tag:<id>`, `sim:<fileId>`, `locked:<group|all>`.
- **Select mode (admin)**: Lock…, Unlock, Tag…, Move to…, Link as versions, Trash.

### Lightbox
Arrows/swipe, ♥ like (F), 👎 dislike (admin sees), comments (docked on wide screens), collections, slideshow (P; 3/5/10 s, videos advance on end), Similar 🖼, Share, tags strip (admin can add/remove), versions strip, stats ⓘ (admin), 📌 folder cover (admin), 🔑 sign-in page (admin), report, trash.

### Discovery
- **New**: files since the user's "seen" mark; opening clears; scheduled folders that open count as new.
- **Search**: names & folders, all words must match.
- **Smart search**: CLIP text model in the user's browser (~60 MB once) → vector → pgvector nearest.
- **Similar**: nearest by stored embedding (≥ 60%).
- **For you**: neighbours of loved files, closeness to taste centroid, folder/kind taste, tags, popularity, freshness; seen/saved pushed down; dislikes removed; max 2 per folder in any 5; 10-min cache per user.
- **Tags**: manual + auto (CLIP in admin's browser with label groups; `~` = "none of these"; per-group thresholds; must beat runner-up by 15%; removed auto tags never come back). Fresh uploads are indexed in the uploader's browser.

### Social
Comments with replies (one level) and @mentions; bell has Uploads and Replies & mentions tabs; notifications only go to people who can see the file. 30 comments / 10 min limit; admin can delete and mute.

### Accounts
- **Welcome** (first visit): window over the gallery with 8-column moving collage of top pictures; set own password (+ security questions when sign-ups are on).
- **Profile** (`/gallery/profile`): change password (current required after first set), security questions, sign out everywhere else, replay tour.
- **Sign-ups** (Settings → System → Sign-ups, off by default): username + password + "who are you"; pending users see guest folders only (view-only) or nothing; admin approves (all/guest folders, view-only) or rejects; 3/IP/day, honeypot, max 50 pending, auto-delete after 14 days. On approval the user's open page shows a 🎉 modal and folders open without reload.
- **Forgot password** (only when sign-ups are on): username → 3 security questions → new password.
- Admin: Settings → System → Welcome screen (re-show welcome, bring back reminder).

### Locks
- **Folder locks**: code per folder; grants by admin or by code; changing the code revokes code grants.
- **Scheduled folders**: open at a set time; teaser card or hidden until then.
- **File locks**: files stay in place; for people without access they're heavily blurred (server-side), nameless, no URLs, 🔒 "Tap to unlock". Codes are groups (default code + custom codes). Per-group users see them normally with no notice. Admin unlocks without a code; 🔒 Locked chip lists them all with per-code filter and "Unlock all". Settings → Folders → Locked files manages codes/users.

### Sharing
`/s/<token>` public page, 10 minutes. **Once** (first device to tap keeps it) or **Anyone**. "Tap to view" protects against chat-app link previews. Pictures vanish at expiry; video/audio may finish. Admin list + revoke in Settings → System → Shared links. View-only users and locked files can't be shared.

### Sign-in page
Admin picks pictures (🔑 in lightbox) → moving backdrop on `/login`; optional blur. Public page, so only chosen pictures are ever shown.

### Library maintenance
Upload (with "+ New folder"), folder create/rename (copies files, follows all references), fix file names (clean / camera-style), trash (30 days), archive, duplicates (difference hash), auto-clean (nightly: exact copies → trash, 90%+ alike → archive; never touches versions or anything liked/saved/commented), versions, backups (JSON download, optional history), usage tab.

### Admin panel
Dashboard, Users (profiles with taste, devices, activity), Activity (filters, readable labels), Reports (filters, bulk actions), **Settings** in 4 tabs:
- Folders: Folders · Video thumbnails · Locked files
- Tags: Tags · Auto-tag
- Clean-up: Trash · Archive · Auto-clean (+ Duplicates link)
- System: Backup · Usage · Welcome screen · Sign-ups · Sign-in page · Shared links

Rule agreed with the owner: **new features go into an existing tab**, not a new one.

---

## 9. In-browser ML

- Engine pinned: `https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6/dist/transformers.min.js`, loaded with `import(/* webpackIgnore: true */)`, retries with a different URL on failure.
- Models: `Xenova/clip-vit-base-patch32` (fast) or `…patch16` (more accurate). Directions from different models don't mix; the model is part of the auto-tag "version".
- Nothing is sent to third parties; pictures are read in the browser.

---

## 10. CSP & middleware

- CSP (in `next.config.mjs`) is strict. All pages allow WebAssembly and **only** the exact jsDelivr folder of transformers 3.7.6 plus Hugging Face hosts (for smart search). Admin pages additionally allow `connect-src` to ImageKit (auto-tag reads thumbnails).
- **If the engine version changes, update both `next.config.mjs` (ENGINE) and `lib/clip-client.ts` (ENGINE_VERSION).**
- Middleware only guards specific paths; everything else (e.g. `/api/auth/*`, `/api/share/*`, `/s/*`, `/login`) is public and each API checks the viewer itself.

---

## 11. Conventions & gotchas

- **Don't write TypeScript type guards** (`(x): x is string => …`) for the view-key helpers — they narrow the other branch to `never` and break the build. Use plain `boolean`.
- Next 15 dynamic route params are a Promise: `const { token } = await ctx.params`.
- Every API returns `Cache-Control: private, no-store`.
- Prefer giving the owner **full files** for big rewrites and **find/replace snippets** for small edits; after a big round, check on GitHub that every file actually changed (one round failed because a file was missed).
- Build errors show up in Vercel → Deployments; a failed build leaves the previous version live. Rollback: Deployments → previous → Promote to Production.
- Tables are created lazily; first use of a feature may be slow once.

---

## 12. Decisions taken

- Admin identity stays in env (not the DB).
- Expiry is lazy (no paid cron).
- No paid services. Multiple ImageKit accounts were **declined** (against ImageKit's terms).
- **Email dropped** (Resend needs a domain; Gmail declined by the owner). Password recovery = security questions, only when sign-ups are on; otherwise the admin resets.
- Hugging Face / Grok online APIs not used — private pictures stay private; ML runs in the browser.
- IRC integration dropped (Vercel can't hold a persistent connection; only one-way announcements would be possible).
- shadcn/ui not adopted (would mean rewriting the UI on Tailwind).
- "Locked corner" (moving files into a hidden `_locked` subfolder) was built and **replaced** by in-place file locks. Settings → Folders → Locked files has "Move them back" for any leftovers.

---

## 13. Known limits

- Copied links work only a few hours; renamed files get new URLs.
- Blur/expiry/lock safety relies on "Restrict unsigned image URLs" being ON.
- Search/For you/tag counts use a 2-minute library cache.
- Auto-tag is good at broad things (setting, framing, colour), weak at fine garment differences; review with Preview first.
- Duplicate finding can't compare videos by look (only exact bytes); crops/rotations rarely match.
- Some phone videos (HEVC) may not decode in Chrome for thumbnails — use Safari for those.
- Share expiry stops new viewers; anyone who opened it can still screenshot.
- The view-only mode can't prevent screenshots.

---

## 14. Status at hand-off

**Confirmed working by the owner:** core gallery, admin, ImageKit migration, the whole earlier feature set ("sab check kar lia hy sahi hy"), welcome modal look, Similar + Smart search, share links, sign-in page pictures.

**Delivered, no test report yet:**
- Upload/new-folder instant appearance (`lib/recent.ts`)
- Sign-ups, approvals, guest folders, approval 🎉 modal
- Security questions / forgot password
- Upload-time indexing, For you on embeddings, videos in Similar/Smart search/auto-tag
- In-place file locks, 🔒 Locked view and filters, lock badge position fix
- Video thumbnail timeout fix (latest round)

**Ideas backlog (not built):** auto albums (clusters), "best first" quality score, keyboard focus-trap for pop-ups, moving the Welcome panel to the Users page, multi-storage (own storage + ImageKit delivery), sensitive-content filter, captions.

---

## 15. Working with this project

1. Edit in github.dev, commit → Vercel builds automatically.
2. Watch the build in Vercel → Deployments; red line = paste it to whoever is helping.
3. After deploy, test in two browsers (admin + a normal user).
4. Database inspection: Neon → SQL Editor. Useful resets:
   - Show welcome again: `UPDATE gallery_users SET welcome_seen_at = NULL WHERE username = 'x';`
5. Take a backup weekly: Settings → System → Backup (contains password hashes — keep private).