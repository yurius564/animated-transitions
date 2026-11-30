/** Draws the repeating grid at a loop phase (0 = first frame, 1 = first frame again). */
class Renderer {
  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {Layout} layout
   * @param {Array<{sprite: {image: HTMLCanvasElement, shadow: HTMLCanvasElement, pad: number}}>}
   *   items
   * @param {number} phase 0..1
   * @param {BackgroundSpec} background
   * @param {number} scale canvas pixels per output pixel (below 1 for a smaller preview)
   */
  static draw(ctx, layout, items, phase, background, scale = 1) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    Background.fill(ctx, background);
    const isReady = items.length > 0 && items.every(item => item.sprite);
    if(!isReady) return;

    // cells are laid out in output pixels
    const area = { w: ctx.canvas.width / scale, h: ctx.canvas.height / scale };
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    // all shadows first, so no shadow falls over a neighbor cell
    const hasShadow = items[0].sprite.shadow !== null;
    if(hasShadow) {
      Renderer.eachCell(area, layout, items, phase, (sprite, cell) => {
        Renderer.drawSprite(ctx, sprite.shadow, sprite.pad, cell);
      });
    }
    Renderer.eachCell(area, layout, items, phase, (sprite, cell) => {
      Renderer.drawSprite(ctx, sprite.image, sprite.pad, cell);
    });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Draws a sprite centered on the cell, scaled and turned when needed. */
  static drawSprite(ctx, image, pad, cell) {
    const isPlain = cell.scale === 1 && cell.angle === 0;
    if(isPlain) {
      ctx.drawImage(image, cell.x - image.width / 2, cell.y - image.height / 2);
      return;
    }
    ctx.save();
    ctx.translate(cell.x, cell.y);
    ctx.rotate(cell.angle);
    ctx.scale(cell.scale, cell.scale);
    ctx.drawImage(image, -image.width / 2, -image.height / 2);
    ctx.restore();
  }

  /** Calls draw(sprite, {x, y, scale, angle}) for every cell that can reach the area. */
  static eachCell(area, layout, items, phase, draw) {
    const pad = items[0].sprite.pad;
    const reach = pad + Math.max(layout.cell.w, layout.cell.h);   // turned cells stick out
    const extraRows = Math.ceil(reach / layout.blockH);
    const extraCols = Math.ceil(reach / layout.blockW);

    // centered at phase 0, then moved along the loop vector
    const centerX = (area.w - layout.blockW) / 2;
    const centerY = (area.h - layout.blockH) / 2;
    const offset = layout.offsetAt(phase);
    const moveX = centerX + offset.x;
    const moveY = centerY + offset.y;
    const firstY = Layout.wrap(moveY, layout.blockH) - (1 + extraRows) * layout.blockH;

    for(let y = firstY; y < area.h + reach; y += layout.blockH) {
      // each block row down carries the shear of the line offset
      const blockRow = Math.round((y - moveY) / layout.blockH);
      const rowX = moveX + blockRow * layout.shearX;
      // three blocks back: line offset and lane slide both push lines right
      const firstX = Layout.wrap(rowX, layout.blockW) - (3 + extraCols) * layout.blockW;
      for(let x = firstX; x < area.w + reach; x += layout.blockW) {
        const block = { x: x, y: y, row: blockRow };
        Renderer.eachInBlock(area, layout, items, phase, block, draw);
      }
    }
  }

  /** Visits the cells of one block, skipping those that can't reach the area. */
  static eachInBlock(area, layout, items, phase, block, draw) {
    const halfW = layout.pitchX / 2;
    const halfH = layout.pitchY / 2;
    // farthest a turned, padded sprite reaches from its center
    const reach = Math.hypot(layout.cell.w, layout.cell.h) / 2 + items[0].sprite.pad;
    for(let slot = 0; slot < layout.slots; slot++) {
      const col = slot % layout.cols;
      const row = Math.floor(slot / layout.cols);
      const line = block.row * layout.rows + row;
      const imageIndex = slot % items.length;
      const sprite = items[imageIndex].sprite;
      const lineX = layout.rowShift(row) + layout.laneShift(phase, line);
      const x = block.x + col * layout.pitchX + lineX + halfW;
      const y = block.y + row * layout.pitchY + halfH;
      const isOutside = x + reach < 0 || x - reach > area.w || y + reach < 0 || y - reach > area.h;
      if(isOutside) continue;
      const cell = {
        x: x,
        y: y,
        scale: layout.pulseScale(phase, x, y),
        angle: layout.spinAngle(phase, line) + layout.imageAngle(imageIndex),
      };
      draw(sprite, cell);
    }
  }
}
