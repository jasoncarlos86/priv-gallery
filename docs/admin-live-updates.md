# Admin live updates and duplicate review

## Install
Extract the changed-files archive at the existing Priv Gallery repository root, preserving paths, and deploy through the normal Vercel workflow. No new environment variables, dependencies, or manual schema migration are required. This patch assumes the existing app schema and authorization configuration. It does not change ImageKit storage routing.

## Duplicate review
- Keep the current review results mounted when matching, syncing or scanning.
- After a successful trash, link or ignore response, patch the affected group immediately. Failed trash items are retained.
- Recompute the full set in the background, preserving unaffected groups and existing selections where their items persist.
- Version linking uses one atomic SQL UPSERT rather than separate DELETE and INSERT operations.
- Refresh from other sessions when the authenticated admin revision changes.

## Live updates
- The authenticated admin live endpoint reads database counters and recent activity every eight seconds in a visible tab. It never lists ImageKit files.
- Admin updates display a badge, notification panel, and transient toast. Reports, activity and inbox panels respond to changes.
- Gallery note revisions are checked every ten seconds; full authorized notifications are fetched only on a revision change or periodic reconciliation. New upload previews check every minute.
- Inbox count checks retain a provider-backed fallback. When safe, the loaded inbox prefix is reconciled without clearing cards or resetting scroll; active selections/viewers defer the refresh. Very large loaded prefixes (over 5,000) are left intact.
- Polls pause in hidden tabs and resume on focus. These are near-real-time in-app updates, not WebSocket or OS push notifications. Actual arrival depends on API latency, polling cadence and provider indexing. The activity feed returns the latest 12 events each check; full activity history remains available.

## Production acceptance checks
1. Open Duplicates in two admin tabs. Trash a selected file in one. Confirm that the other groups remain visible and the other tab updates after a poll.
2. Link versions, including files with an existing version group. Confirm the group updates and the gallery has exactly one primary file for the group.
3. Simulate a failed API request. Verify the file remains and the UI displays the failure.
4. Send a new inbox file, submit a report and create an access request. Confirm badges and activity notifications update without navigation.
5. Verify the gallery inbox does not reset scroll or close an open viewer.
6. Verify a non-admin user cannot access /api/admin/live and only sees their authorized gallery notifications.
7. Check network failures, hidden tabs and reconnection.

Local validation: TypeScript and automated tests; production services and real provider requests require live acceptance testing.
