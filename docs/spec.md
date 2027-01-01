# Behavior spec

What the coach does, as numbered acceptance criteria: behavior a person or a test can observe. The reasons are in [DESIGN.md](../DESIGN.md).

## Conventions

- **IDs** like `CHECK-03` are permanent: never renumber or reuse one. New criteria take the next number.
- **Tests** start their names with the IDs they cover.
- `[manual]` means it's checked by hand.
- _(proposed)_ means the detail hasn't been decided yet.
- **When behavior changes,** update the spec in the same pull request.

"The player" is the person whose game it is. Scores are always from their side: plus is good for them.

## Backup

- **BACKUP-01** A backup in the format Spar saves today is read, and its finished games are listed newest first.
- **BACKUP-02** A file that isn't a Spar backup, is damaged, is over 50 MB, or comes from an older or newer version is refused as a whole, and the player is told why.
- **BACKUP-03** A game with a move that can't be made counts as damage.
- **BACKUP-04** The backup file is never changed, and nothing is written back to Spar.
- **BACKUP-05** A backup with no finished games says so.
- **BACKUP-06** A game also counts as damage if its outcome doesn't match its moves, it doesn't begin from the normal starting position, or its ID isn't in the format Spar creates.

## Chess facts

- **FACT-01** Every position given to the model has Stockfish's best three moves at depth 16, unless cut short (`FIND-09`), or all of them if there are fewer, each with a score and the line of play that follows it. The model is shown up to seven of the moves that follow.
- **FACT-02** A forced mate is given as the number of moves to mate and for which side, never as a score in pawns.
- **FACT-03** Every result is saved for the run with its own ID, such as `A3`, including one for each mistake on the mistake finder's list.
- **FACT-04** The move the player made also has a score from Stockfish, even when it isn't one of the best three, and the line that follows it, starting with the opponent's best reply.
- **FACT-05** Every position given to the model comes with a plain description, worked out by code: where each piece is, what has been captured, and which pieces are attacked and undefended.
- **FACT-06** Every line of play given to the model also says what happens in it, worked out by code: each capture, promotion and checkmate, whose it is, and what the player wins and loses in all. It covers the moves shown, and any captures that come straight after a capture at the end. If the line stops during those, or ends in checkmate, the total is left out. It gives facts only, never a type of mistake or advice.

## Mistake finder

- **FIND-01** It looks at every move the player made, and none of the bot's.
- **FIND-02** A mistake's size is the best move's score minus the score of the move played.
- **FIND-03** It lists the five biggest mistakes, biggest first, or fewer if there are fewer.
- **FIND-04** Each mistake has the move number, the move played, the best move, both scores, the line that follows each move, the result's ID and the player's time left.
- **FIND-05** A loss smaller than half a pawn isn't a mistake.
- **FIND-06** Scores beyond 10 pawns, and mates, count as 10 when sizes are compared, so a game that's already decided doesn't fill the list.
- **FIND-08** It works in two passes: every position in the game at depth 14, then the five biggest mistakes again at depth 16. If one turns out not to be a mistake, the next biggest is looked at instead, while there's time. The sizes, order and scores given come from the second pass.
- **FIND-09** It takes at most 10 seconds. On a long game or a slow computer, searches are cut short to fit, and the deepest result reached is used.
- **FIND-10** A search that fails is tried once more. If it fails again, the run ends, and `PAGE-10` applies.
- **FIND-07** With no mistakes to list, the player is told so and how the game ended, such as a loss on time, and the model isn't asked.

## Model

- **MODEL-01** Connecting a model takes two settings, its address and name, and its key is optional. Without them the coach still starts, and `PAGE-13` applies. If only one is set, the page says which is missing. The example settings use `google/gemma-4-e2b` in LM Studio on the same computer.
- **MODEL-02** Changing the model needs no change to the code.
- **MODEL-03** The key is never logged, shown or sent to the page.
- **MODEL-04** An optional setting says how much the model thinks before it answers. It's sent with every request if it's set, and not at all if it isn't. The example settings turn thinking off.

## Agent

- **AGENT-01** It starts with the mistake finder's list for the chosen game.
- **AGENT-02** It has two tools, `get_game` and `analyze_position`, and no way to read other games, write files, run commands or reach the web.
- **AGENT-03** A call that can't be read, an illegal move or an engine failure goes back to the model as an error saying what was wrong, and the run carries on.
- **AGENT-04** For the first question (`AGENT-09`), it gets at most 2 model turns and 4 analyzed positions. The mistake finder's positions don't count.
- **AGENT-05** When either runs out, it gets one last turn, when it can't use tools, to answer from what it has. It can't use them for the second question either.
- **AGENT-06** At 1 minute from the start, including the mistake finder's time, the run stops. `PAGE-11` applies, unless some moments had already passed in both answers (`CHECK-05`).
- **AGENT-07** A failed tool call uses a turn, but not a position unless Stockfish was asked.
- **AGENT-08** It asks about a position by giving a move number in the game and any moves to try from there, one or several in a row. It never has to list the game's moves.
- **AGENT-09** It's asked two questions: what went wrong and how to improve, for the mistakes it picks, and then why a better move works for each of those. What followed the move played is given only with the first, and what would follow the better moves only with the second. With the other question, those moves have only a name and a score. That includes a move played that's also one of the best moves, and what `analyze_position` gives for a mistake's own position.

## Answer

- **ANSWER-01** An answer has two or three key moments, in the order they were played. It has fewer only if some were left out (`CHECK-05`) or fewer mistakes were found.
- **ANSWER-02** Each moment has the move played, why it was a mistake, a better move, why it's better, and how to improve.
- **ANSWER-03** Each moment shows the player's time left. Where being short of time mattered, the reason says so.
- **ANSWER-04** The reasons and advice are written by the model for that position. They're never picked from a preset list.
- **ANSWER-05** The model picks the mistakes with the most useful lessons, not only the biggest.

