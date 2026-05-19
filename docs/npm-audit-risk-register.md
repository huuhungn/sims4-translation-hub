# npm Audit Risk Register

Last reviewed: 2026-05-19

## Current Residual Findings

`npm audit fix` without `--force` reduced the audit report to dev-tooling findings only:

- `drizzle-kit` via `@esbuild-kit/esm-loader` -> `@esbuild-kit/core-utils` -> `esbuild <=0.24.2`
- Severity: moderate
- Audit suggested fix: install `drizzle-kit@0.18.1`
- Risk: npm marks that as a semver-major/breaking remediation from the current `drizzle-kit` line, and this repo relies on Drizzle CLI behavior for schema generation and migrations.

## Decision

Do not run `npm audit fix --force` for this finding in normal maintenance. The vulnerable path is a development/migration toolchain path, not the production Next.js runtime path. Forced remediation should only happen in a dedicated migration-tooling pass that verifies:

- `npx drizzle-kit generate`
- `npx drizzle-kit migrate`
- existing migration output stability
- `npm run build`

## Completed Remediation

- Bumped `next` and `eslint-config-next` to `16.2.6`.
- Ran `npm audit fix` without force.
- Cleared the prior high-severity production audit findings from `next`, `langsmith`, and `fast-xml-builder`.
