import { paintCard } from './card.ts';
import type { Game } from './game.ts';
import { challengeLink, plural, shareText, whatsAppLink, xLink } from './share.ts';

/** The share controls on the game over panel. */
export class SharePanel {
  private readonly root: HTMLElement;
  private score = 0;
  private card: File | null = null;
  private cardUrl = '';

  constructor(root: HTMLElement) {
    this.root = root;
    // Phones and some desktops have a share sheet; the links below it work everywhere.
    this.find('#send').hidden = !navigator.share;
    this.find('#send').addEventListener('click', () => void this.send());
    this.find('#copy').addEventListener('click', () => void this.copy());
  }

  /** Paints the card straight away: a share sheet only opens directly from a tap, with no time to draw. */
  show(game: Game): void {
    const { score } = game;
    this.root.hidden = score === 0;
    if (score === 0) return;
    this.score = score;
    this.card = null;
    this.say('');
    this.find<HTMLAnchorElement>('#x').href = xLink(score);
    this.find<HTMLAnchorElement>('#whatsapp').href = whatsAppLink(score);

    const shot = this.find<HTMLImageElement>('#shot');
    const save = this.find<HTMLAnchorElement>('#save');
    shot.hidden = save.hidden = true;
    paintCard(game).toBlob((blob) => {
      if (!blob) return;
      this.card = new File([blob], `drone-control-${score}.png`, { type: 'image/png' });
      URL.revokeObjectURL(this.cardUrl);
      this.cardUrl = URL.createObjectURL(blob);
      shot.src = save.href = this.cardUrl;
      shot.alt = `Score card: ${plural(score)} landed, with the routes flown`;
      save.download = this.card.name;
      shot.hidden = save.hidden = false;
    }, 'image/png');
  }

  private async send(): Promise<void> {
    const text = shareText(this.score);
    const url = challengeLink(this.score);
    // Some apps drop the url field when a picture is attached, so there it goes in the text.
    const picture = this.card && { files: [this.card], text: `${text} ${url}` };
    try {
      await navigator.share(picture && navigator.canShare?.(picture) ? picture : { text, url });
    } catch (err) {
      // Closing the share sheet is not a failure.
      if ((err as Error).name !== 'AbortError') this.say('Sharing did not open. Use one of the buttons above instead.');
    }
  }

  private async copy(): Promise<void> {
    const link = challengeLink(this.score);
    try {
      await navigator.clipboard.writeText(link);
      this.say('Link copied. Whoever opens it plays to beat your score.');
    } catch {
      this.say(`Copy this link: ${link}`);
    }
  }

  private say(message: string): void {
    this.find('#shared').textContent = message;
  }

  private find<T extends HTMLElement>(selector: string): T {
    return this.root.querySelector<T>(selector)!;
  }
}
