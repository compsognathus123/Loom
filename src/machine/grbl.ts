import { encoder, sleep, type Transport } from './transport';

export type GrblState =
  | 'offline'
  | 'idle'
  | 'run'
  | 'jog'
  | 'hold'
  | 'alarm'
  | 'door'
  | 'unknown';

export interface MachineStatus {
  state: GrblState;
  wpos: { x: number; y: number; z: number } | null;
  mpos: { x: number; y: number; z: number } | null;
  feed: number;
  spindle: number;
  version: string;
  settings: Map<number, number>;
}

export class CancelledError extends Error {
  constructor(message = 'Stopped') {
    super(message);
    this.name = 'CancelledError';
  }
}

interface Pending {
  line: string;
  resolve: () => void;
  reject: (e: Error) => void;
}

const RX_CAPACITY = 120;
const POLL_MS = 220;

/**
 * Line-oriented GRBL sender with character-counting flow control.
 * One instance per connection.
 */
export class GrblController {
  status: MachineStatus = {
    state: 'offline',
    wpos: null,
    mpos: null,
    feed: 0,
    spindle: 0,
    version: '',
    settings: new Map(),
  };

  onStatus?: (s: MachineStatus) => void;
  onLine?: (line: string) => void;
  onError?: (message: string) => void;

  private rx = '';
  private queue: Pending[] = [];
  private head = 0;
  private pending: Pending[] = [];
  private inFlight = 0;
  private pumping = false;
  private pollId: number | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private bannerWaiters: Array<() => void> = [];
  private statusWaiters: Array<() => void> = [];
  private bannerSeen = false;
  private collecting: Map<number, number> | null = null;
  private connected = false;
  private aborted = false;

  constructor(private transport: Transport) {
    transport.onData((t) => this.feed(t));
  }

  get isConnected(): boolean {
    return this.connected;
  }

  get maxS(): number {
    return this.status.settings.get(30) ?? 1000;
  }

  get position(): { x: number; y: number } {
    const p = this.status.wpos ?? this.status.mpos;
    return p ? { x: p.x, y: p.y } : { x: 0, y: 0 };
  }

