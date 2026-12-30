import { Game } from './game.ts';
import { DRONES, PAD_RADIUS } from './config.ts';
const c = document.querySelector('canvas')!;
const g = c.getContext('2d')!;
c.width = innerWidth; c.height = innerHeight;
const game = new Game(innerWidth, innerHeight);
game.add('delivery', { x: 200, y: 200 }, 0.3);
c.onpointerdown = (e) => { if (game.pointerDown(e.pointerId, e)) c.setPointerCapture(e.pointerId); };
c.onpointermove = (e) => { for (const q of e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e]) game.pointerMove(e.pointerId, q); };
c.onpointerup = (e) => game.pointerUp(e.pointerId);
Object.assign(window, { game });
let last = 0;
const line = (pts: readonly { x: number; y: number }[]) => { g.beginPath(); pts.forEach((p) => g.lineTo(p.x, p.y)); g.stroke(); };
function frame(t: number) {
  game.update(Math.min(0.05, (t - last) / 1000)); last = t;
  g.fillStyle = '#1d4a47'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = DRONES.delivery.color; g.lineWidth = 3;
  for (const p of game.pads) { g.beginPath(); g.arc(p.pos.x, p.pos.y, PAD_RADIUS, 0, 7); g.stroke(); }
  for (const s of game.strokes.values()) line(s.stroke.path.pts);
  for (const d of game.drones) {
    if (d.path) line([d.pos, ...d.path.pts.slice(d.path.indexAt(d.travelled) + 1)]);
    g.save(); g.translate(d.pos.x, d.pos.y); g.rotate(d.heading); g.fillStyle = '#ffcf3f'; g.fillRect(-14, -9, 28, 18); g.fillStyle = '#000'; g.fillRect(8, -3, 5, 6); g.restore();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
