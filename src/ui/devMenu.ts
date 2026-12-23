/** Sliders for every number in config.ts, saved between visits. */
import GUI from 'lil-gui';
import { configTable, defaultConfig, type Config } from '../config';

const SAVE_KEY = 'f1-racing.tuning.v1';
type Loose = Record<string, Record<string, number>>;

/** Only the numbers that differ from config.ts. */
function changed(config: Config): Loose {
  const base = defaultConfig() as Loose;
  const out: Loose = {};
  for (const [group, values] of Object.entries(config as Loose)) {
    for (const [key, value] of Object.entries(values)) {
      if (value !== base[group][key]) (out[group] ??= {})[key] = value;
    }
  }
  return out;
}

/** config.ts plus whatever was changed with the sliders last time. */
export function loadConfig(): Config {
  const config = defaultConfig();
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? '{}') as Loose;
    for (const [group, values] of Object.entries(saved)) {
      for (const [key, value] of Object.entries(values)) {
        if (typeof (config as Loose)[group]?.[key] === 'number' && Number.isFinite(value)) (config as Loose)[group][key] = value;
      }
    }
  } catch {
    // A damaged save just means default numbers.
  }
  return config;
}

const words = (key: string) => key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).replace(/ [A-Z]/g, (c) => c.toLowerCase());

export interface DevActions {
  frameLimit: { fps: number };
  /** Buttons that make the test driver take over. */
  tests: { name: string; run: () => void }[];
  /** Called after any number changes. */
  changed: () => void;
}

export class DevMenu {
  private readonly gui: GUI;
  private open = false;

  constructor(parent: HTMLElement, config: Config, actions: DevActions) {
    const gui = (this.gui = new GUI({ container: parent, title: 'Developer menu' }));
    gui.domElement.classList.add('root');

    const tests = gui.addFolder('Watch the test driver');
    for (const t of actions.tests) tests.add({ run: t.run }, 'run').name(t.name);
    gui.add(actions.frameLimit, 'fps', { 'No limit': 0, '60 fps': 60, '30 fps': 30 }).name('Frame rate limit');

    const loose = config as Loose;
    for (const [group, entries] of Object.entries(configTable)) {
      const folder = gui.addFolder(words(group)).close();
      for (const [key, [, min, max, step, help]] of Object.entries(entries)) {
        folder.add(loose[group], key, min, max, step).name(words(key)).domElement.title = help;
      }
    }
    const save = () => {
      localStorage.setItem(SAVE_KEY, JSON.stringify(changed(config)));
      actions.changed();
    };
    gui.onFinishChange(save);
    gui.add({
      copy: () => void navigator.clipboard.writeText(JSON.stringify(changed(config), null, 2)).catch(() => undefined),
    }, 'copy').name('Copy changed numbers');
    gui.add({
      reset: () => {
        const base = defaultConfig() as Loose;
        for (const group of Object.keys(base)) Object.assign(loose[group], base[group]);
        localStorage.removeItem(SAVE_KEY);
        gui.controllersRecursive().forEach((c) => c.updateDisplay());
        actions.changed();
      },
    }, 'reset').name('Reset all to config.ts');
    // Buttons keep keyboard focus after a click, which would make Space press them again while driving.
    gui.domElement.addEventListener('click', () => {
      if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
    });
    gui.hide();
  }

  toggle(): void {
    this.open = !this.open;
    this.gui.show(this.open);
  }
}
