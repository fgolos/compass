# Project instructions

This is a private, mobile-first Russian ChatGPT conversation launcher. Preserve the existing design and static, dependency-free implementation unless asked to change it.

- Serve `dist/`; no build required. `dist/chats.json` is the sole content source.
- For requests to change categories, links or card order, edit only the relevant JSON entries. Preserve other entries, exact URLs, stable group IDs and array order.
- Never invent a chat ID or silently use a duplicate URL for a different chat. Ask if a required URL is missing.
- Render user-editable text with textContent, not unsanitized HTML. Accept only valid HTTPS links.
- Keep comfortable touch targets and iPhone compatibility. Japanese group is explicitly two columns.
- Changing the menu does not modify the real ChatGPT conversation.
- Run `python3 scripts/validate.py` after data edits; review the diff. For UI edits also verify in a browser at mobile width.
- Never store secrets in code. Never make this repo or site public without an explicit owner request. Hosting authentication must protect JSON and assets as well as the HTML route.
- A browser localStorage copy is not an acceptable replacement for shared, durable data. Discuss persistence and conflicts before adding a multi-device editor.
- Do not add frameworks, a database, analytics, a drag-and-drop editor or deployment infrastructure unless needed for the current request.

- Migration to GitHub/Vercel is complete (owner confirmed 2026-11-08). Read AGENTS.md for chat-driven content changes. The retired Sites and OneNote versions must not be used or recreated. Preserve existing Vercel access controls; deploy dist without a build step.
