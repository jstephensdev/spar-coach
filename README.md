# Spar Coach

**Finds the mistakes that mattered most in your chess games, and explains how to improve.**

Spar Coach reads a backup from [Spar](https://github.com/jstephensdev/spar), a chess app with a bot that adapts to your rating. Choose a finished game, and Stockfish finds your biggest mistakes with a better move for each. If you connect an AI model, it picks the ones with the most useful lessons and explains them.

> **Status:** everything is built, but the explanations haven't been tried with a real AI model yet, only with prepared replies. Finding mistakes with Stockfish works without one. See [what's next](#whats-next).

## Why Spar Coach?

Spar lets you replay a game, but doesn't say where it turned or why. A chess engine can list the biggest mistakes by score, but not which ones are worth learning from. The coach combines the two: Stockfish supplies the moves and scores, and the AI model explains them.

## Features

- **Your biggest mistakes:** up to five from each game, with the move you played, a better one, and both scores.
- **On the board:** arrows show both moves. Step through the whole game, with your clock as it stood at each move.
- **Explanations, with an AI model:** what went wrong, why the other move is better, and what to practice, for two or three of the mistakes.
- **Checked against Stockfish:** the moves and scores shown always come from Stockfish. An explanation is left out if the better move it's about isn't one that Stockfish found.
- **Saved reviews:** open a review again at once, or have the game reviewed again.
- **Private:** the coach runs on your computer, and only your computer can open it. With an AI model on the same computer, your games never leave it.
- **Accessible:** built to work with a mouse, the keyboard or a screen reader, from small windows to large ones.

## How it works

1. **Load:** the page reads your Spar backup and lists the finished games. The backup is never changed.
2. **Find:** four copies of Stockfish look through the game you choose, then take a closer look at the biggest mistakes. This takes at most 10 seconds.
3. **Explain:** an AI agent gets those mistakes and the moves that follow each one. It can ask Stockfish about other positions before it answers.
4. **Check:** code compares the answer with Stockfish's results. The model gets one chance to fix anything that doesn't match.

The words in an explanation can't be checked this way, so they can still be wrong. The page says so.

## Getting started

You need [Docker](https://www.docker.com/), on Linux, Mac or Windows. On Windows, run the commands in PowerShell.

1. Get the project:

   ```bash
   git clone https://github.com/jstephensdev/spar-coach.git
   cd spar-coach
   ```

2. On Linux only, give the coach a folder it can save reviews in. It runs as user 1000 inside Docker:

   ```bash
   mkdir -p private/reviews && sudo chown 1000 private/reviews
   ```

3. Start it:

   ```bash
   docker compose up -d --build coach
   ```

4. In Spar, open Settings and save a backup. Then open http://localhost:8090 and choose that file.

After getting a new version of the code, run the command in step 3 again. Its `--build` is what puts the new code in the coach.

To stop the coach, and remove its container:

```bash
docker compose down
```

Reviews are kept. They're saved in `private/reviews/`, which git ignores. Delete a file there to remove that review.

## Connecting an AI model

This is optional. The example settings are for `google/gemma-4-e4b` in [LM Studio](https://lmstudio.ai/), on the same computer as the coach. It's free to use and doesn't need a key. The model is a download of about 6.4 GB (the 4-bit MLX version).

1. In LM Studio, download and load the model, then start its server.

   On Linux with Docker Engine, start the server with this command instead, so that the coach can reach it from inside Docker. Docker Desktop doesn't need it on any system. LM Studio then listens on Docker's own address, which other computers normally can't reach:

   ```bash
   lms server start --port 1234 --bind $(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}')
   ```

2. Copy the example settings:

   ```bash
   cp .env.example .env
   ```

3. Start the coach again, and load your backup:

   ```bash
   docker compose up -d coach
   ```

   Changes to `.env` don't need `--build`.

The line above your games says whether the model is connected, and what to do if it isn't.

**To use another model,** change its address and name in `.env`, and add a key if it needs one. Any service with an OpenAI-style API should work. If it isn't on your computer, the game you choose is sent to it, and the page tells you before you choose one.

## Design

What the coach does is written as numbered criteria, and tests name the ones they cover.

- [DESIGN.md](DESIGN.md): goals, key decisions, architecture and build order
- [Spec](docs/spec.md): what the coach does

## Tech stack

| | |
|---|---|
| Language / UI | TypeScript, React, Vite |
| Server | Node |
| Chess rules | [chess.js](https://github.com/jhlywa/chess.js) |
| Engine | [Stockfish](https://stockfishchess.org/) (WebAssembly) |
| AI model | Any with an OpenAI-style API, through an agent written for this project |
| Code quality | ESLint, Prettier, TypeScript strict mode |
| Testing | Vitest, Testing Library, Playwright, axe-core |
| Containers | Docker |

## Project structure

```text
src/
  core/      backup, Stockfish, mistake finder, agent, answer checks
  server/    connects the page to core, saves reviews
  web/       React page
tests/
  unit/      core, server and page parts
  e2e/       the whole app in a browser
evals/       scores a real model on made-up games
private/reviews/   saved reviews, ignored by git
private/evals/     saved scores, ignored by git
mockups/           kept locally, ignored by git
```

## Running the tests

They run in Docker too, and use made-up games and prepared replies instead of a real model.

The checks and unit tests:

```bash
docker compose run --rm --build test
```

For the browser tests, first build them and the coach they use. This downloads an image of about 2.5 GB the first time:

```bash
docker compose build e2e-coach e2e
```

Only if that succeeds, run them. After a failed build, they would test the old code:

```bash
docker compose run --rm e2e
```

They start a coach of their own, which keeps running afterwards. To remove it:

```bash
docker compose rm -sf e2e-coach
```

[DESIGN.md](DESIGN.md#docker-commands) has the commands for working on the code, such as running one test file, formatting and adding a package.

## Scoring an AI model

The evals run a real model on ten made-up games, and score its tool calls, answers, speed and explanations. They use the model in `.env`.

**Load the model in LM Studio first.** Otherwise it may only load when the first case starts, and the wait counts against that case: over 10 seconds is marked as slow, and over 60 scores zero. Then run:

```bash
docker compose run --rm --build evals
```

The scores are saved in `private/evals/`, which git ignores, and compared with the last run. [DESIGN.md](DESIGN.md#evals) says what each part measures.

## What's next

- [ ] **Try it with a real model:** each response should take under 10 seconds
- [ ] **Run the evals with it:** the first scores are what later changes are compared with
- [ ] **Read the coaching on real games:** check that the explanations are true, clear and useful, and improve the model's instructions if they aren't
- [ ] **Try it on Linux and Windows:** it's set up for both, but has only been run on a Mac so far

## License

[GPL-3.0](LICENSE), the same as Spar.

## Credits

- [Stockfish](https://stockfishchess.org/), the chess engine that finds the mistakes and better moves (GPL-3.0)
- [Stockfish.js](https://github.com/nmrugg/stockfish.js), its WebAssembly port by Nathan Rugg (GPL-3.0)
- [chess.js](https://github.com/jhlywa/chess.js), chess rules and move validation
