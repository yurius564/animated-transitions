/**
 * MP4 / QuickTime MOV writer for one video track at a constant frame rate.
 * Codecs: H.264 ('avc1' + avcC), H.265 ('hvc1' + hvcC) or PNG frames ('png ', MOV only).
 * Layout: ftyp, a 64-bit mdat streamed sample by sample, then moov with the sample tables.
 * Repeated loops point at the same samples again, so they cost no extra bytes.
 */
class Mp4Muxer {
  static MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];
  static LANGUAGE_UND = 0x55C4;      // ISO 639-2 "und", packed 5 bits per letter
  static DPI_72 = 0x00480000;        // 72.0 in 16.16 fixed point
  static MDAT_HEADER = 16;           // size(1) + 'mdat' + 64-bit size

  /**
   * @param {DiskSink|MemorySink} sink
   * @param {{brand: string, codec: string, width: number, height: number, fps: number,
   *   alpha?: boolean}} o
   *   brand 'mp4' or 'mov'; codec 'avc1', 'hvc1' or 'png '
   */
  constructor(sink, o) {
    this.sink = sink;
    this.brand = o.brand;
    this.codec = o.codec;
    this.width = o.width;
    this.height = o.height;
    this.fps = o.fps;
    this.depth = o.alpha ? 32 : 24;   // PNG frames with an alpha channel
    this.timescale = Math.round(o.fps * 1000);
    this.sampleDelta = 1000;
    this.description = null;          // avcC / hvcC payload from the encoder
    this.sizes = [];
    this.offsets = [];
    this.keys = [];
    this.writes = Promise.resolve();
  }

  async start() {
    const out = new BoxWriter();
    this.writeFtyp(out);
    this.mdatStart = out.length;
    out.u32(1);                       // size 1 = 64-bit size follows
    out.text('mdat');
    out.u64(0);                       // patched in finish()
    this.position = out.length;
    await this.sink.write(out.toArray());
  }

  /** Queues one encoded frame (Uint8Array or Blob); writes happen in order. */
  addSample(data, isKey) {
    const size = Sinks.sizeOf(data);
    this.offsets.push(this.position);
    this.sizes.push(size);
    this.keys.push(isKey);
    this.position += size;
    this.writes = this.writes.then(() => this.sink.write(data));
    return this.writes;
  }

  /** Plays the samples written so far count times in total. */
  repeat(count) {
    const sizes = [...this.sizes];
    const offsets = [...this.offsets];
    const keys = [...this.keys];
    for(let i = 1; i < count; i++) {
      this.sizes.push(...sizes);
      this.offsets.push(...offsets);
      this.keys.push(...keys);
    }
  }

  async finish() {
    await this.writes;
    const mdatSize = this.position - this.mdatStart;
    const size = new BoxWriter();
    size.u64(mdatSize);
    await this.sink.writeAt(this.mdatStart + 8, size.toArray());
    const out = new BoxWriter();
    this.writeMoov(out);
    await this.sink.write(out.toArray());
    return this.sink.close();
  }

  //#region [ Boxes ]
  writeFtyp(out) {
    out.box('ftyp', () => {
      if(this.brand === 'mov') {
        out.text('qt  ');
        out.u32(0x200);
        out.text('qt  ');
        return;
      }
      out.text('isom');
      out.u32(0x200);
      out.text('isom');
      out.text('iso2');
      out.text(this.codec === 'hvc1' ? 'hvc1' : 'avc1');
      out.text('mp41');
    });
  }

  get frameCount() {
    return this.sizes.length;
  }

  /** Duration in movie time (ms). */
  get durationMs() {
    return Math.round(this.frameCount * 1000 / this.fps);
  }

  writeMoov(out) {
    out.box('moov', () => {
      this.writeMvhd(out);
      out.box('trak', () => {
        this.writeTkhd(out);
        out.box('mdia', () => {
          this.writeMdhd(out);
          this.writeHdlr(out, 'mhlr', 'vide', 'VideoHandler');
          out.box('minf', () => this.writeMinf(out));
        });
      });
    });
  }

  writeMvhd(out) {
    out.fullBox('mvhd', 0, 0, () => {
      out.u32(0);                     // creation time
      out.u32(0);                     // modification time
      out.u32(1000);                  // timescale: ms
      out.u32(this.durationMs);
      out.u32(0x00010000);            // rate 1.0
      out.u16(0x0100);                // volume 1.0
      out.zeros(10);
      out.u32List(Mp4Muxer.MATRIX);
      out.zeros(24);
      out.u32(2);                     // next track id
    });
  }

  writeTkhd(out) {
    const enabledInMovie = 3;
    out.fullBox('tkhd', 0, enabledInMovie, () => {
      out.u32(0);
      out.u32(0);
      out.u32(1);                     // track id
      out.u32(0);
      out.u32(this.durationMs);
      out.zeros(8);
      out.u16(0);                     // layer
      out.u16(0);                     // alternate group
      out.u16(0);                     // volume (video)
      out.u16(0);
      out.u32List(Mp4Muxer.MATRIX);
      out.u32(this.width * 65536);    // 16.16 fixed point
      out.u32(this.height * 65536);
    });
  }

  writeMdhd(out) {
    out.fullBox('mdhd', 0, 0, () => {
      out.u32(0);
      out.u32(0);
      out.u32(this.timescale);
      out.u32(this.frameCount * this.sampleDelta);
      out.u16(Mp4Muxer.LANGUAGE_UND);
      out.u16(0);
    });
  }

  /** MOV names the component type and uses a counted name; MP4 leaves both plain. */
  writeHdlr(out, componentType, handler, name) {
    const isMov = this.brand === 'mov';
    out.fullBox('hdlr', 0, 0, () => {
      out.text(isMov ? componentType : '\0\0\0\0');
      out.text(handler);
      out.zeros(12);
      if(isMov) {
        out.u8(name.length);
        out.text(name);
        return;
      }
      out.text(name);
      out.u8(0);
    });
  }

  writeMinf(out) {
    out.fullBox('vmhd', 0, 1, () => {
      out.zeros(8);                   // graphics mode + op color
    });
    if(this.brand === 'mov') {
      this.writeHdlr(out, 'dhlr', 'url ', 'DataHandler');
    }
    out.box('dinf', () => {
      out.fullBox('dref', 0, 0, () => {
        out.u32(1);
        out.fullBox('url ', 0, 1, () => {});   // flag 1: media is in this file
      });
    });
    out.box('stbl', () => this.writeStbl(out));
  }

  writeStbl(out) {
    out.fullBox('stsd', 0, 0, () => {
      out.u32(1);
      this.writeSampleEntry(out);
    });
    out.fullBox('stts', 0, 0, () => {
      out.u32(1);
      out.u32(this.frameCount);
      out.u32(this.sampleDelta);
    });
    this.writeStss(out);
    out.fullBox('stsc', 0, 0, () => {
      out.u32(1);
      out.u32(1);                     // first chunk
      out.u32(1);                     // one sample per chunk
      out.u32(1);                     // sample description 1
    });
    out.fullBox('stsz', 0, 0, () => {
      out.u32(0);                     // sizes differ
      out.u32(this.frameCount);
      out.u32List(this.sizes);
    });
    out.fullBox('co64', 0, 0, () => {
      out.u32(this.frameCount);
      for(const offset of this.offsets) {
        out.u64(offset);
      }
    });
  }

  /** Sync samples; left out when every sample is a key frame (PNG). */
  writeStss(out) {
    const keyNumbers = [];
    this.keys.forEach((isKey, index) => {
      if(isKey) {
        keyNumbers.push(index + 1);
      }
    });
    if(keyNumbers.length === this.frameCount) return;
    out.fullBox('stss', 0, 0, () => {
      out.u32(keyNumbers.length);
      out.u32List(keyNumbers);
    });
  }

  writeSampleEntry(out) {
    const isPng = this.codec === 'png ';
    out.box(this.codec, () => {
      out.zeros(6);
      out.u16(1);                     // data reference index
      out.zeros(16);                  // version, revision, vendor, qualities
      out.u16(this.width);
      out.u16(this.height);
      out.u32(Mp4Muxer.DPI_72);
      out.u32(Mp4Muxer.DPI_72);
      out.u32(0);
      out.u16(1);                     // frames per sample
      out.pascal32(isPng ? 'PNG' : '');
      out.u16(this.depth);
      out.u16(0xFFFF);                // pre-defined -1
      if(this.codec === 'avc1') {
        out.box('avcC', () => out.bytes(this.description));
      }
      if(this.codec === 'hvc1') {
        out.box('hvcC', () => out.bytes(this.description));
      }
    });
  }
  //#endregion
}

