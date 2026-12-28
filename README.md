# Spar Coach

A chess coach for games played in [Spar](https://github.com/jstephensdev/spar). It reads a Spar backup, looks at one finished game, and explains the two or three mistakes that mattered most: what went wrong, what was better, and how to improve.

> **Status:** in progress. You can load a backup, choose a game, and see the biggest mistakes Stockfish finds with a better move for each. Each review is saved, so you can open it again. An AI model can be connected to explain them, but that hasn't been tried with a real model yet. See the [build order](DESIGN.md#build-order).

## Run it now

You need [Docker](https://www.docker.com/), on Linux, Mac or Windows. On Windows, run the commands in PowerShell.

On Linux only, first give the coach a folder it can save reviews in. It runs as user 1000 inside Docker:

```bash
mkdir -p private/reviews && sudo chown 1000 private/reviews
```

Then, from this folder:

```bash
docker compose up -d --build coach
```

Then open http://localhost:8090 and choose a backup, which you can save in Spar's Settings. Only your computer can open the page, and your games stay on it unless you connect an AI model that runs somewhere else.

Reviews are saved in `private/reviews/` in this folder, which git ignores. Delete a file there to remove that review.

To stop it:

```bash
docker compose down
```

## Connecting an AI model

The coach works without one, but only shows the mistakes Stockfish finds, without explanations.

1. In [LM Studio](https://lmstudio.ai/), download and load `google/gemma-4-e4b`, then start its server.

   On Linux with Docker Engine, start it with this command instead, so that the coach can reach it from inside Docker. Docker Desktop doesn't need it on any system. LM Studio then listens on Docker's own address, which other computers normally can't reach:

   ```bash
   lms server start --port 1234 --bind $(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}')
   ```

2. Copy the example settings. They're for LM Studio on the same computer. To use another model, change them.

   ```bash
   cp .env.example .env
   ```

3. Start the coach again, and load your backup.

   ```bash
   docker compose up -d
   ```

The line above your games says whether the model is connected, and what to do if it isn't.

## How it will work when it's finished

1. Save a backup in Spar's Settings.
2. Open the coach on your computer and load the backup.
3. Choose a finished game and ask for coaching.
4. Stockfish finds the biggest mistakes. An AI agent then picks the ones with the most useful lessons, checks its ideas with Stockfish, and explains next to the moves what went wrong and how to improve.
5. The review is saved, so you can reopen it at once. "Review again" replaces it with a new one.

By default everything runs on your computer, including the AI model, so your games never leave it and there's no API key or cost per question. You can choose another model in the settings. If it's a hosted one, the game being coached is sent to that service.

Spar doesn't depend on the coach, and still works offline without it.

## What the finished coach will need

- [Docker](https://www.docker.com/)
- For the explanations, [LM Studio](https://lmstudio.ai/) with the `google/gemma-4-e4b` model downloaded (about 6.4 GB for the 4-bit MLX version), or another model with an OpenAI-style API. Without one, the coach still shows the mistakes Stockfish finds

## Design

The coach will be written in TypeScript, with a React web page, reusing parts of Spar. [DESIGN.md](DESIGN.md) has the goals, key decisions, architecture and build order.

## License

[GPL-3.0](LICENSE), the same as Spar.

## Credits

- [Stockfish](https://stockfishchess.org/), the chess engine that finds the mistakes and better moves (GPL-3.0)
- [Stockfish.js](https://github.com/nmrugg/stockfish.js), its WebAssembly port by Nathan Rugg (GPL-3.0)
- [chess.js](https://github.com/jhlywa/chess.js), chess rules and move validation
