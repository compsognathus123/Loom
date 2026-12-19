export const encoder = new TextEncoder();
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface Transport {
  readonly label: string;
  open(baud?: number): Promise<void>;
  close(): Promise<void>;
  write(data: Uint8Array): Promise<void>;
  onData(cb: (text: string) => void): void;
  /** Optional hard reset via DTR/RTS, only used as a connect fallback. */
  pulseReset?(): Promise<void>;
}

interface SerialPortLike {
  open(opts: Record<string, unknown>): Promise<void>;
  close(): Promise<void>;
  setSignals?(s: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo?(): { usbVendorId?: number; usbProductId?: number };
}

interface SerialLike {
  requestPort(): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
  addEventListener?(type: string, fn: () => void): void;
}

export function webSerialAvailable(): boolean {
  return typeof navigator !== 'undefined' && !!(navigator as unknown as { serial?: SerialLike }).serial;
}

export class WebSerialTransport implements Transport {
  readonly label: string;
  private port: SerialPortLike;
  private cb: ((t: string) => void) | null = null;
  private closing = false;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private decoder = new TextDecoder();

  constructor(port: SerialPortLike) {
    this.port = port;
    const info = port.getInfo?.();
    this.label = info?.usbVendorId
      ? `USB ${info.usbVendorId.toString(16).padStart(4, '0')}:${(info.usbProductId ?? 0)
          .toString(16)
          .padStart(4, '0')}`
      : 'USB serial';
  }

  static async request(): Promise<WebSerialTransport> {
    const serial = (navigator as unknown as { serial?: SerialLike }).serial;
    if (!serial) {
      throw new Error(
        'Web Serial is not available here. Use Chrome/Edge on desktop, or Chrome 148+ on Android over HTTPS.',
      );
    }
    const port = await serial.requestPort();
    return new WebSerialTransport(port);
  }

  async open(baud = 115200): Promise<void> {
    await this.port.open({
      baudRate: baud,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      flowControl: 'none',
      bufferSize: 1024,
    });
    // Listen immediately: a board that resets on port open prints its banner right away.
    // Control lines are left at the browser default so already-running controllers are not rebooted.
    this.closing = false;
    void this.readLoop();
  }

  /** Hard-reset Arduino/ESP-style boards by pulsing DTR (fallback when a silent controller doesn't answer). */
  async pulseReset(): Promise<void> {
    try {
      await this.port.setSignals?.({ dataTerminalReady: false, requestToSend: false });
      await sleep(80);
      await this.port.setSignals?.({ dataTerminalReady: true, requestToSend: false });
    } catch {
      /* not all platforms implement setSignals */
    }
  }

  private async readLoop(): Promise<void> {
    while (!this.closing && this.port.readable) {
      const reader = this.port.readable.getReader();
      this.reader = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) this.cb?.(this.decoder.decode(value));
        }
      } catch {
        /* stream cancelled or device unplugged */
      } finally {
        reader.releaseLock();
        this.reader = null;
      }
      if (this.closing) break;
      await sleep(50);
    }
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.port.writable) throw new Error('Serial port is not writable');
    const writer = this.port.writable.getWriter();
    try {
      await writer.write(data);
    } finally {
      writer.releaseLock();
    }
  }

  onData(cb: (text: string) => void): void {
    this.cb = cb;
  }

  async close(): Promise<void> {
    this.closing = true;
    try {
      await this.reader?.cancel();
    } catch {
      /* ignore */
    }
    try {
      await this.port.close();
    } catch {
      /* ignore */
    }
  }
}
