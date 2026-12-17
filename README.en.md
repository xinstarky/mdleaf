# Mdleaf — a lightweight Markdown compiler and editor

[中文](README.md) · English

Current version: **v1.0.0**. See [CHANGELOG.md](CHANGELOG.md) for release notes.

Mdleaf is a zero-runtime-dependency TypeScript Markdown kernel with official plugins, a CLI, and a
desktop editor. The syntax baseline is **CommonMark 0.31.2**, common extensions come from **GFM**, and
the architecture is a small unified AST core with plugin hooks. The editor UI ships in **Chinese and
English**: it follows the system language by default and can be switched under Settings → Language
without a restart.

```
packages/core      @mdleaf/core      tokenizer → AST → transforms → renderer → sanitizer
packages/plugins   @mdleaf/plugins   container / toc / heading-ids / frontmatter / footnote / math / mermaid
packages/cli       @mdleaf/cli       mdleaf CLI (html / ast)
apps/editor        @mdleaf/editor    split-pane editor shared by browser and desktop
apps/desktop       @mdleaf/desktop   Tauri 2 desktop shell
tooling/                            CommonMark / GFM corpus runners, no-DOM guard, benchmarks, static server
```

## Download

Mdleaf is proprietary commercial software distributed under a one-time purchase license. The source
code is private and is not published publicly; there are no public GitHub Releases. Commercial builds
are delivered as built installers or portable packages through the purchase platform (purchase channel:
to be announced — contact the developer via the project page <https://github.com/xinstarky>).

Only Windows artifacts are offered for now: NSIS / MSI installers and the portable build. macOS and
Linux are not part of the initial release:

- NSIS installer (registers `.md` / `.markdown` / `.mdx` associations);
- portable `mdleaf.exe` (no installer, keeps data next to the executable);
- `mdleaf-portable.html` (single-file browser build).

The current Windows binaries are **not code-signed**, so SmartScreen may warn on first launch.
Signing is tracked in [docs/RELEASE.md](docs/RELEASE.md).

## Requirements

- Node.js >= 20
- pnpm 12.26.0
- Desktop builds: Rust stable and [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/);
  Windows needs WebView2 (included in Windows 11) and, for installers, the WiX/NSIS toolchains

## Quick start

These build instructions are for internal development inside the private repository (requires
repository access). Source is hosted in a local private Gitea instance: web UI
<http://localhost:3000/xinstarky/mdleaf>, data directory `D:\gitea`.

```bash
git clone ssh://git@127.0.0.1:2222/xinstarky/mdleaf.git
cd mdleaf
pnpm install
pnpm build          # core → plugins → cli/editor
pnpm test           # unit tests + CommonMark 0.31.2 spec + GFM corpus gate
pnpm check:specs    # offline sha256 check of the spec fixtures
pnpm test:e2e
pnpm typecheck
pnpm lint
pnpm check:no-dom
pnpm check:unused
pnpm check:audit    # dependency audit against the npm registry
pnpm bench
pnpm version:check
```

The examples below are **repository-internal usage**: `@mdleaf/core` is only linked inside the
workspace via `workspace:*` and has **not been published to npm yet**, so `npm install @mdleaf/core`
will not find it. Build locally or vendor it to use it elsewhere.

```ts
import { createProcessor, gfm } from '@mdleaf/core';

const processor = createProcessor({ plugins: gfm() });
processor.toHtml('# Title\n\n- [x] task\n');
```

Raw HTML is escaped by default and URLs go through a protocol allowlist. Only fully trusted content
should use `html: 'allow'` or the CLI's `--no-sanitize`.

## Highlights

- **Spec compliance**: **652/652 (100%)** CommonMark 0.31.2 examples pass exactly. With GFM enabled
  the result is 641/652, and every difference is accounted for: 5 Autolinks cases (GFM semantics
  differ from CommonMark) and 6 tagfilter cases — GFM's Disallowed Raw HTML escapes the `<` of nine
  raw tags (`title`, `textarea`, `style`, `xmp`, `iframe`, `noembed`, `noframes`, `script`,
  `plaintext`), which necessarily differs from CommonMark's verbatim output. It is an extension
  definition rather than a defect: `tooling/test-utils/test/gfm-spec.test.ts` pins this attribution
  case by case and asserts that disabling tagfilter restores 647/652 (Autolinks only), proving the
  6-case difference comes from tagfilter alone.
- **Official GFM corpus** (`pnpm gfm:corpus` is the dedicated entry point; `pnpm test` runs the same
  gate): `gfm-spec.txt` **661/670**,
  `gfm-extensions.txt` **23/30**. Always quote these numbers with their caveats: they come from
  cmark-gfm's upstream test corpora run with the official runner semantics (exactly 32 backticks
  open a block, example numbers increment before the `disabled` check, `→` becomes a TAB on both
  sides, `<IGNORE>` passes, `--no-normalize` exact equality, per-example extensions from the fence
  tag). They are **not** a certification of GitHub production behavior. `spec.txt` is based on
  CommonMark **0.29** while this project passes the 0.31.2 fixture, so the remaining 9 Emphasis
  failures follow from that version difference (each one was checked against the official 0.31.2
  fixture: Mdleaf matches the 0.31.2 expectation byte for byte). Every remaining failure and its
  reason is registered in `tooling/test-utils/fixtures/gfm-exclusions.json`; `MEASURED.json` ties
  the numbers to the corpus sha256, the kernel origin (must be `packages/core/src`) and a kernel
  content fingerprint, so changing the kernel without resampling (`pnpm gfm:corpus:sync`) turns the
  gate red.
