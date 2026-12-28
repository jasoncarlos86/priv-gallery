# Private Gallery

A private, invite-only gallery for photos, videos and audio — built with Next.js, ImageKit and Neon Postgres, designed to run entirely on free tiers.

The admin uploads and organises media; invited users browse only what they're allowed to see. Pictures never leave your own services: even the image-recognition features run in the browser.

## Features

**Browsing**
- A pin wall that opens on "For you", with a folder shelf, pins, grid or list, and infinite scroll
- Press a picture and keep going: "More like this" under every picture, with a trail back
- Today's reel: ten pictures you haven't opened yet, new each day
- One-press Save to the last board you used, boards you can keep private or share, favourites
- Light, dark or automatic theme
- A guided tour that lights up one part at a time, for the gallery, boards and admin. Replay it from the ? button

**Finding things**
- Search by name and folder
- **Smart search** — describe a picture in words ("red dress in a garden")
- **Similar** — pictures that look like this one
- **For you** — personal picks from what each person likes and looks at
- Tags, including **auto-tags** from an image model running in the admin's browser

**Access & privacy**
- Per-user folder access, view-only accounts, expiring accounts
- Folder locks with codes, folders that open on a schedule
- **Locked files** that stay in place, blurred until unlocked, with per-user exceptions
- Optional sign-ups with admin approval and guest folders
- Signed, expiring media links; 10-minute public share links (one-time or open)
- Security questions for password reset (when sign-ups are enabled)

**Boards**
- Boards, their locks and who may see them live in the database. In ImageKit all files sit at the top level, apart from hidden folders for trash, archive, thumbnails, inbox and members' uploads
- Settings, Empty ImageKit folders brings existing files out of their folders. New uploads follow every night

**Cloudflare R2 (optional second storage)**
- Files go to ImageKit first. R2 takes over by itself when ImageKit is full, turns a file down, or the file is too big for it (videos and audio up to 2 GB, pictures up to 60 MB). Nobody sees a difference
- The bucket stays private; every file opens through a signed link that runs out. For pictures in R2 the gallery makes its own small, large and blurred copies
- Settings, Cloudflare R2: how full both are, a connection check, "Always R2", and moving existing files over. At 80% full, the biggest ImageKit files move by themselves at night
- Setup: make a private bucket and an R2 API token with Object Read & Write for it, set the four variables, add the CORS rule shown in Settings, then press Check the connection
- **Preview** (admin, next to Select) shows the gallery exactly as another person gets it. **Lock and hide** leaves no sign of a file for others: no blur, no lock, no count
- Free limits: Settings, Storage and health, Usage shows storage and bandwidth of every ImageKit account, and R2's storage, uploads and views. Admins get a notice at 70, 85 and 95%. At 95% R2 stops taking files, or stops opening them when views run out, so it doesn't go over the free amount. This needs `CLOUDFLARE_ANALYTICS_TOKEN` (Account Analytics, Read)
- When ImageKit's free month is used up it stops showing files. The gallery notices, tells everyone when they come back, and once ImageKit opens moves everything to R2 by itself during visits. Usage has the switch

**Friends' accounts**
- A friend's own ImageKit account can appear as a folder called `@name`, set with numbered environment variables; nothing is copied
- Nothing in a friend's account is ever changed; putting their file on another board only writes to the database. Private files and folders starting with `_` stay out

**Admin**
- Dashboard, users, activity log, reports
- Upload, move, rename, trash and archive; duplicate finder and nightly auto-clean
- Video thumbnails generated in the browser
- Self-care: a nightly clean-up that also runs on the next visit if a night is missed (Settings, System health)
- JSON backups

## Stack

