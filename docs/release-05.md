# Release 05: discovery and administration

Base: main at 8a0bd3214979450e57e2179cac368a03071e33e1.

## Highlights

- Responsive gallery workspace with a collapsible browse rail, masonry, square grid and compact list layouts.
- Month headings are optional in chronological views. Named groups and Grok inbox grouping retain their existing behavior.
- Grouped admin navigation and searchable settings; previous settings deep links resolve to their new location.
- Duplicate review requires all pairs in a group to satisfy the threshold; ignored pairs and linked versions are respected. Visual fingerprints are not proof of identical contents.
- Verify bytes compares full unoptimized originals with SHA-256, up to 32 MiB per file. Larger originals and verification failures require human review. No candidates are preselected for Trash. For larger libraries, comparisons run in a browser worker.
- Auto-clean no longer automatically archives visual look-alikes. It may move eligible same-folder copies to recoverable Trash only after byte verification; locked files, saved/commented files and versioned files are excluded from automatic action. It does not rewrite user engagement history.
- For you prioritizes unseen files, uses recent viewing history and dislike signals, spaces repeated folders and visual fingerprints, and uses stable tie-breaking. The Refresh picks action requests a new ranking. Ranking is best-effort across serverless instances, not a persistent recommendation snapshot.

## Deployment

No new dependencies or environment variables are required. No manual migration or re-index is necessary. For changed files, upload their repository-relative paths in one commit to main. Existing data and app configuration remain in place. Back up before deploying any production change.

## Production smoke check

1. Open gallery on desktop and phone; check Browse, search, media filters, layout switch, Groups and month toggle.
2. Open an image and video from masonry and list; check keyboard navigation, favorite quick action and selection.
3. Sign in as a restricted user and confirm folder and file locks still apply.
4. Open For you, interact with media, refresh picks and scroll multiple pages.
5. Open Admin Dashboard, Users, Duplicates and Settings. Test old settings URLs such as /admin/settings?tab=system&sub=signups.
6. In Duplicates, scan for new files, test filters and compare two known identical originals. Check that no trash is preselected and that distinct files are reported as different. Run Auto-clean in preview/report mode first.
7. Check Grok inbox filing and verify backup and trash/recovery remain available.

Local tests are synthetic; the live production database, media provider and device-specific rendering require the above smoke checks.
