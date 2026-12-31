import { Refused, SCORES_URL, cleanName, fetchBoard, postScore, readPlayer, savePlayer } from './board.ts';
import type { Board, Row } from './board.ts';
import { dayName } from './daily.ts';
import { plural } from './share.ts';

// With `npm run dev`, use the Worker that `wrangler dev` runs on this computer.
const URL_HERE = location.hostname === 'localhost' ? 'http://localhost:8787/scores' : SCORES_URL;

/** The day's leaderboard, and the form that puts this device's score on it. */
export class BoardPanel {
  private readonly root: HTMLElement;
  private day = '';
  private score = 0;
  /** Counts requests, so a slow answer cannot replace a newer one. */
  private turn = 0;
  private retry = (): void => {};

  constructor(root: HTMLElement) {
    this.root = root;
    this.find('#entry').addEventListener('submit', (e) => {
      e.preventDefault();
      void this.post();
    });
    this.find('#retry').addEventListener('click', () => this.retry());
  }

  hide(): void {
    this.root.hidden = true;
    this.turn++;
  }

  /** score is this device's result for the day, or null if it has not flown. */
  show(day: string, score: number | null): void {
    this.day = day;
    this.score = score ?? 0;
    this.root.hidden = false;
    const player = readPlayer();
    this.find('#entry').hidden = this.score === 0 || player.posted === day;
    this.find('#entry-label').textContent = `Put your ${plural(this.score)} on the leaderboard`;
    this.find<HTMLInputElement>('#name').value = player.name;
    this.find('#board-title').textContent = `Top 10 for ${dayName(day, true)}`;
    this.find('#ranks').replaceChildren();
    void this.load();
  }

  private load(): Promise<void> {
    this.say('Loading scores…');
    return this.ask(fetchBoard(URL_HERE, this.day, readPlayer().id), () => void this.load());
  }

  private async post(): Promise<void> {
    const name = cleanName(this.find<HTMLInputElement>('#name').value);
    if (!/[\p{L}\p{N}]/u.test(name)) return this.say('Use at least one letter or number in your name.');
    const { day, score } = this;
    const { id, posted } = readPlayer();
    savePlayer({ id, name, posted });
    const button = this.find<HTMLButtonElement>('#post');
    button.disabled = true;
    this.say('Posting your score…');
    const sent = postScore(URL_HERE, { id, day, name, score }).then((board) => {
      savePlayer({ id, name, posted: day });
      if (this.day === day) this.find('#entry').hidden = true;
      return board;
    });
    await this.ask(sent, null);
    button.disabled = false;
  }

  /** Shows the board that a request brings, or why there is none. */
  private async ask(request: Promise<Board>, retry: (() => void) | null): Promise<void> {
    const turn = ++this.turn;
    try {
      const board = await request;
      if (turn === this.turn) this.draw(board);
    } catch (err) {
      if (turn !== this.turn) return;
      this.say(err instanceof Refused ? err.message
        : retry ? 'The leaderboard could not be reached.'
        : 'Your score was not posted. Check your connection and post it again.');
      if (retry && !(err instanceof Refused)) {
        this.retry = retry;
        this.find('#retry').hidden = false;
      }
    }
  }

  private draw({ top, you }: Board): void {
    const rows = top.map((row) => this.row(row));
    // Below the top 10, the player's own row follows after a gap.
    if (you && you.rank > top.length) rows.push(this.row(you, true));
    this.find('#ranks').replaceChildren(...rows);
    this.say(you ? `You are number ${you.rank} so far.` : top.length ? '' : 'No scores yet. Yours could be the first.');
  }

  private row({ rank, name, score, you }: Row, apart = false): HTMLLIElement {
    const li = document.createElement('li');
    li.classList.toggle('you', you);
    li.classList.toggle('apart', apart);
    // textContent, never innerHTML: names are written by strangers.
    for (const value of [rank, name, score]) li.append(Object.assign(document.createElement('span'), { textContent: value }));
    if (you) li.setAttribute('aria-current', 'true');
    return li;
  }

  private say(message: string): void {
    this.find('#standing').textContent = message;
    this.find('#retry').hidden = true;
  }

  private find<T extends HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }
}
