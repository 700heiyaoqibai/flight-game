// Keyboard and mouse input, gathered into one state object the physics
// step reads. Keys: arrows / WASD pitch and bank, W/S also throttle when
// combined with Shift-less play (see help text in game.js), Shift boosts
// throttle, Control or Space brakes, Enter starts, R restarts, P pauses.
// The mouse steers too: its position relative to the canvas centre is a
// stick deflection, and its buttons are clickable UI targets.

export class Input {
  constructor(canvas) {
    this.keys = new Set();
    this.mouseX = 0;      // -1..1 relative deflection
    this.mouseY = 0;
    this.mouseActive = false;
    this.clicked = null;  // {x, y} in canvas pixels, consumed by game.js
    this.pressed = new Set(); // keys that went down this frame

    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('mousemove', (e) => {
      const r = canvas.getBoundingClientRect();
      const cx = (e.clientX - r.left) / r.width;
      const cy = (e.clientY - r.top) / r.height;
      this.mouseX = Math.max(-1, Math.min(1, (cx - 0.5) * 2));
      this.mouseY = Math.max(-1, Math.min(1, (cy - 0.5) * 2));
      this.mouseActive = true;
    });
    canvas.addEventListener('mousedown', (e) => {
      const r = canvas.getBoundingClientRect();
      this.clicked = {
        x: ((e.clientX - r.left) / r.width) * canvas.width,
        y: ((e.clientY - r.top) / r.height) * canvas.height,
      };
    });
    canvas.addEventListener('mouseleave', () => { this.mouseActive = false; });
  }

  down(code) { return this.keys.has(code); }

  // One-shot key test: true only on the frame the key went down.
  tapped(code) {
    if (this.pressed.has(code)) { this.pressed.delete(code); return true; }
    return false;
  }

  endFrame() { this.pressed.clear(); this.clicked = null; }

  // Stick deflections in -1..1. Keyboard wins; the mouse adds its say
  // only when it has moved recently, so the two never fight.
  pitchStick() {
    let v = 0;
    if (this.down('ArrowUp')) v -= 1;      // pull back: nose up
    if (this.down('ArrowDown')) v += 1;   // push: nose down
    if (v === 0 && this.mouseActive) v = this.mouseY;
    return Math.max(-1, Math.min(1, v));
  }

  rollStick() {
    let v = 0;
    if (this.down('ArrowLeft') || this.down('KeyA')) v -= 1;
    if (this.down('ArrowRight') || this.down('KeyD')) v += 1;
    if (v === 0 && this.mouseActive) v = this.mouseX;
    return Math.max(-1, Math.min(1, v));
  }

  throttleDelta() {
    let v = 0;
    if (this.down('KeyW') || this.down('ShiftLeft') || this.down('ShiftRight')) v += 1;
    if (this.down('KeyS')) v -= 1;
    return v;
  }

  braking() { return this.down('Space') || this.down('ControlLeft') || this.down('ControlRight'); }
}
