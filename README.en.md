# Mdleaf — a lightweight Markdown compiler and editor

[中文](README.md) · English

Current version: **v1.0.0** · See [CHANGELOG.md](CHANGELOG.md).

Mdleaf is an MIT-licensed, local-first Markdown toolchain:

- A zero-runtime-dependency TypeScript Markdown kernel (**CommonMark 0.31.2** + **GFM**)
- Official plugins, a CLI, and a Tauri 2 desktop editor (Windows, Chinese/English UI)
- No accounts, telemetry, or usage analytics; no user data is collected
- All features are available without any paid, licensed, or restricted functionality

Repository: <https://github.com/xinstarky/mdleaf>

## Repository layout

```text
packages/core      @mdleaf/core      tokenizer → AST → transforms → renderer → sanitizer
packages/plugins   @mdleaf/plugins   official plugins
packages/cli       @mdleaf/cli       mdleaf CLI (html / ast)
apps/editor        @mdleaf/editor    split-pane editor shared by browser and desktop
apps/desktop       @mdleaf/desktop   Tauri 2 desktop shell
tooling/                             spec corpus runners, no-DOM guard, benchmarks, static server and release scripts
```

## Requirements

- Node.js >= 22.18
- pnpm 12.26.0 (`corepack enable` or `npm install -g pnpm@12.26.0`)
- Desktop builds: Rust stable and [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/); Windows needs WebView2 (included in Windows 11) and, for installers, the NSIS toolchain
- Batch PDF export (desktop): requires a locally installed Edge or Chrome browser (Edge ships with Windows 11)

## Quick start

```bash
git clone https://github.com/xinstarky/mdleaf.git
cd mdleaf
pnpm install
pnpm build          # build in dependency order (core → plugins → cli/editor)
pnpm test           # unit tests + CommonMark spec + GFM gate
pnpm test:e2e       # Playwright E2E (the test script rebuilds the editor first)
pnpm typecheck
pnpm lint
pnpm version:check  # check versions across packages, desktop config and READMEs
```

Other scripts (`check:specs`, `check:no-dom`, `check:unused`, `check:audit`, `bench`, etc.) are listed in the root `package.json`.

## Usage

`@mdleaf/core` is currently used inside the workspace via `workspace:*`; build locally or vendor it to use it elsewhere.

```ts
import { createProcessor, gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: gfm() });
processor.toHtml('# Title\n\n- [x] task\n');
```

Official plugins: `container` / `heading-ids` / `toc` / `frontmatter` / `footnote` / `math` / `mermaid` / `wikilink`. The `standard()` preset combines `container` + `heading-ids` + `toc` + `frontmatter` + `footnote`; enable `math`, `mermaid` and `wikilink` separately. Safe by default: raw HTML is escaped and URLs go through a protocol allowlist; only fully trusted content should use `html: 'allow'`.

CLI (inside the repo, run `pnpm build` first, then `pnpm --filter @mdleaf/cli exec mdleaf ...` or `node packages/cli/dist/cli.mjs ...`):

```bash
mdleaf html README.md --gfm --out docs/
mdleaf html note.md --gfm --plugin container --plugin footnote --watch --out note.html
mdleaf ast note.md --pretty
cat note.md | mdleaf html --html allow --no-sanitize   # trusted content only
```

With a single input, `--out` is a filename; with multiple inputs it is a directory. `--plugin` can be repeated. Use `--html allow` and `--no-sanitize` only for fully trusted content.

## Editor highlights

