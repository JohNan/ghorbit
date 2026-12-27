# Contributing

## Development Setup

This repository uses [`mise`](https://mise.jdx.dev/) to pin Node.js (`24.15.0`) and `pnpm` (`10.30.3`).

```bash
mise trust
mise exec -- pnpm install --frozen-lockfile
mise run dev
```

Before opening a pull request, run the full verification suite:

```bash
mise run check
```

Individual tasks:

- `mise run lint` — ESLint across all packages
- `mise run typecheck` — builds `@ghorbit/shared` and typechecks all workspace packages
- `mise run test` — runs Vitest test suites across all packages
- `mise run build` — builds `@ghorbit/shared`, `@ghorbit/server`, and `@ghorbit/web`
- `mise run audit` — runs `pnpm audit --audit-level=high`

## Pull Request & Code Standards

- **No personal data**: Do not commit personal GitHub usernames, domains, email addresses, private IPs, tailnet names, tokens, or repository names in code, tests, fixtures, or documentation. Use generic placeholders (`your-github-user`, `example.com`, `ghorbit.your-tailnet.ts.net`, `orbit.your-tailnet.ts.net`, `ghorbit.example.com`).
- **Strict TypeScript**: Adhere to `tsconfig.base.json` (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`). Avoid `any` and unvalidated external payloads; parse API/workflow inputs with Zod schemas in `packages/shared`.
- **Safe rendering & subprocesses**: Never render raw HTML from untrusted Markdown or concatenate shell commands from user/GitHub input.
- **Test coverage**: Add or update Vitest unit/integration tests for new API routes, GitHub sync logic, workflow YAML parsers, and shared schema changes.
- **Dependency hygiene**: Ensure `pnpm audit --audit-level=high` passes with no unaddressed high or critical vulnerabilities, and keep `pnpm-lock.yaml` in sync via `pnpm`.
