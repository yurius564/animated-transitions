/**
 * Export of one loop (repeated by the loop count where the format allows):
 * GIF, MP4 H.264 / H.265 at a constant frame rate (WebCodecs), lossless MOV with PNG frames,
 * PNG image sequence, and WebM recorded in real time.
 */
class Exporter {
  static GIF_MAX_FPS = 50;        // browsers slow down GIF delays under 2/100 s
  static PALETTE_SAMPLES = 4;     // frames sampled to build the GIF palette
  static ENCODE_QUEUE = 6;        // frames waiting in the video encoder before we pause
  static KEY_SECONDS = 1;         // a key frame every second (easy scrubbing in editors)
  static FILE_WRITES = 8;         // PNG files being written to the folder at once
  static SLICE_MS = 16;           // work this long between pauses that let the page update
  static lastPause = 0;
  static PROBE = { width: 1920, height: 1080, fps: 30, bitrate: 20000000 };
  static CODECS = {
    avc: {
      label: 'MP4 (H.264)',
      fourcc: 'avc1',
      strings: ['avc1.640034', 'avc1.640033', 'avc1.64002A', 'avc1.640028'],
      extra: { avc: { format: 'avc' } },
    },
    hevc: {
      label: 'MP4 (H.265)',
      fourcc: 'hvc1',
      strings: ['hvc1.1.6.L153.90', 'hvc1.1.6.L150.90', 'hvc1.1.6.L123.90', 'hvc1.1.6.L120.90'],
      extra: { hevc: { format: 'hevc' } },
    },
  };
  static RECORDER_TYPES = [
    { mime: 'video/webm;codecs=vp9', label: 'WebM (VP9, real time)', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8', label: 'WebM (VP8, real time)', ext: 'webm' },
    { mime: 'video/mp4;codecs=avc1.640033', label: 'MP4 (real time)', ext: 'mp4' },
  ];

  //#region [ Formats ]
  /** Formats this browser can make, best for editing first after GIF. */
  static async formats() {
    const list = [{ id: 'gif', kind: 'gif', label: 'GIF', ext: 'gif' }];
    let hasAvc = false;
    for(const name of Object.keys(Exporter.CODECS)) {
      const probe = Exporter.PROBE;
      const config = await Exporter.findCodec(
        name,
        probe.width,
        probe.height,
        probe.fps,
        probe.bitrate,
      );
      if(!config) continue;
      if(name === 'avc') {
        hasAvc = true;
      }
      const label = Exporter.CODECS[name].label;
      list.push({ id: `mp4-${name}`, kind: 'codec', codec: name, label: label, ext: 'mp4' });
    }
    list.push({ id: 'mov-png', kind: 'mov-png', label: 'MOV (PNG, lossless)', ext: 'mov' });
    list.push({ id: 'png-seq', kind: 'png-seq', label: 'PNG sequence', ext: 'png' });
    for(const type of Exporter.RECORDER_TYPES) {
      const isMp4 = type.ext === 'mp4';
      if(isMp4 && hasAvc) continue;
      if(!MediaRecorder.isTypeSupported(type.mime)) continue;
      list.push({ id: type.mime, kind: 'recorder', label: type.label, ext: type.ext });
    }
    return Exporter.dedupeRecorders(list);
  }

  /** Keeps one WebM recorder entry. */
  static dedupeRecorders(list) {
    let hasWebm = false;
    return list.filter(format => {
      if(format.kind !== 'recorder' || format.ext !== 'webm') return true;
      if(hasWebm) return false;
      hasWebm = true;
      return true;
    });
  }

  /** First supported encoder config for this codec and size, or null. */
  static async findCodec(name, width, height, fps, bitrate) {
    if(typeof VideoEncoder === 'undefined') return null;
    const codec = Exporter.CODECS[name];
    for(const codecString of codec.strings) {
      const config = {
        codec: codecString,
        width: width,
        height: height,
        bitrate: bitrate,
        framerate: fps,
        latencyMode: 'quality',
        ...codec.extra,
      };
      try {
        const support = await VideoEncoder.isConfigSupported(config);
        if(support.supported) return config;
      }
      catch {
        continue;
      }
    }
    return null;
  }
  //#endregion

  /**
   * @param {{layout: Layout, items: Array, background: BackgroundSpec, width: number,
   *   height: number, fps: number, loops: number, format: object, bitrate: number,
   *   name: string, onProgress: function(number),
   *   job: {cancelled: boolean}}} o
   */
  static async run(o) {
    const kind = o.format.kind;
    if(kind === 'gif') return Exporter.gif(o);
    if(kind === 'codec') return Exporter.encoded(o);
    if(kind === 'mov-png') return Exporter.movPng(o);
    if(kind === 'png-seq') return Exporter.pngSequence(o);
    return Exporter.recorded(o);
  }

  static canvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  /** A canvas that is never shown: OffscreenCanvas when the browser has it. */
  static surface(width, height) {
    if(typeof OffscreenCanvas === 'function') {
      return new OffscreenCanvas(width, height);
    }
    return Exporter.canvas(width, height);
  }

  static gifFps(fps) {
    return Math.min(fps, Exporter.GIF_MAX_FPS);
  }

  static cycles(o) {
    return Math.max(1, o.loops);
  }

  //#region [ GIF ]
  static async gif(o) {
    const canvas = Exporter.canvas(o.width, o.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const fps = Exporter.gifFps(o.fps);
    const frames = o.layout.frameCount(fps);
    const transparent = o.background.type === 'none';
    const writer = new GifStream(o.width, o.height, o.loops, transparent);

    for(let i = 0; i < Exporter.PALETTE_SAMPLES; i++) {
      const phase = i / Exporter.PALETTE_SAMPLES;
      writer.sample(Exporter.drawFrame(ctx, o, phase));
    }
    writer.start();

    // frames are drawn here while earlier ones are packed on other cores, then written in order
    const packer = new GifFrames(writer);
    const pack = frame => {
      const rgba = Exporter.drawFrame(ctx, o, frame / frames);
      return packer.encode(rgba, Exporter.gifDelay(frame, fps));
    };
    const write = bytes => writer.addEncoded(bytes);
    let isDone = false;
    try {
      isDone = await Exporter.pipeline(o, frames, packer.size, pack, write);
    }
    finally {
      packer.close();
    }
    if(!isDone) return;
    Exporter.download(writer.finish(), `${o.name}.gif`);
  }

  /** Delay of one frame in 1/100 s; rounding is spread so the loop keeps its length. */
  static gifDelay(frame, fps) {
    const start = Math.round(frame * 100 / fps);
    const end = Math.round((frame + 1) * 100 / fps);
    return Math.max(1, end - start);
  }

  static drawFrame(ctx, o, phase) {
    Renderer.draw(ctx, o.layout, o.items, phase, o.background);
    const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
    return image.data;
  }
  //#endregion

  //#region [ MP4 (WebCodecs) ]
  /** H.264 / H.265 MP4 at a constant frame rate, encoded faster than real time. */
  static async encoded(o) {
    const width = Exporter.even(o.width);
    const height = Exporter.even(o.height);
    const bitrate = o.bitrate * 1000000;
    const config = await Exporter.findCodec(o.format.codec, width, height, o.fps, bitrate);
    if(!config) {
      throw new Error(`${o.format.label} can't encode ${width} x ${height} at ${o.fps} fps here.`);
    }
    const sink = await Sinks.file(`${o.name}.mp4`, 'video/mp4', 'mp4');
    if(!sink) return;

    const muxer = new Mp4Muxer(sink, {
      brand: 'mp4',
      codec: Exporter.CODECS[o.format.codec].fourcc,
      width: width,
      height: height,
      fps: o.fps,
    });
    await muxer.start();
    const state = { failure: null };
    const encoder = new VideoEncoder({
      output: (chunk, meta) => Exporter.onChunk(muxer, chunk, meta),
      error: error => {
        state.failure = error;
      },
    });
    encoder.configure(config);
    await Exporter.encodeLoop(encoder, o, width, height, state);
    await encoder.flush();
    encoder.close();
    if(o.job.cancelled) {
      await sink.abort();
      return;
    }
    muxer.repeat(Exporter.cycles(o));
    await Exporter.finish(muxer, `${o.name}.mp4`);
  }

  static async encodeLoop(encoder, o, width, height, state) {
    // video has no alpha: an opaque canvas spares the encoder from dropping it per frame
    const canvas = Exporter.surface(width, height);
    const ctx = canvas.getContext('2d', { alpha: false });
    const frames = o.layout.frameCount(o.fps);
    const keyInterval = Math.max(1, Math.round(o.fps * Exporter.KEY_SECONDS));
    const frameMicros = 1000000 / o.fps;
    for(let index = 0; index < frames; index++) {
      if(o.job.cancelled) return;
      if(state.failure) throw state.failure;
      Renderer.draw(ctx, o.layout, o.items, index / frames, o.background);
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(index * frameMicros),
        duration: Math.round(frameMicros),
      });
      encoder.encode(frame, { keyFrame: index % keyInterval === 0 });
      frame.close();
      o.onProgress((index + 1) / frames);
      await Exporter.drain(encoder);
    }
  }