- **Named entities**: 255 are built in (`NAMED` in `packages/core/src/inline/entities.ts`), **not**
  the full HTML5 set — upstream cmark-gfm lists 2125 (`CMARK_NUM_ENTITIES` in `src/entities.inc`),
  about 12.0% coverage. Numeric entities follow CommonMark's digit-count and code-point rules
  (decimal 1–7 digits, hex 1–6 digits, out-of-range code points become U+FFFD). Unknown entity names
  are emitted literally (as in CommonMark); the kernel has **no** entity replacement hook yet, so
  expand entities in a preprocessing step if you need the full HTML5 table.
- **Plugin API**: block/inline rules, delimiter rules, post-processing, transforms, renderers,
  sanitizer extensions, incremental environment restoration, setup/teardown.
- **Incremental parsing**: reuses top-level blocks while typing; falls back to a full parse when
  reference definitions change. Incremental output matches a full parse only if plugin transforms
  are idempotent: reused top-level nodes run through transforms again, so an append-style transform
  stacks up in incremental mode. The core does not detect this; the contract lives in `Transform`
  and `processor.run()`, and two cases (core and plugins) pin the visible consequence. Returning a
  new tree (`Transform` may return a `Root`) is idempotent by construction.
- **Safety**: two-layer sanitization, URL protocol allowlist, escaped raw HTML by default; enabling
  raw HTML requires a confirmation prompt; standalone HTML exports and the portable build carry a
  CSP that blocks inline script or allows only their own hashed scripts.
- **Desktop**: multi-tab editing, session restore, command palette, focus mode, split preview,
  table editing, CSV-to-table conversion, KaTeX, Mermaid, image paste/drop, standalone HTML export,
  print/PDF, seven themes, reading width/font size (14–22 px)/line height (1.4–2.4), and a
  bilingual Chinese/English UI.
- **Custom theme CSS**: paste or import a `.css` file under Settings → Appearance to layer custom
  styles over the current built-in theme (for example overriding `:root` variables); changes apply
  live and are stored locally. For privacy and security, `@import`, external `url()` (only
  `data:image/` and `#` fragments are kept), `expression()`, and `behavior:` / `-moz-binding:` are
  removed before applying, and the UI reports how many were removed. Custom CSS only affects the
  editor UI and is not included in exported HTML or print output; see [PRIVACY.md](PRIVACY.md).
- **Folder workspaces (desktop)**: pick a folder via File → Open Folder…, remember the last
  workspace across restarts, browse its Markdown files (`.md` / `.markdown` / `.mdx` / `.txt`) in
  the left sidebar tree, and click a file to open it in a tab; search full text across the
  workspace and jump to the matching line; refresh or close from the sidebar.
