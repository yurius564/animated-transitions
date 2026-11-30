/**
 * Gradient stop bar (after David's gradient tool): the gradient preview with a nub per stop.
 * Click the bar to add a stop, drag a nub to move it, drag it down off the bar to remove it,
 * double-click a nub to pick its color.
 */
class GradientEditor {
  static HIT = 8;              // px around a nub that grabs it
  static REMOVE_DROP = 28;     // px below the bar that removes the dragged stop
  static MIN_STOPS = 2;

  /**
   * @param {{bar: HTMLElement, color: HTMLInputElement, pos: HTMLInputElement,
   *   remove: HTMLButtonElement}} $ elements
   * @param {function(): BackgroundSpec} getSpec current background (its stops are edited in place)
   * @param {function()} onChange
   */
  constructor($, getSpec, onChange) {
    this.$ = $;
    this.getSpec = getSpec;
    this.onChange = onChange;
    this.selected = 0;
    this.drag = null;
    this.$canvas = document.createElement('canvas');
    this.$nubs = document.createElement('div');
    this.$nubs.className = 'nubs';
    $.bar.append(this.$canvas, this.$nubs);
    this.bindBar();
    this.bindRow();
  }

  get stops() {
    return this.getSpec().stops;
  }

  //#region [ Events ]
  bindBar() {
    const $bar = this.$.bar;
    $bar.addEventListener('pointerdown', e => this.press(e));
    $bar.addEventListener('pointermove', e => this.move(e));
    $bar.addEventListener('pointerup', () => this.release());
    $bar.addEventListener('pointercancel', () => this.release());
    $bar.addEventListener('dblclick', () => this.pickColor());
  }

  bindRow() {
    this.$.color.addEventListener('input', () => {
      this.stops[this.selected].color = this.$.color.value.toUpperCase();
      this.changed();
    });
    this.$.pos.addEventListener('input', () => {
      const value = Number(this.$.pos.value);
      if(Number.isNaN(value)) return;
      this.stops[this.selected].pos = GradientEditor.clamp01(value / 100);
      this.changed();
    });
    this.$.remove.addEventListener('click', () => this.removeSelected());
  }

  press(e) {
    const pos = this.posAt(e.clientX);
    const hit = this.nubAt(e.clientX);
    if(hit < 0) {
      const color = Background.colorAt(this.getSpec(), pos);
      this.stops.push({ pos: pos, color: color });
      this.selected = this.stops.length - 1;
    }
    else {
      this.selected = hit;
    }
    this.drag = { removing: false };
    this.$.bar.setPointerCapture(e.pointerId);
    this.changed();
  }

  move(e) {
    if(!this.drag) return;
    const rect = this.$canvas.getBoundingClientRect();
    const canRemove = this.stops.length > GradientEditor.MIN_STOPS;
    this.drag.removing = canRemove && e.clientY > rect.bottom + GradientEditor.REMOVE_DROP;
    if(!this.drag.removing) {
      this.stops[this.selected].pos = this.posAt(e.clientX);
    }
    this.changed();
  }

  release() {
    if(!this.drag) return;
    const removing = this.drag.removing;
    this.drag = null;
    if(removing) {
      this.removeSelected();
      return;
    }
    this.render();
  }

  removeSelected() {
    if(this.stops.length <= GradientEditor.MIN_STOPS) return;
    this.stops.splice(this.selected, 1);
    this.selected = Math.min(this.selected, this.stops.length - 1);
    this.changed();
  }

  pickColor() {
    if(this.$.color.showPicker) {
      this.$.color.showPicker();
      return;
    }
    this.$.color.click();
  }

  changed() {
    this.render();
    this.onChange();
  }
  //#endregion

  //#region [ Geometry ]
  posAt(clientX) {
    const rect = this.$canvas.getBoundingClientRect();
    const pos = (clientX - rect.left) / rect.width;
    return Math.round(GradientEditor.clamp01(pos) * 1000) / 1000;
  }

  /** Index of the nub under clientX (the selected one wins ties), or -1. */
  nubAt(clientX) {
    const rect = this.$canvas.getBoundingClientRect();
    let best = -1;
    let bestDistance = GradientEditor.HIT;
    this.stops.forEach((stop, index) => {
      const x = rect.left + stop.pos * rect.width;
      const distance = Math.abs(clientX - x);
      const isCloser = distance < bestDistance;
      const isSelectedTie = distance === bestDistance && index === this.selected;
      if(isCloser || isSelectedTie) {
        best = index;
        bestDistance = distance;
      }
    });
    return best;
  }

  static clamp01(value) {
    return Math.min(1, Math.max(0, value));
  }
  //#endregion

  //#region [ Draw ]
  render() {
    this.drawBar();
    this.drawNubs();
    const stop = this.stops[this.selected];
    this.$.color.value = stop.color.toLowerCase();
    this.$.pos.value = Math.round(stop.pos * 100);
    this.$.remove.disabled = this.stops.length <= GradientEditor.MIN_STOPS;
  }

  drawBar() {
    const scale = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(this.$canvas.clientWidth * scale));
    const height = Math.max(1, Math.round(this.$canvas.clientHeight * scale));
    this.$canvas.width = width;
    this.$canvas.height = height;
    const ctx = this.$canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, width, 0);
    for(const stop of Background.colorStops(this.getSpec())) {
      gradient.addColorStop(stop.pos, stop.color);
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }

  drawNubs() {
    this.$nubs.innerHTML = '';
    this.stops.forEach((stop, index) => {
      const $nub = document.createElement('div');
      $nub.className = 'nub';
      $nub.style.left = `${stop.pos * 100}%`;
      $nub.style.setProperty('--nub-color', stop.color);
      $nub.classList.toggle('on', index === this.selected);
      const isRemoving = this.drag?.removing && index === this.selected;
      $nub.classList.toggle('removing', Boolean(isRemoving));
      this.$nubs.append($nub);
    });
  }
  //#endregion
}
