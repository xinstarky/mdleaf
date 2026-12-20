# Mdleaf — a lightweight Markdown compiler and editor

[中文](README.md) · English

Current version: **v1.3.0** · See [CHANGELOG.md](CHANGELOG.md).

A zero-runtime-dependency TypeScript Markdown kernel (**CommonMark 0.31.2** + **GFM**) with official plugins, a CLI, and a Tauri 2 desktop editor (Windows, Chinese/English UI). The architecture is a small unified AST core with plugin hooks.

## Repository layout

```
packages/core      @mdleaf/core      tokenizer → AST → transforms → renderer → sanitizer
packages/plugins   @mdleaf/plugins   official plugins
packages/cli       @mdleaf/cli       mdleaf CLI (html / ast)
apps/editor        @mdleaf/editor    split-pane editor shared by browser and desktop
apps/desktop       @mdleaf/desktop   Tauri 2 desktop shell
tooling/                             spec corpus runners, no-DOM guard, benchmarks, static server, release scripts and license server
```

## Requirements

- Node.js >= 22.18
- pnpm 12.26.0 (`corepack enable` or `npm install -g pnpm@12.26.0`)
- Desktop builds: Rust stable and [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/); Windows needs WebView2 (included in Windows 11) and, for installers, the NSIS toolchain
- Batch PDF export (desktop): requires a locally installed Edge or Chrome browser (Edge ships with Windows 11)

## Quick start

These build steps are for internal developers inside the private repository (repository access required); end users get installers or the portable build from the purchase platform and do not need to build locally. Only Windows artifacts are offered for now (NSIS installer and portable `mdleaf.exe`).

```bash
git clone ssh://git@127.0.0.1:2222/xinstarky/mdleaf.git
cd mdleaf
pnpm install
pnpm build          # build in dependency order (core → plugins → cli/editor)
pnpm test           # unit tests + CommonMark spec + GFM gate
pnpm test:e2e       # Playwright browser E2E (build the editor first)
pnpm typecheck
pnpm lint
pnpm version:check  # check versions across packages, desktop config and READMEs
```

Other scripts (`check:specs`, `check:no-dom`, `check:unused`, `check:audit`, `bench`, etc.) are listed in the root `package.json`.

## Usage

`@mdleaf/core` is **not published to npm yet** and is only linked inside the workspace via `workspace:*`; build locally or vendor it to use it elsewhere.

```ts
import { createProcessor, gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: gfm() });
processor.toHtml('# Title\n\n- [x] task\n');
```

Official plugins: `container` / `heading-ids` / `toc` / `frontmatter` / `footnote` / `math` / `mermaid` / `wikilink` (the `standard()` preset combines `container` + `heading-ids` + `toc` + `frontmatter` + `footnote`; enable `math`, `mermaid` and `wikilink` separately). Raw HTML is escaped by default and URLs go through a protocol allowlist; only fully trusted content should use `html: 'allow'`.

CLI (inside the repo, run `pnpm build` first, then `pnpm --filter @mdleaf/cli exec mdleaf ...` or `node packages/cli/dist/cli.mjs ...`):

```bash
mdleaf html README.md --gfm --out docs/
mdleaf html note.md --gfm --plugin container --plugin footnote --watch --out note.html
mdleaf ast note.md --pretty
cat note.md | mdleaf html --html allow --no-sanitize   # trusted content only
```

With a single input, `--out` is a filename; with multiple inputs it is a directory. `--plugin` can be repeated. Use `--html allow` and `--no-sanitize` only for fully trusted content.

## Editor highlights

