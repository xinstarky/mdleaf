# Mdleaf

**A local-first, open-source Markdown toolchain and Windows desktop editor.**

[简体中文](README.md) · [English](README.en.md) · [Download latest](https://github.com/xinstarky/mdleaf/releases/latest) · [Report an issue](https://github.com/xinstarky/mdleaf/issues)

Current version: **v1.0.43** · See [CHANGELOG.md](CHANGELOG.md) for release notes.

Mdleaf brings a reliable Markdown compilation core, command-line tools, and an editor for everyday writing together in one repository. Without an account or cloud hosting, you can write, organize knowledge, translate, export, and publish locally.

## Highlights

- **One core, several entry points**: the browser and desktop editor share one codebase, while the desktop app, CLI, and plugins use the same Markdown pipeline.
- **Secure defaults**: raw HTML is escaped by default, URLs pass through a protocol allowlist, and remote-content protection is enabled out of the box.
- **End-to-end writing workflow**: live preview, knowledge management, local history, bilingual export, printing, AI writing, and static-site publishing are built in.
- **Local first**: no accounts and no telemetry. Network access happens only after an explicit action or configuration.

## Quick start

### Use the desktop app

- Download the Windows installer or portable build from [GitHub Releases](https://github.com/xinstarky/mdleaf/releases/latest).
- Supports Windows 10/11 x64. The installer registers `.md`, `.markdown`, and `.mdx` file associations.
- The portable build does not modify file associations and stores data in `mdleaf-data/` beside the executable.
- Batch PDF export requires a local installation of Edge or Chrome. Windows 11 normally includes Edge.

### Run from source

You need Node.js >= 22.18 and pnpm 12.26.0. Running the desktop app also requires Rust stable, the [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/), and WebView2; building the installer requires the NSIS toolchain.

```bash
pnpm install
pnpm build

pnpm --filter @mdleaf/editor dev   # browser development preview
pnpm --filter @mdleaf/desktop dev  # Tauri desktop development window
```

### Use the CLI

Run `pnpm build` at the repository root first, then invoke the CLI through the workspace:

```bash
pnpm --filter @mdleaf/cli exec mdleaf html README.md --gfm --out docs/readme.html
pnpm --filter @mdleaf/cli exec mdleaf ast note.md --pretty
pnpm --filter @mdleaf/cli exec mdleaf lint notes/*.md --json
pnpm --filter @mdleaf/cli exec mdleaf fmt note.md --write
pnpm --filter @mdleaf/cli exec mdleaf check-links notes/*.md
```

`fmt` applies only safe automatic fixes, leaves fenced code untouched, and preserves CRLF and hard line breaks. `check-links` enables GFM and `wikilink` by default and validates local links, images, in-page anchors, and `[[wiki links]]`. Run `mdleaf --help` for the full option list.

## Editor capabilities

### Writing and navigation

- Built on CodeMirror 6 with edit, split, and preview views. The preview updates incrementally by top-level block and reuses unchanged DOM; KaTeX math, Mermaid diagrams, syntax highlighting, and code copy are supported.
- Supports multiple tabs, a command palette, focus mode, session restore across restarts, autosave, recent files, close confirmation, and an outline that can be filtered and follows the scroll position.
- The status bar shows word and line counts, task progress, and writing-goal progress; the editor and preview can scroll in sync.
- Type `:` to trigger snippet completion. Live checks cover heading spacing, empty headings, skipped heading levels, unclosed fences, empty links, blockquote spacing, and consecutive blank lines, with issue navigation.
- Frontmatter visual editing covers simple top-level fields (title, tags, date, and custom fields) while preserving comments and unknown fields; edit nested objects, multiline strings, anchors, and other complex structures in source. Tables support row and column controls, alignment, and pipe escaping; CSV text can be converted to a GFM table.
- Built-in weekly report, technical document, reading note, and paper templates are included, along with custom templates and `{{variable}}` rendering. Local history creates snapshots after about 30 seconds of typing pause, on manual save, and before a restore, keeping up to 30 per document.

### Knowledge and workspaces

- Supports `[[wiki links]]`, frontmatter and inline tags, backlinks, and a knowledge graph exportable as SVG.
- On desktop, Mdleaf remembers the last workspace and provides a folder tree, create/rename/delete and drag-move actions, automatic reload after external changes, regex/whole-word/filename search, and cancellable batch replace that rolls back modified files when cancelled or when a write fails.
- Pasting or dropping an image saves it under an `assets/` directory beside the document, handles duplicate names, and converts large images to WebP. Images can be renamed from the preview context menu, with references updated automatically.

### Export, publishing, and presentation

- Export standalone HTML, Word (DOCX), and EPUB 3. HTML offers Default, Warm paper, and Dark presentation templates plus table-of-contents, header/footer, and paper options.
- In-app printing supports preview, printing to a selected printer, silent printing, or saving as PDF, with controls for paper size, orientation, margins, scale, pages per sheet, page range, two-sided printing, copies, color/grayscale, background graphics, and headers and footers.
- Batch export a workspace to HTML/PDF. Batch PDFs are generated by a locally installed Edge or Chrome in headless mode.
- Publish the workspace as a single-directory static site, rewriting wiki links to relative links and inlining local images. It can also be shared through the built-in LAN server, with a separate temporary access token for every share.
- Presentation mode paginates by thematic breaks, falling back to H1/H2 when none are present. Read-aloud (TTS) uses the local Web Speech API to read the selection or the whole document.

### Translation and AI

- Configure any OpenAI-compatible API with a base URL, key, model, target language, and glossary. Built-in provider presets include a quick link below the selector to the selected service's website or console, and model listing is included.
- Translate a selection or the entire document, batch-translate tabs, cache translations, compare source and translation in the preview, and export bilingual static HTML.
- The main toolbar includes an **AI Q&A** entry. On wide screens the panel docks beside the editor and lets the document reflow; on narrow screens it becomes a full-screen sidebar. It supports drag-resizing, citing an editor selection, provider- and model-specific official thinking switches/effort levels/budgets, in-place retries, and searchable per-document conversation history stored locally.
- AI writing uses the same configuration and provides Polish, Rewrite, Summarize, Proofread, Continue, diff review, a document Q&A sidebar, and custom prompts.
- Translation and AI content is sent only when you explicitly run the corresponding action. Local and private-network endpoints can work without an API key. The desktop security policy allows HTTPS, or HTTP on `localhost` / `127.0.0.1`; other plaintext addresses are rejected with a clear message before a request is sent.

### Desktop integration and security

- Includes ten themes: Light, Dark, Paper, Sage, Midnight, Mocha, Sakura, Sea Salt, Dusk, and Forest. Follow system, increased-contrast support, typography settings, and custom CSS are available; imported CSS has `@import`, external `url()`, and similar constructs removed.
- Supports a system tray, optional close-to-tray, always on top, single-instance focus, file associations, and a portable data directory.
- By default, the main preview, translation preview, presentation mode, history, translation/AI dialogs, and AI Q&A block remote resources. This can be adjusted under Settings → Security. The desktop CSP additionally blocks plaintext HTTP remote images; see [PRIVACY.md](PRIVACY.md) for the exact boundaries.
- Desktop AI, translation, and update checks go through a native Rust network layer; the renderer CSP restricts `connect-src` to the app itself. On Windows, an API key is kept as DPAPI ciphertext in a native vault bound to its service origin and is not returned to the renderer after saving. If encryption fails, it stays only in memory for the current run and is not written as plaintext.
- Renaming a workspace file migrates its local history and AI chats to the new path; deletion warns and clears the associated records. Settings → General → Local data can clear all saved history, saved AI chats, and translation cache together.
- Version updates are enabled only when the build sets `MDLEAF_UPDATE_API_URL`. The app reads version metadata at most once every 24 hours and never downloads or installs automatically. Downloads and installation require a manual action and are verified with an ECDSA P-256 manifest signature, SHA-256, and file size.

## Core and extensions

`@mdleaf/core` follows a `tokenizer → AST → transform → renderer → sanitizer` pipeline and supports CommonMark 0.31.2 and GFM. Official plugins include `container`, `heading-ids`, `toc`, `frontmatter`, `footnote`, `math`, `mermaid`, and `wikilink`. The `standard()` preset includes `container`, `heading-ids`, `toc`, `frontmatter`, and `footnote`.

```ts
import { createProcessor, gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: gfm() });
processor.toHtml('# Title\n\n- [x] task\n');
```

The default configuration escapes raw HTML and filters URL protocols. Use `html: 'allow'` only for fully trusted content. Custom plugin `transform` hooks must be idempotent because incremental parsing may run transforms again on a partially reused tree. Non-kernel errors thrown by plugin hooks are isolated in `processor.diagnostics` by default; set `strict: true` for fail-fast behavior.

`@mdleaf/core` is currently used inside the repository through `workspace:*` and has not yet been published as a standalone npm package.

## Repository layout

```text
packages/core      @mdleaf/core      tokenizer → AST → transform → renderer → sanitizer
packages/plugins   @mdleaf/plugins   official plugins
packages/cli       @mdleaf/cli       html / ast / lint / fmt / check-links
apps/editor        @mdleaf/editor    editor shared by browser and desktop
apps/desktop       @mdleaf/desktop   Tauri 2 desktop shell
tooling/                             spec corpora, guards, benchmarks, static server, and release scripts
```

## Tests and compatibility

| Test scope | Current result | Notes |
| --- | ---: | --- |
| Full CommonMark 0.31.2 corpus | **652/652 (100%)** | exact match |
| GFM mode against the same CommonMark corpus | 641/652 | 5 Autolinks and 6 tagfilter differences |
| cmark-gfm `gfm-spec.txt` | 661/670 | scored with upstream corpus and official runner semantics |
| cmark-gfm `gfm-extensions.txt` | 23/30 | extensions enabled per example from the fence tag |

With tagfilter disabled, GFM mode matches 647/652 of the CommonMark corpus. Official GFM corpus scoring follows the upstream cmark-gfm runner, including exact comparison under `--no-normalize`. Every remaining failure and reason is recorded in [gfm-exclusions.json](tooling/test-utils/fixtures/gfm-exclusions.json). These numbers are not a certification of GitHub production behavior, and `spec.txt` is based on CommonMark **0.29**, which accounts for the remaining Emphasis differences.

Spec runs use `sanitize: false` for exact comparison; sanitization is enabled by default in real use. The core includes 255 named entities, not the complete HTML5 set.

## Development and release

Before committing, run:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm build
```

The full release checklist also covers `check:specs`, `gfm:corpus`, `check:no-dom`, `check:unused`, `check:audit`, `check:notices`, `version:check`, Rust formatting/Clippy/tests, and Windows smoke tests. CI is defined in [.github/workflows/ci.yml](.github/workflows/ci.yml). See [docs/RELEASE.md](docs/RELEASE.md) for the complete versioning, signing, packaging, update-manifest, and release procedure.

Build the desktop executable and NSIS installer with the following command, then sync the root launcher with `node tooling/sync-desktop.mjs`:

```bash
pnpm --filter @mdleaf/desktop exec tauri build --bundles nsis
node tooling/sync-desktop.mjs
```

## Privacy and security

Mdleaf has no accounts, telemetry, or usage analytics, and the project developers collect no user data. Every feature that can make a network request, along with its boundaries, is documented in [PRIVACY.md](PRIVACY.md). Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md); do not publish exploit details in a public issue.

## License

Mdleaf is open source under the [MIT License](LICENSE). All features are available with no billing, licensing, or feature restrictions.

Third-party component licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Sources for the CommonMark and GFM corpora are recorded in [SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json).