  static onChunk(muxer, chunk, meta) {
    const description = meta?.decoderConfig?.description;
    if(description && !muxer.description) {
      muxer.description = Exporter.copyBytes(description);
    }
    const bytes = new Uint8Array(chunk.byteLength);
    chunk.copyTo(bytes);
    muxer.addSample(bytes, chunk.type === 'key');
  }

  /** Waits while the encoder has too many frames queued. */
  static async drain(encoder) {
    await Exporter.yieldToPage();
    while(encoder.encodeQueueSize > Exporter.ENCODE_QUEUE) {
      await Exporter.dequeued(encoder);
    }
  }

  /** Resolves when the encoder takes a frame from its queue (next task on older browsers). */
  static dequeued(encoder) {
    if(!('ondequeue' in encoder)) return Exporter.nextTask();
    return new Promise(resolve => {
      encoder.addEventListener('dequeue', resolve, { once: true });
    });
  }

  static copyBytes(source) {
    if(ArrayBuffer.isView(source)) {
      const start = source.byteOffset;
      const end = source.byteOffset + source.byteLength;
      return new Uint8Array(source.buffer.slice(start, end));
    }
    return new Uint8Array(source.slice(0));
  }

  /** 4:2:0 video needs even sizes. */
  static even(value) {
    return value - value % 2;
  }
  //#endregion