- **Split-pane live preview**: edit / split / preview views with CodeMirror 6; the preview updates incrementally per top-level block and reuses unchanged DOM; KaTeX math, Mermaid diagrams, code highlighting and copy.
- **Tabs and session restore**: multi-tab editing, command palette, focus mode and full session restore across restarts; autosave, recent files and close confirmation.
- **Outline, sidebar and sync**: resizable sidebar with pinned cards (outline, document info, knowledge); outline navigation and filtering, editor/preview scroll sync; the status bar shows word/line counts, task-list completion and writing-goal progress.
- **Document info (frontmatter)**: visually edit title, tags, date and custom fields while preserving comments and unknown fields; changes are written as a minimal diff and can be undone.
- **Table editing and CSV to table**: visual row/column editing, per-column alignment and pipe escaping; convert CSV text into a GFM table and insert it (undoable, with live preview).
- **Snippet completion and Markdown check**: type `:note`, `:table` and similar triggers for snippet completion; real-time checks for missing heading spaces, empty headings, skipped levels, unclosed fences, empty links, blockquote spacing and consecutive blank lines, shown with wavy underlines and jump-to-issue.
- **Translation and bilingual export**: configure an OpenAI-compatible API (base URL, key, model, target language, glossary, with built-in provider presets and model listing); translate a selection or the whole document, batch-translate tabs, cache translations, compare original/translation in the preview, and export side-by-side bilingual static HTML; content is sent only when you trigger translation. When the API key, API address or model is missing, a dialog guides you to Settings → Translation & AI and focuses the missing field (local services such as Ollama, LM Studio and local/private-network endpoints still work without an API key).
- **AI writing and document Q&A**: Polish, Rewrite, Summarize, Proofread and Continue with streaming output, diff review before applying, a document Q&A sidebar and custom prompt templates; content is sent only when you explicitly run an action. Missing service configuration triggers the same dialog and settings shortcut.
- **Local history**: snapshots are kept after about 30 seconds of typing pause, on manual save and before restore; up to 30 per document, stored only in local IndexedDB.
- **Export and print**: standalone HTML (with local images inlined on desktop), Default / Warm paper reading / Dark presentation theme templates with table-of-contents, header/footer and paper options, in-app print preview and Save as PDF, Word (DOCX), EPUB 3, and batch export of the workspace to HTML/PDF (PDFs are generated by a locally installed Edge or Chrome in headless mode).
- **Publishing and sharing**: export the workspace as a single-directory static site (wiki links rewritten to relative links, local images inlined) and share it via the built-in LAN static file server.
- **Knowledge management**: `[[wiki links]]`, frontmatter and inline tags, sidebar tag/backlink cards, and a knowledge graph exportable as SVG.
- **Images**: paste or drop images to save them to an `assets/` folder beside the document (readable names, duplicate handling, WebP compression for large images); rename from the preview context menu and update references.
- **Document templates**: built-in weekly report, technical doc, reading notes and paper templates, plus custom templates with `{{variable}}` rendering.
- **Presentation and read-aloud**: presentation mode turns the document into full-screen slides split by thematic breaks (falling back to H1/H2 when the document has no thematic break); TTS uses the local Web Speech API for the selection or whole document, with pause and stop.
- **Folder workspaces (desktop)**: remember the last workspace, browse and create/rename/delete/drag-move Markdown files in a directory tree, detect external changes and reload, and use advanced search (regex, whole word, filename filter) with batch replace.
- **Desktop integration**: system tray, optional close to tray (off by default; enable in Settings), always on top, single-instance focus, file associations (`.md` / `.markdown` / `.mdx`) and a portable data directory (`mdleaf-data/`).
- **Themes and custom CSS**: ten built-in themes (Light, Dark, Paper, Sage, Midnight, Mocha, Sakura, Sea Salt, Dusk, Forest) plus Follow system and typography settings; import custom CSS under Settings → Appearance to layer styles (with `@import`, external `url()` and similar constructs removed first).
- **Remote-content protection**: the main preview, translated preview, presentation mode, history, translation/AI dialogs and AI document chat block remote resources using `http://`, `https://` or protocol-relative URLs by default (images, media/embed elements, SVG resource references, link `ping`, remote form `action`/`formaction`, `link[imagesrcset]`, SVG `<script>` resource references and external `url()`/`@import` in inline styles), removing them before insertion into the DOM to prevent IP and reading-time leaks when opening untrusted documents or model output; the switch can be disabled under Settings → Security. The desktop CSP additionally blocks plaintext HTTP remote images even with the switch off, while HTTPS remote images remain governed by the switch. Exported HTML / PDF / EPUB / static sites keep the document's original remote image URLs (see [PRIVACY.md](PRIVACY.md)).
- **License and activation**: a 14-day full-feature trial starts when you first agree to try it, then read-only on expiry; the license panel supports activation, days remaining and device deactivation/transfer. New desktop activations bind to a hardware-derived device identifier, so copying portable app data to another machine does not carry the license or trial over. License-locked actions show a dialog with a one-click jump to Settings → License.
- **Version updates**: checks the update manifest at startup and at most once every 24 hours (auto-checks only read version info; they never download or install automatically); the manifest must carry a valid offline ECDSA P-256 signature verified with the embedded public key, and unsigned or tampered manifests are rejected. When a new version is available a banner appears, and Settings → Updates shows release notes and an **Update now** action that downloads inside the app, verifies SHA-256, overwrites the installed/portable app and restarts (the browser build still offers installer/portable download links); you can also skip that version or check manually from the command palette.

