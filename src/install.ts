/** The "add to home screen" hint at the foot of the game over panel, on phones and tablets only. */

/** Chromium's offer to install the site. Other browsers never send it, and TypeScript's DOM types leave it out. */
interface InstallEvent extends Event {
  prompt(): Promise<unknown>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
declare global {
  interface Window { installEvent?: InstallEvent | null }
}

const KEY = 'sky-jam-install';

/** Safari on an iPhone or iPad, which can only be told how. iPads call themselves Macs, but Macs have no touch
 *  screen. Other browsers there, and the ones inside apps, keep the option elsewhere or lack it. */
export const isPhoneSafari = (agent: string, touchPoints: number): boolean =>
  (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && touchPoints > 1))
  && /Version\/\S+ .*Safari\//.test(agent);

/** Keeps the browser's offer until the hint wants it. Browsers send it only to the outermost page, and
 *  only after some seconds of use, so the landing page calls this for the game that it opens in a frame. */
export function keepInstallEvent(): void {
  addEventListener('beforeinstallprompt', (e) => {
    // A computer's browser has its own install button, and the hint never shows there.
    if (!matchMedia('(pointer: coarse)').matches) return;
    e.preventDefault();
    window.installEvent = e as InstallEvent;
  });
}

/** The outermost page, or null when another site has framed the game. */
function outerPage(): Window | null {
  try {
    return top?.document ? top : null;
  } catch {
    return null;
  }
}

export class InstallHint {
  private readonly root: HTMLElement;
  private readonly host = outerPage();
  private wanted = false;
  private declined = false;

  constructor(root: HTMLElement) {
    this.root = root;
    try {
      this.declined = localStorage.getItem(KEY) === 'no';
    } catch { /* Storage can be blocked; then closing the hint lasts until the page does. */ }
    this.find('#install-add').addEventListener('click', () => void this.install());
    this.find('#install-close').addEventListener('click', () => this.decline());

    // The game's frame can go while the landing page stays, so it must let go of that page.
    const gone = new AbortController();
    if (this.host !== window) addEventListener('pagehide', () => gone.abort());
    const { signal } = gone;
    this.host?.addEventListener('beforeinstallprompt', () => this.update(), { signal });
    this.host?.addEventListener('appinstalled', () => {
      this.host!.installEvent = null;
      this.update();
    }, { signal });
  }

  show(wanted: boolean): void {
    this.wanted = wanted;
    this.update();
  }

  private update(): void {
    const { host } = this;
    const installed = !host || host.matchMedia('(display-mode: standalone)').matches
      || (host.navigator as Navigator & { standalone?: boolean }).standalone === true;
    const tip = isPhoneSafari(navigator.userAgent, navigator.maxTouchPoints);
    this.root.hidden = !this.wanted || this.declined || installed || !(tip || host.installEvent);
    this.find('#install-tip').hidden = !tip;
    this.find('#install-add').hidden = tip;
  }

  private async install(): Promise<void> {
    const event = this.host?.installEvent;
    if (!event) return;
    // Each offer opens once.
    this.host!.installEvent = null;
    await event.prompt();
    const { outcome } = await event.userChoice;
    if (outcome === 'dismissed') this.decline();
    else this.update();
  }

  private decline(): void {
    this.declined = true;
    try {
      localStorage.setItem(KEY, 'no');
    } catch { /* As above. */ }
    this.update();
  }

  private find(selector: string): HTMLElement {
    return this.root.querySelector<HTMLElement>(selector)!;
  }
}
