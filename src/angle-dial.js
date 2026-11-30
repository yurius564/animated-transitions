/**
 * Direction picker: a circle with a line from the center to the chosen angle.
 * Click or drag to point it; Shift snaps to 15 degrees. Angle 0 = right, 90 = up.
 */
class AngleDial {
  static SIZE = 64;           // px, viewBox size
  static SNAP = 15;           // degrees with Shift
  static TICKS = [0, 90, 180, 270];

  /**
   * @param {HTMLElement} $host
   * @param {function(): number} getAngle
   * @param {function(number)} onInput called with the new angle (-180..180, whole degrees)
   */
  constructor($host, getAngle, onInput) {
    this.$host = $host;
    this.getAngle = getAngle;
    this.onInput = onInput;
    this.dragging = false;
    this.build();
    this.bind();
    this.render();
  }

  build() {
    const size = AngleDial.SIZE;
    const center = size / 2;
    const radius = center - 4;
    const ticks = AngleDial.TICKS.map(angle => this.tickPath(angle, radius)).join('');
    this.$host.classList.add('dial');
    this.$host.innerHTML = `
      <svg viewBox="0 0 ${size} ${size}">
        <circle class="dial-face" cx="${center}" cy="${center}" r="${radius}"></circle>
        ${ticks}
        <line class="dial-hand" x1="${center}" y1="${center}"></line>
        <circle class="dial-knob" r="4"></circle>
        <circle class="dial-hub" cx="${center}" cy="${center}" r="2.5"></circle>
      </svg>`;
    this.$hand = this.$host.querySelector('.dial-hand');
    this.$knob = this.$host.querySelector('.dial-knob');
  }

  tickPath(angle, radius) {
    const inner = this.point(angle, radius - 5);
    const outer = this.point(angle, radius);
    return `<line class="dial-tick" x1="${inner.x}" y1="${inner.y}" x2="${outer.x}" y2="${outer.y}">`
      + '</line>';
  }

  /** Point at an angle and distance from the center, in viewBox units. */
  point(angle, distance) {
    const center = AngleDial.SIZE / 2;
    const radians = angle * Math.PI / 180;
    return {
      x: center + Math.cos(radians) * distance,
      y: center - Math.sin(radians) * distance,
    };
  }

  bind() {
    this.$host.addEventListener('pointerdown', e => {
      this.dragging = true;
      this.$host.setPointerCapture(e.pointerId);
      this.pick(e);
    });
    this.$host.addEventListener('pointermove', e => {
      if(this.dragging) {
        this.pick(e);
      }
    });
    this.$host.addEventListener('pointerup', () => {
      this.dragging = false;
    });
  }

  pick(e) {
    const rect = this.$host.getBoundingClientRect();
    const dx = e.clientX - (rect.left + rect.width / 2);
    const dy = e.clientY - (rect.top + rect.height / 2);
    let angle = Math.atan2(-dy, dx) * 180 / Math.PI;
    if(e.shiftKey) {
      angle = Math.round(angle / AngleDial.SNAP) * AngleDial.SNAP;
    }
    angle = Math.round(angle);
    if(angle === -180) {
      angle = 180;
    }
    this.onInput(angle);
    this.render();
  }

  render() {
    const radius = AngleDial.SIZE / 2 - 4;
    const tip = this.point(this.getAngle(), radius);
    this.$hand.setAttribute('x2', tip.x);
    this.$hand.setAttribute('y2', tip.y);
    this.$knob.setAttribute('cx', tip.x);
    this.$knob.setAttribute('cy', tip.y);
  }
}
