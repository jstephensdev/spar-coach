# Spar Coach: design

> Explains the mistakes that mattered most in a game played in Spar, and how to improve.

Spar lets a player replay a game, but doesn't say where it turned or why. A chess engine can list the biggest mistakes by score, but not which ones are worth learning from. The coach combines the two: Stockfish supplies the chess facts, and an AI agent works out what went wrong and how the player can improve.

Nothing about the advice is written in advance. The mistakes aren't known until Stockfish has looked at the game, and the advice isn't known until the model has thought about those mistakes. There's no preset list of mistake types or tips.

## Technology

| Part | Technology |
|---|---|
| Language | TypeScript |
| Web page | React |
| Server | Node |
| Chess rules | `chess.js` |
| Finding mistakes | Stockfish |
| AI model | `google/gemma-4-e4b` in LM Studio by default |
| Saved reviews | Files in `private/reviews/`, one per reviewed game. Git ignores the folder |
| Running it | Docker |

The reasons are in [Key decisions](#key-decisions).

## Goals

- Coach **one finished game at a time**, read from a Spar backup.
- Give a **short answer**: two or three key moments. Each has the move played, why it was a mistake, what was better and why, and how to improve, based on that position.
- **Ground every recommended move and score** in a Stockfish result from the same run.
- **Save each review**, so a game isn't reviewed again unless the player asks.
- Take the **clock** into account, such as mistakes made when short of time.
- Run **on the player's computer** by default, including the AI model, with the option to use another model.

## Non-goals

- Playing chess, or replacing any part of Spar
- Changing a backup, or writing anything back to Spar
- Patterns across several games
- Accounts, hosting or use by other people

## Key decisions

| Area | Decision | Why |
|---|---|---|
| Relationship to Spar | A separate app that reads Spar's backup files | Spar stays a browser-only app, with no server or AI model to set up |
| Input | The JSON backup, not the PGN download | It also has ratings, difficulty, and the player's color and exact time left |
| AI model | Always named in the settings. The example settings use `google/gemma-4-e4b`, run locally in LM Studio | Games stay on the computer, there's no API key or cost per question, and it's trained to use tools. Another model can be used without changing code |
| Model connection | An OpenAI-style API, over HTTP. The settings are its address and name, and a key if the service needs one. They're kept in `.env`, copied from `.env.example`. Without them the coach still starts, and shows Stockfish's mistakes without explanations | Needs only an HTTP client, and LM Studio and many hosted models offer it. Swapping the model means changing the settings and restarting, and it's always clear which one is used. Anyone can try the coach before setting up a model |
| Checking the model | Each time the games are shown, the server asks the model's service for its list of models, and waits up to 3 seconds. Coaching can still start if that fails | It's quick and doesn't make the model write anything. A wrong address, key or name is found before a game is chosen |
| Finding mistakes | Code finds the five biggest mistakes before the agent starts | Stockfish finds them in seconds, so the model can spend its time on explaining them |
| Analysis speed | Four copies of Stockfish share the work: a quick pass over the whole game at depth 14, then a closer look at the five biggest mistakes at depth 16. One that turns out not to be a mistake is replaced by the next biggest. It takes at most 10 seconds | In timings on three made-up 40-move games, both passes together took about 2.5 to 3.5 seconds. The quick pass chose 14 of the 15 mistakes that a depth 18 search chose |
| Chess facts | Moves, scores and lines of play come from Stockfish, never from the model alone | Models can sound sure and be wrong about chess |
| Reasons | The model is given the line that punishes the move played, and the line that follows the better move | A score says that a move was bad, but only the moves that follow show why |
| Showing explanations | The review opens once the mistakes and explanations are both ready. All the mistakes are shown, with explanations inside the ones the model chose | One screen, and nothing changes while it's being read. The player waits for the model, so its responses have to be quick |
| Choosing mistakes | The model picks the two or three with the most useful lessons, not only the biggest | The biggest mistake isn't always the one worth learning from |
| Saved reviews | Each review is saved as `private/reviews/<game ID>.json`, using the game's Spar ID. Git ignores `private/`, and Docker is given access to `private/reviews/` so reviews are kept when the coach restarts. "Review again" replaces it only if the new review succeeds, and never replaces explanations with a review that has none. A review holds the mistakes Stockfish found, and the explanations if there are any | Files are kept when browser data is cleared, and work with any browser. Reviewing again takes time and can give a different explanation. The button is there for a weak explanation, or after changing the model |
| Agent access | Reads the chosen game and asks Stockfish about positions. No file writes, shell or web access. The server saves the review, not the agent | A bad answer can't damage anything |
| Language | TypeScript throughout: a core library, with the server and web page built on it | The same language as Spar, so its code can be reused, and the types are shared by every part. Speed isn't a concern, as Stockfish and the model do the heavy work |
| Code from Spar | The backup reader, Stockfish client, game list, board, move list, robot and styles are copied and adapted | They already work and are tested. Copying keeps the two apps separate, but a change to Spar's backup format has to be matched here |
| Outside data | Backups, tool calls and the model's answers are checked when they arrive | TypeScript's types aren't enforced while the program runs |
| Chess rules | `chess.js` | Spar uses it too, so both apps agree on what's legal |
| Server | A small Node server | Connects the page to the core library, and runs Stockfish |
| Requests | The server answers only its own page: the address asked for must be `localhost` or `127.0.0.1`, and the page that sent the request must be the coach's | Any website open in the same browser can reach a server on this computer. Without this, one could read saved reviews or make the coach use the model |
| Web page | React | Spar's components can be reused |
| Board | Spar's, with input turned off | It already shows a position without accepting moves. It needs marks for the move played and the better move |
| Stockfish build | The `stockfish` package Spar uses, run by Node as a separate process | Spar's calibration scripts already run it this way, and there's nothing extra to install |
| Stockfish client | Spar's, changed to keep the line of play behind each score, report the number of moves to a forced mate, and score one chosen move | Spar's keeps only the first move of each line and turns a forced mate into a high score, which isn't enough for coaching |
| Running it | The coach in Docker, on Linux, Mac or Windows, reachable only from the same computer. LM Studio runs outside Docker | A repeatable setup that matches Spar, with nothing exposed to the network |
| License | GPL-3.0 | Matches Spar, whose code is reused, and allows Stockfish to be included |

## Architecture

```
Spar backup ──> web page ──> server ──> mistake finder ──> agent loop ──> AI model
                                              │                │          (LM Studio by default)
                                              │                ├── get_game
                                              │                └── analyze_position
                                              │                          │
                                              └──────> Stockfish <───────┘
```

- **Web page:** loads a backup, lists its finished games, and shows the answer next to the moves.
- **Server:** passes the page's requests to the core library, sends back the answer, and saves and reopens reviews.
- **Core library:** checks the backup, runs the two steps below and checks the answer. Tests use it directly, without the server or web page.
- **Mistake finder:** plain code that uses Stockfish to list the player's five biggest mistakes, each with the lines that show why. It takes at most 10 seconds.
- **Agent loop:** gives the model that list, runs the tools it asks for, returns the results, and repeats until there's an answer or a limit is reached.

### Tools

| Tool | Input | Output |
|---|---|---|
| `get_game` | None. It's always the chosen game | Moves, the player's clock times, color, result, difficulty and both ratings |
| `analyze_position` | A move number in the game, and any moves to try from there, such as move 15 and `Bg5`. Code sets up the position | An ID, and Stockfish's best three moves at depth 16, each with a score and the moves that follow. Also a plain description of the position, worked out by code: where the pieces are, what has been captured, and what is attacked and undefended. If the moves end the game, it says how instead, and this doesn't count toward the 4 positions |

Results are kept short, so each turn is quicker and uses less memory.

### Instructions for the model

A first draft, to be improved while reading the coaching on real games:

```text
You are a kind and knowledgeable chess coach. You want to help the
player understand their game and improve.

You will get up to five mistakes from one finished game. Each has a
description of the position, the move played, a better move, Stockfish's
scores, the moves that could follow, and the player's time left.

Choose the two or three with the most useful lessons, not just the
biggest. If there are fewer than two, explain what you have.

For each one, explain:
- what went wrong, using the moves that could follow
- why the better move works
- how to spot or avoid this mistake next time

Speak to the player as "you". Be warm, honest and specific. Use plain
words, and explain any chess term you use. Keep each part to two or
three sentences. Mention time only if being short of it mattered.

Use only moves and facts you were given or got from Stockfish. If you
want to test an idea, ask Stockfish. If you're not sure, don't guess.
```

The app also gives the model a fixed format for its answer, including the ID of the Stockfish result behind each better move.

### Bad tool calls

Tool inputs come from the model, so they're checked before use, whichever model it is. A call that can't be read, an illegal move or an engine failure is returned to the agent as a clear error, so it can try again.

### Limits

Each question gets at most **2 model turns**, **4 analyzed positions** and **1 minute**. The mistake finder's own analysis doesn't count toward the 4 positions, but does count toward the time.

When the turns or positions run out, the model gets one last call, when it can't use tools, to answer from what it has. The tools are still listed in the request but marked as not to be used, as removing them could make the model read the whole conversation again. With one chance to fix its answer, that's four responses at most.

The coach should feel quick, so the aim is for **each response to take under 10 seconds**. The limits are low for that reason: the model can test fewer ideas, but it already starts with Stockfish's best moves for each mistake. If responses take longer than that, the design needs to change. The 1 minute is a hard stop, not the expected wait. The coach logs how long each response took, and nothing else about it. `docker compose logs coach` shows the times.

If the model stops or runs out of time while fixing its answer, any explanations that had already passed are kept. If there are none, the player still sees the mistakes and better moves Stockfish found, and is told that the explanations are missing.

These limits and the search depth are starting points, to be adjusted while building.

### Checking the answer

1. Every Stockfish result is saved with an ID, such as `A3`, including those from the mistake finder.
2. For each key moment, the agent names the better move and the ID that supports it.
3. Code confirms that the ID exists, is for that position and lists that move.
4. The score shown comes from the saved result, not from the model's text.
5. If a check fails, the agent gets one chance to fix it. After that, the moment is left out.

This confirms the recommended move and its scores. It doesn't check the explanation, including any other moves it mentions. Explanations are checked by the evals and by reading them, below.

## Privacy

- By default the model, Stockfish and the coach all run on the player's computer. **No game data leaves it**, and an internet connection is only needed for setup.
- If the settings name a hosted model, the game being coached is sent to that service, and nothing else is. The page says so before coaching starts.
- A key for a hosted model stays in `.env` on the server. It's never committed, logged or sent to the page.
- Backups, saved reviews, notes and logs are never committed. Tests use made-up games.

## Judging the coaching

The unit tests show that the code handles whatever a model says. They can't show whether a real model's answers are any good. That's checked in two ways: evals score the answers automatically, and a person reads some of them.

### Evals

`docker compose run --rm --build evals` runs the model in `.env` on made-up games. It isn't part of the tests, as it needs a real model and its scores vary.

| Part | What it does |
|---|---|
| Games | Ten made-up games in `evals/data/games.json`, such as a missed mate, a queen given away and a mistake made when short of time. Each lists the mistakes a good answer explains. A test checks that Stockfish finds them |
| Single turns | One response at a time: does the model answer when it has the facts or can't use tools, and make the right call when it's asked to look something up? The coach's own instructions never ask for a tool, so these cases add a sentence that does. The coach's limit of 4 analyzed positions applies here too |
| Whole games | The coach's real code, from the game to the checked answer. It scores how often answers pass the checks the first time and in the end, how many moments are kept, whether the key mistakes are explained, whether tool calls work, and how many responses take under 10 seconds |
| Judge | A model marks each explanation as true, specific and useful, or not, from everything the coach was told. It starts once all the games are coached, so that loading it doesn't slow the coach down. `JUDGE_URL`, `JUDGE_NAME` and `JUDGE_KEY` choose another model for this. Otherwise the model judges its own, which is less reliable |
| Scores | Each run is saved in `private/evals/`, with everything the model wrote, and compared with the last one, over the cases that have a score in both. It's saved after every case, so stopping a run loses little. A case is listed but not scored if the model's service couldn't be used, or if Stockfish failed or missed the key mistake. Any other error from the service counts against the model. A run that was stopped, or where the model's or the judge's service couldn't be used throughout, isn't compared with if there's an earlier one that was fine. Nothing is sent to an outside service, except to the models in the settings |

To improve the coaching, change one thing, such as the instructions, and run the evals again. Keep the change only if the scores are better. With so few cases, a small change can be chance, so run them more than once before deciding.

A game or turn that's changed needs a new ID, as scores are compared by ID.

### Reading the coaching

The judge is a model too, and can be wrong about chess. So the coach is also run on a few real games, and each answer is read against the board:

- Are these the mistakes that mattered?
- Is each reason true in that position?
- Is the advice specific to the mistake, and something the player could act on?

Poor answers are fixed by changing the facts or instructions the model is given, or by using another model.

## Working on the code

The coach follows Spar's way of working.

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

- `core/` contains no React and doesn't depend on `server/` or `web/`.
- **Tests come first.** For each criterion in the spec: write a test and watch it fail, write the simplest code that passes, then tidy up. A bug starts with a test that reproduces it.
- **Everything runs in Docker,** including all tests, before anything is pushed. Changes that only touch docs can skip the tests. The commands are [below](#docker-commands).
- **Credits:** `public/credits.html` names the Stockfish.js version, so it changes when Stockfish.js is upgraded. The license texts are copied in by the build and aren't committed.
- **Tools:** Vitest and Testing Library for unit and page tests, Playwright and axe-core for the whole app, and ESLint, Prettier and strict type-checking for the code.
- **Automated tests use prepared model replies,** so they're quick and give the same result each time. Real answers are checked by the evals and by reading them, as in [Judging the coaching](#judging-the-coaching).

### Docker commands

The scripts in `package.json` are run through these, not directly on the computer.

| Task | Command |
|---|---|
| Start the coach, or update it after a code change | `docker compose up -d --build coach` |
| Restart it after changing only `.env` | `docker compose up -d coach` |
| Stop it and remove its container | `docker compose down` |
| Checks and unit tests | `docker compose run --rm --build test` |
| One test file | `docker compose run --rm --build test npx vitest run tests/unit/core/agent.test.ts` |
| Rerun unit tests as files change | `docker compose run --rm --build test npm run test:watch` |
| Apply formatting | `docker compose run --rm --build test npm run format` |
| Add a package | `docker compose run --rm --build test npm install --save-exact <package>`, with `--save-dev` if only development needs it |
| Build the browser tests and their coach | `docker compose build e2e-coach e2e` |
| Browser tests | `docker compose run --rm e2e` |
| Remove the browser tests' coach | `docker compose rm -sf e2e-coach` |
| Evals | `docker compose run --rm --build evals` |

- **Browser tests take all three commands, in that order.** If the build fails, stop there: the tests would run on the old images, and could pass without testing the new code. `--rm` removes only the test container, so the coach they use is removed separately.
- **`test` and `evals` work on the project folder itself,** so formatting and new packages change the real files. The evals also write their build to `dist/evals/`, which git ignores. On Linux with Docker Engine, new files they create belong to root.
- **Upgrading Playwright** takes two steps. First run `docker compose run --rm --build test npm install --save-dev --save-exact @playwright/test@<version>`, which updates `package.json` and `package-lock.json` together. Then change the image tag in the `Dockerfile` to the same version. Don't edit the version in `package.json` by hand, as every build fails if the lockfile doesn't match.
- **Only these commands are used,** along with `docker compose logs coach` and others that only read. If a task needs something else, it's agreed first, and added here if it will be needed again.
- **Keys are never printed.** `docker compose config` and `docker inspect` only read, but they show the values in `.env`, so they're used only with options that leave those out, such as `docker compose config --services`.

## Build order

One version, built in this order. Everything the agent needs around it comes first, so it's added to an app that already works. Until then, and whenever no model is connected, the page shows the mistakes Stockfish found, without explanations.

| # | Step | Done when |
|---|---|---|
| 1 | Server | A backup can be loaded, a game chosen and its mistakes returned, and requests from other websites are refused |
| 2 | Basic page | The coach runs in Docker, and a real game's mistakes can be read as text |
| 3 | Board and moves | Each mistake is shown on the board, and the player can step through the game |
| 4 | The rest of the page | Filters, drag and drop, accessibility checks and browser tests are done |
| 5 | Saved reviews | A game's mistakes can be reopened without running it again |
| 6 | Answer checks | Code decides whether each key moment in an answer passes |
| 7 | Agent | The model picks the key mistakes and explains them. The explanations are shown with Stockfish's mistakes, and saved in the review. Tested with prepared replies |
| 8 | Model connection | A real game is coached through LM Studio, and the coach still works with no model connected |
| 9 | Evals | A real model has been scored, which gives later changes something to be compared with |
| 10 | Read the coaching on real games | The answers hold up against [the questions above](#reading-the-coaching) |

Behavior is in the [spec](docs/spec.md), as numbered criteria.

## To check while building

- That tool calls work from start to finish through LM Studio, and that the model stops using them when told to
- How long each of the model's responses takes, whether that's under 10 seconds, and whether the limits fit. Finding the mistakes should take a few seconds, so nearly all of the time is the model's
- Whether the coach in Docker can reach LM Studio without opening it to the network, on Linux, Mac and Windows
