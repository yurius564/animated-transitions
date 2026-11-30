/**
 * Streaming GIF writer on top of the vendored encoder (lib/gif.js: median cut + LZW).
 * Frames are written one at a time, so long high-resolution loops never sit in memory as RGBA.
 * Colors go through a 32-level-per-channel lookup into one global palette.
 */
class GifStream {
  static LEVELS = 32;                  // lookup levels per channel
  static LEVEL_SIZE = 8;               // 256 / LEVELS
  static BUCKETS = 32 * 32 * 32;
  static SAMPLE_STEP = 3;              // sample every 3rd pixel for the palette
  static CLEAR_INDEX = 255;            // palette slot for see-through pixels (colors use 0..254)
  static ALPHA_CUT = 128;              // alpha under this is see-through
  static RED = new Uint16Array(256);   // channel value -> bucket part
  static GREEN = new Uint16Array(256);
  static BLUE = new Uint16Array(256);

  static {
    for(let v = 0; v < 256; v++) {
      const level = Math.floor(v / GifStream.LEVEL_SIZE);
      GifStream.RED[v] = level * GifStream.LEVELS * GifStream.LEVELS;
      GifStream.GREEN[v] = level * GifStream.LEVELS;
      GifStream.BLUE[v] = level;
    }
  }

  /**
   * @param {number} width
   * @param {number} height
   * @param {number} loops plays (0 = forever)
   * @param {boolean} transparent keep see-through pixels (1-bit alpha)
   */
  constructor(width, height, loops, transparent) {
    this.width = width;
    this.height = height;
    this.loops = loops;
    this.transparent = transparent;
    this.histogram = new Uint32Array(GifStream.BUCKETS);
    this.lookup = new Uint8Array(GifStream.BUCKETS);
    this.indexed = new Uint8Array(width * height);
    this.lzw = new GifLzw(width * height);
    this.chunks = [];
  }

  //#region [ Palette ]
  /** Counts the colors of one frame (call on a few frames before start()). */
  sample(rgba) {
    const step = 4 * GifStream.SAMPLE_STEP;
    for(let p = 0; p < rgba.length; p += step) {
      if(this.isClear(rgba[p + 3])) continue;
      const bucket = GifStream.bucket(rgba[p], rgba[p + 1], rgba[p + 2]);
      this.histogram[bucket]++;
    }
  }

  isClear(alpha) {
    return this.transparent && alpha < GifStream.ALPHA_CUT;
  }

  /** Builds the palette from the samples and writes the file header. */
  start() {
    const colors = this.sampledColors();
    this.palette = DAE.Gif.medianCut(colors, 255);
    this.buildLookup();
    this.writeHeader();
  }

  /** Non-empty buckets as [r, g, b, weight] at the bucket centers. */
  sampledColors() {
    const colors = [];
    for(let bucket = 0; bucket < GifStream.BUCKETS; bucket++) {
      const weight = this.histogram[bucket];
      if(weight === 0) continue;
      const center = GifStream.center(bucket);
      colors.push([center.r, center.g, center.b, weight]);
    }
    return colors;
  }

  /** Nearest palette entry for every bucket center. */
  buildLookup() {
    for(let bucket = 0; bucket < GifStream.BUCKETS; bucket++) {
      const center = GifStream.center(bucket);
      this.lookup[bucket] = this.nearest(center.r, center.g, center.b);
    }
  }

