/**
 * Millimetre world (x right, y up) -> CSS pixels (y down).
 *   screenX = wx * scale + tx
 *   screenY = ty - wy * scale
 */
export class Viewport {
  scale = 1.5;
  tx = 0;
  ty = 0;

  fit(sw: number, sh: number, cw: number, ch: number, padL: number, padT: number, padR: number, padB: number): void {
    const availW = Math.max(40, cw - padL - padR);
    const availH = Math.max(40, ch - padT - padB);
    const s = Math.max(0.05, Math.min(availW / sw, availH / sh));
    this.scale = s;
    this.tx = padL + (availW - sw * s) / 2;
    this.ty = padT + (availH + sh * s) / 2;
  }

  toScreen(wx: number, wy: number): { x: number; y: number } {
    return { x: wx * this.scale + this.tx, y: this.ty - wy * this.scale };
  }

  toWorld(sx: number, sy: number): { x: number; y: number } {
    return { x: (sx - this.tx) / this.scale, y: (this.ty - sy) / this.scale };
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    this.zoomTo(sx, sy, this.scale * factor);
  }

  zoomTo(sx: number, sy: number, target: number): void {
    const next = Math.min(24, Math.max(0.12, target));
    const w = this.toWorld(sx, sy);
    this.scale = next;
    this.tx = sx - w.x * next;
    this.ty = sy + w.y * next;
  }

  pan(dx: number, dy: number): void {
    this.tx += dx;
    this.ty += dy;
  }

  /** Keep at least `keep` px of the sheet on screen. */
  clamp(sheetW: number, sheetH: number, viewW: number, viewH: number, keep = 90): void {
    const sw = sheetW * this.scale;
    const sh = sheetH * this.scale;
    const kx = Math.min(keep, sw);
    const ky = Math.min(keep, sh);
    const minTx = kx - sw;
    const maxTx = viewW - kx;
    const minTy = ky;
    const maxTy = viewH - ky + sh;
    this.tx = Math.min(Math.max(this.tx, minTx), Math.max(minTx, maxTx));
    this.ty = Math.min(Math.max(this.ty, minTy), Math.max(minTy, maxTy));
  }
}
