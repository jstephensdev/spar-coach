# Spar Coach

A chess coach for games played in [Spar](https://github.com/jstephensdev/spar). It reads a Spar backup, looks at one finished game, and explains the two or three mistakes that mattered most: what went wrong, what was better, and how to improve.

> **Status:** in progress. The backup reader, Stockfish client and mistake finder are built, but there's nothing to run yet. See the [build order](DESIGN.md#build-order).

## How it will work

1. Save a backup in Spar's Settings.
2. Open the coach on your computer and load the backup.
3. Choose a finished game and ask for coaching.
4. Stockfish finds the biggest mistakes. An AI agent then picks the ones with the most useful lessons, checks its ideas with Stockfish, and explains next to the moves what went wrong and how to improve.
5. The review is saved, so you can reopen it at once. "Review again" replaces it with a new one.

By default everything runs on your computer, including the AI model, so your games never leave it and there's no API key or cost per question. You can choose another model in the settings. If it's a hosted one, the game being coached is sent to that service.

Spar doesn't depend on the coach, and still works offline without it.

## What it will need

- [Docker](https://www.docker.com/)
- [LM Studio](https://lmstudio.ai/), with the `google/gemma-4-e4b` model downloaded (about 6.4 GB for the 4-bit MLX version), or another model with an OpenAI-style API

## Design

The coach will be written in TypeScript, with a React web page, reusing parts of Spar. [DESIGN.md](DESIGN.md) has the goals, key decisions, architecture and build order.

## License

[GPL-3.0](LICENSE), the same as Spar.

## Credits

- [Stockfish](https://stockfishchess.org/), the chess engine that finds the mistakes and better moves (GPL-3.0)
- [Stockfish.js](https://github.com/nmrugg/stockfish.js), its WebAssembly port by Nathan Rugg (GPL-3.0)
- [chess.js](https://github.com/jhlywa/chess.js), chess rules and move validation
