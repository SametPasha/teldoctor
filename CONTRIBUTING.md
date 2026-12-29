# Contributing

## Add a tool

Create `rules/<id>.json`:

```json
{
  "id": "example",
  "name": "Example CLI",
  "category": "cloud",
  "docs": "https://example.com/docs/telemetry",
  "detect": { "bins": ["example"] },
  "controls": [
    {
      "id": "usage",
      "label": "Usage data",
      "options": [{ "env": "EXAMPLE_TELEMETRY_DISABLED", "value": "1", "accept": ["1", "true"] }]
    }
  ]
}
```

- `docs` must be the vendor's own page or source code. Rules without one are not accepted.
- `options` lists every documented way to opt out. `fix` applies the **first** one, so put the most narrowly scoped option first.
- `accept` lists the values that count as opted out. Case is ignored.
- `firstSetWins: true`: the first option that is set decides, as in GitHub CLI.
- `savedState`: the tool's own opt-out command, if it stores the choice itself. If you can point to the vendor's source code for the file it uses, add that file as a later option so `scan` can read it. See `rules/turbo.json`.
- `defaultOff: true`: nothing is sent unless the user agreed.
- `unaffected`: npm package versions without telemetry. `{ "package": "yarn", "belowMajor": 2 }` reads the installed version from its `package.json`. With `unlessProjectFile`, the exception is dropped in projects that contain that file. See `rules/yarn.json`.
- `sideEffect`: anything useful the user loses. Please do not leave this out.

For a settings file, use `file`, `format` (`json`, `toml` or the read-only `ini`), `key` and `value`. See `rules/vscode.json` and `rules/codex.json`. `ini` reads `key = value` and top-level `key: value` lines; it is only for `scan`, so it cannot be the first option. If the opt-out has no environment variable or settings key, open an issue instead.

## Run the tests

```sh
npm test
node bin/teldoctor.js fix --dry-run
```

Please keep the project free of dependencies, network requests and calls to the tools it detects.

## Release (maintainers)

1. Update the version in `package.json` and `CHANGELOG.md`, and merge to `main`.
2. Run the [Release workflow](https://github.com/SametPasha/teldoctor/actions/workflows/release.yml). It tests the code and sends the package to npm for review.
3. Approve it under Staged Packages on npmjs.com. Nobody can install the version before that.
