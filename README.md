# Spar Coach

**Finds the mistakes that mattered most in your chess games, and explains how to improve.**

Spar Coach reads a backup from [Spar](https://github.com/jstephensdev/spar), a chess app with a bot that adapts to your rating. Choose a finished game, and Stockfish finds your biggest mistakes, with a better move for each. If you connect an AI model, it picks the ones with the most useful lessons and explains them.

> **Status:** it works, but the AI model's explanations can be wrong, and how often hasn't been reliably measured yet. In [tests with a real model](CONTRIBUTING.md#results), it looked up the most important mistakes in 13 of 14 games, but its answers averaged only 5.4 out of 10. Finding mistakes with Stockfish works without a model.

## Features

- **Your biggest mistakes:** up to five from each game, with the move you played, a better one, and both scores.
- **On the board:** arrows show both moves, and you can step through the whole game.
- **Explanations, with an AI model:** what went wrong, why the other move is better, and what to practice.
- **Saved reviews:** open a review again at once, or have the game reviewed again.
- **Private:** only your computer can open the coach. With an AI model on the same computer, your games never leave it.
- **Accessible:** built for a mouse, the keyboard or a screen reader, on small and large windows.

## How it works

Stockfish lists the biggest mistakes. The AI agent works with any model service that follows OpenAI's API format. It chooses which mistakes to look at, looks up what happened with tools, and replies with its explanations when it's ready. The moves and scores listed for each mistake always come from Stockfish, but the agent's explanations can be wrong. [Evals](CONTRIBUTING.md#judging-the-coaching) measure how good they are, so that changes can be tested.

## Run it yourself

You only need [Docker](https://www.docker.com/), on Linux, Mac or Windows. On Windows, use PowerShell.

1. Get the project:

   ```bash
   git clone https://github.com/jstephensdev/spar-coach.git
   cd spar-coach
   ```

2. On Linux only, let the coach save reviews:

   ```bash
   mkdir -p private/reviews && sudo chown 1000 private/reviews
   ```

3. Start it. Run this again after getting a new version:

   ```bash
   docker compose up -d --build coach
   ```

4. In [Spar](https://chess-spar.netlify.app/), play a game, then save a backup from Settings. Open http://localhost:8090 and choose that file.

After that, start and stop it from Docker Desktop. Reviews are saved in `private/reviews/`. Delete a file there to remove that review.

## Connecting an AI model

This is optional. The example settings use `google/gemma-4-e2b` in [LM Studio](https://lmstudio.ai/), on the same computer. It's free, needs no key, and is a download of about 4.1 GB.

1. In LM Studio, download and load the model, then start its server. On Linux with Docker Engine, start the server with this command instead, so that the coach can reach it:

   ```bash
   lms server start --port 1234 --bind $(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}')
   ```

2. Copy the example settings:

   ```bash
   cp .env.example .env
   ```

3. Apply them, then load your backup again. Do this after every change to `.env`:

   ```bash
   docker compose up -d coach
   ```

The line above your games says whether the model is connected, and what to do if it isn't.

**To use another model,** change its address and name in `.env`, and add a key if it needs one. It needs an OpenAI-style API and has to support tools. If it isn't on your computer, the game you choose is sent to it, and the page tells you first.

The model may think before it answers, which takes longer. To turn that off, add `MODEL_REASONING=none` to `.env`. Each review has a two-minute limit.

## Documentation

- [CONTRIBUTING.md](CONTRIBUTING.md): how to work on Spar Coach
- [DESIGN.md](DESIGN.md): why it's built this way
- [Spec](docs/spec.md): what it does

## What's next

- **Make more of the explanations true,** and measure that reliably.
- **Read the coaching on real games,** not only made-up ones.
- **Try it on Linux and Windows.** It has only been run on a Mac so far.

## License and credits

Spar Coach is licensed under the [GNU General Public License v3.0](LICENSE), the same as Spar.

- [Stockfish](https://stockfishchess.org/), the chess engine that finds the mistakes and better moves (GPL-3.0)
- [Stockfish.js](https://github.com/nmrugg/stockfish.js), its WebAssembly port by Nathan Rugg (GPL-3.0)
- [chess.js](https://github.com/jhlywa/chess.js), chess rules and move validation
