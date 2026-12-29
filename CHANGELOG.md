# Changelog

## 0.2.0

- `scan` reads the opt-out that a tool saved with its own command for Astro, Azure CLI, DVC, Gatsby, GitHub CLI, Homebrew, Next.js, Nuxt, Turborepo, Wrangler and Yarn, instead of showing `ON?`
- Next steps are shown as `npx teldoctor ...` when you run it through npx

Fixed:

- Files that are not UTF-8 are skipped. Before, `fix` damaged their special characters and `rollback` could not bring them back
- If a write fails halfway, `fix` undoes the changes it already made
- `rollback <tool>` is refused. Before, it ignored the name and undid the whole fix
- Ctrl+C or Ctrl+D at the prompt means no, without an error
- Tools that are not installed are no longer shown as `ON`
- WSL and remote VS Code windows: programs that belong to the other machine are ignored
- Linux: VS Code settings are found when `XDG_CONFIG_HOME` is set
- Homebrew: any value of `HOMEBREW_NO_ANALYTICS` counts, as in Homebrew itself
- Shells other than bash, zsh and fish: `fix` says to log out and back in, because `.profile` is only read then

## 0.1.0

First release: `scan`, `fix`, `rollback`, `check`, `why` and `list` for 33 tools.

Fixed since the first commit:

- macOS with bash: use an existing `.bash_login` or `.profile` instead of creating a `.bash_profile` that hides it
- `scan` no longer shows `OFF*` when the shell startup file does not load teldoctor's variables, and `fix` adds the missing block again
- Yarn 1.x is shown as `OFF`, unless the project has a `.yarnrc.yml`
- Rules rechecked against the vendors' documentation: Angular CLI is off by default, Supabase accepts only `1`, and more documented opt-outs are recognised for Nuxt, Prisma, AWS CDK and AWS SAM