- **Translation**: configure an OpenAI-compatible API (base URL, key, model, default target
  language, and glossary — with built-in presets for DeepSeek, Qwen, Kimi, Zhipu GLM, OpenAI,
  Google Gemini, OpenRouter, and Ollama, or choose Custom endpoint for any OpenAI-compatible
  endpoint; pick a recommended model from the dropdown or enter any custom model ID) in
  Settings → Translation & AI;
  the glossary takes one “source=target” pair per line and is sent as a terminology constraint only
  when translating. The Edit menu's Translate dialog translates the selection or whole document and
  lets you copy, open in a new tab, or replace the editor content; Edit → Batch translate tabs…
  translates multiple open tabs in sequence and opens each translation in a new tab without
  modifying the originals; the preview pane can switch
  between original and a read-only translation without touching the source, and generated
  translations are cached in local storage so they can be reused later (the cache is invalidated
  when the endpoint, model, or glossary changes). Export the side-by-side original and translation
  as a static HTML file from the preview toolbar's Export bilingual button, File → Export bilingual
  comparison…, or the command palette, using the same export CSP without scripts. Document content
  and the glossary are sent only when you explicitly trigger a translation; see
  [PRIVACY.md](PRIVACY.md).
- **AI writing assistant**: reuses the same OpenAI-compatible configuration for Polish, Rewrite,
  Summarize, Proofread and Continue; run it from the editor context menu or the command palette,
  then copy, open in a new tab, replace the selection/document, or insert at the cursor (undoable).
  Content is sent only when you explicitly run an AI writing action; see [PRIVACY.md](PRIVACY.md).
- **Writing progress and CSV tables**: the status bar shows task-list completion and writing-goal
  progress (configure a word goal under Settings → Edit; 0 turns it off). Edit → CSV to table… or
  the command palette converts CSV text into a GFM Markdown table with live preview and inserts it
  at the cursor or replaces the selection (undoable).
- **Snippets and lint hints**: type triggers such as `:note` or `:table` in the editor to get
  Markdown snippet completions (insert with Enter or Tab). Common formatting problems — missing
  space after `#` or `>`, empty headings, skipped heading levels, unclosed code fences, empty link
  URLs and consecutive blank lines — are underlined with wavy lines and explained on hover; Edit →
  Check Markdown… lists all issues and jumps to the clicked one. Both features can be toggled
  separately under Settings → Edit.
- **Local history**: snapshots are kept automatically about 30 seconds after you stop typing, on
  manual save, and before restoring; use File → History… or the command palette to browse, preview,
  and restore a version (undoable with Ctrl+Z). Up to 30 snapshots are kept per document, evicting
  the oldest. Snapshots stay in local IndexedDB and are never uploaded.
- **Share as GitHub Gist**: configure a GitHub Token under Settings → Sharing & publishing (stored
  only on this device; requires gist scope), then use File → Share as Gist… or the command palette
  to edit the file name and description, choose a secret or public Gist, and create it in one
  click with buttons to open or copy the link. Document content, description, and token are sent to
  `api.github.com` only when you click Create; see [PRIVACY.md](PRIVACY.md).
- **Export themed HTML**: use File → Export themed HTML… or the command palette to choose the
  Default (follow system) / Warm paper reading / Dark presentation template and export a
  single-file HTML with inline styles (same export CSP, no scripts); the existing Export HTML… /
  Ctrl+Shift+E behavior is unchanged.
- **Presentation mode**: start it from View → Start presentation, the command palette, or F5 to
  turn the current document into full-window slides split by thematic breaks (`---` / `***` / `___`)
  or H1/H2 headings. Navigate with the arrow keys, Space, PageUp/PageDown, Home/End, or the on-screen
  Previous/Next buttons, with a slide counter and progress bar; press Esc or Exit presentation to
  leave.
- **Read aloud (TTS)**: use Edit → Read aloud or the command palette's Read aloud / Stop reading to
  read the current selection (or the whole document when nothing is selected) with the local Web
  Speech API. Markdown syntax, fenced code blocks, and link targets are converted to plain text
  first; a floating bar at the bottom offers Pause / Resume and Stop (the command palette also has
  Pause / Resume reading and Stop reading), and reading stops automatically when switching tabs,
  quitting, or closing the window. Speech synthesis runs on the device; see [PRIVACY.md](PRIVACY.md).
- **Always on top (desktop)**: enable Window always on top under Settings → Desktop window to keep
  the Mdleaf window above other windows.
- **System tray (desktop)**: Mdleaf stays in the system tray; left-click the tray icon or choose
  Show Mdleaf in the tray menu to restore the window, and choose Quit in the tray menu to exit
  through the usual unsaved-changes confirmation. Enable Minimize to tray on close under
  Settings → Desktop window so the window close button hides to the tray instead of quitting;
  this is off by default and keeps the existing quit confirmation behavior.
