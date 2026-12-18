# Mdleaf — a lightweight Markdown compiler and editor

[中文](README.md) · English

Current version: **v1.1.15** · See [CHANGELOG.md](CHANGELOG.md).

A zero-runtime-dependency TypeScript Markdown kernel (**CommonMark 0.31.2** + **GFM**) with official plugins, a CLI, and a Tauri 2 desktop editor (Windows, Chinese/English UI). The architecture is a small unified AST core with plugin hooks.

## Repository layout

```
packages/core      @mdleaf/core      tokenizer → AST → transforms → renderer → sanitizer
packages/plugins   @mdleaf/plugins   official plugins
packages/cli       @mdleaf/cli       mdleaf CLI (html / ast)
apps/editor        @mdleaf/editor    split-pane editor shared by browser and desktop
apps/desktop       @mdleaf/desktop   Tauri 2 desktop shell
tooling/                             spec corpus runners, no-DOM guard, benchmarks, static server
```

## Requirements

- Node.js >= 20
- pnpm 12.26.0 (`corepack enable` or `npm install -g pnpm@12.26.0`)
- Desktop builds: Rust stable and [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/); Windows needs WebView2 (included in Windows 11) and, for installers, the NSIS toolchain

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

Official plugins: `container` / `heading-ids` / `toc` / `frontmatter` / `footnote` / `math` / `mermaid` (plus the `standard()` preset). Raw HTML is escaped by default and URLs go through a protocol allowlist; only fully trusted content should use `html: 'allow'`.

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
- **Outline and sync**: outline navigation, editor/preview scroll sync and a frontmatter panel; the status bar shows word/line counts, task-list completion and writing-goal progress.
- **Table editing and CSV to table**: visual row/column editing, per-column alignment and pipe escaping; convert CSV text into a GFM table and insert it (undoable, with live preview).
- **Snippet completion and Markdown check**: type `:note`, `:table` and similar triggers for snippet completion; real-time checks for missing heading spaces, empty headings, skipped levels, unclosed fences, empty links, blockquote spacing and consecutive blank lines, shown with wavy underlines and jump-to-issue.
- **Translation and bilingual export**: configure an OpenAI-compatible API (base URL, key, model, target language, glossary, with built-in provider presets); translate a selection or the whole document, batch-translate tabs, compare original/translation in the preview, and export side-by-side bilingual static HTML; content is sent only when you trigger translation.
- **AI writing assistant**: reuses the same configuration for Polish, Rewrite, Summarize, Proofread and Continue; results can be copied, opened in a new tab, or used to replace or insert text. Content is sent only when you explicitly run an action.
- **Local history**: snapshots are kept after about 30 seconds of typing pause, on manual save and before restore; up to 30 per document, stored only in local IndexedDB.
- **Export and print**: standalone HTML (with local images inlined on desktop), Default / Warm paper reading / Dark presentation theme templates, in-app print preview and Save as PDF.
- **Presentation and read-aloud**: presentation mode turns the document into full-screen slides split by thematic breaks or H1/H2; TTS uses the local Web Speech API for the selection or whole document, with pause and stop.
- **Folder workspaces (desktop)**: open a folder and remember the last workspace, browse Markdown text files in a directory tree, and search full text across the workspace with jump-to-line.
- **Desktop integration**: system tray, always on top, single-instance focus, file associations (`.md` / `.markdown` / `.mdx`) and a portable data directory (`mdleaf-data/`).
- **Themes and custom CSS**: seven built-in themes and typography settings; import custom CSS under Settings → Appearance to layer styles (with `@import`, external `url()` and similar constructs removed first).
- **License and activation**: a 14-day full-feature trial starts when you first agree to try it, then read-only on expiry; the license panel supports activation, days remaining and device deactivation/transfer.

See [CHANGELOG.md](CHANGELOG.md) or the source for implementation details and the full change history.

## Tests and metrics

- `pnpm test`: 110 test files, 1367 cases, covering the full CommonMark comparison, the official GFM corpus gate and incremental-vs-full parsing comparisons; `pnpm test:e2e` adds 26 Playwright browser end-to-end flows.
- CommonMark exact match rate **652/652 (100%)**. With GFM enabled it is 641/652: 5 Autolinks cases (GFM semantics differ) and 6 tagfilter cases (the `<` of nine raw tags is escaped); disabling tagfilter restores 647/652, and `gfm-spec.test.ts` pins that attribution case by case.
- Official GFM corpora (`pnpm gfm:corpus`; `pnpm test` runs the same gate): `gfm-spec.txt` **661/670**, `gfm-extensions.txt` **23/30**. These follow cmark-gfm upstream corpora and official runner semantics: exactly 32 backticks open a block, example numbers increment before the `disabled` check, `→` becomes a TAB on both sides, `<IGNORE>` passes, `--no-normalize` exact equality, per-example extensions from the fence tag; they are **not** a certification of GitHub production behavior, and `spec.txt` is based on CommonMark **0.29** (the remaining 9 Emphasis failures follow from that version difference). Every remaining failure and its reason is registered in `tooling/test-utils/fixtures/gfm-exclusions.json`.
- 255 named entities are built in (not the full HTML5 set); spec runs deliberately use `sanitize: false`.

## Development and release

The repo is hosted in a local private Gitea instance and has no remote CI; run checks locally before committing. Release with `pnpm ship "message"`: it runs checks, builds, syncs `mdleaf.exe`, commits and pushes `main` and the version tag to the local Gitea remote, then creates or updates the local Release and uploads the NSIS installer, portable `mdleaf.exe` and other artifacts. See [docs/RELEASE.md](docs/RELEASE.md) for the full process and token setup.

## Privacy and security

Mdleaf is local-first with no accounts, telemetry or usage analytics; for license activation, remote images and local data locations see [PRIVACY.md](PRIVACY.md). Report security issues via the project page <https://github.com/xinstarky>; see [SECURITY.md](SECURITY.md).

## License

Mdleaf is **proprietary, closed-source commercial software** sold under a **one-time purchase** license; see [LICENSE](LICENSE) and [docs/REFUND.md](docs/REFUND.md).

- **License**: one-time purchase, perpetual license bound to one purchase email; up to **2 devices** may be activated at the same time, with deactivation/transfer between devices.
- **Trial**: a **14-day** full-feature trial starting when you first agree to try it; after expiry the app enters read-only mode until a purchased license is activated.
- **Updates**: updates to existing features are free permanently.
- **Refunds**: full refund without reason within **7 calendar days** of purchase; the license is revoked after a refund.
- **Restrictions**: no resale, rental, or public sharing of license codes or installers; no reverse engineering; do not remove copyright or license notices.
- **Purchase channel**: to be announced (contact the developer via the project page <https://github.com/xinstarky>).

Third-party component licenses are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The CommonMark / GFM spec corpora come from the CommonMark spec and [github/cmark-gfm](https://github.com/github/cmark-gfm) (the cmark-gfm corpora are CC-BY-SA 4.0); see [tooling/test-utils/fixtures/SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json) for provenance.