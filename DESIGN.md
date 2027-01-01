# Spar Coach: design

Why Spar Coach is built the way it is. The [spec](docs/spec.md) says what it does.

## Goals

- Coach **one finished game at a time**, read from a Spar backup.
- Give a **short answer**: two or three key moments, each with advice based on that position.
- Take every **recommended move and score** from Stockfish.
- Take the **clock** into account.
- Run **on the player's computer** by default, including the AI model.
- Let **anyone clone it and run it**.

## Non-goals

- Playing chess, or replacing any part of Spar
- Writing anything back to Spar
- Patterns across several games
- Accounts, or hosting it for other people

## Key decisions

### The agent

| Area | Decision | Why |
|---|---|---|
| Stockfish and the model | Stockfish supplies the chess facts, and the model explains them | Models can sound sure and be wrong about chess |
| Finding mistakes | Code finds the five biggest before the agent starts | Stockfish finds them in seconds |
| Agent | The model works in a loop: it chooses what to look at, uses tools, saves each explanation, and decides when it's finished | Given every fact at the start, it [never used a tool](CONTRIBUTING.md#results) |
| Tools | Four, each with one job, few inputs and a short result | The model could usually ask about one move, but never about two in a row |
| Reasons | One tool shows what followed the move played, and another what would follow the better move. Code says what happens in each | Shown both at once, the model [mixed them up](CONTRIBUTING.md#results). It also makes mistakes when it works out captures itself |
| Choosing mistakes | The model picks the two or three with the most useful lessons | The biggest mistake isn't always the one worth learning from |
| Advice | Written by the model for each position, never from a preset list | The mistakes aren't known until Stockfish has looked at the game |
| Limits | A whole run should take under a minute. The other [limits](docs/spec.md#agent) only stop a run that's stuck | The player waits for it, and the model decides when it's finished |
| Agent access | It can't change games, files or saved reviews. The server saves the review | A mistake it makes can only affect its own explanations |
| Checking | Code fills in the better move and scores, and [checks](docs/spec.md#checking-the-answer) each explanation's form | Code can't check that an explanation is true, so that's [judged apart from the tests](CONTRIBUTING.md#judging-the-coaching) |

### The model

| Area | Decision | Why |
|---|---|---|
| AI model | `google/gemma-4-e2b` in LM Studio, in the example settings | Games stay on the computer, it's free, and it's trained to use tools |
| Thinking | Off in the example settings | It was [far slower](CONTRIBUTING.md#results), and no more of the explanations were good |
| Connection | An OpenAI-style API, with its settings in `.env`. The coach also works without a model | The model can be changed without changing code |
| Checking the model | The server asks the service for its list of models each time the games are shown | A wrong address, key or name is found before a game is chosen |

### The app

| Area | Decision | Why |
|---|---|---|
| Relationship to Spar | A separate app that reads Spar's JSON backup | Spar stays a browser-only app. The backup has the ratings, difficulty and clock, which the PGN doesn't |
| Code from Spar | The backup reader, Stockfish client, board and styles are copied and adapted | They're already tested. A change to Spar's backup format has to be matched here |
| Language and tools | TypeScript, React, a small Node server and `chess.js` | The same as Spar where possible, so its code can be reused |
| Analysis speed | Four copies of Stockfish do a quick pass over the whole game, then a closer look at the biggest mistakes | In timings on three 40-move games, this took about 2.5 to 3.5 seconds |
| Showing a review | It opens once the mistakes and explanations are both ready | Nothing changes while it's being read |
| Saved reviews | One file per game in `private/reviews/`. A game is reviewed again only when the player asks | They're kept when browser data is cleared or the container is replaced |
| Outside data | Backups, tool calls and the model's replies are checked when they arrive | TypeScript's types aren't enforced while the program runs |
| Requests | The server answers only its own page, on this computer | Otherwise any website open in the same browser could read saved reviews or use the model |
| Running it | The coach runs in Docker, and LM Studio outside it | A repeatable setup, with nothing exposed to the network |
| Development | The dev container and browser tests each have their own reviews, and can't see the private ones | Unfinished code can't change real reviews |
| License | GPL-3.0 | Matches Spar, and allows Stockfish to be included |

## Architecture

```text
Spar backup ──> web page ──> server ──> mistake finder ──> agent loop ──> AI model
                                              │                │          (LM Studio by default)
                                              │                ├── look_at_mistake
                                              │                ├── look_at_better_move
                                              │                ├── save_explanation
                                              │                └── try_move
                                              │                       │
                                              └─────> Stockfish <─────┘
```

The mistake finder and agent loop are in `src/core/`, which doesn't depend on `server/` or `web/`. The agent's instructions are in `src/core/agent.ts`.