- **Distribution**: portable data directory, single instance, window state, `.md` file associations
  (installer).

## Robustness and error handling

- **Render depth guard**: `maxNesting` only limits block containers; inline structures (nested
  emphasis, nested links) are outside it. Rendering has its own limit (2048 node depth by default,
  scaled with `maxNesting` and capped at 3000), and a call-stack overflow at the render entry is
  turned into `NestingLimitError`, part of the `MdError` family, so callers can show a degraded
  message and never see a bare `RangeError`. Real documents (500 nested blockquotes, 300 nested
  emphasis levels, the full CommonMark corpus) stay far below the limit.
- **Plugin hook error isolation**: when `setup`, an inline rule, a transform, a renderer or an
  `inlinePostProcess` hook throws a non-core error (not `MdError`, `RangeError` or `TypeError`),
  that hook is skipped and a `severity: 'error'` diagnostic is recorded (readable from
  `processor.diagnostics`); rendering continues, and a failing renderer falls back to rendering its
  children, losing only that node's styling rather than the whole page.
  Pass `createProcessor({ strict: true })` for fail-fast behaviour (`strict: false` is the
  default). Core guard errors (`NestingLimitError`, `MissingRendererError`, `PluginShapeError`,
  etc.) are always rethrown and never swallowed in either mode.
- **Linear reference definition extraction**: consecutive definitions in a paragraph join their
  text once and advance by absolute offset; before, every definition re-joined through the end of
  the paragraph, taking seconds for 8000 consecutive definitions (a 1500 ms timing assertion in
  `guards.test.ts` pins this).
- **Synthetic blocks stay out of incremental bookkeeping**: top-level blocks created by plugins
  (such as the footnote section) carry `data.synthetic`; `validateTree` exempts their subtree from
  parent containment and sibling ordering checks (children keep real source ranges), and
  incremental parsing never reuses them — transforms rebuild them each time, so an edit cannot
  accumulate two sections.

## Official plugins

- `container()` — `:::note title` callouts with nesting and arbitrary block content.
- `headingIds()` — GitHub-style anchors, keeping CJK characters and appending `-1` on duplicates.
- `toc()` — `[[toc]]` renders a nested table of contents; `extractOutline(tree)` feeds the editor
  outline sidebar.
- `frontmatter()` — consumes `---` / `+++` at the start of the document; `extractFrontmatter(tree).fields`
  reads flat key/value pairs (nested YAML is not parsed, keeping the zero-dependency constraint).
- `footnote()` — `[^1]: definition` plus `[^1]` references, numbered in citation order and
  collected at the end. `text![^1]` works too (the `!` stays literal; regular image syntax is
  unaffected); a footnote cited several times gets reference ids `fnref-<label>`, `-2`, `-3` with
  matching backlinks on the definition; anchors use the same percent-encoding as the kernel's
  rendered links (`#fn-%22%3E…`), so labels containing `<` or `"` do not degrade into HTML entities.
- `math()` — `$…$` / `$$…$$` nodes with `data-tex`; typesetting is left to the page (KaTeX) or a
  custom renderer.
