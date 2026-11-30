/**
 * Multi-stop gradient background: linear, radial or conical, blended in sRGB or OKLab.
 * Canvas gradients blend in sRGB, so OKLab is baked as extra in-between stops.
 * @typedef {{type: string, space: string, angle: number, stops: Array<{pos: number, color: string}>}} BackgroundSpec
 */
class Background {
  static OKLAB_STEPS = 24;            // baked stops between two user stops
  static cache = new WeakMap();       // ctx -> { spec, width, height, gradient }

  /** Fills the whole canvas with the gradient (or clears it for a transparent background). */
  static fill(ctx, spec) {
    const width = ctx.canvas.width;
    const height = ctx.canvas.height;
    if(spec.type === 'none') {
      ctx.clearRect(0, 0, width, height);
      return;
    }
    // a new spec object comes with every settings change, so the object itself is the key
    let entry = Background.cache.get(ctx);
    const isStale = !entry || entry.spec !== spec || entry.width !== width
      || entry.height !== height;
    if(isStale) {
      entry = { spec: spec, width: width, height: height, gradient: Background.create(ctx, spec) };
      Background.cache.set(ctx, entry);
    }
    ctx.fillStyle = entry.gradient;
    ctx.fillRect(0, 0, width, height);
  }

  static create(ctx, spec) {
    const gradient = Background.shape(ctx, spec);
    for(const stop of Background.colorStops(spec)) {
      gradient.addColorStop(stop.pos, stop.color);
    }
    return gradient;
  }

  /** Gradient geometry over the canvas; the angle is in degrees, 0 = right, 90 = up. */
  static shape(ctx, spec) {
    const width = ctx.canvas.width;
    const height = ctx.canvas.height;
    const centerX = width / 2;
    const centerY = height / 2;
    const radians = spec.angle * Math.PI / 180;
    if(spec.type === 'radial') {
      const radius = Math.hypot(width, height) / 2;
      return ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius);
    }
    if(spec.type === 'conical') {
      return ctx.createConicGradient(-radians, centerX, centerY);
    }
    const dirX = Math.cos(radians);
    const dirY = -Math.sin(radians);
    const half = (Math.abs(width * dirX) + Math.abs(height * dirY)) / 2;
    const x0 = centerX - dirX * half;
    const y0 = centerY - dirY * half;
    const x1 = centerX + dirX * half;
    const y1 = centerY + dirY * half;
    return ctx.createLinearGradient(x0, y0, x1, y1);
  }

  /** Stops sorted by position, with the OKLab in-between stops when that space is on. */
  static colorStops(spec) {
    const stops = Background.sorted(spec.stops);
    if(spec.space !== 'oklab') return stops;
    const baked = [stops[0]];
    for(let i = 1; i < stops.length; i++) {
      const from = stops[i - 1];
      const to = stops[i];
      for(let step = 1; step <= Background.OKLAB_STEPS; step++) {
        const t = step / Background.OKLAB_STEPS;
        const pos = from.pos + (to.pos - from.pos) * t;
        baked.push({ pos: pos, color: Color.mix(from.color, to.color, t) });
      }
    }
    return baked;
  }

  static sorted(stops) {
    return [...stops].sort((a, b) => a.pos - b.pos);
  }

  /** Color at a position 0..1, blended in the spec's space (used for new stops). */
  static colorAt(spec, pos) {
    const stops = Background.sorted(spec.stops);
    const first = stops[0];
    const last = stops[stops.length - 1];
    if(pos <= first.pos) return first.color;
    if(pos >= last.pos) return last.color;
    for(let i = 1; i < stops.length; i++) {
      const to = stops[i];
      if(pos > to.pos) continue;
      const from = stops[i - 1];
      const span = to.pos - from.pos;
      const t = span > 0 ? (pos - from.pos) / span : 0;
      return Background.blend(spec.space, from.color, to.color, t);
    }
    return last.color;
  }

  static blend(space, colorA, colorB, t) {
    if(space === 'oklab') {
      return Color.mix(colorA, colorB, t);
    }
    const a = Color.hexToRgb(colorA);
    const b = Color.hexToRgb(colorB);
    const mixed = [0, 1, 2].map(channel => a[channel] + (b[channel] - a[channel]) * t);
    return Color.rgbToHex(mixed);
  }
}
