---
status: accepted
---

# The notebook is kept in the browser, not on the server

Visitors want to keep their notes and saved charts without a login. hora has no accounts, no database and no request bodies (every route is a GET, ADR 0007), and notebooks will hold other people's birth data. hora keeps each notebook in the visitor's own browser and moves it between machines as a file the visitor exports and imports.

## Decision

- **Storage:** the browser's IndexedDB for this site, one notebook shared by `/en/` and `/hu/`. Nothing in it is sent to hora. The script asks for persistent storage, and the page says when the notebook was last exported, in the error colour when never or over 30 days ago (issue #327): browsers may clear site storage (Safari does after 7 days without a visit), so the exported file is the only lasting copy.
- **Moving it:** export downloads `hora-notebook.json` (`"version": 1`); import replaces the notebook, after an in-page warning that offers an export first. The visitor puts the file where they like, a synced folder included. A web page cannot write to a folder of its own choosing (`~/hora-charts`): only Chromium desktop browsers can, through a folder the user picks, so no folder link in v1.
- **Untrusted content:** notes are plain text, shown as text only. A saved chart's link must be a hora chart URL (`/{lang}/chart?…`, stored without the language). An import over 16 MB, or one with a link or field that fails these checks, is rejected whole.
- **JavaScript:** the notebook is plain first-party JavaScript, no WebAssembly (it uses no Rust chart code, and wasm would need a JavaScript loader, a build target and `'wasm-unsafe-eval'`). This amends ADR 0006: a feature whose data never leaves the browser may need JavaScript. Its controls ship `hidden` and the script reveals them, so without scripts the feature does not appear; the notebook's own URL then says, in both languages, that it needs JavaScript.

## Considered options

- **On the server behind a secret link** (a 256-bit token, only its hash stored, `no-referrer`, `noindex`, `no-store`): works on every device with no step, but makes hora a GDPR controller of third-party birth data and adds the first POST route (CSRF, body limits), a database, backups, quotas and deletion. The link would still pass through Cloudflare and sit in browser history. Revisit only if visitors ask for automatic sync.
- **The notebook inside the link's `#fragment`:** never reaches a server, but every edit makes a new link, old links keep stale copies, and notes are limited to a few KB.
- **WebAssembly:** see above.
