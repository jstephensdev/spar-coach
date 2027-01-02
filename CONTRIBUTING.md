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

Every score is from 0% to 100%.

| Cases | Score | What it checks |
|---|---|---|
| Single turns, golden | Tools selected | It used the one right tool |
| Single turns, secondary | Selection score | How well the tools it used match the ones that would be fair, with part marks |
| Single turns, negative | Tools avoided | It answered without a tool, as there was nothing left to look up |
| Whole games | Tool order | The share of the expected tools it used in order |
| Whole games | Output quality | A judge's score for the answer, from 1 to 10, divided by 10 |

A judge model is optional, set with `JUDGE_URL` and `JUDGE_NAME`. A coding agent can [look at the reviews](#reviewing-the-explanations) instead.

Each run is saved in `private/evals/` and compared with the last. It also lists any replies that may have been cut off. Change one thing at a time, and run them once before keeping it. A small difference can be chance. If you change a case, give it a new ID.

### Choices to remember

- **Every run uses the same facts.** Stockfish's answers vary a little, so what it found in each game is saved in `evals/data/mistakes.json`. `try_move` still asks Stockfish, as the agent can choose any legal move, so its answers can't be saved in advance. It's rarely used.
- **Tools are checked with the move they're for,** as looking at the wrong mistake isn't right. The agent should look at the mistake, then at the better move. It should do that for every mistake in a game with one or two, and for the key one in a longer list.

### Reviewing the explanations

1. Have an AI coding agent compare each game's `coaching.answer` with its `facts`, and score it from 1 to 10 with a reason, using the criteria in `evals/judge.ts`.
2. Have a second agent check that review against the moves.
3. Read a few yourself. Are they true, clear and helpful?
4. Save the review beside the run, with a name ending in `.review.md`.

Only compare scores from the same reviewer, as another may be stricter.

### Results

One run with `google/gemma-4-e2b` on January 2, 2027.

| Score | Result |
|---|---|
| Tools selected | 100% |
| Selection score | 67% |
| Tools avoided | 100% |
| Tool order | 100% |
| Output quality | 57%, scored by an AI coding agent and not checked by a second one |

- In longer lists, it sometimes looks up only the biggest mistake and guesses about the others.
- Its answers are long, repeat themselves and use Markdown, which the page shows as raw symbols.

## Upgrading

- **Stockfish:** update the version in `public/credits.html` too.
- **TypeScript** stays on 6.0 until `typescript-eslint` supports 7.