- **Editing and preview**: CodeMirror 6 with edit / split / preview views; the preview updates incrementally per top-level block and reuses unchanged DOM; KaTeX math, Mermaid diagrams, syntax highlighting and code copy.
- **Tabs and sessions**: multi-tab editing, command palette, focus mode, full session restore across restarts, autosave, recent files and close confirmation.
- **Outline and sidebar**: resizable sidebar, outline navigation and filtering, document info and knowledge cards, editor/preview scroll sync; the status bar shows word/line counts, task-list progress and writing-goal progress.
- **Document info (frontmatter)**: visually edit title, tags, date and custom fields while preserving comments and unknown fields; minimal-diff writes and undo.
- **Tables and CSV**: visual row/column editing, per-column alignment and pipe escaping; convert CSV text into a GFM table and insert it with live preview and undo.
- **Completion and linting**: type `:` for snippet completion; live checks for heading spacing, empty headings, skipped levels, unclosed fences, empty links, blockquote spacing and consecutive blank lines, with squiggles and jump-to-issue.
- **Translation and bilingual export**: configure any OpenAI-compatible API (base URL, key, model, target language, glossary, provider presets and model listing); translate a selection or the whole document, batch-translate tabs, cache translations, compare original/translation in the preview, and export side-by-side bilingual static HTML. Content is sent only when you explicitly trigger translation; local and private-network endpoints can work without an API key.
- **AI writing and document Q&A**: Polish, Rewrite, Summarize, Proofread and Continue using the same configuration, with streaming output, diff review before applying, a document Q&A sidebar and custom prompt templates; content is sent only when you explicitly run an action.
- **Local history**: snapshots are kept after about 30 seconds of typing pause, on manual save and before restore; up to 30 per document, stored only in local IndexedDB.
- **Export and print**: standalone HTML (local images inlined on desktop), Default / Warm paper / Dark presentation templates with table-of-contents, header/footer and paper options, in-app print preview and Save as PDF, Word (DOCX), EPUB 3, and batch workspace export to HTML/PDF (generated by a locally installed Edge or Chrome in headless mode).
- **Publishing and sharing**: export the workspace as a single-directory static site (wiki links rewritten to relative links, local images inlined) and share it via the built-in LAN static server.
- **Knowledge management**: `[[wiki links]]`, frontmatter and inline tags, sidebar tag/backlink cards, and a knowledge graph exportable as SVG.
- **Images**: paste or drop images to save them beside the document in `assets/` (readable names, duplicate handling, WebP compression for large images); rename from the preview context menu and update references.
- **Document templates**: built-in weekly report, technical doc, reading notes and paper templates, plus custom templates with `{{variable}}` rendering.
- **Presentation and read-aloud**: presentation mode splits slides by thematic breaks (falling back to H1/H2 when none exist); TTS uses the local Web Speech API for the selection or whole document.
- **Folder workspaces (desktop)**: remember the last workspace, browse and create/rename/delete/drag-move Markdown files, detect external changes and reload, and search (regex, whole word, filename filter) with batch replace.
- **Desktop integration**: system tray, optional close to tray, always on top, single-instance focus, file associations (`.md` / `.markdown` / `.mdx`) and a portable data directory (`mdleaf-data/`).
- **Themes and custom CSS**: ten built-in themes (Light, Dark, Paper, Sage, Midnight, Mocha, Sakura, Sea Salt, Dusk, Forest) plus Follow system and typography settings; import custom CSS under Settings → Appearance (with `@import`, external `url()` and similar constructs removed first).
- **Remote-content protection**: by default, the main preview, translated preview, presentation mode, history, translation/AI dialogs and AI chat remove remote resources using `http://`, `https://` or protocol-relative URLs before inserting them into the DOM; it can be disabled under Settings → Security. The desktop CSP additionally blocks plaintext HTTP remote images. Exported files keep the document's original remote image URLs (see [PRIVACY.md](PRIVACY.md)).
- **Optional updates**: enabled only when built with `MDLEAF_UPDATE_API_URL`. Checks the update manifest at startup and at most once every 24 hours (reads version info only; never downloads or installs automatically); the manifest must carry a valid offline ECDSA P-256 signature verified with the embedded public key. New versions show a banner, and Settings → Updates shows release notes with manual download, SHA-256 verification and installer/portable replacement; you can also skip a version or check manually.

See [CHANGELOG.md](CHANGELOG.md) or the source for implementation details.

## Tests and metrics

- `pnpm test`: 127 test files, 1456 cases, covering the full CommonMark comparison, the official GFM corpus gate and incremental-vs-full parsing comparisons; `pnpm test:e2e` adds 34 Playwright browser end-to-end flows.
- CommonMark exact match rate **652/652 (100%)**. With GFM enabled it is 641/652: 5 Autolinks cases (GFM semantics differ) and 6 tagfilter cases (the `<` of nine raw tags is escaped); disabling tagfilter restores 647/652, and `gfm-spec.test.ts` pins that attribution case by case.
- Official GFM corpora (`pnpm gfm:corpus`; `pnpm test` runs the same gate): `gfm-spec.txt` **661/670**, `gfm-extensions.txt` **23/30**. These follow cmark-gfm upstream corpora and official runner semantics: exactly 32 backticks open a block, example numbers increment before the `disabled` check, `→` becomes a TAB on both sides, `<IGNORE>` passes, `--no-normalize` exact equality, per-example extensions from the fence tag; they are **not** a certification of GitHub production behavior, and `spec.txt` is based on CommonMark **0.29** (the remaining 9 Emphasis failures follow from that version difference). Every remaining failure and its reason is registered in `tooling/test-utils/fixtures/gfm-exclusions.json`.
- 255 named entities are built in (not the full HTML5 set); spec runs deliberately use `sanitize: false`.

## Development and release

- Repository: <https://github.com/xinstarky/mdleaf>
- CI: `.github/workflows/ci.yml` (lint / typecheck / test / e2e / build / audit)
- Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and other checks locally before committing
- Desktop build: `pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis`
- Update checks are optional and controlled at build time by `MDLEAF_UPDATE_API_URL` (HTTPS domain required; when unset the build has no update check configured)
- Full release and optional update publishing instructions: [docs/RELEASE.md](docs/RELEASE.md)

## Privacy and security

Mdleaf is a local-first desktop tool: no accounts, no telemetry, no usage analytics, and the project maintainers collect no user data. Every feature that can make a network request is documented in [PRIVACY.md](PRIVACY.md), and data is sent only after explicit user action or configuration. Report security issues privately via the GitHub repository; see [SECURITY.md](SECURITY.md).

## License

Mdleaf is open source under the [MIT License](LICENSE).

Third-party component licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The CommonMark / GFM spec corpora come from the CommonMark spec and [github/cmark-gfm](https://github.com/github/cmark-gfm) (the cmark-gfm corpora are CC-BY-SA 4.0); see [tooling/test-utils/fixtures/SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json) for provenance.
