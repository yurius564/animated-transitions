/** Entry: wires the panel, keeps the layout current and plays the looping preview. */
const SETTINGS_KEY = 'animated-transition.settings';

const DEFAULTS = {
  sizeMode: 'both',
  fixedSize: false,   // off = cells take the biggest image's size
  cellW: 360,
  cellH: 360,
  cols: 0,
  gap: 24,
  lineOffset: 50,     // % of a cell (+ gap) each line is pushed right of the line above
  radius: 0,
  fillColor: '#000000', // cell background, behind the art
  fillOpacity: 0,       // %
  borderOn: false,
  borderWidth: 2,
  borderColor: '#FFFFFF',
  shadowOn: false,
  shadowColor: '#000000',
  shadowOpacity: 60,  // %
  shadowX: 12,
  shadowY: 12,
  shadowBlur: 0,
  filterOn: false,
  filterMode: 'silhouette', // silhouette | tint
  filterColor: '#FFFFFF',
  filterStrength: 100, // %
  bgType: 'linear',
  bgSpace: 'oklab',
  bgAngle: -45,
  bgStops: [
    { pos: 0, color: '#1A1A1A' },
    { pos: 1, color: '#44475A' },
  ],
  angle: 30,
  speed: 120,         // px per second
  tilt: 0,            // degrees each image is turned
  tiltZigzag: false,  // every other image turned the other way
  waveOn: false,
  waveAmp: 5,         // px sideways
  waveSpeed: 1,       // waves per second
  laneOn: false,
  laneSpeed: 1,       // cells per second, every other line reversed
  pulseOn: false,
  pulseAmp: 30,       // % cells shrink
  pulseSpeed: 0.5,    // pulses per second
  spinOn: false,
  spinSpeed: 0.25,    // turns per second (negative turns the other way)
  spinAlternate: false,
  collapsed: ['cells', 'grid', 'style', 'background', 'motion'],  // folded panel sections
  preset: '1920x1080',
  outW: 1920,
  outH: 1080,
  fps: 50,
  format: 'gif',
  loops: 0,           // 0 = forever
  bitrate: 40,        // Mbps
};

class App {
  static settings = {};
  static layout = null;
  static formats = [];
  static playing = true;
  static phase = 0;
  static lastTime = 0;
  static job = null;
  static dirty = true;       // the paused preview needs one more draw
  static queued = false;     // settings changed; refresh once on the next frame
  static viewScale = 1;      // preview canvas pixels per output pixel
  static bgSpec = null;      // background spec of the last refresh

  static async init() {
    App.settings = App.load();
    App.bindSections();
    App.$preview = document.getElementById('preview');
    App.ctx = App.$preview.getContext('2d');
    await App.fillFormats();
    App.bindImages();
    App.bindCells();
    App.bindGrid();
    App.bindStyle();
    App.bindBackground();
    App.bindMotion();
    App.bindOutput();
    App.bindExport();
    App.bindToolbar();
    App.bindViewport();
    App.refresh();
    requestAnimationFrame(App.tick);
  }

  //#region [ Settings ]
  static load() {
    const saved = localStorage.getItem(SETTINGS_KEY);
    const parsed = saved ? JSON.parse(saved) : {};
    App.migrate(parsed);
    return { ...DEFAULTS, ...parsed };
  }

  /** Older saves used "0 = off" values; they become the on/off switches. */
  static migrate(saved) {
    if(saved.borderOn === undefined && saved.borderWidth > 0) {
      saved.borderOn = true;
    }
    if(saved.filterMode === 'none') {
      saved.filterOn = false;
      saved.filterMode = 'silhouette';
    }
    else if(saved.filterOn === undefined && saved.filterMode) {
      saved.filterOn = true;
    }
    if(saved.waveOn === undefined && saved.waveAmp > 0) {
      saved.waveOn = true;
    }
    if(saved.laneOn === undefined && saved.laneSpeed > 0) {
      saved.laneOn = true;
    }
    if(saved.pulseOn === undefined && saved.pulseAmp > 0) {
      saved.pulseOn = true;
    }
    delete saved.spinTurns;
    const LANE_PX_SAVES = 30;   // older saves kept lane speed in px/s
    if(saved.laneSpeed > LANE_PX_SAVES) {
      saved.laneSpeed = 1;
    }
  }

