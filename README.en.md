# Mdleaf — a lightweight Markdown compiler and editor

[中文](README.md) · English

Current version: **v1.0.23** · See [CHANGELOG.md](CHANGELOG.md) for the changelog.

Mdleaf is a local-first Markdown toolchain, open source under the MIT License:

- A zero-runtime-dependency TypeScript Markdown kernel (**CommonMark 0.31.2** + **GFM**)
- Official plugins, a command-line tool (CLI), and a Tauri 2 desktop editor (Windows, with a Chinese/English interface)
- No accounts, telemetry, or usage analytics — no user data is collected
- Every feature is available to use, with no billing, licensing, or feature restrictions

Repository: <https://github.com/xinstarky/mdleaf>

## Repository layout

```text
packages/core      @mdleaf/core      kernel (tokenizer → AST → transforms → renderer → sanitizer)
packages/plugins   @mdleaf/plugins   official plugins
packages/cli       @mdleaf/cli       mdleaf CLI (html / ast / lint / fmt / check-links)
apps/editor        @mdleaf/editor    split-pane editor shared by browser and desktop
apps/desktop       @mdleaf/desktop   Tauri 2 desktop shell
tooling/                             spec corpus runners, no-DOM guard, benchmarks, static server, and release scripts
```

## Requirements

- Node.js >= 22.18
- pnpm 12.26.0 (`corepack enable` or `npm install -g pnpm@12.26.0`)
- Desktop builds: Rust stable and the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/); on Windows you also need WebView2 (included in Windows 11) and, for installers, the NSIS toolchain
- Batch PDF export (desktop): requires a local installation of Edge or Chrome (Windows 11 usually ships with Edge)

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

`@mdleaf/core` is currently only referenced inside this repository via `workspace:*`; to use it elsewhere, build it locally or vendor it into your project.

```ts
import { createProcessor, gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: gfm() });
processor.toHtml('# Title\n\n- [x] task\n');
```

Official plugins: `container` / `heading-ids` / `toc` / `frontmatter` / `footnote` / `math` / `mermaid` / `wikilink`. The `standard()` preset combines `container` + `heading-ids` + `toc` + `frontmatter` + `footnote`; enable `math`, `mermaid`, and `wikilink` separately. Safe defaults apply: raw HTML is escaped and URLs are filtered through a protocol allowlist; only fully trusted content should use `html: 'allow'`.

Custom plugins should keep `transform` idempotent: incremental parsing may re-run transforms on a partially reused tree (returning a new tree is the safest form). Non-kernel plugin hook errors are isolated into `processor.diagnostics` by default; set `strict: true` for fail-fast behavior.

CLI (inside the repository, run `pnpm build` first, then `pnpm --filter @mdleaf/cli exec mdleaf ...` or `node packages/cli/dist/cli.mjs ...`):

```bash
mdleaf html README.md --gfm --out docs/
mdleaf html note.md --gfm --plugin container --plugin footnote --watch --out note.html
mdleaf ast note.md --pretty
mdleaf lint notes/*.md                 # same rules as the editor; exit code 1 on warnings
mdleaf lint note.md --json             # machine-readable output for CI or scripts
mdleaf fmt note.md                     # to stdout; --write edits in place; --check only checks
mdleaf check-links notes/*.md          # local links, images, in-page anchors, and [[wiki links]]
cat note.md | mdleaf html --html allow --no-sanitize   # trusted content only
```

With a single input, `--out` is treated as a filename; with multiple inputs, it is treated as a directory. `--plugin` can be repeated. Use `--html allow` and `--no-sanitize` only for fully trusted content. `fmt` only applies safe automatic fixes (spacing after heading `#` and blockquote `>`, collapsing consecutive blank lines, trimming leading/trailing blank lines), leaves fenced code untouched, and preserves CRLF and hard line breaks. `check-links` enables GFM and `wikilink` by default and validates `#heading` anchors in any Markdown file it can read.

## Editor highlights

