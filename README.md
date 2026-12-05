# FindBack — NYPO Junior Track 2026

A responsive, vanilla HTML/CSS/JavaScript lost and found board for the NYPO community. It runs directly from the project root and is ready for GitHub Pages. The board uses Supabase for shared data when its CDN and anonymous authentication are available, and keeps the existing local demo as a clearly labeled fallback.

## Run locally

Open `index.html` in a modern browser with an internet connection. No install, build step, or server is required. The page loads the pinned Supabase JavaScript v2 client from jsDelivr and connects to the configured project. If the CDN, anonymous sign-in, or shared listing query is unavailable, the app falls back to the existing local demo and labels that mode. Local demo data is never uploaded to Supabase.

## Publish with GitHub Pages

1. Commit `index.html`, `style.css`, `script.js`, and `README.md` to the root of your GitHub repository.
2. Push the commit to GitHub.
3. In the repository, open **Settings → Pages**. Under **Build and deployment**, select **Deploy from a branch**, choose the branch (usually `main`) and the **/(root)** folder, then save.
4. Open the Pages URL shown in Settings → Pages in a private/incognito window. Confirm the board loads, test a listing and refresh, and check the responsive view.

No deployment or push is performed by this project setup.

## Data and privacy

Shared listings and returned status are stored in `findback_listings`; private claim messages are stored in `findback_claims`. Access is enforced by the existing Row Level Security policies. Listings are publicly readable, while claims are readable only by the claimant and listing owner. Anonymous Supabase sessions persist across refreshes in the browser. Anonymous identities are browser-specific: they do not transfer across devices or separate browser profiles, so a listing owner must use the same browser session to manage their listing and inbox.

When Supabase is unavailable, the adapter uses versioned localStorage keys for the local demo, returned records, local claims, and first-run demo state. These records remain separate from shared data. No phone or email contact fields are collected.

The browser uses only the project's publishable key. Never add a service-role or secret key to this static site.

Photos accept JPG, PNG, and WebP up to 2 MB, are resized to a maximum 1000 px edge, and compressed before saving. In shared mode the compressed image data is saved with its listing; in local mode it remains in browser storage.

## Verify shared mode with two sessions

1. Deploy the site to GitHub Pages, then open the same URL in two independent browser sessions (for example, a regular window and an Incognito window).
2. In session 1, wait for **SHARED BOARD · LIVE SYNC**, then create a Lost listing.
3. In session 2, confirm it appears, then open a Found listing and submit a claim.
4. In session 1, open Claim inbox, confirm the private claim appears, and mark it reviewed.
5. Mark the listing returned in session 1 and confirm it leaves the active board in both sessions.

Each independent browser receives its own anonymous account. Ownership stays with the browser session that created the listing; an anonymous identity does not automatically transfer between devices or browser profiles.
