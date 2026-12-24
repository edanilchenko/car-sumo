export class GameAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private engineGain?: GainNode;
  private engineLow?: OscillatorNode;
  private engineHigh?: OscillatorNode;
  private engineFilter?: BiquadFilterNode;
  private impactNoise?: AudioBuffer;
  private enabled = true;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.updateVolume();
  }

  get isRunning(): boolean {
    return this.context?.state === "running";
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  async unlock(): Promise<void> {
    if (!this.enabled) {
      return;
    }
    try {
      if (!this.context) {
        this.initialize();
      }
      if (this.context?.state === "suspended") {
        await this.context.resume();
      }
      this.updateVolume();
    } catch (error) {
      console.warn("Audio unavailable", error);
    }
  }

  updateVolume(): void {
    if (this.context && this.master) {
      const volume = this.enabled && !document.hidden ? 0.55 : 0;
      this.master.gain.setTargetAtTime(volume, this.context.currentTime, 0.04);
    }
  }

  engine(speed: number, throttle: boolean, mass: number, active: boolean): void {
    if (!this.context || !this.engineGain || !this.engineLow || !this.engineHigh || !this.engineFilter) {
      return;
    }
    const now = this.context.currentTime;
    const rpm = 37 + Math.min(speed, 30) * 4.8 + (throttle ? 15 : 0) - (mass - 900) / 180;
    this.engineLow.frequency.setTargetAtTime(rpm, now, 0.09);
    this.engineHigh.frequency.setTargetAtTime(rpm * 2.02, now, 0.09);
    this.engineFilter.frequency.setTargetAtTime(150 + speed * 20 + (throttle ? 90 : 0), now, 0.1);
    const gain = active ? 0.025 + Math.min(speed / 22, 1) * 0.035 + (throttle ? 0.025 : 0) : 0;
    this.engineGain.gain.setTargetAtTime(gain, now, 0.08);
  }

  impact(speed: number, proximity: number): void {
    if (!this.enabled || document.hidden || !this.context || this.context.state !== "running" ||
        !this.master || !this.impactNoise) {
      return;
    }
    const context = this.context;
    const now = context.currentTime;
    const gain = Math.min(1, speed / 12) * Math.max(0, Math.min(proximity, 1));
    if (gain < 0.04) {
      return;
    }

    const noise = context.createBufferSource();
    noise.buffer = this.impactNoise;
    const filter = context.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 640 + speed * 60;
    filter.Q.value = 0.7;
    const crunch = context.createGain();
    crunch.gain.setValueAtTime(gain * 0.38, now);
    crunch.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    noise.connect(filter).connect(crunch).connect(this.master);
    noise.start(now);
    noise.stop(now + 0.24);

    const thud = context.createOscillator();
    thud.type = "triangle";
    thud.frequency.setValueAtTime(112 + speed * 2, now);
    thud.frequency.exponentialRampToValueAtTime(42, now + 0.17);
    const thudGain = context.createGain();
    thudGain.gain.setValueAtTime(gain * 0.22, now);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    thud.connect(thudGain).connect(this.master);
    thud.start(now);
    thud.stop(now + 0.22);
  }

  private initialize(): void {
    const context = new AudioContext();
    const master = context.createGain();
    master.gain.value = 0;
    master.connect(context.destination);

    const engineLow = context.createOscillator();
    engineLow.type = "triangle";
    const engineHigh = context.createOscillator();
    engineHigh.type = "sawtooth";
    const engineFilter = context.createBiquadFilter();
    engineFilter.type = "lowpass";
    engineFilter.frequency.value = 160;
    engineFilter.Q.value = 0.55;
    const highGain = context.createGain();
    highGain.gain.value = 0.22;
    const engineGain = context.createGain();
    engineGain.gain.value = 0;
    engineLow.connect(engineFilter);
    engineHigh.connect(highGain).connect(engineFilter);
    engineFilter.connect(engineGain).connect(master);
    engineLow.start();
    engineHigh.start();

    const noise = context.createBuffer(1, Math.ceil(context.sampleRate * 0.25), context.sampleRate);
    const samples = noise.getChannelData(0);
    for (let index = 0; index < samples.length; index++) {
      samples[index] = (Math.random() * 2 - 1) * Math.exp(-index / (samples.length * 0.32));
    }

    this.context = context;
    this.master = master;
    this.engineGain = engineGain;
    this.engineLow = engineLow;
    this.engineHigh = engineHigh;
    this.engineFilter = engineFilter;
    this.impactNoise = noise;
  }
}