  //#region [ PNG: MOV and sequence ]
  /** Lossless QuickTime with one PNG per frame; repeated loops reuse the same frames. */
  static async movPng(o) {
    const sink = await Sinks.file(`${o.name}.mov`, 'video/quicktime', 'mov');
    if(!sink) return;
    const muxer = new Mp4Muxer(sink, {
      brand: 'mov',
      codec: 'png ',
      alpha: o.background.type === 'none',
      width: o.width,
      height: o.height,
      fps: o.fps,
    });
    await muxer.start();
    const isDone = await Exporter.eachPng(o, png => muxer.addSample(png, true));
    if(!isDone) {
      await sink.abort();
      return;
    }
    muxer.repeat(Exporter.cycles(o));
    await Exporter.finish(muxer, `${o.name}.mov`);
  }

  /** One loop as numbered PNGs in a new folder inside the picked one (ZIP download without). */
  static async pngSequence(o) {
    const canStream = Sinks.canPickFolder();
    const parent = canStream ? await Sinks.folder() : null;
    if(canStream && !parent) return;
    const folder = canStream ? await parent.getDirectoryHandle(o.name, { create: true }) : null;
    const zipFiles = [];
    const writes = [];
    const save = async (png, index) => {
      const name = `${o.name}_${String(index).padStart(5, '0')}.png`;
      if(folder) {
        await Exporter.queueWrite(writes, Exporter.saveInFolder(folder, name, png));
        return;
      }
      const data = new Uint8Array(await png.arrayBuffer());
      zipFiles.push({ name: `${o.name}/${name}`, data: data });
    };
    const isDone = await Exporter.eachPng(o, save);
    await Promise.all(writes);
    if(!isDone || folder) return;
    const zip = DAE.Zip.make(zipFiles);
    Exporter.download(new Blob([zip], { type: 'application/zip' }), `${o.name}.zip`);
  }