- [Next.js 15](https://nextjs.org) (App Router, TypeScript)
- [ImageKit](https://imagekit.io) for storage and delivery
- [Neon](https://neon.tech) Postgres with **pgvector**
- [Vercel](https://vercel.com) for hosting and the nightly cron
- [transformers.js](https://huggingface.co/docs/transformers.js) + CLIP, in the browser

## Getting started

### 1. Services

1. **ImageKit** — create an account and note the public key, private key and URL endpoint.
   In ImageKit settings, turn on **"Restrict unsigned image URLs"** once the app is running (all app links are signed).
2. **Neon** — create a Postgres database and copy its connection string.
   The app enables `pgvector` itself (`CREATE EXTENSION vector`); if your role can't, run that once in Neon's SQL editor.
3. **Vercel** — import this repository.

### 2. Environment variables

Copy `.env.example` to `.env.local` for local work, and add the same values in Vercel → Settings → Environment Variables.

| Variable | Required | Description |
|---|---|---|
| `IMAGEKIT_PUBLIC_KEY` | yes | ImageKit public key |
| `IMAGEKIT_PRIVATE_KEY` | yes | ImageKit private key |
| `IMAGEKIT_URL_ENDPOINT` | yes | e.g. `https://ik.imagekit.io/your_id` |
| `IMAGEKIT_FOLDER` | yes | Gallery root inside ImageKit, usually `/` |
| `DATABASE_URL` | yes | Neon connection string |
| `IMAGEKIT_NAME_2`, `IMAGEKIT_URL_ENDPOINT_2`, `IMAGEKIT_PRIVATE_KEY_2` | no | A friend's own ImageKit account, shown as `@name`. Next friends: `_3` to `_50`. Keep each friend's number |
| `IMAGEKIT_FOLDER_2` | no | Show only this folder of that account |
| `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | no | Cloudflare R2. All four, or none |
| `R2_LIMIT_GB`, `IMAGEKIT_LIMIT_GB` | no | How much each may hold: 10 and 3 unless set. Change the second when you upgrade ImageKit |
| `CLOUDFLARE_ANALYTICS_TOKEN` | with R2 | Lets the gallery count R2 uploads and views. Read only |
| `IMAGEKIT_BANDWIDTH_GB`, `IMAGEKIT_VIDEO_UNITS` | no | The monthly amounts of the ImageKit plan: 20 and 500 unless set. `_2`, `_3` for the other accounts, as with `IMAGEKIT_LIMIT_GB` |
| `SESSION_SECRET` | yes | Long random string for signing sessions |
| `USERS` | yes | Admin account(s): `username:salt:hash`, separated by `;` |
| `CRON_SECRET` | yes | Protects the nightly auto-clean endpoint |
| `GALLERY_TZ` | no | Time zone for dates, e.g. `Asia/Karachi` |
| `LINK_HOURS` | no | Lifetime block for signed links, 1–24 (default 2) |

#### Creating the admin entry

Passwords are PBKDF2-SHA256 with 310,000 iterations, salt and hash in hex. Generate the `USERS` value with:

```bash
node -e "const c=require('crypto');const s=c.randomBytes(16).toString('hex');const h=c.pbkdf2Sync(process.argv[1],Buffer.from(s,'hex'),310000,32,'sha256').toString('hex');console.log('admin:'+s+':'+h)" 'your-password'
```

Replace `admin` in the output with the username you want. The admin account lives only in this variable — it can't be deleted from the app.

### 3. Run

```bash
npm install
npm run dev
```

Open http://localhost:3000 and sign in as the admin. Database tables are created automatically the first time each feature is used.

### 4. Deploy

Push to the branch Vercel watches. `vercel.json` schedules the auto-clean job nightly; it calls `/api/cron/autoclean` with `CRON_SECRET`.

## Project layout

```
app/
  gallery/          the gallery, lightbox, sheets, profile page
  admin/            dashboard, users, activity, reports, settings
  login/            sign in, create account, forgot password
  s/[token]/        public share page
  api/              route handlers (all run on the Node runtime)
lib/                server and browser helpers (ImageKit, auth, locks, tags, search, ML…)
types/              type declarations
middleware.ts       protects gallery and admin routes
next.config.mjs     security headers and Content Security Policy
vercel.json         cron schedule
```

## Notes

- **Image recognition runs in the browser.** The CLIP model (~150 MB, cached after the first load) is fetched from Hugging Face; the engine is pinned to transformers.js 3.7.6 on jsDelivr. If you change that version, update it in both `next.config.mjs` and `lib/clip-client.ts`, since the Content Security Policy only allows that exact folder.
- **Video thumbnails** are made by the browser from a frame of each video, because ImageKit's video processing isn't available on the free plan.
- **ImageKit's file list lags** behind uploads by a little while; the app keeps a short-lived record of new uploads so they appear straight away.
- **Free-plan upload limits:** 25 MB for images and audio, 100 MB for video.
- **View-only mode is best-effort.** It blocks downloads and copying in the app, but nothing can prevent a screenshot.
- **Backups** (Admin → Settings → System → Backup) include password hashes — store them privately.

## Security

- Sessions are signed JWTs in httpOnly cookies. They end after 180 days, and an admin's end as soon as the admin password in `USERS` changes.
- `middleware.ts` requires a session for every page and API that isn't public, refuses writes from other sites, and gives each page a one-time script key (Content Security Policy).
- Sign-ins, lock codes, security answers, account changes and share links are limited with atomic counters, so parallel guesses don't get extra tries.
- Changing a password needs the current one, except in the first 15 minutes after signing in with one the admin gave.
- All media links are signed and expire.

 If you find a security issue, please report it privately rather than opening a public issue.

## Documentation

A full hand-off — architecture, database tables, every feature, decisions and known limits — is in [docs/handoff.md](docs/handoff.md).

## License

Private project. All rights reserved unless a license file says otherwise.
### Managed ImageKit storage pool (staging proof of concept)
See [the technical report and deployment checklist](docs/imagekit-pool-report.md). This opt-in feature requires authorized dedicated accounts, the database and live staging validation.
