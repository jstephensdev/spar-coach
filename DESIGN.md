# Spar Coach: design

Why Spar Coach is built the way it is. See the [README](README.md) for what it is, [CONTRIBUTING.md](CONTRIBUTING.md) for how to work on it, and the [spec](docs/spec.md) for what it does.

## Goals

- Coach **one finished game at a time**, read from a Spar backup.
- Give a **short answer**: two or three key moments, each with advice based on that position.
- **Ground every recommended move and score** in a Stockfish result from the same run.
- **Save each review**, so a game isn't reviewed again unless the player asks.
- Take the **clock** into account, such as mistakes made when short of time.
- Run **on the player's computer** by default, including the AI model, with the option to use another model.
- Let **anyone clone it and run it** on their own computer.

## Non-goals

- Playing chess, or replacing any part of Spar
- Changing a backup, or writing anything back to Spar
- Patterns across several games
- Accounts, or hosting it for other people

## Key decisions

| Area | Decision | Why |
|---|---|---|
| Relationship to Spar | A separate app that reads Spar's backup files | Spar stays a browser-only app, with no server or AI model to set up |
| Input | The JSON backup, not the PGN download | It also has ratings, difficulty, and the player's color and exact time left |
| Stockfish and the model | Stockfish supplies the chess facts, and the model explains them | An engine can list the biggest mistakes by score, but not which are worth learning from. Models can sound sure and be wrong about chess |
| AI model | Always named in the settings. The example settings use `google/gemma-4-e2b`, run locally in LM Studio | Games stay on the computer, there's no API key or cost per question, an internet connection is only needed for setup, and it's trained to use tools. It's always clear which model is used |
| Thinking | Off in the example settings | In the [evals](CONTRIBUTING.md#results), no response took under 10 seconds with it on, and no more of the explanations were good. The advice was less useful with it off, until the model was asked for one thing to check before moving |
| Model connection | An OpenAI-style API, over HTTP, with its settings in `.env`. The coach also works without them | Needs only an HTTP client, and LM Studio and many hosted models offer it. The model can be swapped without changing code, and anyone can try the coach before setting one up |
| Checking the model | Each time the games are shown, the server asks the model's service for its list of models, and waits up to 3 seconds. Coaching can still start if that fails | It's quick and doesn't make the model write anything. A wrong address, key or name is found before a game is chosen |
| Finding mistakes | Code finds the five biggest mistakes before the agent starts | Stockfish finds them in seconds, so the model can spend its time on explaining them |
| Analysis speed | Four copies of Stockfish share the work: a quick pass over the whole game, then a closer look at the biggest mistakes | In timings on three made-up 40-move games, both passes together took about 2.5 to 3.5 seconds. The quick pass, at depth 14, chose 14 of the 15 mistakes that a depth 18 search chose |
| Reasons | The model is given the line that punishes the move played, and the line that follows the better move, in two separate questions. Code also says what happens in each line | A score says that a move was bad, but only the moves that follow show why. Shown both lines at once, the model [told captures from one as if they were in the other](CONTRIBUTING.md#results). It also makes mistakes when it has to work out the captures and checkmates itself |
| Advice | Written by the model for each position, with no preset list of mistake types or tips | The mistakes aren't known until Stockfish has looked at the game |
| Choosing mistakes | The model picks the two or three with the most useful lessons, not only the biggest | The biggest mistake isn't always the one worth learning from |
| Showing explanations | The review opens once the mistakes and explanations are both ready | One screen, and nothing changes while it's being read. The player waits for the model, so its responses have to be quick |
| Saved reviews | Files in `private/reviews/`, one per game, named by its Spar ID | Files are kept when browser data is cleared or the coach's container is replaced, and work with any browser |
| Reviewing again | Only when the player asks | It takes time and can give a different explanation. The button is there for a weak explanation, or after changing the model |
| Agent access | Reads the chosen game and asks Stockfish about positions. The server saves the review, not the agent | A bad answer can't damage anything |
| Language | TypeScript throughout | The same language as Spar, so its code can be reused, and the types are shared by every part. Speed isn't a concern, as Stockfish and the model do the heavy work |
| Code from Spar | The backup reader, Stockfish client, game list, board, move list, robot and styles are copied and adapted | They already work and are tested. Copying keeps the two apps separate, but a change to Spar's backup format has to be matched here |
| Outside data | Backups, tool calls and the model's answers are checked when they arrive | TypeScript's types aren't enforced while the program runs |
| Chess rules | `chess.js` | Spar uses it too, so both apps agree on what's legal |
| Server | A small Node server | Connects the page to the core library, and runs Stockfish |
| Requests | The server answers only its own page: the address asked for must be `localhost` or `127.0.0.1`, and the page that sent the request must be the coach's | Any website open in the same browser can reach a server on this computer. Without this, one could read saved reviews or make the coach use the model |
| Web page | React | Spar's components can be reused |
| Board | Spar's, with input turned off, and marks for the move played and the better move | It already shows a position without accepting moves |
| Stockfish build | The `stockfish` package Spar uses, run by Node as a separate process | Spar's calibration scripts already run it this way, and there's nothing extra to install |
| Stockfish client | Spar's, changed to keep the line of play behind each score, report the number of moves to a forced mate, and score one chosen move | Spar's keeps only the first move of each line and turns a forced mate into a high score, which isn't enough for coaching |
| Running it | The coach in Docker, reachable only from the same computer. LM Studio runs outside Docker | A repeatable setup that matches Spar, with nothing exposed to the network |
| Development | A dev container runs the page and server from the source, and the checks and evals. It shares the project but not the private folder, and has its own reviews | Changes show as they're saved, without rebuilding the coach. Private files stay out of the dev server's reach, and unfinished code can't change real reviews |
| Browser tests | They use a coach of their own | They never touch the player's container or saved reviews |
| Judging the coaching | [Evals, then a review by an AI coding agent](CONTRIBUTING.md#judging-the-coaching), with a second agent checking it against the moves and a person reading a sample, apart from the tests | The evals need a real model, and their scores vary. The small model can't judge its own explanations, and the review needs no key. Code can work out the moves exactly, so checking them doesn't take a chess expert |
| Build order | Everything the agent needs around it came first | The agent was added to an app that already worked |
| License | GPL-3.0 | Matches Spar, whose code is reused, and allows Stockfish to be included |

## Architecture

```text
Spar backup ──> web page ──> server ──> mistake finder ──> agent loop ──> AI model
                                              │                │          (LM Studio by default)
                                              │                ├── get_game
                                              │                └── analyze_position
                                              │                          │
                                              └──────> Stockfish <───────┘
```

- **Web page:** loads a backup, lists its finished games, and shows the answer next to the moves.
- **Server:** passes the page's requests to the core library, sends back the answer, and saves and reopens reviews.
- **Core library:** checks the backup, runs the two steps below and checks the answer. It contains no React and doesn't depend on `server/` or `web/`, so tests use it directly.
- **Mistake finder:** plain code that uses Stockfish to list the player's biggest mistakes, each with the lines that show why.
- **Agent loop:** gives the model that list, runs the tools it asks for, returns the results, and repeats until there's an answer or a limit is reached. Its instructions are in `src/core/agent.ts`.

### Tools

`get_game` gives the chosen game's moves, clock times, result, difficulty and ratings. `analyze_position` takes a move number and any moves to try from there, and code sets up the position, so the model never has to list the game's moves. Results are kept short, so each turn is quicker and uses less memory.

The rules for both, including bad calls, are under [Agent](docs/spec.md#agent) in the spec.

### Limits

The coach should feel quick, so the aim is for **each response to take under 10 seconds**. The [limits on turns and positions](docs/spec.md#agent) are low for that reason: the model can test fewer ideas, but it already starts with Stockfish's best moves for each mistake. If responses take longer than that, the design needs to change. The time limit for a whole run is a hard stop, not the expected wait.

On the last turn, the tools are still listed in the request but marked as not to be used, as removing them could make the model read the whole conversation again. With one response for the second question, and one chance to fix each answer, that's six responses at most.

The limits and the search depth are starting points, to be adjusted once a real model has been tried.

### Checking the answer

The model names the ID of the Stockfish result behind each better move, so [code can check it](docs/spec.md#checking-the-answer) and take the scores from the saved result.

This confirms the recommended move and its scores. It doesn't check the explanation, including any other moves it mentions. Those are judged by reviewing what the model wrote in the evals.