- `mermaid()` — turns ` ```mermaid ` into `<pre class="mermaid">`; include mermaid.js on the page to draw it.

## Security boundaries

### Desktop file access

Native open/save dialogs are driven from Rust (`pick_open_path` / `pick_save_path`); the webview no
longer holds the `dialog` plugin permission. File commands are `read_text` / `read_binary` /
`write_text` / `write_binary`; `open_external` opens links (http/https/mailto only),
`clipboard-manager` handles the clipboard, and drag-and-drop is handled natively. In the browser the
editor falls back to the File System Access API / downloads, using the same code.

Reads and writes are limited to paths the user granted: a file chosen in the native dialog is
always granted itself; if its parent directory already exists (the usual save-dialog case), that
parent is granted directly as a read/write directory; only when the parent does not exist yet and
an ancestor walk is needed does the walk stay within 4 levels and require the landing directory to
fall inside existing grants, otherwise it degrades to a file-only grant. Drive roots and the home
directory are never granted as directories. Drag/drop, command-line arguments and file associations
grant only that single file; its parent directory is read-only so relative images still resolve.
Grants persist to `authorized-folders.txt`
in the app data directory, at most 64 entries per kind, evicting oldest first; on load, missing
paths and symlink/junction entries are dropped. Every path is canonicalized and compared by path
components; writes check authorization before creating directories and re-check the canonical path
afterwards. File commands accept only extension allowlists (Markdown / text / HTML / common images),
the save dialog appends a missing extension, and size limits are 32 MB for text and 20 MB for binary
data. Path joining strips `.` / `..` segments, image references reject `..` before and after URL
decoding, and the local image Blob cache evicts by a 128 MB total byte budget.

The desktop build no longer enables Tauri's `asset` protocol: preview images are read on demand and
turned into Blob URLs, and the CSP keeps only `data:` / `blob:` / `https:` image sources together
with `script-src 'self'`. In development `tooling/serve.mjs` sends
`script-src 'self'; base-uri 'none'; form-action 'none'` by default (`--no-csp` or
`MDLEAF_SERVE_CSP=0` disables it). Turning on "Allow raw HTML" asks for confirmation first (the View
menu and the settings checkbox share the same path), and cancelling leaves settings and storage
untouched.

Standalone HTML exports include a CSP with `default-src 'none'`, blocking script execution,
allowing inline styles via `style-src 'unsafe-inline'`, and keeping image/font sources (`http:`
images are kept on purpose, see [PRIVACY.md](PRIVACY.md)). The single-file portable build allows
its own two inline scripts via per-script sha256 hashes; `script-src` does not use `'unsafe-inline'`
(inline styles remain allowed via `style-src 'unsafe-inline'`).

## Tests and known gaps

- `pnpm test`: 87 test files, 989 cases — the 652-case CommonMark 0.31.2 comparison, the official
  GFM corpus gate (`gfm-official.test.ts`), fixed-seed fuzz and incremental-vs-full comparisons,
  editor unit tests (text operations, menu routing, edit range derivation, partial preview updates /
  decoration cache, session storage and migration, tables and dialogs, settings migration, outline,
  stats, tab bar, command palette, status bar, clipboard, image tools, print preview,
  menu/shortcuts/window/split drag, desktop bridge, DOM contract, HTML export), and a
  time guard for pathological links.
- `pnpm test:e2e`: Playwright + Chromium, 19 real browser flows — 7 editor flows in
  `e2e/editor.spec.ts` (edit → preview / status bar / dirty marker sync; command palette new tab
  and view switch; bidirectional scroll sync between editor and preview; Mermaid renders to SVG;
  UI language switches to English and persists after reload; settings dialog switches panels by
  category with keyboard navigation; session restore after reload), 5 autosave and spellcheck flows in
  `e2e/autosave-spellcheck.spec.ts` (spellcheck toggle persists across tab switches; debounced
  autosave flushes pending edits before switching tabs; disabling autosave cancels queued writes;
  edits made during a slow save are written after it finishes; reload restores the file handle
  and autosave continues), 3 license flows in `e2e/license.spec.ts` (expired trial shows a
  read-only banner, blocks editing, creating tabs and saving, and shows the ended state in the
  license panel; during trial no banner is shown, editing works and the license panel shows days
  left; the license form validates key format and shows the server error code message), and 4
  security flows in `e2e/portable-csp.spec.ts` (enabling raw HTML needs confirmation and cancelling
  leaves no trace; exported HTML's own CSP blocks the payload; the portable build's hash CSP blocks
  inline event handlers on `file://`; a control showing the same payload does run once the CSP is
  removed).
- `pnpm bench`: kernel throughput + pathological inputs + incremental/full comparison, including a
  100k-character pathological link sample. `MDLEAF_BENCH_GATE=1` exits non-zero when over budget;
  `MDLEAF_BENCH_QUICK=1` reduces samples (same budgets).
