# Contributing

Arke Web Studio is proprietary software; see [`LICENSE`](LICENSE). Contributions are accepted only from people who have the owner's written permission. Pull requests from others are closed without review. Bug reports are welcome.

## Before you start

- Read [`README.md`](README.md), in particular *Development*, *Security model* and *Working as a team*.
- Agents follow [`AGENTS.md`](AGENTS.md). Its hard rules apply to people as well.
- Third-party components and their licences are listed in [`THIRD_PARTY.md`](THIRD_PARTY.md); update it when a dependency changes.

## Workflow

1. Branch from `main`: `feature/<short-name>`, `fix/<short-name>` or `docs/<short-name>`. `main` is protected: no direct pushes and no force pushes.
2. Make one logical change per pull request and keep it small enough to review in one sitting.
3. Commit with [Conventional Commits](https://www.conventionalcommits.org/). Put the reason for a change in the commit message, `CHANGELOG.md` or `docs/`.
4. Run the checks below. Add or update tests for new behaviour.
5. Open a pull request against `main`. Describe what changed, why, how it was tested, the risk and how to roll it back.
6. CI must pass and the code owner must approve. Pull requests are squash-merged and the branch is deleted.

## Checks

```bash
npm run lint
npm run typecheck
npm run build
npm test
```

While working, `npm run test:quick` runs only the tests affected by uncommitted changes.

## Code rules

- Write no comments in code (people and agents alike). Names and small functions explain the code; the reason for a change goes in its commit message, `CHANGELOG.md` or `docs/`. Only tool directives stay (`biome-ignore`, `@ts-expect-error`). An empty `catch {}` ignores an error on purpose.
- TypeScript strict, no `any`, named constants instead of magic numbers.
- A published template version never changes in a breaking way; make a new version instead.
- Never remove or change `LICENSE`, `THIRD_PARTY.md` or copyright notices.

## Reporting bugs and vulnerabilities

- Bugs: open an issue using the bug report template, with steps to reproduce, expected and actual behaviour, and the version or commit.
- Security problems: never in a public issue. Follow [`SECURITY.md`](SECURITY.md).