  /** Ask for a fresh status report and wait for it (or a short timeout). */
  async queryPosition(timeoutMs = 500): Promise<{ x: number; y: number }> {
    if (!this.connected) return this.position;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      this.statusWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
      void this.writeRaw('?');
    });
    return this.position;
  }

  async connect(): Promise<void> {
    await this.transport.open(115200);
    this.connected = true;
    this.bannerSeen = false;
    this.status = { ...this.status, state: 'unknown', wpos: null, mpos: null };
    this.emitStatus();
    // 1) Talk to the controller as it is — no reboot if it is already awake.
    //    (Many boards greet with a banner right after the port opens, or answer `?` directly.)
    let alive = await this.waitForBanner(900).then(() => true).catch(() => false);
    if (!alive) alive = await this.probe(900);
    if (!alive) {
      // 2) Silent: soft reset with Ctrl-X. GRBL answers with a fresh banner.
      await this.writeRaw('\x18');
      alive = await this.waitForBanner(1500).then(() => true).catch(() => false);
      if (!alive) alive = await this.probe(900);
    }
    if (!alive) {
      // 3) Last resort: pulse DTR/RTS (hard reset) and try once more.
      try {
        await this.transport.pulseReset?.();
      } catch {
        /* ignore */
      }
      await sleep(250);
      await this.writeRaw('\x18');
      alive = await this.waitForBanner(1800).then(() => true).catch(() => false);
      if (!alive) alive = await this.probe(900);
    }
    if (!alive) {
      await this.transport.close().catch(() => undefined);
      this.connected = false;
      this.status = { ...this.status, state: 'offline' };
      this.emitStatus();
      throw new Error(
        'No answer from the controller. Is the laser powered on and the USB cable connected? GRBL needs 115200 baud.',
      );
    }
    try {
      await this.readSettings();
    } catch {
      this.onLine?.('warning: could not read controller settings');
    }
    this.startPolling();
    await this.writeRaw('?');
  }

  private async probe(timeoutMs = 2500): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      this.statusWaiters.push(() => {
        clearTimeout(timer);
        resolve(true);
      });
      void this.writeRaw('?');
    });
  }

  private waitForBanner(ms: number): Promise<void> {
    if (this.bannerSeen) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Timed out waiting for GRBL banner')),
        ms,
      );
      this.bannerWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  /** Read all `$$` EEPROM settings from the controller on demand. */
  async readSettingsNow(): Promise<Map<number, number>> {
    if (!this.connected) throw new Error('Not connected');
    const map = new Map<number, number>();
    this.collecting = map;
    try {
      await this.send('$$');
    } finally {
      this.collecting = null;
    }
    this.status = { ...this.status, settings: map };
    this.emitStatus();
    return map;
  }

  private async readSettings(): Promise<void> {
    const map = await this.readSettingsNow();
    if (map.get(32) !== 1) {
      try {
        await this.send('$32=1');
        map.set(32, 1);
        this.onLine?.('laser mode enabled ($32=1)');
      } catch {
        this.onLine?.('warning: could not enable laser mode ($32)');
      }
    }
    // Build info gives the firmware version even when no boot banner was printed
    try {
      await this.send('$I');
    } catch {
      /* optional */
    }
    this.emitStatus();
  }

  private startPolling(): void {
    this.stopPolling();
    this.pollId = window.setInterval(() => {
      if (this.connected) void this.writeRaw('?');
    }, POLL_MS);
  }

  private stopPolling(): void {
    if (this.pollId !== null) {
      window.clearInterval(this.pollId);
      this.pollId = null;
    }
  }

  private emitStatus(): void {
    this.onStatus?.(this.status);
  }

  private writeRaw(text: string): Promise<void> {
    const data = encoder.encode(text);
    const p = this.writeChain.then(() => this.transport.write(data));
    this.writeChain = p.catch(() => undefined);
    return p;
  }

  send(line: string): Promise<void> {
    if (!this.connected) return Promise.reject(new Error('Not connected'));
    return new Promise<void>((resolve, reject) => {
      this.queue.push({ line, resolve, reject });
      void this.pump();
    });
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.head < this.queue.length) {
        const c = this.queue[this.head];
        const size = c.line.length + 1;
        if (this.inFlight + size > RX_CAPACITY) break;
        this.head++;
        this.pending.push(c);
        this.inFlight += size;
        try {
          await this.writeRaw(c.line + '\n');
        } catch (e) {
          this.onError?.(`USB write failed: ${(e as Error).message}`);
          this.abortQueue(new Error('USB connection lost'));
          break;
        }
      }
      if (this.head > 256) {
        this.queue = this.queue.slice(this.head);
        this.head = 0;
      }
    } finally {
      this.pumping = false;
    }
  }

  private abortQueue(err: Error, dropPending = true): void {
    this.aborted = true;
    for (let i = this.head; i < this.queue.length; i++) this.queue[i].reject(err);
    this.queue = [];
    this.head = 0;
    if (dropPending) {
      for (const p of this.pending) p.reject(err);
      this.pending = [];
      this.inFlight = 0;
    }
  }

  /** Stream a whole program with flow control. Resolves when the last ok lands. */
  async stream(
    lines: string[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<void> {
    this.aborted = false;
    let done = 0;
    const promises: Array<Promise<void>> = [];
    for (const line of lines) {
      if (this.aborted) break;
      promises.push(
        this.send(line).then(() => {
          done++;
          onProgress?.(done, lines.length);
        }),
      );
    }
    const results = await Promise.allSettled(promises);
    const failed = results.find(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    if (failed) throw failed.reason;
  }

  private feed(text: string): void {
    this.rx += text;
    for (;;) {
      if (this.rx.startsWith('<')) {
        const end = this.rx.indexOf('>');
        if (end < 0) return;
        const msg = this.rx.slice(1, end);
        this.rx = this.rx.slice(end + 1);
        this.handleStatus(msg);
        continue;
      }
      const nl = this.rx.search(/[\r\n]/);
      if (nl < 0) return;
      const line = this.rx.slice(0, nl).trim();
      this.rx = this.rx.slice(nl + 1);
      if (line) this.handleLine(line);
    }
  }

  private handleStatus(msg: string): void {
    const parts = msg.split('|');
    const head = parts[0].split(':')[0].toLowerCase();
    let state: GrblState = 'unknown';
    if (head.startsWith('idle')) state = 'idle';
    else if (head.startsWith('run')) state = 'run';
    else if (head.startsWith('jog')) state = 'jog';
    else if (head.startsWith('hold')) state = 'hold';
    else if (head.startsWith('alarm')) state = 'alarm';
    else if (head.startsWith('door')) state = 'door';

    const parse = (s: string): { x: number; y: number; z: number } => {
      const v = s.split(',').map(Number);
      return { x: v[0] || 0, y: v[1] || 0, z: v[2] || 0 };
    };
    let wpos = this.status.wpos;
    let mpos = this.status.mpos;
    let feed = this.status.feed;
    let spindle = this.status.spindle;
    for (const p of parts) {
      if (p.startsWith('WPos:')) wpos = parse(p.slice(5));
      else if (p.startsWith('MPos:')) mpos = parse(p.slice(5));
      else if (p.startsWith('FS:')) {
        const v = p.slice(3).split(',').map(Number);
        feed = v[0] || 0;
        spindle = v[1] || 0;
      }
    }
    this.status = { ...this.status, state, wpos, mpos, feed, spindle };
    if (this.statusWaiters.length) {
      const waiters = this.statusWaiters;
      this.statusWaiters = [];
      for (const w of waiters) w();
    }
    this.emitStatus();
  }

  private handleLine(line: string): void {
    this.onLine?.(line);
    if (line.startsWith('Grbl')) {
      const v = line.match(/Grbl\s+([\d.a-zA-Z]+)/);
      this.status = { ...this.status, version: v?.[1] ?? '' };
      this.bannerSeen = true;
      const waiters = this.bannerWaiters;
      this.bannerWaiters = [];
      for (const w of waiters) w();
      return;
    }
    if (line.startsWith('[VER:')) {
      // $I build info, e.g. [VER:1.1h.20190825:] — supplies the version when there was no banner
      const v = line.match(/\[VER:([0-9]+\.[0-9]+[a-zA-Z]?)/);
      if (v && !this.status.version) {
        this.status = { ...this.status, version: v[1] };
        this.emitStatus();
      }
      return;
    }
    if (line === 'ok') {
      const p = this.pending.shift();
      if (p) {
        this.inFlight -= p.line.length + 1;
        p.resolve();
        void this.pump();
      }
      return;
    }
    if (line.startsWith('error:')) {
      const code = line.slice(6).trim();
      // error:7 (EEPROM read failed) is a boot notice on many GRBL boards: GRBL carries
      // on with default settings, so it must not abort a command or the job queue.
      if (code === '7') {
        this.onLine?.('error:7 — EEPROM read failed, using default settings');
        return;
      }
      const p = this.pending.shift();
      const err = new Error(`Controller rejected "${p?.line ?? ''}" (${line})`);
      if (p) {
        this.inFlight -= p.line.length + 1;
        p.reject(err);
      }
      this.onError?.(`Laser controller error: ${line}`);
      // keep already-sent lines in flight so the ok/error stream stays in sync
      this.abortQueue(err, false);
      return;
    }
    if (line.startsWith('ALARM:')) {
      this.status = { ...this.status, state: 'alarm' };
      this.emitStatus();
      this.onError?.(
        `${line} — the machine is in alarm. Check it, then press Unlock before moving.`,
      );
      this.abortQueue(new CancelledError('Alarm'));
      return;
    }
    if (line.startsWith('$') && this.collecting) {
      const m = line.match(/^\$(\d+)=([-\d.]+)/);
      if (m) this.collecting.set(Number(m[1]), Number(m[2]));
      return;
    }
    if (line.startsWith('[MSG:')) return;
  }

  softReset(): void {
    this.bannerSeen = false;
    this.abortQueue(new CancelledError('Stopped'));
    this.pending = [];
    this.inFlight = 0;
    void this.writeRaw('\x18');
    this.status = { ...this.status, state: 'unknown' };
    this.emitStatus();
  }

  pause(): void {
    void this.writeRaw('!');
  }

  resume(): void {
    void this.writeRaw('~');
  }

  jog(axis: 'X' | 'Y', distance: number, feed = 2500): Promise<void> {
    return this.send(`$J=G91 ${axis}${distance.toFixed(3)} F${feed}`);
  }

  jogCancel(): void {
    void this.writeRaw('\x85');
  }

  goTo(x: number, y: number): Promise<void> {
    return this.send(`G0 X${x.toFixed(3)} Y${y.toFixed(3)}`);
  }

  setWorkZero(): Promise<void> {
    return this.send('G10 L20 P1 X0 Y0');
  }

  unlock(): Promise<void> {
    return this.send('$X');
  }

  async disconnect(): Promise<void> {
    this.stopPolling();
    this.abortQueue(new CancelledError('Disconnected'));
    this.connected = false;
    this.status = { ...this.status, state: 'offline' };
    this.emitStatus();
    await this.transport.close().catch(() => undefined);
  }
}
