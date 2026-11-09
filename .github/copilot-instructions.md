# Project instructions

This is a private, mobile-first Russian ChatGPT conversation launcher. Preserve the existing design and static, dependency-free implementation unless asked to change it.

- Serve the existing interface from `dist/`. Canonical menu data is `chats.json` at the root of private `fgolos/compass-data`, branch `main`; do not edit or recreate the old `dist/chats.json` here. Read that repository's AGENTS.md before content edits. Data changes do not require a Vercel deployment.
- For requests to change categories, links or card order, edit only the relevant JSON entries. Preserve other entries, exact URLs, stable group IDs and array order.
- Never invent a chat ID or silently use a duplicate URL for a different chat. Ask if a required URL is missing.
- Render user-editable text with textContent, not unsanitized HTML. Accept only valid HTTPS links.
- Keep comfortable touch targets and iPhone compatibility. Japanese group is explicitly two columns.
- Changing the menu does not modify the real ChatGPT conversation.
- Run `python3 scripts/validate.py` in compass-data after data edits; review the diff and read back the committed file. For UI edits in this repository also verify in a browser at mobile width.
- Never store secrets in code. Never make this repo or site public without an explicit owner request. Hosting authentication must protect JSON and assets as well as the HTML route.
- Preserve the existing shared persistence: the site loads data via GitHub API and its editor saves to compass-data. A browser localStorage copy is not an acceptable replacement. Preserve conflict handling.
- Do not add frameworks, a database, analytics, a drag-and-drop editor or deployment infrastructure unless needed for the current request.

- Migration to GitHub/Vercel is complete (owner confirmed 2026-11-08). Read AGENTS.md for chat-driven content changes. The retired Sites and OneNote versions must not be used or recreated. Preserve existing Vercel access controls; follow the current deployment configuration for interface changes.
