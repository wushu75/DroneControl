import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Autopilot } from '../src/autopilot.ts';
import { DRONES, DRONE_TYPES, PAD_RADIUS, difficulty } from '../src/config.ts';
import { dailyRandom, readAttempt, readDaily, saveAttempt, today, untilNext } from '../src/daily.ts';
import { dist, pointInRect, segmentHitsRect } from '../src/geometry.ts';
import type { Vec } from '../src/geometry.ts';
import { Game } from '../src/game.ts';
import { MAP_COUNT, makeLayout } from '../src/layout.ts';
import { FlightPath, smooth } from '../src/path.ts';
import { challengeLink, challengeResult, readChallenge, shareText, whatsAppLink, xLink } from '../src/share.ts';

const DT = 1 / 60;

function seeded(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** A running game with an empty sky, fixed scenery and no traffic of its own. */
function quiet(): Game {
  const game = new Game(1280, 720, seeded(7));
  game.start();
  (game as unknown as { spawn: () => void }).spawn = () => {};
  game.pads = [
    { type: 'delivery', pos: { x: 900, y: 200 } },
    { type: 'medical', pos: { x: 900, y: 600 } },
    { type: 'survey', pos: { x: 200, y: 600 } },
  ];
  game.zones = [{ x: 500, y: 300, w: 200, h: 120 }];
  return game;
}

function draw(game: Game, points: Vec[], release = true): void {
  game.pointerDown(1, points[0]!);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const n = Math.ceil(dist(a, b) / 10);
    for (let k = 1; k <= n; k++) game.pointerMove(1, { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  if (release) game.pointerUp(1);
}

function run(game: Game, seconds: number): void {
  for (let t = 0; t < seconds; t += DT) game.update(DT);
}

test('smoothing keeps both ends and removes jitter', () => {
  const rnd = seeded(3);
  const raw = Array.from({ length: 80 }, (_, i) => ({ x: i * 6, y: 100 + (rnd() - 0.5) * 6 }));
  const out = smooth(raw);
  assert.deepEqual(out[0], raw[0]);
  assert.deepEqual(out.at(-1), raw.at(-1));
  const bend = (pts: Vec[]) => {
    let sum = 0;
    for (let i = 2; i < pts.length; i++) {
      const a = Math.atan2(pts[i - 1]!.y - pts[i - 2]!.y, pts[i - 1]!.x - pts[i - 2]!.x);
      const b = Math.atan2(pts[i]!.y - pts[i - 1]!.y, pts[i]!.x - pts[i - 1]!.x);
      sum += Math.abs(b - a);
    }
    return sum;
  };
  assert.ok(bend(out) < bend(raw) / 5);
});

test('a drone follows its path at constant speed and lands on its own pad', () => {
  const game = quiet();
  const drone = game.add('delivery', { x: 200, y: 200 }, 0);
  draw(game, [{ x: 200, y: 200 }, { x: 500, y: 120 }, { x: 900, y: 200 }]);
  assert.ok(drone.landing);
  run(game, 1);
  const before = drone.pos;
  run(game, 1);
  assert.ok(Math.abs(dist(before, drone.pos) - DRONES.delivery.speed) < 3);
  run(game, 14);
  assert.equal(game.score, 1);
  assert.equal(game.landed, 1);
  assert.equal(game.drones.length, 0);
});

test('no landing on another pad, short of a pad, or when only passing over', () => {
  for (const end of [{ x: 900, y: 600 }, { x: 900 - PAD_RADIUS - 5, y: 200 }, { x: 1150, y: 200 }]) {
    const game = quiet();
    const drone = game.add('delivery', { x: 750, y: 200 }, 0);
    draw(game, [{ x: 750, y: 200 }, end]);
    assert.ok(drone.path);
    run(game, drone.path.length / 62 + 0.5);
    assert.equal(drone.path, null);
    assert.equal(game.score, 0);
    assert.equal(game.drones.length, 1);
  }
});

test('redrawing replaces the old path; a tap does not', () => {
  const game = quiet();
  const drone = game.add('delivery', { x: 200, y: 200 }, 0);
  draw(game, [{ x: 200, y: 200 }, { x: 900, y: 200 }]);
  const first = drone.path;
  run(game, 1);
  draw(game, [drone.pos, drone.pos]);
  assert.equal(drone.path, first);
  const from = { ...drone.pos };
  draw(game, [from, { x: 200, y: 600 }]);
  assert.notEqual(drone.path, first);
  assert.deepEqual(drone.path!.pts[0], from);
  assert.equal(drone.landing, false);
});

test('a path across a no-fly zone is rejected and the old one kept', () => {
  const game = quiet();
  const drone = game.add('delivery', { x: 300, y: 350 }, 0);
  draw(game, [{ x: 300, y: 350 }, { x: 300, y: 200 }]);
  const old = drone.path;
  draw(game, [{ x: 300, y: 350 }, { x: 900, y: 350 }]);
  assert.equal(drone.path, old);
  assert.equal(game.events.filter((e) => e.kind === 'reject').length, 1);
});

test('one fast flick cannot jump over a no-fly zone', () => {
  const game = quiet();
  const drone = game.add('delivery', { x: 300, y: 350 }, 0);
  game.pointerDown(1, { x: 300, y: 350 });
  game.pointerMove(1, { x: 1000, y: 350 });
  game.pointerUp(1);
  assert.equal(drone.path, null);
});

test('two fingers can draw two paths at once', () => {
  const game = quiet();
  const a = game.add('delivery', { x: 200, y: 100 }, 0);
  const b = game.add('survey', { x: 200, y: 300 }, 0);
  game.pointerDown(1, a.pos);
  game.pointerDown(2, b.pos);
  game.pointerMove(1, { x: 400, y: 100 });
  game.pointerMove(2, { x: 200, y: 600 });
  game.pointerUp(1);
  game.pointerUp(2);
  assert.ok(a.path && b.path);
  assert.equal(a.landing, false);
  assert.equal(b.landing, true);
});

test('any two drones touching end the run', () => {
  const game = quiet();
  game.add('delivery', { x: 200, y: 200 }, 0);
  game.add('survey', { x: 400, y: 200 }, Math.PI);
  run(game, 4);
  assert.equal(game.phase, 'over');
  assert.equal(game.crash, 'collision');
});

test('an empty battery crashes the drone after its rated time', () => {
  for (const type of DRONE_TYPES) {
    const game = quiet();
    game.add(type, { x: 200, y: 200 }, 0);
    run(game, DRONES[type].battery - 0.5);
    assert.equal(game.phase, 'playing');
    run(game, 1);
    assert.equal(game.crash, 'battery');
  }
});

test('traffic only gets heavier with score', () => {
  for (let s = 1; s < 100; s++) {
    assert.ok(difficulty(s).maxDrones >= difficulty(s - 1).maxDrones);
    assert.ok(difficulty(s).interval <= difficulty(s - 1).interval);
  }
  assert.ok(difficulty(30).maxDrones > difficulty(0).maxDrones);
  assert.ok(difficulty(30).interval < difficulty(0).interval / 2);
});

test('drones without a path stay on screen and out of no-fly zones', () => {
  for (const [w, h] of [[1280, 720], [672, 1455], [1455, 672]] as const) {
    for (let seed = 1; seed <= 30; seed++) {
      const game = new Game(w, h, seeded(seed * 991));
      for (let t = 0; t < 60; t += DT) {
        game.update(DT); // The start screen flies drones with no batteries or collisions.
        for (const d of game.drones) {
          assert.ok(d.pos.x > 0 && d.pos.y > 0 && d.pos.x < w && d.pos.y < h, `off screen, seed ${seed}`);
          assert.ok(!game.zones.some((z) => pointInRect(d.pos, z)), `in zone, seed ${seed}`);
        }
      }
    }
  }
});

test('every map keeps pads clear of zones, edges and each other', () => {
  for (const [w, h] of [[1280, 720], [672, 1455], [1455, 672], [720, 960]] as const) {
    for (let map = 0; map < MAP_COUNT; map++) {
      const { pads, zones } = makeLayout(w, h, map);
      const reach = PAD_RADIUS + 12;
      for (const p of pads) {
        const box = { x: p.pos.x - reach, y: p.pos.y - reach, w: reach * 2, h: reach * 2 };
        assert.ok(box.x > 0 && box.y > 60 && box.x + box.w < w && box.y + box.h < h, `edge ${w}x${h} map ${map}`);
        for (const z of zones) {
          const clear = box.x > z.x + z.w || z.x > box.x + box.w || box.y > z.y + z.h || z.y > box.y + box.h;
          assert.ok(clear, `zone ${w}x${h} map ${map}`);
        }
        for (const q of pads) if (q !== p) assert.ok(dist(p.pos, q.pos) > reach * 2);
      }
    }
  }
});

test('resizing keeps a drone on course for its pad and outside zones', () => {
  const game = quiet();
  const drone = game.add('delivery', { x: 200, y: 200 }, 0);
  draw(game, [{ x: 200, y: 200 }, { x: 900, y: 200 }]);
  run(game, 3);
  game.resize(900, 900);
  assert.ok(!new FlightPath(drone.path!.pts).hits(game.zones));
  run(game, 12);
  assert.equal(game.score, 1);
});

test('segment against rectangle', () => {
  const r = { x: 0, y: 0, w: 10, h: 10 };
  assert.ok(segmentHitsRect({ x: -5, y: 5 }, { x: 15, y: 5 }, r));
  assert.ok(segmentHitsRect({ x: 5, y: 5 }, { x: 6, y: 6 }, r));
  assert.ok(!segmentHitsRect({ x: -5, y: 0 }, { x: 5, y: -8 }, r));
  assert.ok(!segmentHitsRect({ x: -5, y: 12 }, { x: 15, y: 12 }, r));
});

test('a run records its landings, routes and crash for the score card', () => {
  const game = quiet();
  game.add('delivery', { x: 600, y: 200 }, 0);
  draw(game, [{ x: 600, y: 200 }, { x: 900, y: 200 }]);
  run(game, 8);
  assert.deepEqual(game.landedBy, { delivery: 1, medical: 0, survey: 0 });
  assert.equal(game.routes.length, 1);
  const { pts } = game.routes[0]!;
  assert.ok(dist(pts[0]!, { x: 600, y: 200 }) < 10 && dist(pts.at(-1)!, { x: 900, y: 200 }) < 1);

  game.resize(640, 720);
  assert.ok(Math.abs(game.routes[0]!.pts.at(-1)!.x - 450) < 1);

  game.add('medical', { x: 300, y: 100 }, 0);
  game.add('survey', { x: 310, y: 100 }, 0);
  run(game, DT);
  assert.equal(game.phase, 'over');
  assert.ok(dist(game.crashAt!, { x: 305, y: 100 }) < 5);

  game.start();
  assert.deepEqual([game.routes, game.crashAt, game.landedBy.delivery], [[], null, 0]);
});

test('challenge links carry the score and ignore nonsense', () => {
  assert.equal(readChallenge(new URL(challengeLink({ score: 12, day: '' })).search), 12);
  for (const bad of ['', '?beat=', '?beat=0', '?beat=-3', '?beat=1e9', '?beat=99999', '?beat=<b>', '?other=4']) {
    assert.equal(readChallenge(bad), 0, bad);
  }
  const run = { score: 12, day: '' };
  assert.equal(new URL(xLink(run)).searchParams.get('url'), challengeLink(run));
  assert.ok(new URL(whatsAppLink(run)).searchParams.get('text')!.endsWith(challengeLink(run)));
});

test('challenge results cover a win, a tie and a loss', () => {
  assert.match(challengeResult(13, 12), /beat/);
  assert.match(challengeResult(12, 12), /tied/);
  assert.match(challengeResult(9, 12), /4 more/);
});

/** Fly a day with the autopilot and note every arrival, as fractions of a landscape screen. */
function flyDay(day: string, w: number, h: number, dt: number, delay: number) {
  const game = new Game(w, h, seeded(delay * 977 + 1));
  game.start(dailyRandom(day));
  const turn = (p: Vec): Vec => (h > w ? { x: p.y / h, y: p.x / w } : { x: p.x / w, y: p.y / h });
  const near = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 1e6) / 1e6;
  const spot = (p: Vec) => [near(turn(p).x), near(turn(p).y)];
  const map = [...game.pads.map((p) => [p.type, ...spot(p.pos)]), ...game.zones.map((z) => spot(z))];
  const pilot = new Autopilot(game);
  const seen = new Set<object>();
  const arrivals: unknown[] = [];
  for (let t = 0; t < 240 && game.phase === 'playing'; t += dt) {
    game.update(dt);
    if (t > delay) pilot.update(dt);
    for (const next of game.incoming) {
      if (seen.has(next)) continue;
      seen.add(next);
      arrivals.push([next.type, ...spot(next.pos)]);
    }
  }
  return { map, arrivals, score: game.score };
}

test('a daily run has the same map and arrivals however and wherever it is flown', () => {
  for (const day of ['2026-12-30', '2026-12-31', '2027-01-01']) {
    const runs = [
      flyDay(day, 1280, 720, 1 / 60, 0), flyDay(day, 1280, 720, 1 / 30, 6),
      flyDay(day, 672, 1455, 1 / 60, 3), flyDay(day, 1455, 672, 1 / 120, 9),
    ];
    const [first, ...rest] = runs;
    for (const other of rest) {
      const n = Math.min(first!.arrivals.length, other.arrivals.length);
      assert.ok(n >= 5, `only ${n} arrivals to compare on ${day}`);
      assert.deepEqual(other.map, first!.map);
      assert.deepEqual(other.arrivals.slice(0, n), first!.arrivals.slice(0, n));
    }
    assert.ok(new Set(runs.map((r) => r.score)).size > 1, 'the runs should have been flown differently');
  }
});

test('days differ, and a regular game after a daily one is random again', () => {
  const a = flyDay('2026-12-30', 1280, 720, DT, 0).arrivals;
  assert.notDeepEqual(flyDay('2026-12-31', 1280, 720, DT, 0).arrivals.slice(0, 5), a.slice(0, 5));

  let drawn = 0;
  const game = new Game(1280, 720, () => (drawn++, 0.5));
  game.start(dailyRandom('2026-12-30'));
  drawn = 0;
  game.update(DT);
  assert.equal(drawn, 0);
  game.start();
  assert.ok(drawn > 0);
});

test('the day follows UTC', () => {
  assert.equal(today(Date.parse('2026-12-30T23:59:59Z')), '2026-12-30');
  assert.equal(today(Date.parse('2026-12-31T00:30:00+01:00')), '2026-12-30');
  assert.equal(untilNext(Date.parse('2026-12-30T20:24:00Z')), '3 h 36 min');
  assert.equal(untilNext(Date.parse('2026-12-30T23:59:30Z')), '1 min');
});

test('daily links carry the date and the score', () => {
  const run = { score: 12, day: '2026-12-30' };
  const { search } = new URL(challengeLink(run));
  assert.equal(readDaily(search), run.day);
  assert.equal(readChallenge(search), 12);
  assert.match(shareText(run), /daily challenge for 30 December 2026/);
  assert.equal(readDaily('?beat=12'), null);
  for (const bad of ['?daily', '?daily=2026-02-31', '?daily=2026-13-01', '?daily=<b>']) assert.equal(readDaily(bad), '', bad);
});

test('an attempt counts for its own day only', () => {
  assert.equal(readAttempt('2026-12-30'), null);
  saveAttempt('2026-12-30', 0);
  assert.equal(readAttempt('2026-12-30'), 0);
  saveAttempt('2026-12-30', 7);
  assert.equal(readAttempt('2026-12-30'), 7);
  assert.equal(readAttempt('2026-12-31'), null);
});
