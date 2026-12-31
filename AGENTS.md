# Working on Spar Coach

- **Docker:** nothing runs directly on the computer. Read [Docker commands](CONTRIBUTING.md#docker-commands) before running anything. Use only the commands in CONTRIBUTING.md and the [README](README.md#run-it-yourself), plus ones that only read. If a task needs something else, ask first. Use the running dev container for manual checks. Don't start extra containers or add options to the documented commands without asking. Run the full tests once, when a change is ready.
- **Behavior:** work from the numbered criteria in the [spec](docs/spec.md), and update it in the same change. If something is missing, unclear or marked _(proposed)_, ask.
- **Tests come first:** see [Test-driven development](CONTRIBUTING.md#test-driven-development). All tests pass before a push, unless only docs changed.
- **Decisions:** read [DESIGN.md](DESIGN.md) before changing how something is built. If a request conflicts with it, say so.
- **Ask before adding** a dependency or a document.
- **Private files:** never commit or share anything in `private/` or `.env`, and don't change or delete saved reviews.
- **Keys:** never print the values in `.env`. That rules out [some Docker commands](CONTRIBUTING.md#good-to-know), even ones that only read.
- **Git:** work on a branch from an up-to-date local `main`, and commit or push only when asked.
- **No GitHub Actions:** tests run locally by choice, so don't add or suggest hosted checks.
