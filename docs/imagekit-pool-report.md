# Priv Gallery: managed ImageKit storage federation
## Engineering proof of concept
**Finding:** A gallery can federate independently authorized ImageKit accounts at the application layer using account-scoped upload authorization, stable logical asset IDs, a central ownership index and account-specific delivery credentials. This is a storage federation, not native ImageKit clustering, replication, bandwidth aggregation or a way to override plan restrictions. Provider approval and live tests are required.

### Audit of the supplied implementation
- Numbered environment variables were consumed by `lib/connected.ts` as read-only friends' accounts; they did not participate in uploads.
- Admin and inbox upload signatures, personal-board uploads, thumbnail writes and usage queries used the original credentials.
- Board metadata already separates displayed path from physical path via `file_places`. This is the appropriate extension point. Existing primary media IDs and paths must not be rewritten unnecessarily.

### Implemented proof of concept
- Explicit opt-in `IMAGEKIT_POOL_ENABLED=true`; accounts 1–50, skipping incomplete or duplicate configurations. In enabled mode numbered accounts are dedicated writable storage nodes, not friends' mounts.
- Account selection is primary-first, with an optional known per-node upload ceiling (bytes) and per-file exclusion of nodes that return a definite capacity rejection. No automatic retries on timeout, ambiguous network failures, 429, unauthorized requests or 5xx, except an explicit 507 response. This protects against duplicate creation and does not evade rate limits. Confirm actual provider error codes before expanding the classifier.
- Server issues account-specific V2 upload JWT and an application completion ticket. Browser sends file bytes directly to ImageKit, not through Vercel. Root names are random and never overwritten; signed fields restrict folder, visibility and size/MIME. Completion verifies provider ID, path, length and private flag before registering.
- `file_places.file_id` holds `p<slot>_<providerId>` for new pooled assets. `real_path` contains a location identifier with a hash of the account endpoint and public key plus the physical root filename. Both identify the same storage account; changing credentials or slots does not silently reassign older files. Private keys remain in Vercel.
- Virtual board name and path stay in the same DB table, and delivery uses the owning account's SDK. Managed asset move/rename changes only the virtual location. Registered pool assets with hidden virtual paths remain logically hidden; purge targets the owning account and exact provider ID.
- Browser-generated posters can live in a different account from their source. New pooled videos use their logical ID for a stable poster key. Posters are stored physically at the account root and virtually under /_posters.
- Existing primary ordinary-gallery media: the existing admin flatten workflow can move nested files to the actual account root in pool mode, preserving original IDs and logical boards. A root collision pauses migration. The workflow does not delete folders in pool mode. Nightly migration requires a second explicit switch.
- Admin-only GET /api/admin/pool returns configured node names and counts; ?probe=1 adds a live basic readability probe. It is not a capacity or billing dashboard.

### Vercel setup / test deployment
1. Back up the database, code and ImageKit assets independently. Create a preview deployment with a separate Neon database and dedicated test ImageKit accounts. Never use production-only database credentials in a shared preview.
2. Extract the ZIP into a directory; upload the contents (including hidden files) to the repository root. GitHub's web upload accepts extracted files, not a ZIP as a source tree. Keep existing Vercel secrets private.
3. Maintain the unsuffixed variables IMAGEKIT_PUBLIC_KEY, IMAGEKIT_PRIVATE_KEY, IMAGEKIT_URL_ENDPOINT. Configure IMAGEKIT_NAME_2, IMAGEKIT_PUBLIC_KEY_2, IMAGEKIT_PRIVATE_KEY_2, IMAGEKIT_URL_ENDPOINT_2 as shown in the screenshot. Set IMAGEKIT_POOL_ENABLED=true. Do not repurpose an existing friends' account with live cN_ references. Leave IMAGEKIT_FOLDER unchanged to preserve virtual board paths; new managed media always lands in the true physical root. Keep numbered slot assignments and endpoint/public key identity stable.
4. Set IMAGEKIT_MAX_UPLOAD_BYTES and IMAGEKIT_MAX_UPLOAD_BYTES_2 only if required; use known contractual/provider limits rather than guessing. For a controlled routing test, set the primary ceiling artificially small on the test deployment. Do not fill an account or incur unwanted charges to simulate a rejection.
5. Sign in as an admin and visit /api/admin/pool?probe=1. Confirm both accounts appear and read successfully. Upload a small image and a larger test file. Confirm the provider root location, private flag, file_places rows, logical placement and correct signed delivery. For thumbnails, use a video whose chosen frame can be captured locally; lower the primary test ceiling if needed to validate routing. Verify actual generated image and its independent account.
6. Test admin moves, locks, rename, share, trash/restore and permanent deletion with disposable assets. Confirm the underlying file stays at root until purge. Previously issued signed URLs may remain valid until their expiration; logical state cannot revoke an already issued provider URL instantly.
7. Run the existing Settings flatten panel only after checking database backup and provider inventory. Test one ordinary legacy folder in staging first. For scheduled migration explicitly set IMAGEKIT_POOL_MIGRATE_LEGACY=true AFTER validating the manual workflow. Compare original IDs and counts and open existing favorites/boards. Retain folders and backups.
8. Test a definite 413/507 with a provider-approved mock/test response. Confirm alternate authorization. A timeout must stop, not resend bytes. On an accepted upload with failed completion, the browser stores a signed ticket in localStorage under priv-gallery-pool-pending:<raw id>. An administrator can retry only completion by POSTing its stored JSON with op:"complete" to /api/admin/pool while the ticket is valid. Do not share tickets; manually reconcile orphan assets if expired.

### Not yet production-certified / limitations
- Audio/other uploads, personal board uploads and external inbox integrations retain their pre-existing primary-account contract. Legacy hidden folders (trash, archive, posters, inbox and member uploads) are not mass-migrated; existing secondary-account content is not imported. Both require dedicated ownership/ACL migration with their respective metadata tables. Existing primary normal-gallery migration is code-reviewed but not verified against live assets.
- Pool is not RAID, replication or high availability for previously written assets: if the owning account becomes unavailable, a second account cannot serve that asset unless a separate replication system exists. Primary legacy inventory requests can still fail during an outage. No automatic cross-account copying.
- No global distributed capacity reservation, automatic billing/usage API integration, background ticket reconciliation, or independent health circuit breaker. Account exclusions apply to the current upload. Verify provider-specific error codes, privacy support across media types and exact V2 field behavior live.
- The standard admin image/video upload path and poster path are implemented; other clients and old signed URL revocation need further integration before production rollout. The upload ticket recovery is manual. Gallery database location rows are included in the existing core backup, but asset files are not.
- Removing the flag stops new managed writes but does not safely roll back data already pooled. Retain this release and configured credentials once any pooled file exists. Do not downgrade without reconciling or exporting pooled data.
- No live ImageKit/Vercel/Neon data was accessed or changed. The ZIP is a staging candidate rather than an instruction to deploy immediately to production.

### Official references
- https://imagekit.io/docs/api-overview
- https://imagekit.io/docs/api-reference/upload-file/upload-file-v2
- https://imagekit.io/docs/dam/upload-assets
- https://imagekit.io/docs/dam/manage-assets
- https://imagekit.io/docs/integration/react
