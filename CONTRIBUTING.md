# Contributing

This project is proprietary (see LICENSE). External contributions are accepted only with prior written permission.

For team members: branch from `main`, keep pull requests small, and make sure the test suite and linters pass before opening one.

Write no comments in code (people and agents alike). Names and small functions explain the code; the reason for a
change goes in its commit message, the CHANGELOG or `docs/`. Only tool directives stay (`biome-ignore`,
`@ts-expect-error`). An empty `catch {}` is the way to ignore an error on purpose.
