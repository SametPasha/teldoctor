# Changelog

## Unreleased

- macOS with bash: use an existing `.bash_login` or `.profile` instead of creating a `.bash_profile` that hides it
- `scan` no longer shows `OFF*` when the shell startup file does not load teldoctor's variables, and `fix` adds the missing block again
- Yarn 1.x is shown as `OFF`, unless the project has a `.yarnrc.yml`

## 0.1.0

First release: `scan`, `fix`, `rollback`, `check`, `why` and `list` for 33 tools.
