/**
 * Repeating grid and loop motion.
 * The images fill one block (cols x rows cells); each line of cells is pushed right by the
 * line offset times its index. Blocks repeat sideways by the block width and downward by the
 * block height plus the offset the lines below carry (the shear).
 * One loop moves the grid by a whole lattice step along the angle, so the frame after the
 * last one is the first again.
 */
class Layout {
  static ANGLE_TIE = 1e-7;   // rad, errors closer than this count as equal
  static MAX_STEPS = 6;      // blocks per axis searched for the loop step
  static PULSE_SPAN = 8;     // cells along the diagonal per pulse wave

  static MAX_REPEATS = 16;   // most motion steps one loop may hold to fit the effect speeds
  static MAX_LOOP = 60;      // s, longest loop the repeats may build
  static SPEED_TOLERANCE = 0.05;   // effect speeds may be off by 5% after rounding

  /**
   * Effects are off when their amount or speed is 0. Lane speed is in cells per second.
   * @param {{w: number, h: number}} cell
   * @param {number} count images
   * @param {{cols: number, gap: number, lineOffset: number, tilt: number,
   *   tiltZigzag: boolean, angle: number,
   *   speed: number, waveAmp: number, waveSpeed: number, laneSpeed: number,
   *   pulseAmp: number, pulseSpeed: number, spinSpeed: number, spinAlternate: boolean}} o
   */
  constructor(cell, count, o) {
    this.cell = cell;
    this.gap = o.gap;
    this.cols = o.cols > 0 ? o.cols : Math.max(1, Math.ceil(Math.sqrt(count)));
    this.rows = Math.max(1, Math.ceil(count / this.cols));
    this.slots = this.cols * this.rows;
    this.pitchX = cell.w + o.gap;
    this.pitchY = cell.h + o.gap;
    this.blockW = this.cols * this.pitchX;
    this.blockH = this.rows * this.pitchY;
    this.lineOffset = o.lineOffset / 100 * this.pitchX;   // % of a cell + gap -> px
    this.shearX = Layout.wrap(this.rows * this.lineOffset, this.blockW);
    // each image turns by the tilt; zigzag turns every other image the other way
    this.imageTilt = o.tilt * Math.PI / 180;
    this.tiltZigzag = o.tiltZigzag;
    this.spinAlternate = o.spinAlternate;
    this.waveAmp = o.waveAmp;
    this.pulseAmp = o.pulseAmp / 100;
    this.buildLoop(o);
  }

  /**
   * One motion step along the angle, repeated until every effect fits a whole number of
   * repeats at its own speed, so effect speeds don't follow the motion speed.
   */
  buildLoop(o) {
    // lines moving or spinning in turns must land on lines of the same parity each loop
    const spins = o.spinSpeed !== 0;
    const alternates = o.laneSpeed > 0 || (spins && o.spinAlternate);
    const evenSteps = alternates && this.rows % 2 === 1;
    const step = Layout.lattice(o.angle, this.blockW, this.blockH, this.shearX, evenSteps);
    const stepSeconds = step.length / o.speed;
    const rates = Layout.effectRates(o, this.cols, this.waveAmp, this.pulseAmp);
    this.repeats = Layout.bestRepeats(stepSeconds, rates);
    this.vector = {
      x: step.x * this.repeats,
      y: step.y * this.repeats,
      a: step.a * this.repeats,
      b: step.b * this.repeats,
      angle: step.angle,
    };
    this.distance = Math.hypot(this.vector.x, this.vector.y);
    this.duration = stepSeconds * this.repeats;   // seconds per loop
    this.waveCycles = Layout.cycles(this.waveAmp > 0, o.waveSpeed, this.duration);
    const laneRate = o.laneSpeed / this.cols;     // cells per second -> blocks per second
    this.laneBlocks = Layout.cycles(o.laneSpeed > 0, laneRate, this.duration);
    this.pulseCycles = Layout.cycles(this.pulseAmp > 0, o.pulseSpeed, this.duration);
    this.spinTurns = Layout.signedCycles(o.spinSpeed, this.duration);
  }

  /** Repeats per second of every effect that is on. */
  static effectRates(o, cols, waveAmp, pulseAmp) {
    const rates = [];
    if(waveAmp > 0 && o.waveSpeed > 0) {
      rates.push(o.waveSpeed);
    }
    if(o.laneSpeed > 0) {
      rates.push(o.laneSpeed / cols);     // cells per second -> blocks per second
    }
    if(pulseAmp > 0 && o.pulseSpeed > 0) {
      rates.push(o.pulseSpeed);
    }
    if(o.spinSpeed !== 0) {
      rates.push(Math.abs(o.spinSpeed));
    }
    return rates;
  }

  /** Fewest motion steps per loop that keep every effect within the speed tolerance. */
  static bestRepeats(stepSeconds, rates) {
    let best = 1;
    let bestError = Infinity;
    for(let repeats = 1; repeats <= Layout.MAX_REPEATS; repeats++) {
      const seconds = stepSeconds * repeats;
      if(repeats > 1 && seconds > Layout.MAX_LOOP) break;
      const error = Layout.worstSpeedError(rates, seconds);
      if(error <= Layout.SPEED_TOLERANCE) return repeats;
      if(error < bestError) {
        best = repeats;
        bestError = error;
      }
    }
    return best;
  }

