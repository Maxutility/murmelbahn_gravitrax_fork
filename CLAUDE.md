# Murmelbahn fork: notes for Claude

A personal fork of Murmelbahn (unofficial GraviTrax course viewer and generator), run locally on the user's Windows PC for their son Ander. **Read `docs/fork/HANDOFF.md` first**: goals, current state, decisions, findings and the to-do list.

## Layout

- `lib/`: Rust. Course format, parts lists, simulator (`generate/flow.rs`), generator (`generate/v6.rs`, `generate/build.rs`).
- `web/`: Rust API (axum) on :8080, Postgres cache of downloaded courses.
- `frontend/`: SvelteKit on :5173 (dev). `src/lib/manual/` draws the printed instructions; `src/lib/scene/` holds scene types, build steps and the older interactive 3D view.
- `data/sets/`: contents of every set. Ander's is `power_starter_xxl.json`.
- `docs/manuals/`: official manuals. PDFs are git-ignored (copyrighted); `README.txt` lists them.

## Running and checking

- Start everything: `powershell -ExecutionPolicy Bypass -File dev.ps1` (reads the database password from the git-ignored `.envrc`).
- Frontend checks, one at a time (a build running alongside makes unit tests fail spuriously): `npm run check`, `npx eslint .`, `npm run test:unit -- --run`, `npm run build`, then `npm run e2e` with `CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe"`.
- Look at instruction pictures with `node frontend/scripts/snap-print.mjs "<print page URL>" <folder> [steps]`, then view the saved images. Judge changes by whether a child could build from the printout.
- Rust: `~/.cargo/bin/cargo test --workspace`.

## Windows quirks

- `core.autocrlf=true`: run Prettier only on files you changed. `prettier --write src` rewrites every file's line endings, and git then lists them all as modified. To undo: `git checkout -- <file>` for each such file, then `git update-index --refresh`.
- `npm run lint` reports line-ending problems in untouched files. Use `npx eslint .` and `npx prettier --check --end-of-line auto .`.
- Python can render PDF pages to images with `import fitz` (PyMuPDF in the user's site packages; run without `-I` for files we made ourselves).
- Dev mode logs a harmless 404 for `/favicon.ico`.
- If Vitest fails at start-up with `Cannot read properties of undefined (reading 'config')` on every file, its cache is stale (the dev server rewrites Vite's shared cache while it runs): delete `frontend/node_modules/.vite/vitest` and run again. If that is not enough, `npx vitest run --cache=false` works.

## Instruction pictures: style rules from the user

- Clarity comes first, then looking like the official manuals: white cel-shaded pieces with crisp dark outlines, channel rims outlined, grey large and dark small stackers, lime green Power parts, grey plates with white and green hex cells.
- No number badges on pieces; only stacker columns get badges, kept clear of the pieces.
- Nothing a step adds may be hidden behind or under other pieces.

## Working with the user

- Commit and push as you go, on a branch (currently `ander-print-and-generator`), never straight to `main`.
- Keep the user posted on findings that change the plan. Which sets to recommend Ander gets next is decided together with the user.