  nearest(r, g, b) {
    let best = 0;
    let bestDistance = Infinity;
    for(let i = 0; i < this.palette.length; i++) {
      const color = this.palette[i];
      const dr = color[0] - r;
      const dg = color[1] - g;
      const db = color[2] - b;
      const distance = dr * dr + dg * dg + db * db;
      if(distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    }
    return best;
  }

  static bucket(r, g, b) {
    return GifStream.RED[r] + GifStream.GREEN[g] + GifStream.BLUE[b];
  }

  static center(bucket) {
    const levels = GifStream.LEVELS;
    const half = GifStream.LEVEL_SIZE / 2;
    const r = Math.floor(bucket / (levels * levels));
    const g = Math.floor(bucket / levels) % levels;
    const b = bucket % levels;
    return {
      r: r * GifStream.LEVEL_SIZE + half,
      g: g * GifStream.LEVEL_SIZE + half,
      b: b * GifStream.LEVEL_SIZE + half,
    };
  }
  //#endregion

  //#region [ Frames ]
  /** Adds one RGBA frame shown for delay hundredths of a second. */
  add(rgba, delay) {
    this.index(rgba);
    this.writeFrame(delay);
  }

  /** Palette index of every pixel; the hot loop of the export, so the tables are kept local. */
  index(rgba) {
    const indexed = this.indexed;
    const lookup = this.lookup;
    const red = GifStream.RED;
    const green = GifStream.GREEN;
    const blue = GifStream.BLUE;
    const alphaCut = this.transparent ? GifStream.ALPHA_CUT : 0;
    for(let i = 0; i < indexed.length; i++) {
      const p = i * 4;
      if(rgba[p + 3] < alphaCut) {
        indexed[i] = GifStream.CLEAR_INDEX;
        continue;
      }
      const bucket = red[rgba[p]] + green[rgba[p + 1]] + blue[rgba[p + 2]];
      indexed[i] = lookup[bucket];
    }
  }

  /** The finished file. */
  finish() {
    this.chunks.push(Uint8Array.of(0x3B));    // trailer
    return new Blob(this.chunks, { type: 'image/gif' });
  }
  //#endregion

  //#region [ Bytes ]
  writeHeader() {
    const out = new ByteList();
    out.text('GIF89a');
    out.u16(this.width);
    out.u16(this.height);
    out.bytes(0xF7, 0, 0);                    // global table of 256 entries, 8 bits per color
    for(let i = 0; i < 256; i++) {
      const color = this.palette[i] ?? [0, 0, 0];
      out.bytes(color[0], color[1], color[2]);
    }
    this.writeLoop(out);
    this.chunks.push(out.toArray());
  }

  /** NETSCAPE2.0 repeat count = plays - 1 (0 = forever); one play needs no block. */
  writeLoop(out) {
    if(this.loops === 1) return;
    const repeats = this.loops === 0 ? 0 : this.loops - 1;
    out.bytes(0x21, 0xFF, 11);
    out.text('NETSCAPE2.0');
    out.bytes(3, 1);
    out.u16(repeats);
    out.bytes(0);
  }

  writeFrame(delay) {
    this.chunks.push(this.frameBytes(delay));
  }

  /** Adds a frame encoded elsewhere (see GifFrames). */
  addEncoded(bytes) {
    this.chunks.push(bytes);
  }

  /** One frame block (control, descriptor, LZW data) for the pixels in this.indexed. */
  frameBytes(delay) {
    const out = new ByteList();
    // graphic control: transparent frames clear to the background before the next one
    const restoreAndClear = 0x09;             // disposal 2 + transparency flag
    const packed = this.transparent ? restoreAndClear : 0;
    out.bytes(0x21, 0xF9, 4, packed);
    out.u16(delay);
    out.bytes(GifStream.CLEAR_INDEX, 0);
    out.bytes(0x2C);                          // image descriptor, full frame
    out.u16(0);
    out.u16(0);
    out.u16(this.width);
    out.u16(this.height);
    out.bytes(0);
    const minCodeSize = 8;
    out.bytes(minCodeSize);
    const head = out.toArray();
    const data = this.lzw.encode(this.indexed, minCodeSize);
    const blocks = GifStream.subBlocks(data);
    const bytes = new Uint8Array(head.length + blocks.length);
    bytes.set(head, 0);
    bytes.set(blocks, head.length);
    return bytes;
  }

  /** LZW data split into 255-byte sub-blocks, ending with an empty block. */
  static subBlocks(data) {
    const blockCount = Math.ceil(data.length / 255);
    const result = new Uint8Array(data.length + blockCount + 1);
    let at = 0;
    for(let start = 0; start < data.length; start += 255) {
      const block = data.subarray(start, start + 255);
      result[at] = block.length;
      result.set(block, at + 1);
      at += block.length + 1;
    }
    result[at] = 0;
    return result;
  }
  //#endregion
}

/** Small growable byte list for headers. */
class ByteList {
  constructor() {
    this.list = [];
  }

  bytes(...values) {
    for(const value of values) {
      this.list.push(value);
    }
  }

  u16(value) {
    this.list.push(value % 256);
    this.list.push(Math.floor(value / 256) % 256);
  }

  text(value) {
    for(const char of value) {
      this.list.push(char.charCodeAt(0));
    }
  }

