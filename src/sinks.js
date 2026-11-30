/**
 * Where exported bytes go. With the File System Access API the file is streamed to disk as it is
 * made (big lossless exports never sit in memory); otherwise it is kept in memory and downloaded.
 */
class Sinks {
  static canSave() {
    return typeof window.showSaveFilePicker === 'function';
  }

  static canPickFolder() {
    return typeof window.showDirectoryPicker === 'function';
  }

  /**
   * Opens a file to write. Asks for the place first when the browser can stream to disk.
   * @returns {Promise<DiskSink|MemorySink|null>} null when the user closed the picker
   */
  static async file(name, mime, ext) {
    if(!Sinks.canSave()) {
      return new MemorySink(name, mime);
    }
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: ext.toUpperCase(), accept: { [mime]: [`.${ext}`] } }],
      });
      const writable = await handle.createWritable();
      return new DiskSink(writable);
    }
    catch(error) {
      if(error.name === 'AbortError') return null;
      throw error;
    }
  }

  /** A folder picked by the user, or null when closed (or unsupported). */
  static async folder() {
    if(!Sinks.canPickFolder()) return null;
    try {
      return await window.showDirectoryPicker({ mode: 'readwrite' });
    }
    catch(error) {
      if(error.name === 'AbortError') return null;
      throw error;
    }
  }

  static sizeOf(data) {
    return data instanceof Blob ? data.size : data.length;
  }
}

/** Streams to a file on disk; supports writing back at an earlier position. */
class DiskSink {
  constructor(writable) {
    this.writable = writable;
    this.position = 0;
  }

  /** @param {Uint8Array|Blob} data */
  async write(data) {
    await this.writable.write({ type: 'write', position: this.position, data: data });
    this.position += Sinks.sizeOf(data);
  }

  async writeAt(position, bytes) {
    await this.writable.write({ type: 'write', position: position, data: bytes });
  }

  /** @returns {Promise<null>} nothing left to download */
  async close() {
    await this.writable.close();
    return null;
  }

  async abort() {
    await this.writable.abort();
  }
}

/** Keeps the parts in memory and hands back a Blob to download. */
class MemorySink {
  constructor(name, mime) {
    this.name = name;
    this.mime = mime;
    this.parts = [];
    this.starts = [];
    this.position = 0;
  }

  async write(data) {
    this.parts.push(data);
    this.starts.push(this.position);
    this.position += Sinks.sizeOf(data);
  }

  /** Patches bytes inside one earlier Uint8Array part. */
  async writeAt(position, bytes) {
    for(let i = this.parts.length - 1; i >= 0; i--) {
      if(this.starts[i] > position) continue;
      this.parts[i].set(bytes, position - this.starts[i]);
      return;
    }
  }

  async close() {
    return new Blob(this.parts, { type: this.mime });
  }

  async abort() {
    this.parts = [];
  }
}
