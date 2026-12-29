# Working on Spar Coach

- **Docker:** read [Docker commands](DESIGN.md#docker-commands) before running anything. Use only those commands, plus ones that only read. If a task needs something else, ask first.
- **Nothing runs directly on the computer:** npm, tests and formatting all run in Docker.
- **Behavior:** [docs/spec.md](docs/spec.md) has the numbered criteria. Tests name the ones they cover.
- **Tests come first:** see [Working on the code](DESIGN.md#working-on-the-code). All tests pass before a push, unless only docs changed.
- **Private files:** never commit or share anything in `private/` or `.env`, and don't change or delete saved reviews.
- **Keys:** never print the values in `.env`. That rules out `docker compose config` and `docker inspect` on their own, and `env` inside a container, as they show the keys. Ask for only the fields you need, such as `docker compose config --services`.
- **Git:** work on a branch, and commit or push only when asked.