/** Big-endian byte list with nested boxes (sizes are patched when a box closes). */
class BoxWriter {
  constructor() {
    this.list = [];
  }

  get length() {
    return this.list.length;
  }

  u8(value) {
    this.list.push(value % 256);
  }

  u16(value) {
    this.u8(Math.floor(value / 256));
    this.u8(value);
  }

  u32(value) {
    this.list.push(...BoxWriter.u32Bytes(value));
  }

  u64(value) {
    const high = Math.floor(value / 4294967296);
    const low = value % 4294967296;
    this.u32(high);
    this.u32(low);
  }

  u32List(values) {
    for(const value of values) {
      this.u32(value);
    }
  }

  zeros(count) {
    for(let i = 0; i < count; i++) {
      this.list.push(0);
    }
  }

  text(value) {
    for(const char of value) {
      this.list.push(char.charCodeAt(0));
    }
  }

  /** A counted string padded to 32 bytes (QuickTime compressor name). */
  pascal32(value) {
    this.u8(value.length);
    this.text(value);
    this.zeros(31 - value.length);
  }

  bytes(data) {
    const view = data instanceof Uint8Array ? data : new Uint8Array(data);
    for(const value of view) {
      this.list.push(value);
    }
  }

  box(type, fill) {
    const start = this.list.length;
    this.u32(0);
    this.text(type);
    fill();
    const size = this.list.length - start;
    this.list.splice(start, 4, ...BoxWriter.u32Bytes(size));
  }

  fullBox(type, version, flags, fill) {
    this.box(type, () => {
      this.u8(version);
      this.u8(Math.floor(flags / 65536));
      this.u8(Math.floor(flags / 256));
      this.u8(flags);
      fill();
    });
  }

  static u32Bytes(value) {
    return [
      Math.floor(value / 16777216) % 256,
      Math.floor(value / 65536) % 256,
      Math.floor(value / 256) % 256,
      value % 256,
    ];
  }

  toArray() {
    return Uint8Array.from(this.list);
  }
}
