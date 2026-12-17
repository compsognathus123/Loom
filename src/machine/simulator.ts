import type { Transport } from './transport';

/**
 * A small GRBL-ish simulator so the whole pipeline (connect -> job -> progress)
 * can be exercised without hardware. It speaks the same line protocol.
 */
export class SimulatorTransport implements Transport {
  readonly label = 'Simulator';
  private cb: ((t: string) => void) | null = null;
  private buf = '';
  private opened = false;
  private pos = { x: 0, y: 0, z: 0 };
  private state = 'Idle';
  private feed = 0;
  private power = 0;
  private settings = new Map<number, number>([
    [0, 10],
    [1, 25],
    [10, 1],
    [30, 1000],
    [31, 0],
    [32, 1],
    [110, 3000],
    [111, 3000],
    [112, 500],
  ]);

  async open(): Promise<void> {
    this.opened = true;
    setTimeout(() => this.emit("Grbl 1.1h ['$' for help]\r\n"), 250);
  }

  async close(): Promise<void> {
    this.opened = false;
  }

  private emit(text: string): void {
    this.cb?.(text);
  }

  onData(cb: (t: string) => void): void {
    this.cb = cb;
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.opened) throw new Error('Simulator is not open');
    const text = new TextDecoder().decode(data);
    for (const ch of text) {
      if (ch === '?') {
        this.report();
        continue;
      }
      if (ch === '!') {
        this.state = 'Hold';
        continue;
      }
      if (ch === '~') {
        this.state = 'Idle';
        continue;
      }
      if (ch === '\x18') {
        this.reset();
        continue;
      }
      this.buf += ch;
      if (ch === '\n') {
        const line = this.buf.trim();
        this.buf = '';
        if (line) this.execute(line);
      }
    }
  }

  private reset(): void {
    this.buf = '';
    this.state = 'Idle';
    this.feed = 0;
    this.power = 0;
    setTimeout(() => this.emit("Grbl 1.1h ['$' for help]\r\n"), 300);
  }

  private report(): void {
    const p = this.pos;
    this.emit(
      `<${this.state}|WPos:${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}|FS:${this.feed.toFixed(0)},${this.power.toFixed(0)}>\r\n`,
    );
  }

  private execute(line: string): void {
    const clean = line.replace(/\([^)]*\)/g, '').replace(/;.*$/, '').trim();
    if (!clean) {
      this.reply('ok');
      return;
    }
    const words = clean.match(/[A-Z][-+]?[\d.]+/g) ?? [];
    const has = (c: string): boolean => clean.toUpperCase().startsWith(c);

    if (clean === '$$') {
      let out = '';
      for (const [k, v] of [...this.settings.entries()].sort((a, b) => a[0] - b[0])) {
        out += `$${k}=${v}\r\n`;
      }
      this.emit(out);
      this.reply('ok');
      return;
    }
    if (clean === '$I') {
      this.emit('[VER:1.1h.20190825:]\r\n[OPT:V,15,128]\r\n');
      this.reply('ok');
      return;
    }
    if (clean === '$X') {
      this.state = 'Idle';
      this.reply('ok');
      return;
    }
    if (clean.startsWith('$J=')) {
      for (const w of words) {
        if (w.startsWith('X')) this.pos.x += parseFloat(w.slice(1));
        else if (w.startsWith('Y')) this.pos.y += parseFloat(w.slice(1));
        else if (w.startsWith('F')) this.feed = parseFloat(w.slice(1));
      }
      this.reply('ok');
      return;
    }
    if (clean.startsWith('$')) {
      const m = clean.match(/^\$(\d+)=(.*)$/);
      if (m) {
        this.settings.set(Number(m[1]), Number(m[2]));
        this.reply('ok');
      } else {
        this.reply('error:3');
      }
      return;
    }
    if (clean.startsWith('G10') || clean.startsWith('G92')) {
      for (const w of words) {
        if (w.startsWith('X')) this.pos.x = parseFloat(w.slice(1));
        else if (w.startsWith('Y')) this.pos.y = parseFloat(w.slice(1));
      }
      this.reply('ok');
      return;
    }
    if (has('G0') || has('G1')) {
      for (const w of words) {
        if (w.startsWith('X')) this.pos.x = parseFloat(w.slice(1));
        else if (w.startsWith('Y')) this.pos.y = parseFloat(w.slice(1));
        else if (w.startsWith('F')) this.feed = parseFloat(w.slice(1));
      }
      this.reply('ok');
      return;
    }
    if (has('M5')) {
      this.power = 0;
      this.reply('ok');
      return;
    }
    if (has('M3') || has('M4')) {
      for (const w of words) if (w.startsWith('S')) this.power = parseFloat(w.slice(1));
      this.reply('ok');
      return;
    }
    if (/^G(20|21|90|91|94)$/.test(clean) || clean === 'G17') {
      this.reply('ok');
      return;
    }
    this.reply('ok');
  }

  private reply(text: string): void {
    setTimeout(() => this.emit(text + '\r\n'), 1 + Math.random() * 2);
  }
}
