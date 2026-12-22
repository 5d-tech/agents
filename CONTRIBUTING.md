# Contributing

## Setup

Install Bun 1.3 or later, then run `bun install` at the repository root. To
run an axe agent, install `aex` using
[INSTALL.md](https://github.com/5d-tech/protocols/blob/main/INSTALL.md).

What each folder holds is in [README.md](README.md) and
[AGENTS.md](AGENTS.md).

## Before you open a pull request

```sh
bun run format        # Biome writes fixes, then the anti-slop gate runs
bun run typecheck
bun run test
```

CI runs the same checks, with `bun run format:check` instead of
`bun run format`.

## Rules

- **This repository is public.** Anyone can read what you push, including
  branch names, commit messages and pull request text. Keep private
  repository names, internal ticket numbers (Linear issue IDs) and internal
  links out of all of them, and describe a change by what it does here.
- **One folder per agent.** An agent keeps its code, tests and docs in its
  own folder. The conventions are in [AGENTS.md](AGENTS.md).
- **SDK bugs are fixed in the SDK.** The SDKs come from npm; a bug in one is
  fixed in [5d-tech/packages](https://github.com/5d-tech/packages), not
  patched here. A protocol change goes to
  [5d-tech/protocols](https://github.com/5d-tech/protocols).
- **Third-party files carry their license.** A copied font, library, image
  or sample comes with whatever its license asks for beside it: the
  copyright notice and the license text for most, a credit where that is
  all the license needs.

## License

Contributions are licensed under the [Apache License 2.0](LICENSE), the
license of this repository.

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md).