See [CHANGELOG.md](CHANGELOG.md) or the source for implementation details and the full change history.

## Tests and metrics

- `pnpm test`: 138 test files, 1635 cases, covering the full CommonMark comparison, the official GFM corpus gate and incremental-vs-full parsing comparisons; `pnpm test:e2e` adds 39 Playwright browser end-to-end flows.
- CommonMark exact match rate **652/652 (100%)**. With GFM enabled it is 641/652: 5 Autolinks cases (GFM semantics differ) and 6 tagfilter cases (the `<` of nine raw tags is escaped); disabling tagfilter restores 647/652, and `gfm-spec.test.ts` pins that attribution case by case.
- Official GFM corpora (`pnpm gfm:corpus`; `pnpm test` runs the same gate): `gfm-spec.txt` **661/670**, `gfm-extensions.txt` **23/30**. These follow cmark-gfm upstream corpora and official runner semantics: exactly 32 backticks open a block, example numbers increment before the `disabled` check, `→` becomes a TAB on both sides, `<IGNORE>` passes, `--no-normalize` exact equality, per-example extensions from the fence tag; they are **not** a certification of GitHub production behavior, and `spec.txt` is based on CommonMark **0.29** (the remaining 9 Emphasis failures follow from that version difference). Every remaining failure and its reason is registered in `tooling/test-utils/fixtures/gfm-exclusions.json`.
- 255 named entities are built in (not the full HTML5 set); spec runs deliberately use `sanitize: false`.

## Development and release

The repo is hosted in a local private Gitea instance and includes a Gitea Actions workflow (`.gitea/workflows/ci.yml`, running lint / typecheck / test / build / audit and e2e on an Actions-capable runner); still run checks locally before committing. The license server URL must be supplied at build time via the `MDLEAF_LICENSE_API_URL` environment variable (an HTTPS domain, never a bare IP; test builds may omit it, but `pnpm ship` refuses to build without it; see [tooling/license-server/README.md](tooling/license-server/README.md)). Release with `pnpm ship "message"`: it runs checks, builds, syncs `mdleaf.exe`, commits and pushes `main` and the version tag to the local Gitea remote, then creates or updates the local Release and uploads the NSIS installer, portable `mdleaf.exe` and other artifacts. See [docs/RELEASE.md](docs/RELEASE.md) for the full process and token setup; see [tooling/license-server/README.md](tooling/license-server/README.md) for the license server and issuing/deactivation/revocation tooling. Both the license signing private key and the update signing private key are kept outside the repository only (defaults: `~/.config/mdleaf/license-keys/private.pem` and `~/.config/mdleaf/update-signing-key.pem`).

## Privacy and security

Mdleaf is local-first with no accounts, telemetry or usage analytics; for license activation, remote images and local data locations see [PRIVACY.md](PRIVACY.md). Report security issues through the purchase platform order channel; see [SECURITY.md](SECURITY.md).

## License

Mdleaf is **proprietary, closed-source commercial software** sold under a **one-time purchase** license; see [LICENSE](LICENSE) and [docs/REFUND.md](docs/REFUND.md).

- **License**: one-time purchase, perpetual license bound to one purchase email; up to **2 devices** may be activated at the same time, with deactivation/transfer between devices.
- **Trial**: a **14-day** full-feature trial starting when you first agree to try it; after expiry the app enters read-only mode until a purchased license is activated.
- **Updates**: updates to existing features are free permanently.
- **Refunds**: full refund without reason within **7 calendar days** of purchase; the license is revoked after a refund.
- **Restrictions**: no resale, rental, or public sharing of license codes or installers; no reverse engineering; do not remove copyright or license notices.
- **Purchase channel**: to be announced.

Third-party component licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The CommonMark / GFM spec corpora come from the CommonMark spec and [github/cmark-gfm](https://github.com/github/cmark-gfm) (the cmark-gfm corpora are CC-BY-SA 4.0); see [tooling/test-utils/fixtures/SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json) for provenance.
