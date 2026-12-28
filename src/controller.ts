/**
 * All HDR decisions live here. Steam and Decky are reached only through `Deps`,
 * so this file can be tested without either.
 *
 * The plugin only overrides HDR while a game with a profile is in charge, and
 * afterwards puts back what was there before. If HDR no longer has the value the
 * profile set, the user used Steam's toggle and their choice is left alone.
 * Values are compared only when a game or display event happens.
 */
import { emptySettings, parseSettings, Profile, Settings } from "./settings";

export interface DisplayInfo {
  key: string;
  name: string;
  internal: boolean;
  hdrCapable: boolean;
}

export interface Deps {
  /** Steam's HDR setting for the current display; undefined if not readable. */
  readHdr(): boolean | undefined;
  writeHdr(on: boolean): unknown;
  /** The display in use; null if it can't be determined. */
  readDisplay(): Promise<DisplayInfo | null>;
  getRunningApps(): string[];
  load(): Promise<unknown>;
  save(settings: Settings): Promise<unknown>;
  log(message: string): void;
}

export type InactiveReason = "loading" | "load-failed" | "switching" | "unknown" | "internal" | "internal-no-hdr" | "no-hdr" | "hdr-unreadable";

export interface Snapshot {
  inactive: InactiveReason | null;
  /** The current HDR value; undefined while inactive. */
  hdr: boolean | undefined;
  /** The game whose profile applies: the one launched last. */
  game: {
    appId: string;
    profile: Profile | undefined;
    /** Steam's toggle was used, so the profile is left alone until the next launch. */
    paused: boolean;
  } | null;
  profiles: Record<string, Profile>;
}

interface Game {
  appId: string;
  actionId?: number;
  launching: boolean;
  /** The user used Steam's toggle during this game, so its profile is left alone until next launch. */
  released: boolean;
}

export const TIMING = {
  /** Time for Steam to load the new display's settings. */
  settle: 2000,
  /** How long after a write Steam's setting may still show the old value. */
  write: 3000,
  /** How long a finished launch action may take to show up as a running app. */
  launchGrace: 15000,
};

const sameDisplay = (a: DisplayInfo | null, b: DisplayInfo | null) =>
  a?.key === b?.key && a?.internal === b?.internal && a?.hdrCapable === b?.hdrCapable;

export class HdrController {
  private settings = emptySettings();
  private games: Game[] = [];
  private display: DisplayInfo | null = null;
  /** The game whose profile is in effect on this display, and the value it asked for. */
  private owner: { appId: string; value: boolean } | null = null;
  private pending: { value: boolean; until: number } | null = null;
  private ready = false;
  private loadFailed = false;
  private settling = false;
  /** Counts display changes, so a superseded settle does nothing. */
  private generation = 0;
  private disposed = false;
  private settleTimer?: ReturnType<typeof setTimeout>;
  private graceTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private queue: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();

  constructor(private deps: Deps) {}

  async start(): Promise<void> {
    let raw: unknown;
    try {
      raw = await this.deps.load();
    } catch (e) {
      // Without the saved state we could overwrite profiles or forget what to restore.
      this.loadFailed = true;
      this.deps.log(`Couldn't load settings, HDR won't be changed: ${e}`);
      this.notify();
      return;
    }
    const display = await this.readDisplay();
    if (this.disposed) return;
    this.settings = parseSettings(raw);
    this.display = display;
    this.reconcileRunning();
    this.ready = true;
    this.deps.log(`Started: display=${JSON.stringify(display)} hdr=${this.deps.readHdr()}`);
    await this.apply();
  }

