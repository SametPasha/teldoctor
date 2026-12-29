# teldoctor

Node.js CLI (18+, ES modules, no dependencies, no build step) that finds telemetry in installed developer tools, opts out, and can undo it.

- `src/scan.js` detects tools and status, `src/fix.js` plans changes, `src/journal.js` applies and rolls back
- `src/jsonc.js` and `src/toml.js` edit settings files without losing comments
- `rules/*.json` holds one file per tool; format in `CONTRIBUTING.md`
- `ROADMAP.md` holds the open work

Rules that must hold:
- No network requests, and never run the tools we detect
- Every change goes through the journal, so rollback always works
- Every rule links to the vendor's own documentation
- Run `npm test` before each commit

Documentation is in English; `README.tr.md` is the Turkish summary. The maintainer speaks Turkish.
