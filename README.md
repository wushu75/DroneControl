# Drone Control

A Flight Control-style air traffic game for the browser, in vanilla TypeScript and HTML Canvas. It has no runtime dependencies.

Drag from a drone to draw its route, and finish inside the pad that matches it. Each landing scores 1 point. A collision or an empty battery ends the run. Routes that touch a red no-fly zone are rejected.

## Run it

```sh
npm install
npm run dev      # http://localhost:5173, rebuilt on every page load
npm run build    # type check, then write one self-contained dist/index.html
npm test         # needs Node 22.18 or later
```

`dist/index.html` can be opened directly or put on any static host. Press P or Escape to pause.

## Where things are

| File | What it holds |
| --- | --- |
| `src/config.ts` | All tuning: speeds, batteries, distances and the difficulty curve |
| `src/path.ts` | Smoothing a hand-drawn line and flying along it |
| `src/game.ts` | The simulation, with no DOM code |
| `src/layout.ts` | The three maps of pads and no-fly zones |
| `src/render.ts` | Canvas drawing |
| `src/main.ts` | Page setup, pointer input, panels and the frame loop |

Add `#debug` to the address to reach the running game as `game` in the console.