  /** Puts HDR back and stops. Safe to call while Steam is shutting down. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    clearTimeout(this.settleTimer);
    this.graceTimers.forEach(clearTimeout);
    this.graceTimers.clear();

    if (this.inactiveReason() !== null) return;
    const key = this.display!.key;
    const previous = this.settings.restore[key];
    if (previous === undefined || this.current() === previous) return;
    this.deps.log(`Unloading, restoring HDR=${previous}`);
    // The entry is only removed once Steam accepted the write; otherwise the next start restores again.
    Promise.resolve(this.deps.writeHdr(previous))
      .then((ok) => {
        if (ok === false) return;
        delete this.settings.restore[key];
        return this.save();
      })
      .catch((e) => this.deps.log(`Restore failed: ${e}`));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  snapshot(): Snapshot {
    const game = this.games[this.games.length - 1];
    const inactive = this.inactiveReason();
    const profile = game && this.settings.profiles[game.appId];
    // A toggle not yet seen by a game or display event is shown already, without acting on it.
    const toggled = game && this.owner?.appId === game.appId && this.current() !== this.owner.value;
    return {
      inactive,
      hdr: inactive === null ? this.current() : undefined,
      game: game
        ? { appId: game.appId, profile, paused: inactive === null && !!profile && (game.released || !!toggled) }
        : null,
      profiles: this.settings.profiles,
    };
  }

  // ----- panel -----

  /** For when the panel opens: tries again if the display couldn't be read earlier. */
  refresh(): Promise<void> {
    return this.display === null ? this.apply() : this.queue;
  }

  setProfile(appId: string, hdr: boolean, name: string): Promise<void> {
    return this.editProfile(appId, () => (this.settings.profiles[appId] = { hdr, name }));
  }

  removeProfile(appId: string): Promise<void> {
    return this.editProfile(appId, () => delete this.settings.profiles[appId]);
  }

  // ----- game events -----

  launchStarted(actionId: number, appId: string): Promise<void> {
    this.deps.log(`Launch started: ${appId} (action ${actionId})`);
    const game = this.games.find((g) => g.appId === appId);
    if (game) {
      if (game.launching) game.actionId = actionId;
      return this.queue;
    }
    this.games.push({ appId, actionId, launching: true, released: false });
    this.notify();
    return this.apply();
  }

  /** The launch action is over, successfully or not. Wait a moment to find out which. */
  launchEnded(actionId: number): void {
    if (!this.games.some((g) => g.launching && g.actionId === actionId)) return;
    clearTimeout(this.graceTimers.get(actionId));
    this.graceTimers.set(
      actionId,
      setTimeout(() => {
        this.graceTimers.delete(actionId);
        const game = this.games.find((g) => g.launching && g.actionId === actionId);
        if (!game) return;
        if (this.deps.getRunningApps().includes(game.appId)) {
          game.launching = false;
        } else {
          this.deps.log(`Launch failed: ${game.appId}`);
          this.games = this.games.filter((g) => g !== game);
        }
        this.notify();
        void this.apply();
      }, TIMING.launchGrace),
    );
  }

  appStarted(appId: string): Promise<void> {
    this.deps.log(`App running: ${appId}`);
    const game = this.games.find((g) => g.appId === appId);
    if (game) game.launching = false;
    else this.games.push({ appId, launching: false, released: false });
    this.notify();
    return this.apply();
  }

  appStopped(appId: string): Promise<void> {
    this.deps.log(`App stopped: ${appId}`);
    this.games = this.games.filter((g) => g.appId !== appId);
    this.notify();
    return this.apply();
  }

  /** For events that don't say which app changed (non-Steam games report app ID 0). */
  syncRunning(): Promise<void> {
    this.reconcileRunning();
    this.notify();
    return this.apply();
  }

  // ----- display events -----

  async displayChanged(): Promise<void> {
    const display = await this.readDisplay();
    // A momentary "no display" during a mode switch is not a change worth reacting to.
    if (!this.ready || this.disposed || display === null || sameDisplay(display, this.display)) return;
    this.settle(display);
  }

  async resume(): Promise<void> {
    const display = await this.readDisplay();
    if (!this.ready || this.disposed) return;
    this.settle(display ?? this.display);
  }

  // ----- internals -----

  private settle(display: DisplayInfo | null): void {
    this.deps.log(`Display changing: ${JSON.stringify(display)}`);
    // Another display has its own HDR value; a change there says nothing about the user.
    if (!sameDisplay(display, this.display)) this.owner = null;
    this.display = display;
    this.settling = true;
    this.pending = null;
    clearTimeout(this.settleTimer);
    const generation = ++this.generation;
    this.notify();
    this.settleTimer = setTimeout(async () => {
      const now = await this.readDisplay();
      if (this.disposed || generation !== this.generation) return;
      if (now !== null && !sameDisplay(now, this.display)) return this.settle(now);
      this.settling = false;
      this.deps.log(`Display settled: hdr=${this.deps.readHdr()}`);
      this.notify();
      await this.apply();
    }, TIMING.settle);
  }

