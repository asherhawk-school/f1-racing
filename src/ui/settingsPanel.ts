/** The settings card, the same one in the main menu and while paused. */
import { WheelWizard } from '../input/wheel';
import {
  ACTIONS, ACTION_NAMES, HELP_SETS, QUALITIES, VIEWS, VIEW_NAMES, USUAL_KEYS, helpSetName, keyName, saveSettings, settings,
  type Action, type HelpChoice, type Quality, type View,
} from '../settings';
import { make } from './timing';

const TABS = ['Driving help', 'Controls', 'Picture', 'Sound'] as const;
type Tab = (typeof TABS)[number];
let lastTab: Tab = 'Driving help';

export class SettingsPanel {
  readonly root: HTMLElement;
  private readonly body: HTMLElement;
  private readonly tabs: HTMLButtonElement[];
  private waitingFor: { action: Action; slot: number } | null = null;
  private wizard: WheelWizard | null = null;
  private readonly onKey = (e: KeyboardEvent) => this.catchKey(e);

  constructor(parent: HTMLElement, private readonly close: () => void) {
    this.root = make('race-card settings', parent, 'section');
    make('', this.root, 'h1').textContent = 'Settings';
    const bar = make('tabs', this.root);
    this.tabs = TABS.map((name) => {
      const b = this.button(bar, name, () => { lastTab = name; this.waitingFor = null; this.wizard = null; this.draw(); });
      return b;
    });
    this.body = make('settings-body', this.root);
    const done = this.button(this.root, 'Done', () => this.leave());
    done.className = 'go';
    window.addEventListener('keydown', this.onKey, true);
    this.draw();
  }

  leave(): void {
    window.removeEventListener('keydown', this.onKey, true);
    this.root.remove();
    this.close();
  }

  private button(parent: HTMLElement, text: string, press: () => void): HTMLButtonElement {
    const b = make('', parent, 'button') as HTMLButtonElement;
    b.type = 'button';
    b.textContent = text;
    b.addEventListener('click', () => { press(); b.blur(); });
    return b;
  }

  private changed(): void {
    saveSettings();
    this.draw();
  }

  /** A line with a name, a note and a few choices. */
  private choice<T>(name: string, note: string, all: readonly (readonly [string, T])[], now: T, pick: (v: T) => void): void {
    const row = make('set-row', this.body);
    const words = make('set-words', row);
    make('', words, 'b').textContent = name;
    if (note) make('', words, 'small').textContent = note;
    const box = make('pick-row', row);
    for (const [label, value] of all) {
      const b = this.button(box, label, () => { pick(value); this.changed(); });
      b.setAttribute('aria-pressed', String(value === now));
    }
  }

  private toggle(name: string, note: string, now: boolean, pick: (v: boolean) => void): void {
    this.choice(name, note, [['Off', false], ['On', true]], now, pick);
  }

  private slider(name: string, note: string, now: number, max: number, pick: (v: number) => void, min = 0): void {
    const row = make('set-row', this.body);
    const words = make('set-words', row);
    make('', words, 'b').textContent = name;
    if (note) make('', words, 'small').textContent = note;
    const box = make('set-slide', row);
    const input = make('', box, 'input') as HTMLInputElement;
    Object.assign(input, { type: 'range', min: String(min), max: String(max), step: '0.05', value: String(now) });
    input.setAttribute('aria-label', name);
    const shown = make('', box, 'span');
    const show = () => { shown.textContent = `${Math.round(Number(input.value) * 100)}%`; };
    show();
    input.addEventListener('input', () => { show(); pick(Number(input.value)); saveSettings(); });
    input.addEventListener('change', () => input.blur());
  }

  private draw(): void {
    this.tabs.forEach((b, k) => b.setAttribute('aria-pressed', String(TABS[k] === lastTab)));
    this.body.replaceChildren();
    if (lastTab === 'Driving help') this.drawHelp();
    else if (lastTab === 'Controls') this.drawControls();
    else if (lastTab === 'Picture') this.drawPicture();
    else this.drawSound();
  }

  private drawHelp(): void {
    const { help } = settings;
    const set = helpSetName(help);
    this.choice('Quick choice', 'None of this adds grip or power', Object.keys(HELP_SETS).map((k) => [k, k] as const), set ?? '', (k) => Object.assign(help, HELP_SETS[k as keyof typeof HELP_SETS]));
    const on = <K extends keyof HelpChoice>(key: K) => (v: HelpChoice[K]) => { help[key] = v; };
    this.toggle('Steering help', 'Follows the road. Left and right move you across it', help.steer, on('steer'));
    this.toggle('Brakes for you', 'Slows down for corners', help.autoBrake, on('autoBrake'));
    this.choice('Racing line', 'Green go, yellow lift, red brake', [['Off', 'off'], ['Corners', 'corners'], ['Full', 'full']] as const, help.line, on('line'));
    this.choice('Traction control', 'Less wheelspin', [['Off', 0], ['Low', 1], ['High', 2]] as const, help.traction, on('traction'));
    this.toggle('Brake help', 'Keeps the wheels from locking', help.brakes, on('brakes'));
    this.toggle('Slide help', 'Steers against a slide', help.slide, on('slide'));
    this.choice('Gears', 'Shifting by hand is never faster', [['Automatic', false], ['By hand', true]] as const, help.manual, on('manual'));
    this.choice('In the pits', '', [['You drive', false], ['The crew drives', true]] as const, help.pits, on('pits'));
  }

