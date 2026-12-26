import type { BlueprintFiles } from '../blueprint/types';
import type { DesktopBridge, World } from './bridge';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/** How long the question about replacing a blueprint must be up before Save answers it, in ms. */
const READING_TIME = 1000;

interface Page {
  open(files: BlueprintFiles): boolean;
  say(text: string, isError?: boolean): void;
}

/** Lists the game's blueprints on the start screen, and saves back into the game's folder. */
export class DesktopFiles {
  private worlds: World[] = [];
  /** The blueprint being edited, as an object that is only compared. */
  private session: object | undefined;
  /** When this blueprint was last saved under each name, which lets it replace that save. */
  private readonly ours = new Map<string, number>();
  /** The name the person was last asked about replacing, and when. */
  private asked: { key: string; at: number } | undefined;
  private isSaving = false;

  private readonly worldSelect = $<HTMLSelectElement>('world');
  private readonly filter = $<HTMLInputElement>('own-search');

  constructor(
    private readonly bridge: DesktopBridge,
    private readonly page: Page,
  ) {
    document.body.classList.add('desktop');
    this.filter.oninput = () => this.showList();
    // Switching back from the game should show what was saved there in the meantime.
    addEventListener('focus', () => void this.refresh());
    void this.refresh();
    void bridge.info().then(({ gameFolder }) => {
      if (gameFolder) $('game-folder').textContent = `Satisfactory is installed in ${gameFolder}`;
    });
  }

  async refresh(): Promise<void> {
    try {
      this.worlds = await this.bridge.listWorlds();
    } catch (error) {
      console.error(error);
      this.page.say("The game's blueprint folder couldn't be read.", true);
      return;
    }
    const chosen = this.worldSelect.value;
    const isFirst = this.worldSelect.options.length === 0;
    this.worldSelect.replaceChildren(...this.worlds.map(({ name }) => new Option(name, name)));
    // Never switch to another world by itself, because Save would write there. An unknown value
    // leaves nothing chosen.
    if (!isFirst) this.worldSelect.value = chosen;
    if (chosen && !this.worldSelect.value)
      this.page.say(`The game's folder for ${chosen} is gone. Choose another world before you save.`, true);
    $('world-label').hidden = this.worlds.length === 0;
    this.showList();
  }

  private showList(): void {
    const search = this.filter.value.trim().toLowerCase();
    const nodes = this.worlds.flatMap((world) => {
      const shown = world.blueprints.filter(({ name }) => name.toLowerCase().includes(search));
      if (shown.length === 0) return [];
      const heading = document.createElement('h3');
      heading.textContent = world.name;
      return [
        heading,
        ...shown.map(({ name, modified }) => {
          const button = document.createElement('button');
          const date = document.createElement('span');
          date.className = 'muted';
          date.textContent = new Date(modified).toLocaleDateString(undefined, { dateStyle: 'medium' });
          button.append(name, date);
          button.onclick = () => void this.open(world.name, name);
          return button;
        }),
      ];
    });
    if (nodes.length === 0) {
      const empty = document.createElement('p');
      empty.textContent = search
        ? 'No blueprint has that name.'
        : 'No blueprints found. Save one in the game first, or open files from another folder.';
      nodes.push(empty);
    }
    $('own-list').replaceChildren(...nodes);
  }

  private async open(world: string, name: string): Promise<void> {
    try {
      if (this.page.open(await this.bridge.openBlueprint(world, name))) this.worldSelect.value = world;
    } catch (error) {
      console.error(error);
      this.page.say(`"${name}" couldn't be opened.`, true);
      void this.refresh();
    }
  }

  /** False if the game has no blueprint folder yet, so there is nowhere to save. */
  get hasWorlds(): boolean {
    return this.worlds.length > 0;
  }

  /**
   * Saves into the chosen world and gives its name. Undefined if the person has to do something
   * first, which the page then says. `session` stands for the opened blueprint.
   */
  async save(files: BlueprintFiles, session: object): Promise<string | undefined> {
    if (this.isSaving) return undefined;
    this.isSaving = true;
    try {
      return await this.trySave(files, session);
    } finally {
      this.isSaving = false;
    }
  }

  private async trySave(files: BlueprintFiles, session: object): Promise<string | undefined> {
    const world = this.worldSelect.value;
    if (!world) {
      this.page.say('Choose the world to save to first.', true);
      return undefined;
    }
    // Another blueprint may not replace what an earlier one saved.
    if (session !== this.session) {
      this.session = session;
      this.ours.clear();
      this.asked = undefined;
    }
    // Windows ignores case in file names.
    const key = `${world}/${files.name}`.toLowerCase();
    const lastSave = this.ours.get(key);
    const isAnswer = this.asked?.key === key;
    // The second click of a double click can't be an answer to a question nobody has read yet.
    if (isAnswer && performance.now() - this.asked!.at < READING_TIME) return undefined;
    const replace = isAnswer ? 'always' : lastSave !== undefined ? { modified: lastSave } : 'never';
    this.asked = undefined;
    const saved = await this.bridge.saveBlueprint(world, files, replace);
    if (saved === 'tooLong') {
      this.page.say("That name is too long for the game's folder. Choose a shorter one.", true);
      return undefined;
    }
    if (saved === 'exists') {
      this.asked = { key, at: performance.now() };
      this.page.say(
        `"${files.name}" ${lastSave === undefined ? 'already exists' : 'was changed outside this app'} in ${world}. Save again to replace it (a backup is kept), or change the name.`,
        true,
      );
      return undefined;
    }
    this.ours.set(key, saved.modified);
    void this.refresh();
    return world;
  }
}
