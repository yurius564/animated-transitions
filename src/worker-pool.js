/**
 * A few workers built from an inline script (the page runs from file://, so no worker files).
 * Jobs go round robin; each answer comes back as {id, ...} and settles that job's promise.
 */
class WorkerPool {
  static MAX_WORKERS = 8;

  /** @param {string} source worker script; it must answer every job with its id */
  constructor(source) {
    this.workers = WorkerPool.start(source);
    this.waiting = new Map();          // job id -> {resolve, reject}
    this.nextId = 0;
    this.nextWorker = 0;
    for(const worker of this.workers) {
      worker.onmessage = event => this.onDone(event.data);
      worker.onerror = event => this.onFailure(event);
    }
  }

  get isEmpty() {
    return this.workers.length === 0;
  }

  /** Jobs worth keeping in flight: two per worker, so none waits between jobs. */
  get size() {
    return Math.max(2, this.workers.length * 2);
  }

  static count() {
    const cores = navigator.hardwareConcurrency || 2;
    const count = cores - 1;
    return Math.min(WorkerPool.MAX_WORKERS, Math.max(1, count));
  }

  /** The workers, or none when this browser can't make them. */
  static start(source) {
    if(typeof Worker !== 'function') return [];
    const blob = new Blob([source], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    const workers = [];
    try {
      for(let i = 0; i < WorkerPool.count(); i++) {
        workers.push(new Worker(url));
      }
    }
    catch {
      workers.forEach(worker => worker.terminate());
      workers.length = 0;
    }
    URL.revokeObjectURL(url);
    return workers;
  }

  /** Sends the same message to every worker (setup). */
  broadcast(message) {
    for(const worker of this.workers) {
      worker.postMessage(message);
    }
  }

  /**
   * @param {object} message job data; an id is added
   * @param {Array<Transferable>} transfer objects handed over without a copy
   * @returns {Promise<object>} the worker's answer
   */
  run(message, transfer) {
    const id = this.nextId;
    this.nextId++;
    const worker = this.workers[this.nextWorker];
    this.nextWorker = (this.nextWorker + 1) % this.workers.length;
    const done = new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve, reject: reject });
    });
    worker.postMessage({ ...message, id: id }, transfer);
    return done;
  }

  onDone(result) {
    const job = this.waiting.get(result.id);
    this.waiting.delete(result.id);
    job.resolve(result);
  }

  onFailure(event) {
    const error = new Error(`Export worker failed: ${event.message}`);
    for(const job of this.waiting.values()) {
      job.reject(error);
    }
    this.waiting.clear();
  }

  close() {
    this.workers.forEach(worker => worker.terminate());
    this.workers = [];
  }
}