  /** Section headers fold their section; folded ones are remembered. */
  static bindSections() {
    for(const $section of document.querySelectorAll('.panel-section')) {
      const key = $section.dataset.section;
      const $head = $section.querySelector('.section');
      $section.classList.toggle('collapsed', App.settings.collapsed.includes(key));
      const fold = () => {
        const isCollapsed = $section.classList.toggle('collapsed');
        const others = App.settings.collapsed.filter(item => item !== key);
        App.settings.collapsed = isCollapsed ? [...others, key] : others;
        App.save();
      };
      $head.addEventListener('click', fold);
      $head.addEventListener('keydown', e => {
        if(e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fold();
        }
      });
    }
  }

  /** Toggle subgroups show their body only while their switch is on. */
  static showToggles() {
    for(const $group of document.querySelectorAll('.group.toggle')) {
      const $switch = $group.querySelector('.group-head input');
      $group.classList.toggle('off', !$switch.checked);
    }
  }

  static save() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(App.settings));
  }

  /** Two-way number input: shows the setting, writes valid values back. */
  static bindNumber(id, key) {
    const $input = document.getElementById(id);
    $input.value = App.settings[key];
    $input.addEventListener('input', () => {
      const value = Number($input.value);
      if($input.value === '' || Number.isNaN(value)) return;
      const min = Number($input.min);
      const max = Number($input.max);
      App.settings[key] = Math.min(max, Math.max(min, value));
      App.queueRefresh();
    });
    return $input;
  }

  /** Range + number pair on one setting. */
  static bindPair(rangeId, numberId, key) {
    const $range = document.getElementById(rangeId);
    const $number = App.bindNumber(numberId, key);
    $range.value = App.settings[key];
    $range.addEventListener('input', () => {
      App.settings[key] = Number($range.value);
      $number.value = $range.value;
      App.queueRefresh();
    });
    $number.addEventListener('input', () => {
      $range.value = $number.value;
    });
  }
  //#endregion

  //#region [ Panel ]
  static bindImages() {
    const $files = document.getElementById('files');
    $files.addEventListener('change', async () => {
      await App.addFiles($files.files);
      $files.value = '';
    });
    document.getElementById('clear').addEventListener('click', () => {
      ImageStore.clear();
      App.refreshImages();
    });
    App.bindDrop(document.getElementById('drop'));
    App.bindDrop(document.getElementById('stage'));
  }

  static bindDrop($target) {
    $target.addEventListener('dragover', e => {
      e.preventDefault();
      $target.classList.add('over');
    });
    $target.addEventListener('dragleave', () => {
      $target.classList.remove('over');
    });
    $target.addEventListener('drop', async e => {
      e.preventDefault();
      $target.classList.remove('over');
      await App.addFiles(e.dataTransfer.files);
    });
  }

  static async addFiles(files) {
    await ImageStore.add(files);
    App.refreshImages();
  }

  static bindCells() {
    const $mode = document.getElementById('size-mode');
    for(const $button of $mode.children) {
      $button.addEventListener('click', () => {
        App.settings.sizeMode = $button.dataset.value;
        App.queueRefresh();
      });
    }
    App.bindNumber('cell-w', 'cellW');
    App.bindNumber('cell-h', 'cellH');
    const $fixed = document.getElementById('fixed-size');
    $fixed.checked = App.settings.fixedSize;
    $fixed.addEventListener('change', () => {
      if($fixed.checked) {
        App.startFixedFromAuto();
      }
      App.settings.fixedSize = $fixed.checked;
      App.queueRefresh();
    });
  }

  /** Turning fixed size on starts from the size the cells had (call while still in auto). */
  static startFixedFromAuto() {
    const base = App.cellBase();
    App.settings.cellW = base.w;
    App.settings.cellH = base.h;
    document.getElementById('cell-w').value = base.w;
    document.getElementById('cell-h').value = base.h;
  }

  static bindGrid() {
    App.bindNumber('cols', 'cols');
    App.bindNumber('gap', 'gap');
    App.bindNumber('line-offset', 'lineOffset');
    App.bindAngle('tilt-dial', 'tilt', 'tilt');
    App.bindCheck('tilt-zigzag', 'tiltZigzag');
  }

  static bindStyle() {
    App.bindColor('fill-color', 'fillColor');
    App.bindNumber('fill-opacity', 'fillOpacity');
    App.bindCheck('border-on', 'borderOn');
    App.bindCheck('filter-on', 'filterOn');
    App.bindNumber('border-width', 'borderWidth');
    App.bindColor('border-color', 'borderColor');
    App.bindNumber('radius', 'radius');
    App.bindCheck('shadow-on', 'shadowOn');
    App.bindColor('shadow-color', 'shadowColor');
    App.bindNumber('shadow-opacity', 'shadowOpacity');
    App.bindNumber('shadow-x', 'shadowX');
    App.bindNumber('shadow-y', 'shadowY');
    App.bindNumber('shadow-blur', 'shadowBlur');
    App.bindSelect('filter-mode', 'filterMode');
    App.bindColor('filter-color', 'filterColor');
    App.bindNumber('filter-strength', 'filterStrength');
  }

  static bindColor(id, key) {
    const $input = document.getElementById(id);
    $input.value = App.settings[key].toLowerCase();
    $input.addEventListener('input', () => {
      App.settings[key] = $input.value.toUpperCase();
      App.queueRefresh();
    });
  }

  static bindCheck(id, key) {
    const $input = document.getElementById(id);
    $input.checked = App.settings[key];
    $input.addEventListener('change', () => {
      App.settings[key] = $input.checked;
      App.queueRefresh();
    });
  }

  /** Cell look from the settings. */
  static style() {
    const s = App.settings;
    return {
      radius: s.radius,
      fillColor: s.fillColor,
      fillOpacity: s.fillOpacity,
      borderOn: s.borderOn,
      borderWidth: s.borderWidth,
      borderColor: s.borderColor,
      filterOn: s.filterOn,
      filterMode: s.filterMode,
      filterColor: s.filterColor,
      filterStrength: s.filterStrength,
      shadowOn: s.shadowOn,
      shadowColor: s.shadowColor,
      shadowOpacity: s.shadowOpacity,
      shadowX: s.shadowX,
      shadowY: s.shadowY,
      shadowBlur: s.shadowBlur,
    };
  }


  static bindBackground() {
    App.bindSelect('bg-type', 'bgType');
    App.bindSelect('bg-space', 'bgSpace');
    App.bindAngle('bg-dial', 'bg-angle', 'bgAngle');
    const elements = {
      bar: document.getElementById('gradient-bar'),
      color: document.getElementById('stop-color'),
      pos: document.getElementById('stop-pos'),
      remove: document.getElementById('stop-remove'),
    };
    App.gradient = new GradientEditor(elements, App.background, App.queueRefresh);
    App.gradient.render();
  }

  static bindSelect(id, key) {
    const $select = document.getElementById(id);
    $select.value = App.settings[key];
    $select.addEventListener('change', () => {
      App.settings[key] = $select.value;
      App.queueRefresh();
      App.gradient.render();
    });
  }

  /** Background spec from the settings (the stops array is shared, so edits land in it). */
  static background() {
    const s = App.settings;
    return {
      type: s.bgType,
      space: s.bgSpace,
      angle: s.bgAngle,
      stops: s.bgStops,
    };
  }

  static bindMotion() {
    App.bindAngle('angle-dial', 'angle', 'angle');
    App.bindPair('speed-range', 'speed', 'speed');
    App.bindCheck('wave-on', 'waveOn');
    App.bindNumber('wave-amp', 'waveAmp');
    App.bindNumber('wave-speed', 'waveSpeed');
    App.bindCheck('lane-on', 'laneOn');
    App.bindNumber('lane-speed', 'laneSpeed');
    App.bindCheck('pulse-on', 'pulseOn');
    App.bindNumber('pulse-amp', 'pulseAmp');
    App.bindNumber('pulse-speed', 'pulseSpeed');
    App.bindCheck('spin-on', 'spinOn');
    App.bindNumber('spin-speed', 'spinSpeed');
    App.bindCheck('spin-alternate', 'spinAlternate');
  }

  /** Layout options: effects that are switched off pass 0. */
  static layoutOptions() {
    const s = App.settings;
    return {
      cols: s.cols,
      gap: s.gap,
      lineOffset: s.lineOffset,
      tilt: s.tilt,
      tiltZigzag: s.tiltZigzag,
      angle: s.angle,
      speed: s.speed,
      waveAmp: s.waveOn ? s.waveAmp : 0,
      waveSpeed: s.waveSpeed,
      laneSpeed: s.laneOn ? s.laneSpeed : 0,
      pulseAmp: s.pulseOn ? s.pulseAmp : 0,
      pulseSpeed: s.pulseSpeed,
      spinSpeed: s.spinOn ? s.spinSpeed : 0,
      spinAlternate: s.spinAlternate,
    };
  }

  /** Dial + number pair on one angle setting. */
  static bindAngle(dialId, numberId, key) {
    const $number = App.bindNumber(numberId, key);
    const $dial = document.getElementById(dialId);
    const onInput = angle => {
      App.settings[key] = angle;
      $number.value = angle;
      App.queueRefresh();
    };
    const dial = new AngleDial($dial, () => App.settings[key], onInput);
    $number.addEventListener('input', () => dial.render());
  }

  static bindOutput() {
    const $preset = document.getElementById('preset');
    const $width = App.bindNumber('out-w', 'outW');
    const $height = App.bindNumber('out-h', 'outH');
    $preset.value = App.settings.preset;
    $preset.addEventListener('change', () => {
      App.settings.preset = $preset.value;
      if($preset.value === 'custom') return App.queueRefresh();
      const size = $preset.value.split('x');
      App.settings.outW = Number(size[0]);
      App.settings.outH = Number(size[1]);
      $width.value = App.settings.outW;
      $height.value = App.settings.outH;
      App.queueRefresh();
    });
    const toCustom = () => {
      App.settings.preset = 'custom';
      $preset.value = 'custom';
      App.save();
    };
    $width.addEventListener('input', toCustom);
    $height.addEventListener('input', toCustom);
    App.bindNumber('fps', 'fps');
  }

  static async fillFormats() {
    const $format = document.getElementById('format');
    App.formats = await Exporter.formats();
    for(const format of App.formats) {
      const $option = document.createElement('option');
      $option.value = format.id;
      $option.textContent = format.label;
      $format.append($option);
    }
    const isKnown = App.formats.some(format => format.id === App.settings.format);
    if(!isKnown) {
      App.settings.format = 'gif';
    }
  }

  static bindExport() {
    const $format = document.getElementById('format');
    $format.value = App.settings.format;
    $format.addEventListener('change', () => {
      App.settings.format = $format.value;
      App.queueRefresh();
    });
    App.bindNumber('loops', 'loops');
    App.bindNumber('bitrate', 'bitrate');
    document.getElementById('export').addEventListener('click', App.toggleExport);
  }

  static bindToolbar() {
    const $play = document.getElementById('play');
    $play.addEventListener('click', () => {
      App.playing = !App.playing;
      const icon = App.playing ? 'fa-pause' : 'fa-play';
      $play.innerHTML = `<i class="fa-solid ${icon}"></i>`;
    });
    document.getElementById('restart').addEventListener('click', () => {
      App.phase = 0;
      App.dirty = true;
    });
    document.getElementById('fullscreen').addEventListener('click', App.toggleFullscreen);
  }

  //#region [ Viewport ]
  /** Keeps the preview fitted to its box (and to the screen in full screen). */
  static bindViewport() {
    App.$viewport = document.querySelector('.viewport');
    const observer = new ResizeObserver(() => App.fitPreview());
    observer.observe(App.$viewport);
    App.$preview.addEventListener('dblclick', App.toggleFullscreen);
    document.addEventListener('fullscreenchange', () => {
      const isFull = document.fullscreenElement !== null;
      const icon = isFull ? 'fa-compress' : 'fa-expand';
      document.getElementById('fullscreen').innerHTML = `<i class="fa-solid ${icon}"></i>`;
    });
  }

  static toggleFullscreen() {
    if(document.fullscreenElement) {
      document.exitFullscreen();
      return;
    }
    App.$viewport.requestFullscreen();
  }

  /**
   * Shows the output aspect as large as the box allows, and draws it at that size only
   * (never above the output size), so big outputs don't cost full resolution every frame.
   */
  static fitPreview() {
    const s = App.settings;
    const style = getComputedStyle(App.$viewport);
    const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    const boxW = Math.max(1, App.$viewport.clientWidth - padX);
    const boxH = Math.max(1, App.$viewport.clientHeight - padY);
    const fit = Math.min(boxW / s.outW, boxH / s.outH);
    const cssW = Math.floor(s.outW * fit);
    const cssH = Math.floor(s.outH * fit);
    const ratio = window.devicePixelRatio || 1;
    const pixelScale = Math.min(1, fit * ratio);
    const width = Math.max(1, Math.round(s.outW * pixelScale));
    const height = Math.max(1, Math.round(s.outH * pixelScale));
    App.$preview.style.width = `${cssW}px`;
    App.$preview.style.height = `${cssH}px`;
    if(App.$preview.width !== width || App.$preview.height !== height) {
      App.$preview.width = width;
      App.$preview.height = height;
    }
    App.viewScale = width / s.outW;
    App.dirty = true;
  }
  //#endregion
  //#endregion

  //#region [ Refresh ]
  static refreshImages() {
    const $thumbs = document.getElementById('thumbs');
    $thumbs.innerHTML = '';
    ImageStore.items.forEach((item, index) => {
      $thumbs.append(App.thumb(item, index));
    });
    const count = ImageStore.items.length;
    const shown = ImageStore.active().length;
    const label = count === 1 ? '1 image' : `${count} images`;
    const left = count - shown;
    const full = left > 0 ? `${label}, ${left} left out` : label;
    document.getElementById('image-count').textContent = count === 0 ? 'No images' : full;
    document.getElementById('empty').hidden = shown > 0;
    App.refresh();
  }

  static thumb(item, index) {
    const $thumb = document.createElement('div');
    $thumb.className = 'thumb';
    $thumb.classList.toggle('hidden-image', !item.shown);
    $thumb.title = item.name;
    const $image = document.createElement('img');
    $image.src = item.url;
    const $show = document.createElement('button');
    $show.className = 'thumb-show';
    $show.title = item.shown ? 'Leave out of the render' : 'Put back in the render';
    const eye = item.shown ? 'fa-eye' : 'fa-eye-slash';
    $show.innerHTML = `<i class="fa-solid ${eye}"></i>`;
    $show.addEventListener('click', () => {
      item.shown = !item.shown;
      App.refreshImages();
    });
    const $remove = document.createElement('button');
    $remove.className = 'thumb-remove';
    $remove.title = 'Remove';
    $remove.innerHTML = '<i class="fa-solid fa-xmark"></i>';
    $remove.addEventListener('click', () => {
      ImageStore.remove(index);
      App.refreshImages();
    });
    $thumb.append($image, $show, $remove);
    return $thumb;
  }

  /** Coalesces input events (color drags, typing) into one refresh per frame. */
  static queueRefresh() {
    App.queued = true;
  }

  /** Rebuilds cells and layout from the settings, then updates the readouts. */
  static refresh() {
    const s = App.settings;
    const base = App.cellBase();
    const cell = ImageStore.cellSize(s.sizeMode, base.w, base.h);
    ImageStore.fit(cell, App.style());
    App.layout = new Layout(cell, ImageStore.active().length, App.layoutOptions());
    App.bgSpec = App.background();
    App.fitPreview();
    App.showCells(cell);
    App.showToggles();
    App.showBackground();
    App.showMotion();
    App.showExport();
    App.save();
  }

  /** Fixed: the typed size. Auto: the biggest image (the typed size until images exist). */
  static cellBase() {
    const s = App.settings;
    const biggest = ImageStore.biggest();
    if(s.fixedSize || biggest === null) {
      return { w: s.cellW, h: s.cellH };
    }
    return { w: biggest.w, h: biggest.h };
  }

  static showCells(cell) {
    const mode = App.settings.sizeMode;
    const $mode = document.getElementById('size-mode');
    for(const $button of $mode.children) {
      $button.classList.toggle('on', $button.dataset.value === mode);
    }
    const fixed = App.settings.fixedSize;
    const $width = document.getElementById('cell-w');
    const $height = document.getElementById('cell-h');
    $width.disabled = !fixed || mode === 'height';
    $height.disabled = !fixed || mode === 'width';
    if(!fixed) {
      const base = App.cellBase();
      $width.value = base.w;
      $height.value = base.h;
    }
    const layout = App.layout;
    const text = `Cells ${cell.w} x ${cell.h} px, grid ${layout.cols} x ${layout.rows}`;
    document.getElementById('cell-info').textContent = text;
  }

  /** Hides the gradient tools for a transparent background; checkerboard behind the preview. */
  static showBackground() {
    const isClear = App.settings.bgType === 'none';
    for(const $element of document.querySelectorAll('.gradient-only')) {
      $element.hidden = isClear;
    }
    App.$preview.classList.toggle('clear', isClear);
  }

  /** Toolbar chips: output size, loop length, frame count. */
  static showMotion() {
    const layout = App.layout;
    const fps = App.exportFps();
    const frames = layout.frameCount(fps);
    const s = App.settings;
    document.getElementById('chip-size').textContent = `${s.outW} x ${s.outH}`;
    document.getElementById('chip-loop').textContent = `${layout.duration.toFixed(2)} s loop`;
    document.getElementById('chip-frames').textContent = `${frames} frames @ ${fps} fps`;
  }

  static INFO = {
    gif: () => App.gifInfo(),
    codec: () => App.codecInfo(),
    'mov-png': () => App.movInfo(),
    'png-seq': () => App.sequenceInfo(),
    recorder: () => App.recorderInfo(),
  };

  static currentFormat() {
    return App.formats.find(format => format.id === App.settings.format);
  }

  /** Shows the options of the chosen format (data-for lists the kinds that use them). */
  static showExport() {
    const kind = App.currentFormat().kind;
    for(const $label of document.querySelectorAll('[data-for]')) {
      const kinds = $label.dataset.for.split(' ');
      $label.hidden = !kinds.includes(kind);
    }
    const isGif = kind === 'gif';
    const $info = document.getElementById('export-info');
    $info.classList.toggle('warn', isGif && App.settings.fps > Exporter.GIF_MAX_FPS);
    $info.textContent = App.INFO[kind]();
  }

  static gifInfo() {
    const loops = App.settings.loops;
    const plays = loops === 0 ? 'Plays forever.' : `Plays ${loops} time(s).`;
    if(App.settings.fps > Exporter.GIF_MAX_FPS) {
      return `${plays} GIF fps is capped at ${Exporter.GIF_MAX_FPS}.`;
    }
    return plays;
  }

  /** Loops in a video file and its length in seconds. */
  static videoLength() {
    const cycles = Math.max(1, App.settings.loops);
    const frames = App.layout.frameCount(App.settings.fps);
    const seconds = frames * cycles / App.settings.fps;
    return `${cycles} loop(s), ${seconds.toFixed(1)} s`;
  }

  static codecInfo() {
    const base = `Constant ${App.settings.fps} fps, ${App.videoLength()}.`;
    if(App.settings.bgType === 'none') {
      return `${base} MP4 has no transparency: use MOV (PNG) or PNG sequence.`;
    }
    return `${base} Encodes faster than real time.`;
  }

  static movInfo() {
    return `Lossless, ${App.videoLength()}. Repeated loops reuse the same frames.`;
  }

  static sequenceInfo() {
    const frames = App.layout.frameCount(App.settings.fps);
    return `${frames} numbered PNGs of one loop, saved in a new folder inside the one you pick.`;
  }

  static recorderInfo() {
    return `Records ${App.videoLength()} in real time (variable frame rate).`;
  }

  static exportFps() {
    const fps = App.settings.fps;
    return App.settings.format === 'gif' ? Exporter.gifFps(fps) : fps;
  }
  //#endregion

  //#region [ Preview ]
  static tick(time) {
    const elapsed = App.lastTime === 0 ? 0 : (time - App.lastTime) / 1000;
    App.lastTime = time;
    if(App.queued) {
      App.queued = false;
      App.refresh();
    }
    const isMoving = App.playing && App.layout.duration > 0;
    if(isMoving) {
      App.phase = (App.phase + elapsed / App.layout.duration) % 1;
    }
    if(isMoving || App.dirty) {
      const items = ImageStore.active();
      Renderer.draw(App.ctx, App.layout, items, App.phase, App.bgSpec, App.viewScale);
      App.dirty = false;
    }
    requestAnimationFrame(App.tick);
  }
  //#endregion

  //#region [ Export ]
  static async toggleExport() {
    if(App.job) {
      App.job.cancelled = true;
      return;
    }
    if(ImageStore.active().length === 0) return;
    if(App.queued) {
      App.queued = false;
      App.refresh();
    }
    App.job = { cancelled: false };
    App.setExporting(true);
    App.showError('');
    try {
      await App.exportNow();
    }
    catch(error) {
      App.showError(error.message);
    }
    finally {
      App.job = null;
      App.setExporting(false);
    }
  }

  static async exportNow() {
    const s = App.settings;
    await Exporter.run({
      layout: App.layout,
      items: ImageStore.active(),
      background: App.background(),
      width: s.outW,
      height: s.outH,
      fps: s.fps,
      loops: s.loops,
      format: App.currentFormat(),
      bitrate: s.bitrate,
      name: `animated-transition-${s.outW}x${s.outH}`,
      onProgress: App.setProgress,
      job: App.job,
    });
  }

  static showError(message) {
    const $error = document.getElementById('export-error');
    $error.textContent = message;
    $error.hidden = message === '';
  }

  static setExporting(isExporting) {
    const $button = document.getElementById('export');
    const icon = isExporting ? 'fa-xmark' : 'fa-download';
    const label = isExporting ? 'Cancel' : 'Export';
    $button.innerHTML = `<i class="fa-solid ${icon}"></i><span>${label}</span>`;
    document.getElementById('progress').hidden = !isExporting;
    App.setProgress(0);
  }

  static setProgress(value) {
    const percent = Math.round(value * 100);
    document.getElementById('progress-bar').style.width = `${percent}%`;
  }
  //#endregion
}

App.init();
