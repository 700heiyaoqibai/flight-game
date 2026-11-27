// Canvas 2D renderer: a pinhole camera flies a chase view over the
// heightfield valley. Terrain is drawn as projected grid strips, far to
// near, with distance fog; rings, trees, houses, clouds and runways are
// projected billboards and quads; the plane is a hand-drawn vector sprite;
// and a lit instrument panel (airspeed, artificial horizon, altimeter,
// compass) sits in a cockpit frame at the bottom of the screen.

import { WORLD, COLORS } from './config.js';
import { centerX, RUNWAYS } from './world.js';

function hexRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = canvas.width;
    this.h = canvas.height;
    this.focal = this.h * 0.82;
    this.shadeCache = new Map();
    this.lastUI = {};
    this.skyGrad = null;
    this.buildSky();
  }

  buildSky() {
    const g = this.ctx.createLinearGradient(0, 0, 0, this.h * 0.72);
    g.addColorStop(0, COLORS.skyTop);
    g.addColorStop(0.55, COLORS.skyMid);
    g.addColorStop(1, COLORS.skyLow);
    this.skyGrad = g;
  }

  // Fog-blended variant of a hex colour, cached in coarse steps.
  shade(hex, fogF) {
    const step = Math.round(fogF * 10);
    if (step <= 0) return hex;
    const key = hex + '|' + step;
    let out = this.shadeCache.get(key);
    if (out) return out;
    const [r, g, b] = hexRgb(hex);
    const [fr, fg, fb] = hexRgb(COLORS.fog);
    const f = step / 10;
    out = `rgb(${Math.round(r + (fr - r) * f)},${Math.round(g + (fg - g) * f)},${Math.round(b + (fb - b) * f)})`;
    this.shadeCache.set(key, out);
    return out;
  }

  // Camera basis from position + yaw/pitch/roll. Yaw 0 faces north (-z).
  makeCamera(pos, yaw, pitch, roll) {
    const cp = Math.cos(pitch);
    const F = { x: Math.sin(yaw) * cp, y: Math.sin(pitch), z: -Math.cos(yaw) * cp };
    let R = { x: Math.cos(yaw), y: 0, z: Math.sin(yaw) };
    let U = {
      x: R.y * F.z - R.z * F.y,
      y: R.z * F.x - R.x * F.z,
      z: R.x * F.y - R.y * F.x,
    };
    const ul = Math.hypot(U.x, U.y, U.z) || 1;
    U = { x: U.x / ul, y: U.y / ul, z: U.z / ul };
    R = {
      x: F.y * U.z - F.z * U.y,
      y: F.z * U.x - F.x * U.z,
      z: F.x * U.y - F.y * U.x,
    };
    const cr = Math.cos(roll);
    const sr = Math.sin(roll);
    const R2 = { x: R.x * cr + U.x * sr, y: R.y * cr + U.y * sr, z: R.z * cr + U.z * sr };
    const U2 = { x: U.x * cr - R.x * sr, y: U.y * cr - R.y * sr, z: U.z * cr - R.z * sr };
    return { pos, F, R: R2, U: U2 };
  }

  project(cam, x, y, z) {
    const dx = x - cam.pos.x;
    const dy = y - cam.pos.y;
    const dz = z - cam.pos.z;
    const cz = dx * cam.F.x + dy * cam.F.y + dz * cam.F.z;
    if (cz < 2.5) return null;
    const cx = dx * cam.R.x + dy * cam.R.y + dz * cam.R.z;
    const cy = dx * cam.U.x + dy * cam.U.y + dz * cam.U.z;
    return {
      x: this.w / 2 + (cx / cz) * this.focal,
      y: this.h * 0.46 - (cy / cz) * this.focal,
      d: cz,
    };
  }

  drawSky(cam) {
    const ctx = this.ctx;
    ctx.fillStyle = this.skyGrad;
    ctx.fillRect(0, 0, this.w, this.h);
    // Sun: a fixed direction, low in the west; draw glow when it is ahead.
    const sunDir = { x: -0.62, y: 0.3, z: -0.45 };
    const ahead = sunDir.x * cam.F.x + sunDir.y * cam.F.y + sunDir.z * cam.F.z;
    if (ahead > 0.05) {
      const sp = this.project(cam, cam.pos.x + sunDir.x * 4000, cam.pos.y + sunDir.y * 4000, cam.pos.z + sunDir.z * 4000);
      if (sp) {
        const glow = ctx.createRadialGradient(sp.x, sp.y, 4, sp.x, sp.y, 190);
        glow.addColorStop(0, 'rgba(255,240,200,0.95)');
        glow.addColorStop(0.25, 'rgba(255,220,150,0.5)');
        glow.addColorStop(1, 'rgba(255,220,150,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(sp.x - 200, sp.y - 200, 400, 400);
        ctx.fillStyle = COLORS.sunGlow;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 17, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  drawTerrain(world, cam) {
    const ctx = this.ctx;
    const { cell, cols, originX, originZ } = WORLD;
    // Visible row band: from viewDistance ahead of the camera to just behind.
    const zFar = cam.pos.z - WORLD.viewDistance;
    const zNear = cam.pos.z + 260;
    let rFar = Math.max(0, Math.floor((originZ - zNear) / cell));
    let rNear = Math.min(world.rows - 2, Math.ceil((originZ - zFar) / cell));
    if (rNear < rFar) { const t = rFar; rFar = rNear; rNear = t; }
    const xSpan = WORLD.viewDistance * 0.95 + 500;
    const cMin = Math.max(0, Math.floor((cam.pos.x - xSpan - originX) / cell));
    const cMax = Math.min(cols - 2, Math.ceil((cam.pos.x + xSpan - originX) / cell));
    // Project each grid row once, reuse corners between strips.
    let prevRow = null;
    for (let r = rFar; r <= rNear + 1; r++) {
      const z = originZ - r * cell;
      const rowPts = new Array(cMax - cMin + 2);
      for (let c = cMin; c <= cMax + 1; c++) {
        const x = originX + c * cell;
        rowPts[c - cMin] = this.project(cam, x, world.heights[r * WORLD.cols + c], z);
      }
      if (prevRow) {
        const rr = r - 1;
        for (let c = cMin; c <= cMax; c++) {
          const a = prevRow[c - cMin];
          const b = prevRow[c - cMin + 1];
          const cc = rowPts[c - cMin + 1];
          const dd = rowPts[c - cMin];
          if (!a || !b || !cc || !dd) continue;
          // Near-plane guard: a corner a breath from the camera projects
          // to extreme coordinates and smears one cell across the screen.
          if (a.d < 9 || b.d < 9 || cc.d < 9 || dd.d < 9) continue;
          if (Math.abs(a.x) > this.w * 3 || Math.abs(b.x) > this.w * 3 || Math.abs(cc.x) > this.w * 3 || Math.abs(dd.x) > this.w * 3) continue;
          const dist = (a.d + cc.d) / 2;
          const fogF = Math.min(0.88, Math.max(0, (dist - 500) / (WORLD.viewDistance - 300)));
          ctx.fillStyle = this.shade(world.colors[rr * WORLD.cols + c], fogF);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.lineTo(cc.x, cc.y);
          ctx.lineTo(dd.x, dd.y);
          ctx.closePath();
          ctx.fill();
        }
      }
      prevRow = rowPts;
    }
  }

  drawRunways(world, cam) {
    const ctx = this.ctx;
    for (const r of RUNWAYS) {
      const hw = r.width / 2;
      // Draw the strip in lengthwise segments, so the part behind the
      // camera (when the plane sits on or overflies the strip) is skipped
      // segment by segment instead of taking the whole runway with it.
      ctx.fillStyle = COLORS.runway;
      const segs = 16;
      for (let i = 0; i < segs; i++) {
        const za = r.zTop + (r.zBot - r.zTop) * (i / segs);
        const zb = r.zTop + (r.zBot - r.zTop) * ((i + 1) / segs);
        const ya = world.heightAt(r.cx, za) + 0.4;
        const yb = world.heightAt(r.cx, zb) + 0.4;
        const corners = [
          this.project(cam, r.cx - hw, ya, za),
          this.project(cam, r.cx + hw, ya, za),
          this.project(cam, r.cx + hw, yb, zb),
          this.project(cam, r.cx - hw, yb, zb),
        ];
        if (corners.some((p) => !p)) continue;
        if (corners.some((p) => p.d < 6 || Math.abs(p.x) > this.w * 3)) continue;
        ctx.beginPath();
        ctx.moveTo(corners[0].x, corners[0].y);
        for (let j = 1; j < 4; j++) ctx.lineTo(corners[j].x, corners[j].y);
        ctx.closePath();
        ctx.fill();
      }
      // Threshold bars and centreline dashes.
      ctx.strokeStyle = COLORS.runwayMark;
      ctx.fillStyle = COLORS.runwayMark;
      const steps = 14;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const z = r.zTop + (r.zBot - r.zTop) * t;
        const y = world.heightAt(r.cx, z) + 0.5;
        const c = this.project(cam, r.cx, y, z);
        // Flat screen-space marks blow up into slabs when the camera is
        // nearly on top of them; those are under the plane anyway.
        if (!c || c.d < 28) continue;
        const wpx = Math.max(1, (7 / c.d) * this.focal);
        const hpx = Math.max(1, (16 / c.d) * this.focal);
        if (i % 2 === 0) ctx.fillRect(c.x - wpx / 2, c.y - hpx / 2, wpx, hpx);
      }
      for (const end of [r.zTop - 6, r.zBot + 6]) {
        const y = world.heightAt(r.cx, end) + 0.5;
        for (let s = -3; s <= 3; s++) {
          if (s === 0) continue;
          const p = this.project(cam, r.cx + s * 5.4, y, end);
          if (!p || p.d < 28) continue;
          const wpx = Math.max(1, (3.4 / p.d) * this.focal);
          ctx.fillRect(p.x - wpx / 2, p.y - wpx * 2, wpx, wpx * 4);
        }
      }
    }
  }

  drawRing(cam, ring) {
    const ctx = this.ctx;
    const c = this.project(cam, ring.x, ring.y, ring.z);
    if (!c) return;
    const radiusPx = (26 / c.d) * this.focal;
    if (radiusPx < 3 || c.x < -radiusPx * 2 || c.x > this.w + radiusPx * 2) return;
    // Tilt the hoop by how side-on we see its normal.
    const viewDot = Math.abs(ring.nx * cam.F.x + ring.nz * cam.F.z);
    const squash = Math.max(0.18, viewDot);
    const color = ring.state === 'done' ? COLORS.ringDone : ring.state === 'missed' ? COLORS.ringMissed : COLORS.ring;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.scale(1, squash);
    ctx.strokeStyle = color;
    ctx.globalAlpha = ring.state === 'missed' ? 0.45 : 0.95;
    ctx.lineWidth = Math.max(2, radiusPx * 0.13);
    ctx.beginPath();
    ctx.arc(0, 0, radiusPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha *= 0.5;
    ctx.lineWidth = Math.max(1, radiusPx * 0.05);
    ctx.strokeStyle = '#fff3d6';
    ctx.beginPath();
    ctx.arc(0, 0, radiusPx * 0.82, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  drawTree(cam, t) {
    const ctx = this.ctx;
    const base = this.project(cam, t.x, t.y, t.z);
    if (!base) return;
    const hPx = (t.s / base.d) * this.focal;
    if (hPx < 2 || base.x < -40 || base.x > this.w + 40 || base.y < -60) return;
    const wPx = hPx * 0.52;
    ctx.fillStyle = '#4a3826';
    ctx.fillRect(base.x - wPx * 0.05, base.y - hPx * 0.24, wPx * 0.1, hPx * 0.24);
    ctx.fillStyle = t.shade > 0.5 ? '#356b41' : COLORS.forest;
    for (let i = 0; i < 3; i++) {
      const ty = base.y - hPx * (0.18 + i * 0.24);
      const tw = wPx * (1 - i * 0.24);
      ctx.beginPath();
      ctx.moveTo(base.x - tw / 2, ty);
      ctx.lineTo(base.x + tw / 2, ty);
      ctx.lineTo(base.x, ty - hPx * 0.36);
      ctx.closePath();
      ctx.fill();
    }
  }

  drawHouse(cam, hs) {
    const ctx = this.ctx;
    const base = this.project(cam, hs.x, hs.y, hs.z);
    if (!base) return;
    const wPx = (hs.w / base.d) * this.focal;
    const hPx = (hs.h / base.d) * this.focal;
    if (wPx < 3 || base.x < -60 || base.x > this.w + 60) return;
    ctx.fillStyle = '#e8e0cc';
    ctx.fillRect(base.x - wPx / 2, base.y - hPx, wPx, hPx);
    ctx.fillStyle = hs.roof;
    ctx.beginPath();
    ctx.moveTo(base.x - wPx * 0.62, base.y - hPx);
    ctx.lineTo(base.x + wPx * 0.62, base.y - hPx);
    ctx.lineTo(base.x, base.y - hPx * 1.65);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffd98a';
    const win = Math.max(1.4, wPx * 0.1);
    ctx.fillRect(base.x - wPx * 0.26, base.y - hPx * 0.62, win, win);
    ctx.fillRect(base.x + wPx * 0.16, base.y - hPx * 0.62, win, win);
  }

  drawCloud(cam, cl) {
    const ctx = this.ctx;
    const c = this.project(cam, cl.x, cl.y, cl.z);
    if (!c) return;
    const wPx = (cl.w / c.d) * this.focal;
    if (wPx < 12 || c.x < -wPx || c.x > this.w + wPx) return;
    ctx.fillStyle = 'rgba(255,252,246,0.75)';
    const puffs = 5;
    for (let i = 0; i < puffs; i++) {
      const px = c.x + (i / (puffs - 1) - 0.5) * wPx * 0.8;
      const py = c.y + Math.sin(i * 2.3 + cl.puff * 9) * wPx * 0.05;
      const r = wPx * (0.16 + 0.1 * Math.abs(Math.sin(i * 1.7 + cl.puff * 5)));
      ctx.beginPath();
      ctx.ellipse(px, py, r, r * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Everything in the 3D world, in painter's order.
  drawWorld(world, cam, plane) {
    this.drawSky(cam);
    this.drawTerrain(world, cam);
    this.drawRunways(world, cam);
    const items = [];
    for (const t of world.trees) items.push({ d: this.dist(cam, t.x, t.z), kind: 'tree', o: t });
    for (const hs of world.houses) items.push({ d: this.dist(cam, hs.x, hs.z), kind: 'house', o: hs });
    for (const cl of world.clouds) items.push({ d: this.dist(cam, cl.x, cl.z), kind: 'cloud', o: cl });
    for (const ring of world.rings) items.push({ d: this.dist(cam, ring.x, ring.z), kind: 'ring', o: ring });
    items.sort((a, b) => b.d - a.d);
    for (const it of items) {
      if (it.d > WORLD.viewDistance + 600 || it.d < -80) continue;
      if (it.kind === 'tree') this.drawTree(cam, it.o);
      else if (it.kind === 'house') this.drawHouse(cam, it.o);
      else if (it.kind === 'cloud') this.drawCloud(cam, it.o);
      else this.drawRing(cam, it.o);
    }
  }

  dist(cam, x, z) {
    return (x - cam.pos.x) * cam.F.x + (z - cam.pos.z) * cam.F.z;
  }

  // The plane, drawn as a rear-view vector sprite at its projected spot.
  // rollVis is the bank the camera did not absorb, so the plane visibly
  // leans into turns; gearDown shows the wheels.
  drawPlane(cam, plane) {
    const ctx = this.ctx;
    const p = this.project(cam, plane.pos.x, plane.pos.y, plane.pos.z);
    if (!p) return;
    const span = (11.5 / p.d) * this.focal; // wingspan in px
    const u = span / 2;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(plane.rollVis);
    // Soft shadow blob is skipped in the air; the shapes carry the read.
    // Main wing with a hint of dihedral.
    ctx.fillStyle = COLORS.planeBody;
    ctx.beginPath();
    ctx.moveTo(-u, -u * 0.06);
    ctx.quadraticCurveTo(-u * 0.4, -u * 0.2, 0, -u * 0.16);
    ctx.quadraticCurveTo(u * 0.4, -u * 0.2, u, -u * 0.06);
    ctx.quadraticCurveTo(u * 0.5, u * 0.1, 0, u * 0.1);
    ctx.quadraticCurveTo(-u * 0.5, u * 0.1, -u, -u * 0.06);
    ctx.fill();
    // Cream wing tips.
    ctx.fillStyle = COLORS.planeTrim;
    ctx.fillRect(-u, -u * 0.1, u * 0.16, u * 0.16);
    ctx.fillRect(u * 0.84, -u * 0.1, u * 0.16, u * 0.16);
    // Fuselage: a tapered teardrop seen from behind.
    const bodyGrad = ctx.createLinearGradient(-u * 0.2, 0, u * 0.2, 0);
    bodyGrad.addColorStop(0, '#a93322');
    bodyGrad.addColorStop(0.5, '#d84c30');
    bodyGrad.addColorStop(1, '#a93322');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.moveTo(0, -u * 0.52);
    ctx.quadraticCurveTo(u * 0.23, -u * 0.3, u * 0.2, u * 0.05);
    ctx.quadraticCurveTo(u * 0.16, u * 0.42, 0, u * 0.5);
    ctx.quadraticCurveTo(-u * 0.16, u * 0.42, -u * 0.2, u * 0.05);
    ctx.quadraticCurveTo(-u * 0.23, -u * 0.3, 0, -u * 0.52);
    ctx.fill();
    // Canopy.
    ctx.fillStyle = '#bfe3f2';
    ctx.beginPath();
    ctx.ellipse(0, -u * 0.3, u * 0.11, u * 0.17, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(-u * 0.03, -u * 0.36, u * 0.045, u * 0.08, -0.4, 0, Math.PI * 2);
    ctx.fill();
    // Tail: vertical fin above, stabiliser below the wing line.
    ctx.fillStyle = COLORS.planeBody;
    ctx.beginPath();
    ctx.moveTo(-u * 0.03, -u * 0.5);
    ctx.lineTo(u * 0.1, -u * 0.86);
    ctx.lineTo(u * 0.16, -u * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = COLORS.planeTrim;
    ctx.beginPath();
    ctx.moveTo(-u * 0.42, u * 0.34);
    ctx.quadraticCurveTo(0, u * 0.26, u * 0.42, u * 0.34);
    ctx.quadraticCurveTo(0, u * 0.44, -u * 0.42, u * 0.34);
    ctx.fill();
    // Landing gear.
    if (plane.gearDown) {
      ctx.strokeStyle = '#2c2c30';
      ctx.lineWidth = Math.max(1.4, u * 0.045);
      ctx.beginPath();
      ctx.moveTo(-u * 0.1, u * 0.42);
      ctx.lineTo(-u * 0.2, u * 0.62);
      ctx.moveTo(u * 0.1, u * 0.42);
      ctx.lineTo(u * 0.2, u * 0.62);
      ctx.stroke();
      ctx.fillStyle = '#17181c';
      ctx.beginPath();
      ctx.arc(-u * 0.21, u * 0.66, u * 0.075, 0, Math.PI * 2);
      ctx.arc(u * 0.21, u * 0.66, u * 0.075, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  gaugeFrame(cx, cy, r, label) {
    const ctx = this.ctx;
    ctx.fillStyle = COLORS.gaugeFace;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#4a5468';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = '#8fa5ba';
    ctx.font = `600 ${Math.round(r * 0.2)}px ui-monospace, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(label, cx, cy + r * 0.62);
  }

  needle(cx, cy, r, angle, color = '#ffb52e') {
    const ctx = this.ctx;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - Math.sin(angle) * r * 0.18, cy + Math.cos(angle) * r * 0.18);
    ctx.lineTo(cx + Math.sin(angle) * r * 0.82, cy - Math.cos(angle) * r * 0.82);
    ctx.stroke();
    ctx.fillStyle = '#dfe9f2';
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fill();
  }

  ticks(cx, cy, r, count, from, to, labelEvery, labels, fmt) {
    const ctx = this.ctx;
    ctx.strokeStyle = COLORS.gaugeInk;
    ctx.fillStyle = COLORS.gaugeInk;
    ctx.font = `600 ${Math.round(r * 0.19)}px ui-monospace, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= count; i++) {
      const a = from + (to - from) * (i / count);
      const x1 = cx + Math.sin(a) * r * 0.86;
      const y1 = cy - Math.cos(a) * r * 0.86;
      const x2 = cx + Math.sin(a) * r * 0.97;
      const y2 = cy - Math.cos(a) * r * 0.97;
      ctx.lineWidth = i % labelEvery === 0 ? 2.4 : 1.2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (labels && i % labelEvery === 0) {
        ctx.fillText(fmt(i), cx + Math.sin(a) * r * 0.6, cy - Math.cos(a) * r * 0.6);
      }
    }
    ctx.textBaseline = 'alphabetic';
  }

  // The lit instrument panel across the bottom of the screen.
  drawCockpit(plane, flight) {
    const ctx = this.ctx;
    const W = this.w;
    const H = this.h;
    const panelTop = H * 0.755;
    const grad = ctx.createLinearGradient(0, panelTop, 0, H);
    grad.addColorStop(0, '#2b3038');
    grad.addColorStop(0.12, COLORS.panel);
    grad.addColorStop(1, '#14171c');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, H);
    ctx.lineTo(0, panelTop + 26);
    ctx.quadraticCurveTo(W * 0.5, panelTop - 30, W, panelTop + 26);
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = COLORS.panelEdge;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, panelTop + 26);
    ctx.quadraticCurveTo(W * 0.5, panelTop - 30, W, panelTop + 26);
    ctx.stroke();

    const cy = H - 88;
    // Airspeed (knots), 0..90 over 270 degrees.
    {
      const cx = 128;
      const r = 62;
      this.gaugeFrame(cx, cy, r, 'AIRSPEED');
      this.ticks(cx, cy, r, 18, -Math.PI * 0.75, Math.PI * 0.75, 6, true, (i) => String(i * 5));
      // Red arc from 70 kt to the 90 kt stop. Canvas arc angles are the
      // dial angles (clockwise from the top) shifted by -90 degrees.
      ctx.strokeStyle = COLORS.gaugeDanger;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.92, -Math.PI * 0.0833, Math.PI * 0.25);
      ctx.stroke();
      const knots = plane.speed * 1.944;
      const a = -Math.PI * 0.75 + Math.min(1, knots / 90) * Math.PI * 1.5;
      this.needle(cx, cy, r, a);
      ctx.fillStyle = COLORS.gaugeInk;
      ctx.font = '700 17px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String(Math.round(knots)), cx, cy + r * 0.38);
    }
    // Artificial horizon.
    {
      const cx = W / 2;
      const r = 68;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#10151d';
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      ctx.translate(cx, cy);
      ctx.rotate(-plane.roll * 0.9);
      const pitchPx = Math.max(-r, Math.min(r, plane.pitch * 190));
      ctx.fillStyle = '#3f7fb5';
      ctx.fillRect(-r * 1.5, -r * 1.5 + pitchPx, r * 3, r * 1.5);
      ctx.fillStyle = '#7a5a36';
      ctx.fillRect(-r * 1.5, pitchPx, r * 3, r * 1.5);
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1.4;
      for (const off of [-30, -15, 15, 30]) {
        ctx.beginPath();
        ctx.moveTo(-r * 0.22, pitchPx + off);
        ctx.lineTo(r * 0.22, pitchPx + off);
        ctx.stroke();
      }
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-r, pitchPx);
      ctx.lineTo(r, pitchPx);
      ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = '#4a5468';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      // Fixed aircraft symbol.
      ctx.strokeStyle = COLORS.gaugeAccent;
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.52, cy);
      ctx.lineTo(cx - r * 0.14, cy);
      ctx.lineTo(cx - r * 0.14, cy + 6);
      ctx.moveTo(cx + r * 0.52, cy);
      ctx.lineTo(cx + r * 0.14, cy);
      ctx.lineTo(cx + r * 0.14, cy + 6);
      ctx.stroke();
      ctx.fillStyle = COLORS.gaugeAccent;
      ctx.beginPath();
      ctx.arc(cx, cy, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#8fa5ba';
      ctx.font = '600 12px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('ATTITUDE', cx, cy + r + 16);
    }
    // Altimeter (metres, one sweep = 1000 m) and heading compass.
    {
      const cx = W - 268;
      const r = 62;
      this.gaugeFrame(cx, cy, r, 'ALTITUDE');
      this.ticks(cx, cy, r, 10, 0, Math.PI * 2, 1, true, (i) => String(i % 10));
      const a = (plane.altitude / 1000) * Math.PI * 2;
      this.needle(cx, cy, r, a);
      ctx.fillStyle = COLORS.gaugeInk;
      ctx.font = '700 17px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String(Math.round(plane.altitude)), cx, cy + r * 0.38);
    }
    {
      const cx = W - 128;
      const r = 62;
      this.gaugeFrame(cx, cy, r, 'HEADING');
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.97, 0, Math.PI * 2);
      ctx.clip();
      const letters = ['N', 'E', 'S', 'W'];
      ctx.fillStyle = COLORS.gaugeInk;
      ctx.font = `700 ${Math.round(r * 0.3)}px ui-monospace, Menlo, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 - plane.heading;
        ctx.fillText(letters[i], cx + Math.sin(a) * r * 0.68, cy - Math.cos(a) * r * 0.68);
      }
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6 - plane.heading;
        ctx.fillRect(cx + Math.sin(a) * r * 0.9 - 1, cy - Math.cos(a) * r * 0.9 - 4, 2, 8);
      }
      ctx.restore();
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = COLORS.gaugeAccent;
      ctx.beginPath();
      ctx.moveTo(cx - 7, cy - r - 2);
      ctx.lineTo(cx + 7, cy - r - 2);
      ctx.lineTo(cx, cy - r + 9);
      ctx.closePath();
      ctx.fill();
      const hdg = ((Math.round(plane.heading * 180 / Math.PI) % 360) + 360) % 360;
      ctx.fillStyle = COLORS.gaugeInk;
      ctx.font = '700 17px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(String(hdg).padStart(3, '0') + '°', cx, cy + r * 0.38);
    }
    // Throttle bar and warning lamps, centre-left of the panel.
    {
      const x = W / 2 - 210;
      const y = cy - 34;
      ctx.fillStyle = '#8fa5ba';
      ctx.font = '600 11px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('THROTTLE', x, y - 6);
      ctx.fillStyle = '#0d1015';
      ctx.fillRect(x, y, 120, 12);
      ctx.fillStyle = COLORS.gaugeAccent;
      ctx.fillRect(x, y, 120 * plane.throttle, 12);
      ctx.strokeStyle = '#4a5468';
      ctx.strokeRect(x, y, 120, 12);
      const lamps = [
        { label: 'STALL', on: flight.stalling, color: COLORS.gaugeDanger },
        { label: 'GEAR', on: plane.gearDown, color: '#57d977' },
        { label: 'RING', on: flight.ringFlash > 0, color: COLORS.gaugeAccent },
      ];
      lamps.forEach((lamp, i) => {
        const lx = x + i * 44;
        const ly = y + 30;
        ctx.fillStyle = lamp.on ? lamp.color : '#232830';
        ctx.beginPath();
        ctx.arc(lx + 8, ly + 8, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#8fa5ba';
        ctx.font = '600 9px ui-monospace, Menlo, monospace';
        ctx.fillText(lamp.label, lx, ly + 30);
      });
      // Vertical speed tape.
      const vx = W / 2 + 108;
      ctx.fillStyle = '#8fa5ba';
      ctx.font = '600 11px ui-monospace, Menlo, monospace';
      ctx.fillText('VERT SPEED', vx, y - 6);
      ctx.fillStyle = '#0d1015';
      ctx.fillRect(vx, y, 120, 12);
      const vs = Math.max(-12, Math.min(12, plane.vspeed));
      ctx.fillStyle = vs >= 0 ? '#57d977' : COLORS.gaugeDanger;
      const mid = vx + 60;
      ctx.fillRect(Math.min(mid, mid + vs * 5), y, Math.abs(vs * 5), 12);
      ctx.strokeStyle = '#4a5468';
      ctx.strokeRect(vx, y, 120, 12);
      ctx.fillStyle = COLORS.gaugeInk;
      ctx.font = '700 14px ui-monospace, Menlo, monospace';
      ctx.fillText((vs >= 0 ? '+' : '') + vs.toFixed(1) + ' m/s', vx, y + 34);
    }
  }

  // Top-of-screen digital readouts, score and the next-ring pointer.
  drawHUD(plane, flight, world, cam) {
    const ctx = this.ctx;
    const W = this.w;
    ctx.font = '700 19px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    const hdg = ((Math.round(plane.heading * 180 / Math.PI) % 360) + 360) % 360;
    const items = [
      `ALT ${Math.round(plane.altitude)} m`,
      `SPD ${Math.round(plane.speed * 1.944)} kt`,
      `HDG ${String(hdg).padStart(3, '0')}°`,
    ];
    let x = 22;
    for (const s of items) {
      const wpx = ctx.measureText(s).width + 20;
      ctx.fillStyle = 'rgba(10,16,24,0.62)';
      ctx.fillRect(x, 16, wpx, 32);
      ctx.fillStyle = '#9fe870';
      ctx.fillText(s, x + 10, 39);
      x += wpx + 10;
    }
    // Score and rings, top centre.
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(10,16,24,0.62)';
    const scoreText = `SCORE ${flight.score}`;
    const sw = ctx.measureText(scoreText).width + 24;
    ctx.fillRect(W / 2 - sw / 2, 16, sw, 32);
    ctx.fillStyle = '#ffe9b8';
    ctx.fillText(scoreText, W / 2, 39);
    for (let i = 0; i < world.rings.length; i++) {
      const ring = world.rings[i];
      ctx.beginPath();
      ctx.arc(W / 2 - (world.rings.length - 1) * 13 + i * 26, 66, 8, 0, Math.PI * 2);
      ctx.fillStyle = ring.state === 'done' ? COLORS.ringDone : ring.state === 'missed' ? 'rgba(141,153,166,0.5)' : COLORS.ring;
      ctx.fill();
    }
    // Time remaining, top right.
    ctx.textAlign = 'right';
    const t = Math.max(0, flight.timeLeft);
    const timeText = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    ctx.fillStyle = 'rgba(10,16,24,0.62)';
    const tw = ctx.measureText(timeText).width + 24;
    ctx.fillRect(W - tw - 22, 16, tw, 32);
    ctx.fillStyle = t < 30 ? '#ff8a7a' : '#9fe870';
    ctx.fillText(timeText, W - 32, 39);
    // Pointer to the next ring when it is off screen.
    const next = world.rings[flight.nextRing];
    if (next && flight.state === 'fly') {
      const p = this.project(cam, next.x, next.y, next.z);
      if (p && (p.x < 30 || p.x > W - 30 || p.y < 30 || p.y > this.h * 0.7)) {
        const ang = Math.atan2(p.y - this.h * 0.4, p.x - W / 2);
        const px = W / 2 + Math.cos(ang) * 120;
        const py = this.h * 0.4 + Math.sin(ang) * 90;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.fillStyle = COLORS.ring;
        ctx.beginPath();
        ctx.moveTo(16, 0);
        ctx.lineTo(-8, -9);
        ctx.lineTo(-8, 9);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (p) {
        ctx.strokeStyle = 'rgba(255,181,46,0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 34, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // Centre message (ring scored, warnings, prompts).
    if (flight.message && flight.messageT > 0) {
      ctx.globalAlpha = Math.min(1, flight.messageT / 0.5);
      ctx.font = '800 40px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fff3d6';
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = 12;
      ctx.fillText(flight.message, W / 2, this.h * 0.3);
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
    }
  }

  drawTitle(best) {
    const ctx = this.ctx;
    const W = this.w;
    const H = this.h;
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(8,18,30,0.42)');
    grad.addColorStop(0.6, 'rgba(8,18,30,0.18)');
    grad.addColorStop(1, 'rgba(8,18,30,0.55)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffe9b8';
    ctx.font = '800 76px Georgia, serif';
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 18;
    ctx.fillText('AURORA RIDGE', W / 2, 168);
    ctx.font = '700 30px Georgia, serif';
    ctx.fillStyle = '#ffd98a';
    ctx.fillText('· A I R   R A L L Y ·', W / 2, 214);
    ctx.shadowBlur = 0;
    ctx.font = '400 19px Georgia, serif';
    ctx.fillStyle = '#eef4f8';
    ctx.fillText('Take off from Aurora Field, thread all eight rings down the valley,', W / 2, 268);
    ctx.fillText('and put her down gently on the Ridge End runway.', W / 2, 296);
    // Controls card.
    const cardW = 520;
    const cardX = W / 2 - cardW / 2;
    const cardY = 330;
    ctx.fillStyle = 'rgba(10,16,24,0.72)';
    ctx.beginPath();
    ctx.roundRect(cardX, cardY, cardW, 148, 12);
    ctx.fill();
    ctx.font = '600 16px ui-monospace, Menlo, monospace';
    ctx.fillStyle = '#cfe0ee';
    ctx.textAlign = 'left';
    const lines = [
      'W / S ......... throttle up / down',
      '↑ / ↓ ......... climb / descend',
      '← / → or A/D .. bank and turn',
      'SPACE ......... air brake    P pause',
      'Mouse steers too. Rings +100, dead centre +50.',
    ];
    lines.forEach((s, i) => ctx.fillText(s, cardX + 34, cardY + 36 + i * 24));
    // Start button.
    const btn = { x: W / 2 - 130, y: 512, w: 260, h: 58 };
    ctx.fillStyle = COLORS.ring;
    ctx.beginPath();
    ctx.roundRect(btn.x, btn.y, btn.w, btn.h, 10);
    ctx.fill();
    ctx.fillStyle = '#241a05';
    ctx.font = '800 24px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('START ENGINE', W / 2, btn.y + 38);
    ctx.font = '400 15px Georgia, serif';
    ctx.fillStyle = '#dfe9f2';
    ctx.fillText('or press Enter', W / 2, btn.y + 84);
    if (best > 0) ctx.fillText(`Best score so far: ${best}`, W / 2, btn.y + 112);
    this.lastUI.startBtn = btn;
  }

  drawEnd(result, best) {
    const ctx = this.ctx;
    const W = this.w;
    const H = this.h;
    ctx.fillStyle = 'rgba(8,14,22,0.45)';
    ctx.fillRect(0, 0, W, H);
    const cardW = 560;
    const cardX = W / 2 - cardW / 2;
    const cardY = 120;
    ctx.fillStyle = 'rgba(13,20,30,0.92)';
    ctx.beginPath();
    ctx.roundRect(cardX, cardY, cardW, 430, 14);
    ctx.fill();
    ctx.strokeStyle = COLORS.panelEdge;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = result.landed ? '#9fe870' : '#ff9a8a';
    ctx.font = '800 40px Georgia, serif';
    ctx.fillText(result.title, W / 2, cardY + 64);
    ctx.font = '400 17px Georgia, serif';
    ctx.fillStyle = '#cfe0ee';
    ctx.fillText(result.subtitle, W / 2, cardY + 96);
    ctx.font = '600 18px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    result.lines.forEach((line, i) => {
      ctx.fillStyle = '#8fa5ba';
      ctx.fillText(line[0], cardX + 56, cardY + 148 + i * 32);
      ctx.fillStyle = '#ffe9b8';
      ctx.textAlign = 'right';
      ctx.fillText(String(line[1]), cardX + cardW - 56, cardY + 148 + i * 32);
      ctx.textAlign = 'left';
    });
    const totalY = cardY + 148 + result.lines.length * 32 + 14;
    ctx.strokeStyle = '#39404d';
    ctx.beginPath();
    ctx.moveTo(cardX + 56, totalY - 22);
    ctx.lineTo(cardX + cardW - 56, totalY - 22);
    ctx.stroke();
    ctx.font = '800 22px ui-monospace, Menlo, monospace';
    ctx.fillStyle = '#8fa5ba';
    ctx.fillText('TOTAL', cardX + 56, totalY + 12);
    ctx.fillStyle = '#fff3d6';
    ctx.textAlign = 'right';
    ctx.fillText(String(result.score), cardX + cardW - 56, totalY + 12);
    ctx.textAlign = 'center';
    ctx.font = '400 15px Georgia, serif';
    ctx.fillStyle = '#8fa5ba';
    ctx.fillText(`Best: ${best}`, W / 2, totalY + 44);
    const btn = { x: W / 2 - 120, y: totalY + 62, w: 240, h: 52 };
    ctx.fillStyle = COLORS.ring;
    ctx.beginPath();
    ctx.roundRect(btn.x, btn.y, btn.w, btn.h, 10);
    ctx.fill();
    ctx.fillStyle = '#241a05';
    ctx.font = '800 21px Georgia, serif';
    ctx.fillText('FLY AGAIN', W / 2, btn.y + 34);
    ctx.font = '400 14px Georgia, serif';
    ctx.fillStyle = '#dfe9f2';
    ctx.fillText('or press R', W / 2, btn.y + 76);
    this.lastUI.restartBtn = btn;
  }

  drawPaused() {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(8,14,22,0.5)';
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.fillStyle = '#fff3d6';
    ctx.font = '800 44px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('PAUSED', this.w / 2, this.h * 0.42);
    ctx.font = '400 17px Georgia, serif';
    ctx.fillText('Press P to resume', this.w / 2, this.h * 0.42 + 34);
  }
}