## Checking the answer

- **CHECK-01** Each moment must name a saved result's ID and a better move. The ID can have the word "Result" before it, as in the facts.
- **CHECK-02** It passes only if that ID exists, is for the position the player faced, and lists that move.
- **CHECK-03** Scores shown come from the saved result, never from the model's text.
- **CHECK-04** If any moment fails, the model gets one chance to fix the answer, told what failed. That's one for each question (`AGENT-09`). This doesn't extend the 1 minute.
- **CHECK-05** A moment passes only if its part of both answers does. One that still fails is left out, and the player is told that one was, even if the model dropped it from the fix. If the fix has fewer moments that pass, or the model stops or runs out of time while fixing, those that passed the first time are kept. Both questions have to be answered: if the second isn't, `PAGE-11` applies.
- **CHECK-06** If none pass, the player is told, and `PAGE-11` applies.
- **CHECK-07** The better move must be different from the move played.
- **CHECK-08** Each moment must be one of the mistakes on the mistake finder's list, and each mistake can have only one.
- **CHECK-09** The better move must have a higher score than the move played.

## Web page

- **PAGE-01** The player loads a backup by choosing a file or dropping it on the page. A dropped folder isn't opened, and some apps give the browser only a link to a dropped file. A small message over the page then says so and what to do instead. The screen stays as it was, and a link isn't opened.
- **PAGE-02** If a model is set, the page says which, and whether it can be used now, each time the games are shown. That takes its service being reachable and listing the model. If something is wrong, the page says what to do, and the player can still see the mistakes Stockfish finds.
- **PAGE-03** Each finished game shows its result, how it ended, date, difficulty, both ratings, the player's color and number of moves. Games can be filtered by result, difficulty and color.
- **PAGE-04** Coaching starts from a button on the game, or from "Review again" (`SAVE-04`). There's no box for typing a question.
- **PAGE-05** While it works, the page says so, until the mistakes and any explanations are ready.
- **PAGE-06** When it finishes, the answer opens by itself.
- **PAGE-07** Every mistake Stockfish found is shown beside the board and moves. The ones the model chose are marked, and have its explanation as well. The first of them is open at the start. Choosing a mistake shows the position before the player's move, with the move played and the better move marked differently, by more than color.
- **PAGE-08** The player can step through the whole game, or jump to any move, with their clock as it stood.
- **PAGE-09** The page says that explanations are written by an AI model and can be wrong.
- **PAGE-10** When a run ends without an answer, the page says why, and offers to try again or choose another game.
- **PAGE-11** If the model fails, runs out of time or gives nothing that passes the checks, the page still shows the mistakes Stockfish found beside the board, in the order they were played, each with the move played, the better move and both scores. It says that the explanations are missing.
- **PAGE-12** The reason given is one of: "The AI model stopped before it finished.", "The AI model ran out of time." or "The AI model's answer didn't match Stockfish's results."
- **PAGE-13** With no model set, a chosen game still shows the mistakes Stockfish found, as in `PAGE-11`, with the message: "The AI coach isn't connected yet. These are the mistakes Stockfish found, with a better move for each." The reasons in `PAGE-12` aren't shown, as no model was asked. If a model has been set since, a saved review without explanations says how to get them instead.
- **PAGE-14** Every screen links to a credits page, which opens in a new tab so the loaded games aren't lost. It has links to the source of the coach, Spar and the Stockfish.js version used, and the licenses of the software the coach includes.

## Accessibility and layout

- **A11Y-01** axe-core reports no violations on any screen.
- **A11Y-02** Everything works with only the keyboard, in a logical order, and focus is always clearly visible.
- **A11Y-03** The board's position, each move stepped to, progress and the end of a run are available to a screen reader.
- **A11Y-04** Text contrast is at least 4.5:1. Pieces, highlights and focus indicators are at least 3:1.
- **A11Y-05** Color is never the only signal.
- **A11Y-06** Everything works at 200% zoom, and in windows from 320 CSS pixels wide without sideways scrolling.
- **A11Y-07** Animations are off when the system's reduced-motion setting is on.
- **A11Y-08** Each screen has its own page title and a logical heading structure.
- **A11Y-09** A backup can be loaded and a review read with only VoiceOver. `[manual]`

## Saved reviews

- **SAVE-01** A finished review, with or without explanations, is saved in the project's `private/reviews/` folder, which git ignores, under the game's Spar ID. It's found again when a newer backup is loaded. If it can't be saved, it's still shown, and the page says that it isn't saved.
- **SAVE-02** The list marks games that have a review. Their button opens it at once, without running Stockfish or the model.
- **SAVE-03** A review shows its date and the model that wrote it, or "with Stockfish" if it has no explanations.
- **SAVE-04** "Review again" on a review runs the coach again. The new review replaces the old one only if it succeeds. One without explanations never replaces one that has them.
- **SAVE-05** A run that fails isn't saved, and any earlier review is kept. Closing the page during a run stops the model and Stockfish, and nothing is saved.

## Privacy

- **PRIVATE-01** During a run, the coach connects only to the model in the settings, which is on the same computer by default.
- **PRIVATE-02** The web page can't be opened from another computer.
- **PRIVATE-03** Games, saved reviews, notes and logs stay in places git ignores, and tests use made-up games.
- **PRIVATE-04** If the model isn't on the same computer, the page says before a game can be chosen: "The game you choose will be sent to [service]. Nothing else in your backup is sent."
- **PRIVATE-05** Requests from other websites open in the same browser are refused. Only the coach's own page can use the server.

## Out of scope

Typed or follow-up questions, and patterns across several games.
