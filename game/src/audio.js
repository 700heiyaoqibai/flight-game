// All sound is synthesised with WebAudio: a low propeller hum whose pitch
// follows the throttle, a soft wind rush that follows airspeed, and short
// chimes for rings, warnings and the finish. No audio files, nothing loads.

export class SoundBank {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engineOsc = null;
    this.engineGain = null;
    this.windGain = null;
    this.started = false;
  }

  // Browsers only let audio start after a gesture; game.js calls this on
  // the first click or key press.
  unlock() {
    if (this.started) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);

    // Engine: two detuned sawtooths through a lowpass, gain by throttle.
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    const engineSub = ctx.createOscillator();
    engineSub.type = 'square';
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(engineFilter);
    engineSub.connect(engineFilter);
    engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.frequency.value = 55;
    engineSub.frequency.value = 27.5;
    this.engineOsc.start();
    engineSub.start();
    this.engineSub = engineSub;
    this.engineFilter = engineFilter;

    // Wind: filtered noise, gain by airspeed.
    const len = ctx.sampleRate * 1.5;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 640;
    windFilter.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    noise.connect(windFilter);
    windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    noise.start();

    this.started = true;
  }

  // Called every frame with the flight state; cheap parameter easing only.
  update(throttle, speed, running) {
    if (!this.started) return;
    const t = this.ctx.currentTime;
    const engineLevel = running ? 0.05 + throttle * 0.16 : 0;
    this.engineGain.gain.setTargetAtTime(engineLevel, t, 0.12);
    const rpm = 50 + throttle * 65 + speed * 0.22;
    this.engineOsc.frequency.setTargetAtTime(rpm, t, 0.1);
    this.engineSub.frequency.setTargetAtTime(rpm / 2, t, 0.1);
    this.engineFilter.frequency.setTargetAtTime(300 + throttle * 700, t, 0.15);
    const wind = running ? Math.min(0.2, (speed / 90) * 0.2) : 0;
    this.windGain.gain.setTargetAtTime(wind, t, 0.2);
  }

  blip(freqA, freqB, seconds, level, type = 'sine') {
    if (!this.started) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqA, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqB), t + seconds);
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    osc.stop(t + seconds + 0.02);
  }

  ring() { this.blip(880, 1320, 0.22, 0.22); this.blip(1320, 1760, 0.3, 0.12); }
  miss() { this.blip(220, 160, 0.25, 0.12, 'triangle'); }
  stall() { this.blip(340, 300, 0.16, 0.14, 'square'); }
  crash() { this.blip(160, 40, 0.7, 0.3, 'sawtooth'); }
  landed() { this.blip(523, 523, 0.14, 0.18); setTimeout(() => this.blip(659, 659, 0.14, 0.18), 130); setTimeout(() => this.blip(784, 784, 0.3, 0.2), 260); }
}