- **Editing and preview**: CodeMirror 6 with edit, split, and preview views. The preview updates incrementally by top-level block and reuses unchanged DOM. Supports KaTeX math, Mermaid diagrams, syntax highlighting, and code copy.
- **Tabs and sessions**: multi-tab editing, a command palette, focus mode, session restore across restarts, autosave, recent files, and close confirmation.
- **Outline and sidebar**: a resizable sidebar, outline navigation and filtering, automatic outline tracking while scrolling, document info and knowledge cards, and editor/preview scroll sync. The status bar shows word and line counts, task-list progress, and writing-goal progress.
- **Document info (frontmatter)**: visually edit the title, tags, date, and custom fields while preserving comments and unknown fields; writes produce a minimal diff and can be undone.
- **Tables and CSV**: visually add or remove rows and columns, set per-column alignment, and escape pipes; convert CSV text into a GFM table and insert it with live preview and undo.
- **Completion and linting**: type `:` to trigger snippet completion. Live checks cover heading spacing, empty headings, skipped heading levels, unclosed fences, empty links, blockquote spacing, and consecutive blank lines, with squiggles and jump-to-issue.
- **Translation and bilingual export**: configure any OpenAI-compatible API (base URL, key, model, target language, glossary) with presets for common providers and model listing. Translate a selection or the whole document, batch-translate tabs, cache translations, compare the original and translation in the preview, and export side-by-side bilingual static HTML. Content is sent only when you explicitly trigger translation; local and private-network endpoints can work without an API key.
- **AI writing and document Q&A**: use the same configuration for Polish, Rewrite, Summarize, Proofread, and Continue, with streaming output, diff review before applying changes, a document Q&A sidebar, and custom prompt templates. Content is sent only when you explicitly run an action.
- **Local history**: snapshots are saved after about 30 seconds of typing pause, on manual save, and before a restore; each document keeps up to 30 snapshots, stored only in local IndexedDB.
- **Export and print**: standalone HTML (with local images inlined on desktop), Default / Warm paper / Dark presentation templates, and table-of-contents, header/footer, and paper options; in-app print preview with a built-in print window that prints to a selected printer or saves as PDF, with paper size, orientation, margins, scale, pages per sheet, page ranges, two-sided printing, copy ordering, color/grayscale, background graphics, and headers/footers; Word (DOCX), EPUB 3, and batch workspace export to HTML/PDF (batch PDFs are generated by a locally installed Edge or Chrome in headless mode).
- **Publishing and sharing**: export the workspace as a single-directory static site (wiki links rewritten to relative links, local images inlined) and share it through the built-in LAN static server.
- **Knowledge management**: `[[wiki links]]` resolution and navigation, frontmatter and inline tags, sidebar tag and backlink cards, and a knowledge graph exportable as SVG.
- **Images**: pasting or dropping an image saves it to an `assets/` folder next to the document (readable file names, duplicate name handling, large images converted to WebP). Rename images from the preview context menu and have references updated automatically.
- **Document templates**: built-in weekly report, technical document, reading note, and paper templates, plus custom templates with `{{variable}}` rendering.
- **Presentation and read-aloud**: presentation mode paginates by thematic breaks (falling back to H1/H2 when there are none) and runs full screen. Read-aloud (TTS) uses the local Web Speech API to read the selection or the whole document.
- **Folder workspaces (desktop)**: remembers the last workspace, lets you browse the folder tree and create, rename, delete, or drag-move Markdown files, detects external changes and reloads automatically, and supports search by regex, whole word, or filename filter as well as batch replace.
- **Desktop integration**: a system tray, optional close-to-tray, always on top, single-instance focus, file associations (`.md` / `.markdown` / `.mdx`), and a portable data directory (`mdleaf-data/`).
- **Themes and custom CSS**: the default interface pairs a warm paper-toned background with a muted leaf-green accent and restrained borders and shadows. Includes ten built-in themes (Light, Dark, Paper, Sage, Midnight, Mocha, Sakura, Sea Salt, Dusk, Forest) plus Follow system, increased-contrast support, and typography settings. Custom CSS can be imported (with `@import`, external `url()`, and similar constructs removed before applying).
- **Remote-content protection**: by default, the main preview, translated preview, presentation mode, history, translation/AI dialogs, and AI Q&A remove resources using `http://`, `https://`, or protocol-relative URLs before inserting them into the DOM; you can turn this off under Settings → Security. The desktop CSP additionally blocks plaintext HTTP remote images. Application-level protection and the desktop CSP are two independent layers: after application-level protection is turned off, the desktop app still blocks plaintext `http://` remote images but allows `https://` remote images; exported files always keep the original remote image URLs (see [PRIVACY.md](PRIVACY.md)).
- **Optional updates**: enabled only when the build sets `MDLEAF_UPDATE_API_URL`. The app checks at startup and at most once every 24 hours (it only reads version information and never downloads or installs automatically); the manifest must carry an offline ECDSA P-256 signature verified with the embedded public key. When a new version is found, a banner appears, and Settings → Updates shows the release notes with a manual download option. After SHA-256 verification, the installer or portable build is installed or replaced and the app restarts. You can also skip a version or check manually.