  private drawControls(): void {
    if (this.wizard) {
      const box = make('wizard', this.body);
      make('', box, 'b').textContent = this.wizard.words;
      const row = make('pick-row', box);
      if (this.wizard.optional) this.button(row, 'My wheel has no paddles', () => { this.wizard!.skip(); });
      this.button(row, 'Stop', () => { this.wizard = null; this.draw(); });
      return;
    }
    const keys = make('key-list', this.body);
    for (const action of ACTIONS) {
      const row = make('', keys);
      make('', row, 'span').textContent = ACTION_NAMES[action];
      const box = make('', row, 'span');
      settings.keys[action].forEach((code, slot) => {
        const waiting = this.waitingFor?.action === action && this.waitingFor.slot === slot;
        const b = this.button(box, waiting ? 'Press a key' : keyName(code), () => { this.waitingFor = { action, slot }; this.draw(); });
        b.classList.toggle('waiting', waiting);
        b.setAttribute('aria-label', `Key for ${ACTION_NAMES[action]}: ${keyName(code)}`);
      });
    }
    const tools = make('pick-row', this.body);
    this.button(tools, 'Usual keys', () => { settings.keys = structuredClone(USUAL_KEYS); this.changed(); });
    this.button(tools, settings.wheel ? 'Set up the steering wheel again' : 'Set up a steering wheel', () => { this.wizard = new WheelWizard(); this.draw(); this.watchWheel(); });
    if (settings.wheel) this.button(tools, 'Forget the wheel', () => { settings.wheel = null; this.changed(); });
    this.slider('Steering speed, keyboard', '', settings.steering.keys, 2, (v) => { settings.steering.keys = v; }, 0.4);
    this.slider('Steering speed, controller', '', settings.steering.pad, 2, (v) => { settings.steering.pad = v; }, 0.4);
    if (settings.wheel) this.slider('Steering speed, wheel', 'Higher needs less turning', settings.steering.wheel, 2, (v) => { settings.steering.wheel = v; }, 0.4);
  }

  private watchWheel(): void {
    const look = () => {
      const { wizard } = this;
      if (!wizard || !this.root.isConnected) return;
      const words = wizard.words;
      wizard.look();
      if (wizard.done) {
        settings.wheel = wizard.done;
        this.wizard = null;
        this.changed();
        return;
      }
      if (wizard.words !== words) this.draw();
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }

  private drawPicture(): void {
    const names: Record<Quality, string> = { auto: 'Automatic', low: 'Low', medium: 'Medium', high: 'High' };
    this.choice('Quality', 'Automatic lowers the detail when the game is not smooth', QUALITIES.map((q) => [names[q], q] as const), settings.quality, (v) => { settings.quality = v; });
    this.choice('View', `${keyName(settings.keys.view[0])} changes it while driving`, VIEWS.map((v) => [VIEW_NAMES[v], v] as const), settings.view, (v: View) => { settings.view = v; });
    this.choice('Speed in', '', [['km/h', 'km/h'], ['mph', 'mph']] as const, settings.units, (v) => { settings.units = v; });
    this.slider('Camera shake', '', settings.shake, 1.5, (v) => { settings.shake = v; });
  }

  private drawSound(): void {
    const { volume } = settings;
    this.slider('Everything', '', volume.all, 1, (v) => { volume.all = v; });
    this.slider('Engines', '', volume.engine, 1, (v) => { volume.engine = v; });
    this.slider('Tires and curbs', '', volume.tires, 1, (v) => { volume.tires = v; });
    this.slider('Wind, rain and crowd', '', volume.around, 1, (v) => { volume.around = v; });
  }

  private catchKey(e: KeyboardEvent): void {
    // While the card is open, no key reaches the game.
    if (this.waitingFor) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.code !== 'Escape') {
        const { action, slot } = this.waitingFor;
        // A key can only do one thing, so whoever had it gets the key this one replaces.
        const old = settings.keys[action][slot];
        for (const a of ACTIONS) settings.keys[a] = settings.keys[a].map((k) => (k === e.code ? old : k));
        settings.keys[action][slot] = e.code;
        saveSettings();
      }
      this.waitingFor = null;
      this.draw();
      return;
    }
    if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); this.leave(); }
    else if (e.code !== 'Tab' && e.code !== 'Enter' && e.code !== 'Space' && !e.code.startsWith('Arrow')) e.stopImmediatePropagation();
    else e.stopPropagation();
  }
}
