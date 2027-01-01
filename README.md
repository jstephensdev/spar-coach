# Spar Coach

**Finds the mistakes that mattered most in your chess games, and explains how to improve.**

[Spar](https://github.com/jstephensdev/spar), a chess app with a bot that adapts to your rating, lets you replay a game but doesn't say where it turned or why. Spar Coach reads a backup from Spar. Choose a finished game, and Stockfish finds your biggest mistakes, with a better move for each. If you connect an AI model, it picks the ones with the most useful lessons and explains them.

> **Status:** it works, and it's still being improved. In [tests with a real model](CONTRIBUTING.md#first-results), most responses now take under 10 seconds and most of the advice is useful, but more than half of the explanations still say something wrong. Finding mistakes with Stockfish works without a model. See [what's next](#whats-next).

## Features

- **Your biggest mistakes:** up to five from each game, with the move you played, a better one, and both scores.
- **On the board:** arrows show both moves. Step through the whole game, with your clock as it stood at each move.
- **Explanations, with an AI model:** what went wrong, why the other move is better, and what to practice, for two or three of the mistakes.
- **Saved reviews:** open a review again at once, or have the game reviewed again.
- **Private:** the coach runs on your computer, and only your computer can open it. With an AI model on the same computer, your games never leave it.
- **Accessible:** built to work with a mouse, the keyboard or a screen reader, from small windows to large ones.

## How it works

Stockfish looks through the game for at most 10 seconds and lists the biggest mistakes. The AI model explains them, and can ask Stockfish about other positions first. Code then checks the better moves it names against Stockfish's results, and the scores shown always come from Stockfish. The words in an explanation can't be checked this way, so they can still be wrong. The [spec](docs/spec.md) has the details.

## Run it yourself

You only need [Docker](https://www.docker.com/), on Linux, Mac or Windows. On Windows, run the commands in PowerShell.
1. Get the project:

   ```bash
   git clone https://github.com/jstephensdev/spar-coach.git
   cd spar-coach
   ```

2. On Linux only, give the coach a folder it can save reviews in. It runs as user 1000 inside Docker:

   ```bash
   mkdir -p private/reviews && sudo chown 1000 private/reviews
   ```

3. Start it, and run this again after getting a new version of the code:

   ```bash
   docker compose up -d --build coach
   ```

4. In [Spar](https://chess-spar.netlify.app/), play a game, then open Settings and save a backup. Then open http://localhost:8090 and choose that file.

After that, start and stop it from Docker Desktop, or with `docker compose start coach` and `docker compose stop coach`.

Reviews are saved in `private/reviews/`, which git ignores. Delete a file there to remove that review.

## Connecting an AI model

This is optional. The example settings are for `google/gemma-4-e2b` in [LM Studio](https://lmstudio.ai/), on the same computer as the coach. It's free to use and doesn't need a key. The model is a download of about 4.1 GB (the 4-bit MLX version).

1. In LM Studio, download and load the model, then start its server.

   On Linux with Docker Engine, start the server with this command instead, so that the coach can reach it from inside Docker. Docker Desktop doesn't need it on any system. LM Studio then listens on Docker's own address, which other computers normally can't reach:

   ```bash
   lms server start --port 1234 --bind $(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}')
   ```

2. Copy the example settings:

   ```bash
   cp .env.example .env
   ```

3. Apply the settings, then load your backup again. Do this after every change to `.env`, as stopping and starting the coach doesn't pick it up:

   ```bash
   docker compose up -d coach
   ```

The line above your games says whether the model is connected, and what to do if it isn't.

**To use another model,** change its address and name in `.env`, and add a key if it needs one. `MODEL_REASONING=none` turns off the model's thinking, so that it answers much sooner. Remove that line if the service refuses it. Any service with an OpenAI-style API should work. If it isn't on your computer, the game you choose is sent to it, and the page tells you before you choose one.

## Documentation

- [CONTRIBUTING.md](CONTRIBUTING.md): how to work on Spar Coach
- [DESIGN.md](DESIGN.md): why it's built this way
- [Spec](docs/spec.md): what it does

Built with TypeScript, React, Vite, Node, chess.js, Stockfish and Docker.

## What's next

- [ ] **Make more of the explanations true:** more than half still say something wrong, such as who made a move or which piece was lost
- [ ] **Make the model better at using its tools:** it rarely uses them while coaching whole games, and usually makes the wrong call when asked to use one
- [x] **Run the evals with it:** the first scores are what later changes are compared with
- [ ] **Read the coaching on real games:** check that the explanations are true, clear and useful, and improve the model's instructions if they aren't
- [ ] **Try it on Linux and Windows,** including reaching LM Studio from Docker: it's set up for both, but has only been run on a Mac so far

## License and credits

Spar Coach is licensed under the [GNU General Public License v3.0](LICENSE), the same as Spar.

- [Stockfish](https://stockfishchess.org/), the chess engine that finds the mistakes and better moves (GPL-3.0)
- [Stockfish.js](https://github.com/nmrugg/stockfish.js), its WebAssembly port by Nathan Rugg (GPL-3.0)
- [chess.js](https://github.com/jhlywa/chess.js), chess rules and move validation