See [CHANGELOG.md](CHANGELOG.md) or the source for implementation details and the full changelog.

## Tests and metrics

- `pnpm test`: 134 test files and 1529 cases, covering the full CommonMark comparison, the official GFM corpus gate, incremental-vs-full parsing comparison tests, and the CLI's lint / fmt / check-links commands. `pnpm test:e2e` adds 38 Playwright browser end-to-end flows.
- CommonMark exact match rate: **652/652 (100%)**. With GFM enabled, it is 641/652: 5 cases come from Autolinks (GFM semantics differ) and 6 from tagfilter (the `<` of nine raw tags is escaped). Disabling tagfilter brings it back to 647/652; `gfm-spec.test.ts` pins this attribution case by case.
- Official GFM corpora (`pnpm gfm:corpus`, also run by `pnpm test`): `gfm-spec.txt` is **661/670** and `gfm-extensions.txt` is **23/30**. The counting rules follow the cmark-gfm upstream corpora and official runner semantics: exactly 32 backticks open a block, example numbers increment before checking `disabled`, `→` becomes a TAB on both sides, `<IGNORE>` counts as passing, `--no-normalize` requires exact equality, and extensions are enabled per example based on the fence tag. These numbers are **not** a certification of GitHub production behavior, and `spec.txt` is based on CommonMark **0.29** (the remaining 9 Emphasis differences come from that version gap). Every remaining failure and its reason are recorded in `tooling/test-utils/fixtures/gfm-exclusions.json`.
- 255 named entities are built in (not the full HTML5 set); spec runs deliberately use `sanitize: false`.

## Development and release

- Repository: <https://github.com/xinstarky/mdleaf>
- CI: `.github/workflows/ci.yml` (lint / typecheck / test / e2e / build / audit)
- Before committing, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and the other checks locally
- Desktop build: `pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis`
- Update checks are optional and controlled at build time by `MDLEAF_UPDATE_API_URL` (must be a domain with HTTPS; when unset, the build does not enable update checks)
- Full release instructions and the optional update publishing flow are in [docs/RELEASE.md](docs/RELEASE.md)

## Privacy and security

Mdleaf is a local-first desktop tool: there are no accounts, no telemetry, and no usage analytics, and the project developers collect no user data. Every feature that can make a network request is documented in [PRIVACY.md](PRIVACY.md), and data is sent only after you explicitly take an action or configure a service. Please report security vulnerabilities privately through the GitHub repository; see [SECURITY.md](SECURITY.md).

## License

Mdleaf is open source under the [MIT License](LICENSE).

Third-party component licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The CommonMark and GFM spec corpora come from the CommonMark specification and [github/cmark-gfm](https://github.com/github/cmark-gfm) (cmark-gfm corpora are CC-BY-SA 4.0); see [tooling/test-utils/fixtures/SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json) for provenance.