  /**
   * Renders one loop and hands each frame's PNG to save(png, index) in frame order,
   * while the next frames are already encoding on other cores.
   * @returns {Promise<boolean>} false when cancelled
   */
  static async eachPng(o, save) {
    const isOpaque = o.background.type !== 'none';
    const canvas = Exporter.surface(o.width, o.height);
    const ctx = canvas.getContext('2d', { alpha: !isOpaque });
    const encoder = new PngEncoder(isOpaque);
    const frames = o.layout.frameCount(o.fps);
    const encode = index => {
      Renderer.draw(ctx, o.layout, o.items, index / frames, o.background);
      return encoder.encode(canvas);
    };
    try {
      return await Exporter.pipeline(o, frames, encoder.size, encode, save);
    }
    finally {
      encoder.close();
    }
  }

  /**
   * Calls produce(index) for every frame with up to size results still pending, and
   * consume(result, index) in frame order as results arrive.
   * @returns {Promise<boolean>} false when cancelled
   */
  static async pipeline(o, frames, size, produce, consume) {
    const queue = [];
    let consumed = 0;
    const consumeNext = async () => {
      await consume(await queue.shift(), consumed);
      consumed++;
      o.onProgress(consumed / frames);
    };
    for(let index = 0; index < frames; index++) {
      if(o.job.cancelled) return false;
      if(queue.length >= size) {
        await consumeNext();
      }
      queue.push(produce(index));
      await Exporter.yieldToPage();
    }
    while(queue.length > 0) {
      if(o.job.cancelled) return false;
      await consumeNext();
    }
    return true;
  }

  /** Keeps a few file writes going at once; waits for the oldest when the list is full. */
  static async queueWrite(writes, write) {
    writes.push(write);
    if(writes.length < Exporter.FILE_WRITES) return;
    await writes.shift();
  }

  static async saveInFolder(folder, name, blob) {
    const handle = await folder.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
  }
  //#endregion

  //#region [ Real-time recorder ]
  /** Records the loop in real time; one frame is pushed to the stream per tick. */
  static async recorded(o) {
    const canvas = Exporter.canvas(o.width, o.height);
    const ctx = canvas.getContext('2d');
    const frames = o.layout.frameCount(o.fps);
    const total = frames * Exporter.cycles(o);
    const frameMs = 1000 / o.fps;

    Renderer.draw(ctx, o.layout, o.items, 0, o.background);
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    const recorder = new MediaRecorder(stream, {
      mimeType: o.format.id,
      videoBitsPerSecond: o.bitrate * 1000000,
    });
    const chunks = [];
    recorder.ondataavailable = e => chunks.push(e.data);
    const stopped = new Promise(resolve => {
      recorder.onstop = resolve;
    });
    recorder.start(1000);

    const startTime = performance.now();
    for(let i = 0; i < total; i++) {
      if(o.job.cancelled) break;
      const phase = (i % frames) / frames;
      Renderer.draw(ctx, o.layout, o.items, phase, o.background);
      track.requestFrame();
      o.onProgress((i + 1) / total);
      await Exporter.waitUntil(startTime + (i + 1) * frameMs);
    }
    recorder.stop();
    await stopped;
    track.stop();
    if(o.job.cancelled) return;
    const blob = new Blob(chunks, { type: o.format.id });
    Exporter.download(blob, `${o.name}.${o.format.ext}`);
  }

  static waitUntil(time) {
    const delay = Math.max(0, time - performance.now());
    return new Promise(resolve => setTimeout(resolve, delay));
  }
  //#endregion

  /** Closes the muxer; downloads when the file was kept in memory. */
  static async finish(muxer, name) {
    const blob = await muxer.finish();
    if(blob) {
      Exporter.download(blob, name);
    }
  }

  /** Lets the page paint and take input, at most once per time slice. */
  static async yieldToPage() {
    const now = performance.now();
    if(now - Exporter.lastPause < Exporter.SLICE_MS) return;
    await Exporter.nextTask();
    Exporter.lastPause = performance.now();
  }

  /** Waits for the next task without the 4 ms floor that nested timers get. */
  static nextTask() {
    const hasYield = typeof globalThis.scheduler?.yield === 'function';
    if(hasYield) return scheduler.yield();
    return new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => resolve();
      channel.port2.postMessage(null);
    });
  }

  static download(blob, name) {
    const $link = document.createElement('a');
    $link.href = URL.createObjectURL(blob);
    $link.download = name;
    $link.click();
    setTimeout(() => URL.revokeObjectURL($link.href), 10000);
  }
}
