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
- Vercel deploys must use `dist` as output and no build step. Before connecting Git or making the first deployment, enable Deployment Protection for All Deployments with Vercel Authentication on Production and Preview. Verify `chats.json`, assets, and generated deployment URLs are protected; never create shareable links or bypasses.
- The Vercel project must be created without deploying first, then protected, then connected to the private GitHub repo. Keep the existing Sites URL and deployment active until the protected Vercel site is verified on iPhone.
- A browser localStorage copy is not an acceptable replacement for shared, durable data. Discuss persistence and conflicts before adding a multi-device editor.
- Do not add frameworks, a database, analytics, a drag-and-drop editor or deployment infrastructure unless needed for the current request.
