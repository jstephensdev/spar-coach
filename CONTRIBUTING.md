# Working on Spar Coach

You only need Docker. Nothing runs directly on the computer.

A change is done when its criteria in the [spec](docs/spec.md) pass, and it works on a phone and a tablet as well as a desktop.

## Project structure

```text
src/core/     backup, Stockfish, mistake finder, agent and its tools
src/server/   connects the page to core, saves reviews
src/web/      React page
tests/unit/   core, server, page parts and evals
tests/e2e/    the whole app in a browser
evals/        scores a real model on made-up games
private/      saved reviews and eval scores, ignored by git
```

## Docker commands

On Windows, use PowerShell 7 or later.

### While you work

```bash
# Start the dev container at http://localhost:5174, which reloads as you save.
# After changing packages, add --renew-anon-volumes
docker compose up -d --build dev

# After changing .env
docker compose up -d dev

# Checks and unit tests
docker compose exec dev npm run check

# One test file
docker compose exec dev npx vitest run <file>
```

### When the change is ready

Run these in order. If one fails, fix the problem and start again from the top.

```bash
# 1. Format
docker compose exec dev npm run format

# 2. Checks and unit tests
docker compose exec dev npm run check

# 3. Browser tests. The first time, this downloads about 2.5 GB
docker compose build e2e-coach e2e && docker compose run --rm e2e

# 4. Update the coach, http://localhost:8090
docker compose up -d --build coach

# 5. Clean up
docker compose rm -sf e2e-coach
docker image prune -f --filter label=com.docker.compose.project=spar-coach
```

### Good to know

- **Don't use `docker compose down`.** It deletes the `dev` and `coach` containers. Stop them from Docker Desktop instead.
- **Never print the keys in `.env`.** `docker compose config`, `docker inspect`, and `env` inside a container all show them.
- **Response times:** `docker compose logs coach` shows how long the AI model took each time.

## Testing

All tests pass in Docker before anything is pushed, unless only Markdown files changed. There's no hosted CI. Tests use made-up games and prepared replies, never a real model.

### Test-driven development

1. **Red:** write a test [named after the criterion](docs/spec.md#conventions), and watch it fail for the right reason.
2. **Green:** write the simplest code that makes it pass.
3. **Refactor:** tidy up, keeping every test green.

Bugs start with a failing test too. Change a test only when the spec changes, never just to make it pass. Criteria marked `[manual]` are checked by hand.

## Judging the coaching

The tests can't show whether a real model's explanations are any good, so the evals run it on fourteen made-up games. Load the model in LM Studio first, then run:

```bash
docker compose exec dev npm run evals
```

- **Single turns** check that it picks the right tool, or finishes when there's nothing left to do.
- **Whole games** check how it coaches a game from start to finish. It should use its tools to look at a mistake and the better move before it saves an explanation, and it should explain the most important mistakes. They also time its responses.
- **A judge** can mark the explanations if `JUDGE_URL` and `JUDGE_NAME` are set. Use a different model, so that it isn't marking its own work.

Each run is saved in `private/evals/` and compared with the last. It also lists any replies that may have been cut off. Change one thing at a time, and run them twice before keeping it, as a small difference can be chance. If you change a case, give it a new ID.

### Reviewing the explanations

1. Have an AI coding agent compare each explanation in `coaching.moments` with the game's `facts`. Be strict: if any part isn't supported, it's false. Quote the words that are wrong.
2. Have a second agent check that review against the moves.
3. Read a few yourself. Are they true, clear and helpful?
4. Save the review beside the run, with a name ending in `.review.md`.

Only compare scores from the same reviewer, as another may be stricter.

### Results

One run of the nine single turns with `google/gemma-4-e2b`, with thinking on, on January 1, 2027. The model made the right call in **7 of 9**.

| Type | Right |
|---|---|
| Golden | 3 of 4 |
| Secondary | 2 of 2 |
| Negative | 2 of 3 |

- When a save failed because a part was empty, it said the explanation was saved instead of saving it again.
- After three explanations, it looked at another mistake instead of finishing.

This doesn't measure whether its explanations are true. That hasn't been reliably measured yet.

## Upgrading

- **Stockfish:** update the version in `public/credits.html` too.
- **TypeScript** stays on 6.0 until `typescript-eslint` supports 7.
