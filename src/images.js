/** Uploaded images and their center-cropped cell copies (all cells share one size). */
class ImageStore {
  /** @type {Array<{name: string, url: string, bitmap: ImageBitmap, cell: HTMLCanvasElement}>} */
  static items = [];

  //#region [ Files ]
  /**
   * Loads image files (non-images are skipped) and appends them in the given order.
   * They join the list only once all are decoded, so the preview never sees an item without
   * its cell (the caller refits right after).
   */
  static async add(files) {
    const loaded = [];
    for(const file of files) {
      if(!file.type.startsWith('image/')) continue;
      const bitmap = await createImageBitmap(file);
      const item = {
        name: file.name,
        url: URL.createObjectURL(file),
        bitmap: bitmap,
        cell: null,
        sprite: null,
        styleKey: '',
        shown: true,          // false = kept in the list but left out of the render
      };
      loaded.push(item);
    }
    ImageStore.items.push(...loaded);
  }

  /** Images that take part in the render, in list order. */
  static active() {
    return ImageStore.items.filter(item => item.shown);
  }

  /** Size of the shown image with the most pixels, or null without any. */
  static biggest() {
    let best = null;
    for(const item of ImageStore.active()) {
      const area = item.bitmap.width * item.bitmap.height;
      if(best === null || area > best.area) {
        best = { w: item.bitmap.width, h: item.bitmap.height, area: area };
      }
    }
    return best;
  }

  static remove(index) {
    const item = ImageStore.items[index];
    URL.revokeObjectURL(item.url);
    item.bitmap.close();
    ImageStore.items.splice(index, 1);
  }

  static clear() {
    while(ImageStore.items.length > 0) {
      ImageStore.remove(0);
    }
  }
  //#endregion

  //#region [ Cells ]
  /**
   * Cell size from the size mode.
   * - both: the given width and height.
   * - width: the given width; height of the widest-looking image, so no cell needs padding.
   * - height: the given height; width of the tallest-looking image.
   */
  static cellSize(mode, width, height) {
    const items = ImageStore.active();
    if(mode === 'both' || items.length === 0) {
      return { w: width, h: height };
    }
    if(mode === 'width') {
      const heights = items.map(item => width * item.bitmap.height / item.bitmap.width);
      const minHeight = Math.max(1, Math.round(Math.min(...heights)));
      return { w: width, h: minHeight };
    }
    const widths = items.map(item => height * item.bitmap.width / item.bitmap.height);
    const minWidth = Math.max(1, Math.round(Math.min(...widths)));
    return { w: minWidth, h: height };
  }

  /** Rebuilds every cell copy whose size changed, and every sprite whose look changed. */
  static fit(size, style) {
    const styleKey = `${size.w}x${size.h} ${JSON.stringify(style)}`;
    for(const item of ImageStore.items) {
      const isSameSize = item.cell?.width === size.w && item.cell?.height === size.h;
      if(!isSameSize) {
        item.cell = ImageStore.crop(item.bitmap, size.w, size.h);
      }
      if(item.styleKey === styleKey) continue;
      item.sprite = CellStyle.build(item.cell, style);
      item.styleKey = styleKey;
    }
  }

  /** Scales the image to cover w x h and keeps its center. */
  static crop(bitmap, w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const scale = Math.max(w / bitmap.width, h / bitmap.height);
    const drawW = bitmap.width * scale;
    const drawH = bitmap.height * scale;
    const x = (w - drawW) / 2;
    const y = (h - drawH) / 2;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, x, y, drawW, drawH);
    return canvas;
  }
  //#endregion
}
