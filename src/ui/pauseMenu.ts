/** The list of choices while the game is paused. */
import { make } from './timing';

export interface PauseChoice { label: string; key?: string; run: () => void }

export class PauseMenu {
  private root: HTMLElement | null = null;

  constructor(private readonly parent: HTMLElement) {}

  get open(): boolean {
    return this.root !== null;
  }

  show(title: string, choices: PauseChoice[]): void {
    this.hide();
    this.root = make('race-card pause', this.parent, 'section');
    this.root.setAttribute('aria-label', title);
    make('', this.root, 'h1').textContent = title;
    choices.forEach(({ label, key, run }, k) => {
      const b = make(k === 0 ? 'go' : '', this.root!, 'button') as HTMLButtonElement;
      b.type = 'button';
      if (key) { make('', b, 'kbd').textContent = key; b.append(' '); }
      b.append(label);
      b.addEventListener('click', () => { b.blur(); run(); });
    });
  }

  hide(): void {
    this.root?.remove();
    this.root = null;
  }
}
