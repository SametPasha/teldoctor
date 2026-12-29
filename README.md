# teldoctor

**See which developer tools on your machine phone home. Turn it off in one command. Undo it just as easily.**

![A panel with one switch per developer tool: teldoctor fix turns them off, teldoctor rollback turns them back on](docs/hero.gif)

[![CI](https://github.com/SametPasha/teldoctor/actions/workflows/ci.yml/badge.svg)](https://github.com/SametPasha/teldoctor/actions/workflows/ci.yml) · [Türkçe](README.tr.md)

Most developer tools have a telemetry opt-out, but each one hides it somewhere else: an environment variable, a JSON setting, a TOML table. teldoctor knows where they are, applies them for your whole user account, and keeps a backup of every file it touches.

The list keeps growing: GitHub CLI, for example, [started sending usage data by default in v2.91.0](https://github.blog/changelog/2026-04-22-github-cli-opt-out-usage-telemetry).

## Quick start

```sh
npx teldoctor            # look, change nothing
npx teldoctor fix        # show the plan, ask, then opt out
npx teldoctor rollback   # put everything back
```

Needs Node.js 18 or newer. There are no dependencies and no build step: the code in this repository is the code that runs.

![Terminal output of scan, fix and rollback](docs/demo.svg)

## What makes it safe to run

- **No network requests.** The rules ship with the package.
- **It never runs the tools it finds.** Starting a tool just to ask for its status could itself send telemetry.
- **You see the plan first.** `fix` lists every setting and file before it asks. `--dry-run` stops there.
- **Real undo.** `rollback` restores files byte for byte. If you edited a file after the fix, only teldoctor's change is removed and your edits stay.
- **Your formatting survives.** Comments, order and indentation in your settings are kept. A file teldoctor cannot parse is skipped, not guessed at.
- **All or nothing.** If a write fails halfway, the changes made before it are undone.

## Reading the result

| Status | Meaning |
| --- | --- |
| `ON` | No opt-out found, or telemetry is explicitly enabled |
| `ON?` | No opt-out found, but the tool can remember one in its own storage and teldoctor did not find it there |
| `OFF*` | Opted out; takes effect in new terminals |
| `OFF` | Opted out, off by default, or a version without telemetry |
| `UNREADABLE` | The settings file could not be read or parsed |

`ON` describes your settings. It is not proof that data was sent: a tool may skip telemetry for your version, plan or region.

## Supported tools

**AI:** Claude Code, Codex CLI, Gemini CLI
**Editors and Git:** VS Code, GitHub CLI
**Runtimes and packages:** .NET, PowerShell 7, Go, Homebrew, Yarn
**Web:** Next.js, Nuxt, Astro, Gatsby, Angular, Storybook, Turborepo, Expo, Prisma
**Cloud and infrastructure:** Vercel, Wrangler, Supabase, Railway, Stripe, Azure CLI, AWS SAM, AWS CDK, Google Cloud CLI, Terraform, Packer
**Data:** Hugging Face Hub, Streamlit, DVC

`teldoctor why <tool>` shows the exact settings and links to the official documentation. Tools installed only in a project are found when you run teldoctor in that project's folder.

## What it does not do

- **It does not block traffic.** It sets the opt-outs that vendors document. If a vendor ignores its own setting, teldoctor cannot tell. Use [whatleaks](https://whatleaks.me) to measure what is really sent.
- **It does not stop the data a tool needs to work.** AI tools still send your prompts to their provider.
- **It does not cover extensions or plugins**, which can have telemetry of their own.
- **Environment variables only reach programs started from a shell** on macOS and Linux. Apps opened from the Dock or a menu may not see them.
- **Under WSL it covers Linux tools only.** Run it in Windows as well for the tools installed there.
- **It does not change system-wide or company-managed settings.**

Some opt-outs have side effects. For example, Terraform stops telling you about security bulletins. The plan marks these with `!`, and `--skip terraform` leaves a tool alone.

## In CI

`teldoctor check` exits with 1 when an installed tool is not opted out. `--json` gives machine-readable output.

## What it changes

| | |
| --- | --- |
| Environment variables, macOS and Linux | `~/.teldoctor/env.sh`, loaded by one marked block in your shell's startup file (fish uses `conf.d/teldoctor.fish`) |
| Environment variables, Windows | User variables, the same ones you see in System Properties |
| Settings files | Only the keys shown in the plan |
| Backups | `~/.teldoctor/backups`, readable only by you |

Backups are full copies of the files, so they can contain any secrets those files contain. After a rollback the folder is renamed to `.undone`; delete it whenever you like.

## Related projects

- [toptout](https://github.com/beatcracker/toptout): the most complete database of opt-outs, with shell scripts
- [notel](https://github.com/tap1r/notel): audits environment variables and prints commands for you to run
- [no-telemetry](https://github.com/apvarun/no-telemetry): opt-outs for one project's `.env` file, good for CI
- [whatleaks](https://whatleaks.me): measures the traffic a command really sends

teldoctor's part is the reversible fix for a whole machine, including settings files.

## Contributing

Adding a tool is one small JSON file. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