  toArray() {
    return Uint8Array.from(this.list);
  }
}

/**
 * GIF-flavored LZW (code size up to 12 bits, LSB first), same output as the vendored encoder but
 * with a flat typed-array dictionary instead of a Map: several times faster on big frames.
 * An entry counts only while its stamp matches the current generation, so a clear is free.
 */
class GifLzw {
  static MAX_CODES = 4096;
  static MAX_BITS = 12;
  static POWERS = Array.from({ length: 33 }, (_, bits) => Math.pow(2, bits));

  constructor(pixelCount) {
    const entries = GifLzw.MAX_CODES * 256;          // prefix code x next pixel
    this.codes = new Int16Array(entries);
    this.stamps = new Uint32Array(entries);
    this.generation = 0;
    this.out = new Uint8Array(pixelCount * 2 + 1024);  // 12-bit codes stay under 2 bytes/pixel
  }

  /** @returns {Uint8Array} a view of the shared buffer, valid until the next call */
  encode(pixels, minSize) {
    const powers = GifLzw.POWERS;
    const clearCode = powers[minSize];
    const endCode = clearCode + 1;
    const codes = this.codes;
    const stamps = this.stamps;
    const out = this.out;
    let size = minSize + 1;
    let nextCode = endCode + 1;
    let generation = ++this.generation;
    let buffer = 0;
    let bits = 0;
    let length = 0;

    const emit = code => {
      buffer += code * powers[bits];
      bits += size;
      while(bits >= 8) {
        out[length] = buffer % 256;
        length++;
        buffer = Math.floor(buffer / 256);
        bits -= 8;
      }
    };

    emit(clearCode);
    let current = pixels[0];
    for(let i = 1; i < pixels.length; i++) {
      const pixel = pixels[i];
      const key = current * 256 + pixel;
      if(stamps[key] === generation) {
        current = codes[key];
        continue;
      }
      emit(current);
      if(nextCode < GifLzw.MAX_CODES) {
        codes[key] = nextCode;
        stamps[key] = generation;
        nextCode++;
        if(nextCode > powers[size] && size < GifLzw.MAX_BITS) {
          size++;
        }
      }
      else {
        emit(clearCode);
        generation = ++this.generation;
        size = minSize + 1;
        nextCode = endCode + 1;
      }
      current = pixel;
    }
    emit(current);
    emit(endCode);
    if(bits > 0) {
      out[length] = buffer % 256;
      length++;
    }
    return out.subarray(0, length);
  }
}

/**
 * Indexes and LZW-packs GIF frames on a few workers, one frame each, in parallel.
 * Every worker runs its own GifStream copy with the palette lookup of the main one.
 * Without workers the frames are encoded on the page.
 */
class GifFrames {
  /** @param {GifStream} stream started (palette built) */
  constructor(stream) {
    this.stream = stream;
    this.pool = new WorkerPool(GifFrames.workerSource());
    this.pool.broadcast({
      setup: true,
      width: stream.width,
      height: stream.height,
      transparent: stream.transparent,
      lookup: stream.lookup,
    });
  }

  /** The classes the worker needs, then its message handler. */
  static workerSource() {
    const handler = `
      let stream = null;

      self.onmessage = event => {
        const job = event.data;
        if(job.setup) {
          stream = new GifStream(job.width, job.height, 1, job.transparent);
          stream.lookup = job.lookup;
          return;
        }
        stream.index(new Uint8ClampedArray(job.rgba));
        const bytes = stream.frameBytes(job.delay);
        self.postMessage({ id: job.id, bytes: bytes }, [bytes.buffer]);
      };
    `;
    const parts = [ByteList.toString(), GifLzw.toString(), GifStream.toString(), handler];
    return parts.join('\n');
  }

  /** Frames worth keeping in flight. */
  get size() {
    return this.pool.isEmpty ? 1 : this.pool.size;
  }

  /**
   * @param {Uint8ClampedArray} rgba handed over to the worker (unusable here afterwards)
   * @param {number} delay hundredths of a second
   * @returns {Promise<Uint8Array>} the frame block
   */
  async encode(rgba, delay) {
    if(this.pool.isEmpty) {
      this.stream.index(rgba);
      return this.stream.frameBytes(delay);
    }
    const result = await this.pool.run({ rgba: rgba.buffer, delay: delay }, [rgba.buffer]);
    return result.bytes;
  }

  close() {
    this.pool.close();
  }
}