  /** Largest relative speed change rounding to whole repeats would cause. */
  static worstSpeedError(rates, seconds) {
    let worst = 0;
    for(const rate of rates) {
      const exact = rate * seconds;
      const whole = Math.max(1, Math.round(exact));
      const error = Math.abs(whole - exact) / exact;
      worst = Math.max(worst, error);
    }
    return worst;
  }

  /** Whole repeats per loop (so the effect ends where it starts); 0 = off. */
  static cycles(isOn, perSecond, duration) {
    if(!isOn || perSecond <= 0) return 0;
    return Math.max(1, Math.round(perSecond * duration));
  }

  /** Signed whole turns per loop; at least one turn when spinning. */
  static signedCycles(perSecond, duration) {
    if(perSecond === 0) return 0;
    const turns = Layout.cycles(true, Math.abs(perSecond), duration);
    return perSecond < 0 ? -turns : turns;
  }

  //#region [ Per line / per cell ]
  /** 1 for even lines, -1 for odd ones (line index counted over all blocks). */
  static lineDirection(line) {
    return Layout.wrap(line, 2) === 0 ? 1 : -1;
  }

  /** Sideways slide of a line in lane mode, in [0, blockW). */
  laneShift(phase, line) {
    if(this.laneBlocks === 0) return 0;
    const slide = Layout.lineDirection(line) * phase * this.laneBlocks * this.blockW;
    return Layout.wrap(slide, this.blockW);
  }

  /** Cell scale from the pulse wave at a cell center (screen position). */
  pulseScale(phase, x, y) {
    if(this.pulseCycles === 0) return 1;
    const along = (x / this.pitchX + y / this.pitchY) / Layout.PULSE_SPAN;
    const wave = Math.sin(2 * Math.PI * (this.pulseCycles * phase - along));
    return 1 - this.pulseAmp * (0.5 + 0.5 * wave);
  }

  /** Tilt of one image in radians; with zigzag + for the 1st, 3rd... image, - for the others. */
  imageAngle(imageIndex) {
    if(!this.tiltZigzag) return this.imageTilt;
    return Layout.lineDirection(imageIndex) * this.imageTilt;
  }

  /** Cell turn in radians: whole turns per loop, every other line reversed when set. */
  spinAngle(phase, line) {
    if(this.spinTurns === 0) return 0;
    const direction = this.spinAlternate ? Layout.lineDirection(line) : 1;
    return 2 * Math.PI * this.spinTurns * phase * direction;
  }
  //#endregion

  /** Grid offset at a loop phase: along the loop vector plus the sideways wave. */
  offsetAt(phase) {
    const x = this.vector.x * phase;
    const y = this.vector.y * phase;
    if(this.waveCycles === 0) return { x: x, y: y };
    const sideX = -this.vector.y / this.distance;     // unit vector across the motion
    const sideY = this.vector.x / this.distance;
    const wave = Math.sin(2 * Math.PI * this.waveCycles * phase) * this.waveAmp;
    return { x: x + sideX * wave, y: y + sideY * wave };
  }

  /** Frames in one loop at this fps (the last one stops a step before the first). */
  frameCount(fps) {
    return Math.max(1, Math.round(this.duration * fps));
  }

  /** Sideways push of a line of cells inside its block, in [0, blockW). */
  rowShift(row) {
    return Layout.wrap(row * this.lineOffset, this.blockW);
  }

  /** value mod size, always in [0, size). */
  static wrap(value, size) {
    const rest = value % size;
    return rest < 0 ? rest + size : rest;
  }

  /**
   * Lattice step closest to the angle: a * (blockW, 0) + b * (shearX, blockH),
   * |a|, |b| <= MAX_STEPS. Angle 0 = right, 90 = up. Ties go to the shortest step.
   * evenSteps keeps b even (whole pairs of blocks downward).
   */
  static lattice(angle, blockW, blockH, shearX, evenSteps) {
    const steps = Layout.MAX_STEPS;
    const radians = angle * Math.PI / 180;
    const dirX = Math.cos(radians);
    const dirY = -Math.sin(radians);           // screen y grows downward
    let best = null;
    for(let a = -steps; a <= steps; a++) {
      for(let b = -steps; b <= steps; b++) {
        if(a === 0 && b === 0) continue;
        if(evenSteps && Layout.wrap(b, 2) === 1) continue;
        const x = a * blockW + b * shearX;
        const y = b * blockH;
        const candidate = Layout.candidate(x, y, dirX, dirY);
        candidate.a = a;
        candidate.b = b;
        if(Layout.isBetter(candidate, best)) {
          best = candidate;
        }
      }
    }
    best.angle = Math.atan2(-best.y, best.x) * 180 / Math.PI;
    return best;
  }

  static candidate(x, y, dirX, dirY) {
    const length = Math.hypot(x, y);
    const cos = (x * dirX + y * dirY) / length;
    const clamped = Math.min(1, Math.max(-1, cos));
    return { x: x, y: y, length: length, error: Math.acos(clamped) };
  }

  static isBetter(candidate, best) {
    if(best === null) return true;
    if(candidate.error < best.error - Layout.ANGLE_TIE) return true;
    const isTie = Math.abs(candidate.error - best.error) <= Layout.ANGLE_TIE;
    return isTie && candidate.length < best.length;
  }
}
