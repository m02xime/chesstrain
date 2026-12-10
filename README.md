# Chesstrain

**A local chess analysis board with Stockfish 19 that reviews your games, explains your mistakes in plain words, and turns them into spaced-repetition exercises.** Runs entirely in the browser, offline (except importing games from lichess / chess.com). No account, no build step, no dependency.

![Game review of the Opera Game (Morphy, 1858): move classifications on the board, evaluation graph and accuracy for each player](docs/screenshot.png)

*Interface in French. [Version française du README](README.fr.md).*

## Run it

```bash
node server.js        # or double-click start.bat on Windows
```

Then open http://localhost:8765/ (change the port with `PORT=9000 node server.js`).

The tiny Node server (no dependencies) only serves the files with the COOP/COEP headers that the **multi-threaded** build of Stockfish needs. If the browser cannot start the engine's threads, Chesstrain falls back automatically: full engine → lite multi-thread → lite single-thread. A `web.config` is included to serve it from IIS instead.

## Features

**Analysis**
- Import PGN (several games, variations, comments, NAGs, `[%clk]`) or FEN: paste, open a file, drag and drop, or Ctrl+V anywhere.
- Import your last 10 to 100 games from a **lichess.org or chess.com** username (public APIs, no account).
- Live analysis: evaluation bar, 1 to 5 engine lines with arrows, click a move in a line to play it.
- **Threat view**: what the opponent would play if it were their move again, summarized in words ("threatens mate in 2", "threatens Bxf7, winning a rook").
- **Demonstrations**: any engine line, or "show me the punishment" for a mistake, plays itself on the board.

**Game review**
- Every move is classified: brilliant, great, best, excellent, good, book, inaccuracy, mistake, miss, blunder; with accuracy per player and a clickable evaluation graph.
- **Plain-language explanations**: "loses the queen after Bxf7+", "allows mate in 2 after Qh5", "Nxe5 won a rook".
- Critical moments (mistakes, brilliant moves, sudden evaluation swings) are re-analysed 4 plies deeper.
- Time spent per move (from `[%clk]`) and opening recognition (≈ 3,900 lichess openings, ECO codes, transpositions included).

**Library and statistics**
- Every imported game is stored in the browser (IndexedDB) with its analysis; batch analysis of a selection.
- Statistics: results, average accuracy (overall, as White, as Black), mistakes by game phase, accuracy over time, your biggest blunders (one click opens the game at that move), opening table.

**Training**
- **Exercises from your own mistakes**: each mistake, blunder or missed win becomes a puzzle, scheduled with Leitner boxes (10 min, 1 d, 3 d, 7 d, 16 d, 35 d). Another move is accepted if Stockfish rates it as good.
- Play against Stockfish from any position (≈ 600 Elo to full strength).
- **Guess the move**: replay a game guessing one side's moves, scored against the engine.

**Export**: PGN (with NAGs, optional `[%eval]`), FEN, PNG image of the position, animated GIF of the game or of a demonstration.

## How moves are classified

For each position Stockfish returns the two best moves. The evaluation is converted to a win probability (lichess formula) and the move played is judged by the probability it loses:

| Win probability lost | Class |
| --- | --- |
| engine's move | Best |
| < 2 % | Excellent |
| < 5 % | Good |
| < 10 % | Inaccuracy |
| < 20 % | Mistake |
| ≥ 20 % | Blunder |

- **Brilliant**: the best move (or nearly) that sacrifices material, when the position was not already completely winning otherwise.
- **Great**: the best move when the second option was much worse (≥ 20 %).
- **Miss**: the opponent had just erred (or a mate was available) and the move does not exploit it.

Move accuracy: `103.17 · e^(−0.0435 · loss%) − 3.17`; game accuracy combines the arithmetic and harmonic means.

## Structure

Plain ES modules, no framework, no bundler (≈ 5,500 lines):

- `js/app.js`: controller (board, navigation, demos, review, library, training, export)
- `js/engine.js`: UCI driver for Stockfish in a Web Worker, with automatic fallback
- `js/review.js`: classification, accuracy, review data · `js/explain.js`: plain-language explanations, null-move threat
- `js/tree.js`: variation tree, PGN / FEN reading and writing
- `js/training.js`: exercises and spaced repetition · `js/stats.js`: statistics · `js/library.js`: IndexedDB library
- `js/online.js`: lichess / chess.com import · `js/openings.js` + `data/openings.json`: opening book (`tools/build-openings.mjs` rebuilds it)
- `js/exporter.js`, `js/gif.js`: PNG export and a small GIF encoder

## License

[GPL-3.0-or-later](LICENSE). Bundled in `vendor/`: [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19 (GPL-3), [chessground](https://github.com/lichess-org/chessground) (GPL-3), [chess.js](https://github.com/jhlywa/chess.js) (BSD-2); opening data from [lichess-org/chess-openings](https://github.com/lichess-org/chess-openings) (CC0).
