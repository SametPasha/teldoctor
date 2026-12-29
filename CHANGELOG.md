# Changelog

## 0.1.0

First release: `scan`, `fix`, `rollback`, `check`, `why` and `list` for 33 tools.

Fixed since the first commit:

- macOS with bash: use an existing `.bash_login` or `.profile` instead of creating a `.bash_profile` that hides it
- `scan` no longer shows `OFF*` when the shell startup file does not load teldoctor's variables, and `fix` adds the missing block again
- Yarn 1.x is shown as `OFF`, unless the project has a `.yarnrc.yml`
- Rules rechecked against the vendors' documentation: Angular CLI is off by default, Supabase accepts only `1`, and more documented opt-outs are recognised for Nuxt, Prisma, AWS CDK and AWS SAM
