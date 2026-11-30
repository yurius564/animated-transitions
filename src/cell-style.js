/**
 * Cell look: rounded corners, border, color filter and drop shadow, baked once per cell into
 * sprites so the per-frame draw stays two plain image draws.
 * @typedef {{radius: number, fillColor: string, fillOpacity: number,
 *   borderOn: boolean, borderWidth: number, borderColor: string,
 *   filterOn: boolean, filterMode: string, filterColor: string, filterStrength: number,
 *   shadowOn: boolean, shadowColor: string, shadowOpacity: number,
 *   shadowX: number, shadowY: number, shadowBlur: number}} StyleSpec
 *   fillColor: drawn behind the art (shows through transparent images)
 *   filterMode: 'silhouette' (art filled with the color, alpha kept)
 *   | 'tint' (art recolored to the color, light and dark kept)
 */
class CellStyle {
  static BLUR_REACH = 2;      // a blur spreads about twice its radius

  /**
   * @param {HTMLCanvasElement} cell the cropped image at cell size
   * @param {StyleSpec} spec
   * @returns {{image: HTMLCanvasElement, shadow: HTMLCanvasElement|null, pad: number}}
   *   both canvases are cell size + pad on every side
   */
  static build(cell, spec) {
    const pad = CellStyle.padding(spec);
    const art = CellStyle.compose(cell, spec);
    const image = CellStyle.padded(art, pad);
    const shadow = spec.shadowOn ? CellStyle.shadow(art, spec, pad) : null;
    return { image: image, shadow: shadow, pad: pad };
  }

  /** Room around the cell for the shadow. */
  static padding(spec) {
    if(!spec.shadowOn) return 0;
    const offset = Math.max(Math.abs(spec.shadowX), Math.abs(spec.shadowY));
    return Math.ceil(offset + spec.shadowBlur * CellStyle.BLUR_REACH);
  }

  //#region [ Art ]
  /** Art clipped to the rounded cell, filtered, laid on its fill, then bordered. */
  static compose(cell, spec) {
    const canvas = CellStyle.canvas(cell.width, cell.height);
    const ctx = canvas.getContext('2d');
    const radius = Math.min(spec.radius, cell.width / 2, cell.height / 2);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, cell.width, cell.height, radius);
    ctx.clip();
    ctx.drawImage(cell, 0, 0);
    CellStyle.filter(ctx, cell, spec);
    CellStyle.fill(ctx, spec);
    ctx.restore();
    CellStyle.border(ctx, spec, radius);
    return canvas;
  }

  /** Cell color behind the art (inside the rounded clip). */
  static fill(ctx, spec) {
    if(spec.fillOpacity <= 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.globalAlpha = spec.fillOpacity / 100;
    ctx.fillStyle = spec.fillColor;
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.restore();
  }

  static filter(ctx, cell, spec) {
    if(!spec.filterOn) return;
    const width = cell.width;
    const height = cell.height;
    ctx.save();
    ctx.globalAlpha = spec.filterStrength / 100;
    ctx.fillStyle = spec.filterColor;
    if(spec.filterMode === 'silhouette') {
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      return;
    }
    // tint: take the hue and saturation of the color, keep the art's lightness
    ctx.globalCompositeOperation = 'color';
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(cell, 0, 0);
    ctx.restore();
  }

  /** Border drawn inside the cell edge, so the cell keeps its size. */
  static border(ctx, spec, radius) {
    if(!spec.borderOn || spec.borderWidth <= 0) return;
    const half = spec.borderWidth / 2;
    const width = ctx.canvas.width - spec.borderWidth;
    const height = ctx.canvas.height - spec.borderWidth;
    const innerRadius = Math.max(0, radius - half);
    ctx.save();
    ctx.lineWidth = spec.borderWidth;
    ctx.strokeStyle = spec.borderColor;
    ctx.beginPath();
    ctx.roundRect(half, half, width, height, innerRadius);
    ctx.stroke();
    ctx.restore();
  }
  //#endregion

  //#region [ Sprites ]
  static padded(art, pad) {
    if(pad === 0) return art;
    const canvas = CellStyle.canvas(art.width + pad * 2, art.height + pad * 2);
    canvas.getContext('2d').drawImage(art, pad, pad);
    return canvas;
  }

  /** The art's shape in the shadow color, moved and blurred. */
  static shadow(art, spec, pad) {
    const shape = CellStyle.canvas(art.width, art.height);
    const shapeCtx = shape.getContext('2d');
    shapeCtx.drawImage(art, 0, 0);
    shapeCtx.globalCompositeOperation = 'source-in';
    shapeCtx.fillStyle = spec.shadowColor;
    shapeCtx.fillRect(0, 0, art.width, art.height);

    const canvas = CellStyle.canvas(art.width + pad * 2, art.height + pad * 2);
    const ctx = canvas.getContext('2d');
    ctx.globalAlpha = spec.shadowOpacity / 100;
    if(spec.shadowBlur > 0) {
      ctx.filter = `blur(${spec.shadowBlur}px)`;
    }
    ctx.drawImage(shape, pad + spec.shadowX, pad + spec.shadowY);
    return canvas;
  }

  static canvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  //#endregion
}
