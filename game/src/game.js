// Aurora Ridge Air Rally — game state, flight physics and the frame loop.
//
// States: title (attract flight behind the menu), fly (takeoff, rings,
// landing), end (result card), plus a paused flag over fly. The rally:
// roll down Aurora Field, lift off, thread eight rings down the valley,
// and land on the Ridge End runway before the clock runs out.

import { COURSE, PLANE } from './config.js';
import { World, centerX, RUNWAYS } from './world.js';
import { Renderer } from './render.js';
import { Input } from './input.js';
import { SoundBank } from './audio.js';

const BEST_KEY = 'aurora-ridge-best';

export class Game {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.world = new World(options.seed ?? 20261126);
    this.renderer = new Renderer(canvas);
    this.input = new Input(canvas);
    this.sound = new SoundBank();
    this.shot = options.shot ?? null;
    this.best = Number(localStorage.getItem(BEST_KEY) ?? 0) || 0;
    this.lastTime = 0;
    this.reset();
    if (this.shot) this.setupShot(this.shot);
  }

  reset() {
    const start = RUNWAYS[0];
    this.plane = {
      pos: { x: start.cx, y: 0, z: COURSE.startZ },
      heading: 0,
      pitch: 0,
      roll: 0,
      speed: 0,
      throttle: 0,
      vspeed: 0,
      gearDown: true,
      rollVis: 0,
    };
    this.plane.pos.y = this.world.heightAt(this.plane.pos.x, this.plane.pos.z) + 1.6;
    this.airborne = false;
    this.flight = {
      state: 'title',
      score: 0,
      centerBonuses: 0,
      ringsDone: 0,
      nextRing: 0,
      timeLeft: COURSE.timeLimit,
      message: '',
      messageT: 0,
      ringFlash: 0,
      stalling: false,
      paused: false,
    };
    this.result = null;
    this.attractT = 0;
    this.airTime = 0;
    this.cam = null;
    this.stallBeep = 0;
    for (const ring of this.world.rings) { ring.state = 'open'; ring.flash = 0; }
  }

  startRace() {
    const start = RUNWAYS[0];
    this.reset();
    this.flight.state = 'fly';
    this.plane.pos = { x: start.cx, y: this.world.heightAt(start.cx, COURSE.startZ) + 1.6, z: COURSE.startZ };
    this.showMessage('THROTTLE UP — W', 2.2);
  }

  showMessage(text, seconds) {
    this.flight.message = text;
    this.flight.messageT = seconds;
  }

  setupShot(name) {
    const w = this.world;
    if (name === 'title') {
      this.flight.state = 'title';
      this.attractT = 26;
      return;
    }
    if (name === 'play' || name === 'rings') {
      this.flight.state = 'fly';
      this.airborne = true;
      const idx = name === 'play' ? 2 : 3;
      const ring = w.rings[idx];
      const back = name === 'play' ? 210 : 120;
      const z = ring.z + back;
      this.plane.pos = { x: ring.x - 14, y: ring.y + 6, z };
      // Aim the nose at the ring: heading solves forward=(sin h, -cos h).
      this.plane.heading = Math.atan2(ring.x - this.plane.pos.x, -(ring.z - this.plane.pos.z));
      this.plane.speed = 47;
      this.plane.throttle = 0.72;
      this.plane.pitch = 0.02;
      this.plane.roll = -0.14;
      for (let i = 0; i < idx; i++) { w.rings[i].state = 'done'; this.flight.ringsDone++; }
      this.flight.nextRing = idx;
      this.flight.score = idx * COURSE.ringScore + 50;
      this.flight.timeLeft = 148;
      this.showMessage(name === 'play' ? 'THREAD THE RINGS' : 'NEXT RING — LINE HER UP', 3);
      this.snapCamera();
      return;
    }
    if (name === 'end') {
      const dest = RUNWAYS[1];
      this.flight.state = 'end';
      this.airborne = false;
      this.plane.pos = { x: dest.cx + 3, y: w.heightAt(dest.cx, -9150) + 1.6, z: -9150 };
      this.plane.speed = 0;
      this.plane.throttle = 0;
      this.plane.heading = 0;
      for (const ring of w.rings) ring.state = 'done';
      this.flight.ringsDone = 8;
      this.flight.centerBonuses = 3;
      this.flight.score = 8 * COURSE.ringScore + 3 * COURSE.ringCenterBonus + COURSE.landScore + 84;
      this.result = this.makeResult(true, 'CLEAN LANDING AT RIDGE END', 'All eight rings threaded and a greaser on the numbers.', 84);
      // A wider, higher vantage than the chase cam: the landed plane small
      // on the strip, the runway running away ahead of it.
      this.cam = {
        pos: { x: this.plane.pos.x + 13, y: this.plane.pos.y + 9, z: this.plane.pos.z + 27 },
        yaw: 0.06, pitch: -0.06, roll: 0,
      };
    }
  }

  makeResult(landed, title, subtitle, timeBonus) {
    const lines = [
      ['Rings threaded', `${this.flight.ringsDone} / ${COURSE.ringCount}`],
      ['Ring points', this.flight.ringsDone * COURSE.ringScore],
      ['Dead-centre bonuses', this.flight.centerBonuses * COURSE.ringCenterBonus],
    ];
    if (landed) {
      lines.push(['Landing at Ridge End', COURSE.landScore]);
      lines.push(['Time bonus', timeBonus]);
    }
    const score = lines.reduce((s, l) => s + (typeof l[1] === 'number' ? l[1] : 0), 0);
    return { landed, title, subtitle, lines, score, timeBonus };
  }

  finish(kind) {
    const f = this.flight;
    if (kind === 'landed') {
      const timeBonus = Math.round(f.timeLeft) * 2;
      f.score += COURSE.landScore + timeBonus;
      this.result = this.makeResult(true, 'CLEAN LANDING AT RIDGE END', 'Down safe at Ridge End. The valley is yours.', timeBonus);
      this.result.score = f.score;
      this.sound.landed();
    } else if (kind === 'crash') {
      this.result = this.makeResult(false, 'SHE CAME DOWN IN THE VALLEY', 'The ridge always collects its toll. Walk away and fly again.', 0);
      this.result.score = f.score;
      this.sound.crash();
    } else {
      this.result = this.makeResult(false, 'OUT OF TIME', 'The light faded over Aurora Ridge before you reached Ridge End.', 0);
      this.result.score = f.score;
    }
    f.state = 'end';
    if (f.score > this.best) {
      this.best = f.score;
      localStorage.setItem(BEST_KEY, String(this.best));
    }
  }

  // --- physics ------------------------------------------------------------

  step(dt) {
    const p = this.plane;
    const f = this.flight;
    const input = this.input;
    if (f.state !== 'fly') return;

    f.timeLeft -= dt;
    if (f.timeLeft <= 0) { f.timeLeft = 0; this.finish('time'); return; }
    if (f.messageT > 0) f.messageT -= dt;
    if (f.ringFlash > 0) f.ringFlash -= dt;

    // Controls.
    const climb = -input.pitchStick();
    const bank = input.rollStick();
    p.throttle = Math.max(0, Math.min(1, p.throttle + input.throttleDelta() * dt * 0.55));

    const targetRoll = bank * PLANE.maxRoll;
    const rollStep = PLANE.rollRate * dt;
    p.roll += Math.max(-rollStep, Math.min(rollStep, (targetRoll - p.roll) * Math.min(1, dt * 4.2)));
    if (this.airborne) {
      const targetPitch = climb * PLANE.maxPitch;
      p.pitch += Math.max(-PLANE.pitchRate * dt, Math.min(PLANE.pitchRate * dt, targetPitch - p.pitch));
      p.heading += (9.81 * Math.tan(p.roll) / Math.max(18, p.speed)) * 1.55 * dt;
    } else {
      p.pitch = 0;
      p.heading += bank * dt * Math.min(0.5, p.speed / 60);
    }

    // Speed: throttle thrust against drag, slope of the flight path, brakes.
    let accel = p.throttle * PLANE.accel - PLANE.drag * p.speed * p.speed;
    if (this.airborne) accel -= Math.sin(p.pitch) * PLANE.gravitySink * 0.72;
    if (input.braking()) accel -= this.airborne ? 2.2 : 7;
    p.speed = Math.max(0, Math.min(PLANE.maxSpeed, p.speed + accel * dt));

    // Velocity along the nose.
    const cp = Math.cos(p.pitch);
    const vx = Math.sin(p.heading) * cp * p.speed;
    let vy = Math.sin(p.pitch) * p.speed;
    const vz = -Math.cos(p.heading) * cp * p.speed;

    // Stall: below stall speed the wing gives up and the nose drops.
    f.stalling = false;
    if (this.airborne && p.speed < PLANE.stallSpeed) {
      f.stalling = true;
      vy -= (PLANE.stallSpeed - p.speed) * 0.55;
      p.pitch = Math.max(-0.3, p.pitch - dt * 0.55);
      this.stallBeep -= dt;
      if (this.stallBeep <= 0) { this.sound.stall(); this.stallBeep = 0.8; }
    }
    p.vspeed = vy;

    const prev = { ...p.pos };
    p.pos.x += vx * dt;
    p.pos.y += vy * dt;
    p.pos.z += vz * dt;

    const groundH = this.world.heightAt(p.pos.x, p.pos.z);
    const gearH = groundH + 1.6;

    if (!this.airborne) {
      p.pos.y = gearH;
      p.vspeed = 0;
      if (p.speed >= PLANE.takeoffSpeed && climb > 0.25) {
        this.airborne = true;
        this.airTime = 0;
        this.showMessage('AIRBORNE — GEAR UP', 1.6);
        p.gearDown = false;
      }
      // Rolling into a steep face at speed is a crash, runway or not.
      const aheadH = this.world.heightAt(p.pos.x + Math.sin(p.heading) * 26, p.pos.z - Math.cos(p.heading) * 26);
      if (p.speed > 26 && aheadH - groundH > 7) this.finish('crash');
    } else {
      this.airTime += dt;
      // A fresh liftoff gets a grace beat: the wing is already flying but
      // the wheels have barely left the grass, and that brush with the
      // ground is a bounce, not an arrival.
      if (this.airTime > 0.45 && p.pos.y <= gearH + 0.2) {
        p.pos.y = gearH;
        this.touchDown(prev, vy);
        if (f.state !== 'fly') return;
      }
    }

    // Gear comes back down on final approach to the destination.
    if (this.airborne) {
      const distDest = Math.hypot(p.pos.x - RUNWAYS[1].cx, p.pos.z - (-9200));
      p.gearDown = distDest < 1500 && p.pos.y - groundH < 190;
    }

    this.checkRings(prev);
    if (p.pos.z < -9950 || Math.abs(p.pos.x) > 3300 || p.pos.y > 1600) {
      this.finish('time');
    }
  }

  touchDown(prev, vy) {
    const p = this.plane;
    // Barely descending: the plane settles back into a ground roll at any
    // speed. Only a real descent is judged as a landing or a crash.
    if (vy > -2.0) {
      this.airborne = false;
      p.gearDown = true;
      p.pitch = 0;
      return;
    }
    const dest = RUNWAYS[1];
    const onDest = Math.abs(p.pos.x - dest.cx) < dest.width / 2 + 8 && p.pos.z < dest.zTop + 10 && p.pos.z > dest.zBot - 10;
    const headingErr = Math.abs(((p.heading % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2) - Math.PI);
    const gentle = vy > -4.6 && p.speed < 42 && Math.abs(p.roll) < 0.32;
    if (onDest && gentle && headingErr < 0.3) {
      this.finish('landed');
      return;
    }
    // A gentle arrival anywhere flat is a rough field landing: roll out.
    const slopeAhead = this.world.heightAt(p.pos.x, p.pos.z - 30) - this.world.heightAt(p.pos.x, p.pos.z);
    if (vy > -3.4 && p.speed < 36 && Math.abs(slopeAhead) < 3.4) {
      this.airborne = false;
      p.gearDown = true;
      p.pitch = 0;
      this.showMessage('ROUGH LANDING — ROLL OUT AND TAKE OFF AGAIN', 2.4);
      return;
    }
    this.finish('crash');
  }

  checkRings(prev) {
    const f = this.flight;
    const ring = this.world.rings[f.nextRing];
    if (!ring) return;
    const p = this.plane.pos;
    const before = (prev.x - ring.x) * ring.nx + (prev.z - ring.z) * ring.nz;
    const after = (p.x - ring.x) * ring.nx + (p.z - ring.z) * ring.nz;
    if (before <= 0 && after > 0) {
      const dx = p.x - ring.x - ring.nx * after;
      const dy = p.y - ring.y;
      const dz = p.z - ring.z - ring.nz * after;
      const radial = Math.hypot(dx, dy, dz);
      if (radial < COURSE.ringRadius) {
        ring.state = 'done';
        f.ringsDone++;
        let gained = COURSE.ringScore;
        if (radial < COURSE.ringRadius / 3) { gained += COURSE.ringCenterBonus; f.centerBonuses++; }
        f.score += gained;
        f.ringFlash = 1.2;
        this.sound.ring();
        this.showMessage(radial < COURSE.ringRadius / 3 ? `DEAD CENTRE +${gained}` : `RING +${gained}`, 1.5);
      } else {
        ring.state = 'missed';
        this.sound.miss();
        this.showMessage('RING MISSED', 1.2);
      }
      f.nextRing++;
      if (f.nextRing === COURSE.ringCount) this.showMessage('ALL RINGS — LAND AT RIDGE END', 2.6);
    }
  }

  // --- camera -------------------------------------------------------------

  snapCamera() {
    const p = this.plane;
    const back = {
      x: p.pos.x - Math.sin(p.heading) * 15,
      y: p.pos.y + 5,
      z: p.pos.z + Math.cos(p.heading) * 15,
    };
    this.cam = { pos: back, yaw: p.heading, pitch: p.pitch * 0.7 - 0.03, roll: p.roll * 0.45 };
  }

  updateCamera(dt) {
    const p = this.plane;
    const f = this.flight;
    if (f.state === 'title') {
      // Attract flight: glide down the centreline on a slow loop.
      this.attractT += dt * 0.011;
      const t = (this.attractT % 1 + 1) % 1;
      const z = 200 - t * 6200;
      const x = centerX(z) + Math.sin(t * 9) * 60;
      const y = this.world.heightAt(x, z) + 105 + Math.sin(t * 5) * 18;
      const aheadX = centerX(z - 200);
      const yaw = Math.atan2(x - aheadX, 200);
      const virt = { pos: { x, y, z }, heading: yaw, pitch: -0.02, roll: Math.sin(t * 9 + 0.6) * 0.3, speed: 44, throttle: 0.6, gearDown: false, rollVis: 0, altitude: y, vspeed: 0 };
      this.attractPlane = virt;
      const camPos = { x: x - Math.sin(yaw) * 17, y: y + 5.5, z: z + Math.cos(yaw) * 17 };
      this.cam = { pos: camPos, yaw, pitch: -0.05, roll: virt.roll * 0.4 };
      virt.rollVis = virt.roll - this.cam.roll;
      return;
    }
    if (!this.cam) this.snapCamera();
    const desired = {
      x: p.pos.x - Math.sin(p.heading) * Math.cos(p.pitch) * 15,
      y: p.pos.y + 5 - Math.sin(p.pitch) * 4,
      z: p.pos.z + Math.cos(p.heading) * Math.cos(p.pitch) * 15,
    };
    const k = 1 - Math.exp(-dt * 5.2);
    this.cam.pos.x += (desired.x - this.cam.pos.x) * k;
    this.cam.pos.y += (desired.y - this.cam.pos.y) * k;
    this.cam.pos.z += (desired.z - this.cam.pos.z) * k;
    // Keep the camera out of the hillside.
    const camGround = this.world.heightAt(this.cam.pos.x, this.cam.pos.z) + 2.4;
    if (this.cam.pos.y < camGround) this.cam.pos.y = camGround;
    let dy = p.heading - this.cam.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    this.cam.yaw += dy * Math.min(1, dt * 6);
    this.cam.pitch += (p.pitch * 0.7 - 0.03 - this.cam.pitch) * Math.min(1, dt * 6);
    this.cam.roll += (p.roll * 0.45 - this.cam.roll) * Math.min(1, dt * 5);
    p.rollVis = p.roll - this.cam.roll;
  }

  // --- frame --------------------------------------------------------------

  frame(now) {
    const dt = Math.min(0.05, this.lastTime ? (now - this.lastTime) / 1000 : 0.016);
    this.lastTime = now;
    const f = this.flight;
    const input = this.input;

    // Any fresh key or click unlocks audio; check the raw set so the
    // gesture is not consumed before the state handlers below read it.
    if (input.clicked || input.pressed.size > 0) this.sound.unlock();

    if (f.state === 'title') {
      const btn = this.renderer.lastUI.startBtn;
      if (input.tapped('Enter') || (input.clicked && btn && hit(input.clicked, btn))) this.startRace();
    } else if (f.state === 'fly') {
      if (input.tapped('KeyP')) f.paused = !f.paused;
      if (!f.paused && !this.shot) this.step(dt);
    } else if (f.state === 'end') {
      const btn = this.renderer.lastUI.restartBtn;
      if (input.tapped('KeyR') || input.tapped('Enter') || (input.clicked && btn && hit(input.clicked, btn))) this.startRace();
    }

    this.updateCamera(this.shot ? 0 : dt);
    const cam = this.renderer.makeCamera(this.cam.pos, this.cam.yaw, this.cam.pitch, this.cam.roll);
    const shownPlane = f.state === 'title' ? this.attractPlane : this.plane;
    shownPlane.altitude = shownPlane.pos.y;
    this.renderer.drawWorld(this.world, cam, shownPlane);
    this.renderer.drawPlane(cam, shownPlane);
    if (f.state === 'fly' || f.state === 'end') {
      if (f.state === 'fly') {
        this.renderer.drawCockpit(this.plane, f);
        this.renderer.drawHUD(this.plane, f, this.world, cam);
        if (f.paused) this.renderer.drawPaused();
      } else {
        this.renderer.drawEnd(this.result, this.best);
      }
    } else if (f.state === 'title') {
      this.renderer.drawTitle(this.best);
    }
    this.sound.update(this.plane.throttle, this.plane.speed, f.state === 'fly' && !f.paused);
    input.endFrame();
    requestAnimationFrame((t) => this.frame(t));
  }

  run() {
    requestAnimationFrame((t) => this.frame(t));
  }
}

function hit(point, rect) {
  return point.x >= rect.x && point.x <= rect.x + rect.w && point.y >= rect.y && point.y <= rect.y + rect.h;
}
