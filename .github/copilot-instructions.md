# Project instructions

This is a private, mobile-first Russian ChatGPT conversation launcher. Preserve the existing design and the dependency-free implementation (static `dist/` plus two Vercel serverless functions in `api/`) unless asked to change it.

- Serve `dist/`; no build required. Content lives in the separate private repo `fgolos/compass-data` (`chats.json` on `main`); this repo contains only the UI and API. `api/load`/`api/save` read and commit that file through the GitHub API using the server-side `GITHUB_TOKEN`.
- For requests to change categories, links or card order, work in `compass-data` (see its AGENTS.md), editing only the relevant JSON entries. Preserve other entries, exact URLs, stable group IDs and array order.
- Never invent a chat ID or silently use a duplicate URL for a different chat. Ask if a required URL is missing.
- Render user-editable text with textContent, not unsanitized HTML. Accept only valid HTTPS links. Server-side validation in `api/_lib.js` must stay equivalent to `scripts/validate.py` in `compass-data`.
- Keep comfortable touch targets (44 px minimum) and iPhone compatibility. The launcher is a compact grouped list: 44 px rows, no card subtitles, tabs jump-scroll to groups (no filtering, no scrollspy — nothing in the sticky toolbar moves on its own during scroll).
- Changing the menu does not modify the real ChatGPT conversation.
- Run `python3 scripts/validate.py` (in `compass-data`) after data edits; review the diff. For UI edits verify in a browser at mobile width; functions can be tested via `npm run dev` (fast, zero-dependency) or `npm run dev:vercel` (slower, closer to production). For local development copy `.env.example` to `.env` (`COMPASS_LOCAL_FILE=local/chats.json`) so load/save use a gitignored local copy instead of committing to `compass-data`; the variable is ignored on Vercel deployments (production and preview — ephemeral filesystem; use `COMPASS_BRANCH` with a test branch for previews). Note `vercel dev` reads `.env` (not `.env.local`), and a present `.env` replaces the cloud Development env vars. `package.json` holds only scripts — keep it dependency-free.
- Never store secrets in code. Never make these repos or the site public without an explicit owner request. Hosting authentication must protect the API routes and assets as well as the HTML route. The `GITHUB_TOKEN` in Vercel must stay scoped to `compass-data` only.
- A browser localStorage copy is not an acceptable replacement for shared, durable data. Content persistence goes through GitHub commits with blob-SHA conflict detection (409 on stale saves).
- Do not add frameworks, a database, analytics, a drag-and-drop editor or deployment infrastructure unless needed for the current request.

- Migration to GitHub/Vercel is complete (owner confirmed 2026-11-08). Read AGENTS.md for chat-driven content changes. The retired Sites and OneNote versions must not be used or recreated. Preserve existing Vercel access controls; deploy dist without a build step.