- The old fixed deviation #148 (HTML closing block tags) is fixed, and multi-line reference
  definition titles and labels (#196/#208/#541) are supported.
- Spec runs deliberately use `sanitize: false`: they measure parsing correctness, and sanitization
  rewrites URLs.

## Not yet done

- Automatic download and installation of updates (signed Tauri updater): installer code signing
  requires release-side signing keys/certificates and an update hosting URL.
- Editor JS is not split into chunks yet: the portable build requires all code inlined into a single
  HTML file, so KaTeX and highlight.js remain in the initial bundle; minification reduced `main.js`
  from 1.98 MB to about 1.1 MB.
- Browser E2E is covered by Playwright; GUI end-to-end tests (WebDriver) for a real Tauri WebView2
  window are not wired up yet — the desktop shell is guarded by unit tests, `cargo check` and
  `cargo clippy -D warnings`.
- Nested YAML/TOML parsing, LaTeX typesetting and server-side Mermaid rendering: by design left to
  the page or host; the kernel only produces structured nodes.
- External npm publishing and a changeset versioning strategy (not applicable while distribution is
  closed-source commercial software).

## CLI

```bash
mdleaf html README.md --gfm --out docs/
mdleaf html note.md --gfm --plugin container --plugin footnote
mdleaf html note.md --watch --out note.html
mdleaf ast note.md --pretty
cat note.md | mdleaf html --html allow --no-sanitize
```

## Development

```bash
pnpm --filter @mdleaf/editor build
node tooling/serve.mjs apps/editor 5173
pnpm --filter @mdleaf/desktop dev
pnpm --filter @mdleaf/desktop bundle
pnpm desktop:build
pnpm ship "feat: message"
pnpm release:gitea --tag vX.Y.Z
```

`pnpm ship "message"` runs checks, builds the desktop release, syncs `mdleaf.exe`, commits, and
pushes `main` and the version tag to the local Gitea remote (`origin`), then creates or updates the
local private Gitea Release and uploads `mdleaf.exe`, `mdleaf-portable.html`, the NSIS/MSI
installers matching the current version, `LICENSE`, `THIRD-PARTY-NOTICES.md` and `SHA256SUMS.txt`. `--skip-build` skips the
desktop build and asset upload but still updates the Release notes, runs checks, syncs `mdleaf.exe`,
commits and pushes. Release uploads require a local Gitea token with `write:repository` saved to
`%USERPROFILE%\.config\mdleaf\gitea-token` or set in `GITEA_TOKEN` (never commit it); the manual
entry point is `pnpm release:gitea --tag vX.Y.Z` (add `--skip-assets` to update notes only). There is
no remote CI: run version / lint / typecheck / test / specs (fixture fingerprints) / no-dom / unused
locally before committing (plus `cargo fmt --check`, `cargo clippy -D warnings` and `cargo test` for
desktop changes), and `pnpm check:audit` when dependencies change. Installers (NSIS/MSI), the
portable build and checksums are built locally; see [docs/RELEASE.md](docs/RELEASE.md).

## Privacy and security

Mdleaf is local-first: no accounts, telemetry or usage analytics. Network access is limited to license
activation (email, license code, device identifier, device name and app version — see
[PRIVACY.md](PRIVACY.md)), remote images in previews, browser-loaded remote images (`http://` and
`https://`) when opening an exported standalone HTML file, and external links you open. See
[PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## License

Mdleaf is **proprietary, closed-source commercial software** sold under a **one-time purchase**
license. See [LICENSE](LICENSE) (Mdleaf Commercial Software License
Agreement) and [docs/REFUND.md](docs/REFUND.md) (refund policy).

- **License**: one-time purchase, perpetual license bound to one purchase email; up to **2 devices**
  may be activated at the same time, with deactivation/transfer between devices.
- **Trial**: **14-day** full-feature trial from first launch; after expiry the app enters read-only
  mode until a purchased license is activated.
- **Updates**: updates to existing features are free permanently (no guarantee of continued feature
  development or indefinite maintenance; updates incur no extra charge).
- **Refunds**: full refund without reason within **7 calendar days** of purchase (see
  [docs/REFUND.md](docs/REFUND.md)); the license is revoked after a refund.
- **Restrictions**: no resale, rental, redistribution, or public sharing of license codes or
  installers; no reverse engineering/decompilation (except as mandatorily permitted by law); no
  removal of copyright or license notices.
- **Purchase channel**: to be announced (contact the developer via the project page
  <https://github.com/xinstarky>).

Third-party components shipped with the desktop and portable builds,
including their license texts, are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)
(generated by `pnpm notices`; `pnpm ship` refreshes it).
The CommonMark / GFM spec corpora under `tooling/test-utils/fixtures/` come from the CommonMark spec
and [github/cmark-gfm](https://github.com/github/cmark-gfm); see
[tooling/test-utils/fixtures/SPECSOURCES.json](tooling/test-utils/fixtures/SPECSOURCES.json) for
licenses and provenance (the cmark-gfm corpora are CC-BY-SA 4.0).
