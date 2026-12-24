# Contributing

Thanks for your interest in contributing to **Studio for OpenCode**! This guide
covers the development environment, commands, code style, tests, and pull
request rules.

## Code of conduct

Be respectful and constructive. This is a community project; keep discussions
focused on the code and the product.

## Development environment (Windows)

The project targets Windows, and development is done on Windows 10/11 x64.

1. Install **Node.js 22** (the only supported version for development).
   The portable end-user build needs no Node.js, but development does.
2. Install **Git**.
3. Clone the repository:

   ```powershell
   git clone https://github.com/holodanya/studio-for-opencode.git
   ```

4. Install dependencies for all packages:

   ```powershell
   npm run install:all
   ```

   (Alternatively, run `npm ci` inside each of `server/`, `ui/`, and
   `desktop/`.)

5. Fetch the OpenCode engine binary (not stored in git):

   ```powershell
   npm run fetch:engine
   ```

> **Windows note:** PowerShell may block `npm.ps1` because of the default
> `ExecutionPolicy`. If you see a script-execution error, run the `.cmd`
> shim instead, e.g. `npm.cmd run install:all` and `npm.cmd run build`.
> Alternatively, adjust the policy for your user with
> `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

## Common commands

| Command | Purpose |
| --- | --- |
| `npm run install:all` | Install dependencies for all packages. |
| `npm run fetch:engine` | Download the OpenCode engine binary. |
| `npm run build` | Build server, UI, and desktop. |
| `npm run typecheck` | Type-check all packages. |
| `npm test` | Run server + UI test suites. |
| `npm run verify` | Run full typecheck + server & UI tests. |
| `npm --prefix server test` | Run server tests (73 tests). |
| `npm --prefix ui test` | Run UI tests (95 tests). |
| `npm run release:win` | Build the portable Windows ZIP. |

## Code style

- Use TypeScript throughout (`server`, `ui`, `desktop`).
- Follow the existing formatting and naming conventions in each package.
- Keep changes minimal and scoped to the problem they solve.
- Write clear, self-documenting names; add comments only where the intent is
  not obvious.

## Tests

- The test baseline is green: server has 73 tests, UI has 95 tests (168 total).
- Run `npm run verify` (`typecheck` + `test`) before opening a pull request.
- Add or update tests when you change behavior.

## Pull request rules

1. Open one PR per logical change.
2. Reference any related issue.
3. Make sure `npm run typecheck` and `npm test` pass.
4. Keep the diff reviewable; avoid unrelated reformatting.
5. Do not include screenshots, badges, or files that don't exist in the repo.

## Secrets — do not commit

Never commit secrets or personal data, including:

- `.env` files, API keys, tokens (`studio-token`, `opencode-go-pool.json`, etc.), credentials, cookies.
- Local provider credentials or auth stores (including Command Code login state
  or API keys).
- Private keys (`id_rsa`, `id_ed25519`, certificates).
- Personal paths, IP addresses, emails, usernames, or private MCP server
  configs.

The portable build script runs a security check that fails the build if
forbidden files (e.g. `studio-token`, `.env`, local private config overrides)
are found in the bundle. Treat this check as authoritative.

## Adding a provider

To add a cloud or local provider, start from the example template at
[`config/custom-providers.example.json`](../config/custom-providers.example.json)
and follow the provider and local-model guidance in
[docs/CONFIGURATION.md](CONFIGURATION.md). Keep real API keys out of the
repository; they belong only in your local provider auth files.

## Where to find more

- Architecture: [docs/ARCHITECTURE.md](ARCHITECTURE.md)
- Release process: [docs/RELEASING.md](RELEASING.md)
- Security policy: [docs/SECURITY.md](SECURITY.md)
