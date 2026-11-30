/**
 * PNG encoding spread over a few workers, so frames encode in parallel on several cores.
 * Each worker draws the frame bitmap into its own OffscreenCanvas and encodes it there.
 * Falls back to encoding on the page when workers or OffscreenCanvas are missing.
 */
class PngEncoder {
  static WORKER_SOURCE = `
    let canvas = null;
    let ctx = null;

    function surface(width, height, opaque) {
      const isSame = canvas && canvas.width === width && canvas.height === height;
      if(isSame) return ctx;
      canvas = new OffscreenCanvas(width, height);
      ctx = canvas.getContext('2d', { alpha: !opaque });
      return ctx;
    }

    self.onmessage = async event => {
      const job = event.data;
      const target = surface(job.bitmap.width, job.bitmap.height, job.opaque);
      target.clearRect(0, 0, canvas.width, canvas.height);
      target.drawImage(job.bitmap, 0, 0);
      job.bitmap.close();
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      self.postMessage({ id: job.id, blob: blob });
    };
  `;

  /** @param {boolean} opaque no alpha channel: smaller files, faster encoding */
  constructor(opaque) {
    this.opaque = opaque;
    const canUse = PngEncoder.canUseWorkers();
    this.pool = canUse ? new WorkerPool(PngEncoder.WORKER_SOURCE) : null;
  }

  /** Frames that may be encoding at the same time. */
  get size() {
    return this.pool ? this.pool.size : 2;
  }

  static canUseWorkers() {
    const hasOffscreen = typeof OffscreenCanvas === 'function';
    return hasOffscreen && 'convertToBlob' in OffscreenCanvas.prototype;
  }

  /**
   * Starts encoding the canvas as it is now; drawing on it again right away is safe.
   * @param {HTMLCanvasElement|OffscreenCanvas} canvas
   * @returns {Promise<Blob>}
   */
  async encode(canvas) {
    const hasWorkers = this.pool && !this.pool.isEmpty;
    if(!hasWorkers) {
      return PngEncoder.encodeHere(canvas);
    }
    const bitmap = await PngEncoder.snapshot(canvas);
    const result = await this.pool.run({ bitmap: bitmap, opaque: this.opaque }, [bitmap]);
    return result.blob;
  }

  /** The frame as a bitmap; an OffscreenCanvas hands its pixels over without a copy. */
  static snapshot(canvas) {
    if(typeof canvas.transferToImageBitmap === 'function') {
      return Promise.resolve(canvas.transferToImageBitmap());
    }
    return createImageBitmap(canvas);
  }

  static encodeHere(canvas) {
    if(typeof canvas.convertToBlob === 'function') {
      return canvas.convertToBlob({ type: 'image/png' });
    }
    return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  }

  close() {
    this.pool?.close();
  }
}