  private inactiveReason(): InactiveReason | null {
    if (this.loadFailed) return "load-failed";
    if (!this.ready) return "loading";
    if (this.settling) return "switching";
    if (!this.display) return "unknown";
    if (this.display.internal) return this.display.hdrCapable ? "internal" : "internal-no-hdr";
    if (!this.display.hdrCapable) return "no-hdr";
    if (this.deps.readHdr() === undefined) return "hdr-unreadable";
    return null;
  }

  private canAct(): boolean {
    return !this.disposed && this.inactiveReason() === null;
  }

  /** The HDR value in effect, including a write Steam hasn't reflected yet. */
  private current(): boolean | undefined {
    return this.pending && Date.now() <= this.pending.until ? this.pending.value : this.deps.readHdr();
  }

  /** Runs reconciliations one after another; each one looks at the latest state. */
  private apply(): Promise<void> {
    this.queue = this.queue
      .then(() => this.reconcile())
      .catch((e) => this.deps.log(`HDR update failed: ${e}`));
    return this.queue;
  }

  private async reconcile(): Promise<void> {
    if (!this.ready || this.disposed || this.settling) return;
    if (this.display === null) this.display = await this.readDisplay();
    if (!this.canAct()) return this.notify();

    const key = this.display!.key;
    const restore = this.settings.restore;
    let dirty = false;

    if (this.owner && this.current() !== this.owner.value) {
      // A display switch changes the value too, so make sure that isn't what happened.
      const display = await this.readDisplay();
      if (!this.canAct() || display === null) return;
      if (!sameDisplay(display, this.display)) return this.settle(display);
      this.deps.log("HDR was toggled in Steam, leaving it alone");
      const game = this.games.find((g) => g.appId === this.owner!.appId);
      if (game) game.released = true;
      this.owner = null;
      dirty = key in restore;
      delete restore[key];
    }
    const game = this.games[this.games.length - 1];
    const profile = game && !game.released ? this.settings.profiles[game.appId] : undefined;
    const current = this.current()!;
    const target = profile ? profile.hdr : (restore[key] ?? current);

    if (profile && !(key in restore) && target !== current) {
      restore[key] = current;
      // Saved before the write, so a crash in between can't lose what to put back.
      await this.save();
      dirty = false;
      if (!this.canAct() || this.display!.key !== key) return;
    }
    this.write(target);
    this.owner = profile ? { appId: game.appId, value: target } : null;
    if (restore[key] === target) {
      delete restore[key];
      dirty = true;
    }
    if (dirty) await this.save();
    this.notify();
  }

  private write(value: boolean): void {
    if (value === this.current()) return;
    this.deps.log(`Setting HDR=${value}`);
    this.pending = { value, until: Date.now() + TIMING.write };
    // Not awaited: a game may be about to read the value.
    Promise.resolve(this.deps.writeHdr(value)).catch((e) => {
      this.pending = null;
      this.deps.log(`Couldn't set HDR: ${e}`);
    });
  }

  private async editProfile(appId: string, edit: () => void): Promise<void> {
    if (!this.ready) return;
    // First notice a use of Steam's toggle, which the edit is about to supersede.
    await this.apply();
    edit();
    const game = this.games.find((g) => g.appId === appId);
    if (game) game.released = false;
    if (this.owner?.appId === appId) this.owner = null;
    this.notify();
    await this.save();
    await this.apply();
  }

  private reconcileRunning(): void {
    const running = this.deps.getRunningApps();
    this.games = this.games.filter((g) => g.launching || running.includes(g.appId));
    for (const appId of running) {
      const game = this.games.find((g) => g.appId === appId);
      if (game) game.launching = false;
      else this.games.push({ appId, launching: false, released: false });
    }
  }

  private async save(): Promise<void> {
    try {
      await this.deps.save(structuredClone(this.settings));
    } catch (e) {
      this.deps.log(`Couldn't save settings: ${e}`);
    }
  }

  private async readDisplay(): Promise<DisplayInfo | null> {
    try {
      return await this.deps.readDisplay();
    } catch (e) {
      this.deps.log(`Couldn't read the display: ${e}`);
      return null;
    }
  }

  private notify(): void {
    this.listeners.forEach((l) => l());
  }
}
