import { BassTabProject } from "../types/tab";
import { getBeatsPerMeasure, tickToTimeSec } from "./music";

interface ScheduledNote {
  id: string;
  timeSec: number;
  durationSec: number;
  midi: number;
  ghost: boolean;
}

export class SyncAudioEngine {
  private ctx: AudioContext | null = null;
  private originalBuffer: AudioBuffer | null = null;
  private bassBuffer: AudioBuffer | null = null;

  private origSource: AudioBufferSourceNode | null = null;
  private bassSource: AudioBufferSourceNode | null = null;
  private origGain: GainNode | null = null;
  private bassGain: GainNode | null = null;
  private synthGain: GainNode | null = null;

  private origVol = 0.65;
  private bassVol = 0.85;
  private synthVol = 0.45;
  private playbackRate = 1.0;

  private isPlaying = false;
  private startedAtCtxTime = 0;
  private startOffsetSec = 0;
  private lastSynthCursorSec = -1;

  private loopStartSec: number | null = null;
  private loopEndSec: number | null = null;

  private notesTimeline: ScheduledNote[] = [];
  private durationSec = 0;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.origGain = this.ctx.createGain();
      this.bassGain = this.ctx.createGain();
      this.synthGain = this.ctx.createGain();

      this.origGain.gain.value = this.origVol;
      this.bassGain.gain.value = this.bassVol;
      this.synthGain.gain.value = this.synthVol;

      this.origGain.connect(this.ctx.destination);
      this.bassGain.connect(this.ctx.destination);
      this.synthGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  async loadAudio(originalUrl?: string | null, bassUrl?: string | null): Promise<number[]> {
    this.stop();
    const ctx = this.ensureContext();
    this.originalBuffer = null;
    this.bassBuffer = null;

    if (originalUrl) {
      const res = await fetch(originalUrl);
      if (res.ok) {
        const arr = await res.arrayBuffer();
        this.originalBuffer = await ctx.decodeAudioData(arr);
      }
    }
    if (bassUrl) {
      const res = await fetch(bassUrl);
      if (res.ok) {
        const arr = await res.arrayBuffer();
        this.bassBuffer = await ctx.decodeAudioData(arr);
      }
    }

    const refBuf = this.bassBuffer || this.originalBuffer;
    if (refBuf) {
      this.durationSec = refBuf.duration;
      return this.extractWaveformPeaks(refBuf, 140);
    }
    return [];
  }

  setProject(project: BassTabProject): void {
    const bpm = project.meta.bpm || 120;
    const bpmBeats = getBeatsPerMeasure(project);
    const list: ScheduledNote[] = [];
    for (const m of project.measures) {
      for (const n of m.notes) {
        const t0 = tickToTimeSec(m.index, n.startTick, project.beatMap, bpm, bpmBeats);
        const t1 = tickToTimeSec(m.index, n.startTick + n.durationTick, project.beatMap, bpm, bpmBeats);
        list.push({
          id: n.id,
          timeSec: t0,
          durationSec: Math.max(0.08, t1 - t0),
          midi: n.midi,
          ghost: Boolean(n.ghost),
        });
      }
    }
    list.sort((a, b) => a.timeSec - b.timeSec);
    this.notesTimeline = list;
    if (!this.originalBuffer && !this.bassBuffer) {
      this.durationSec = Math.max(
        project.meta.durationSec || 0,
        list.length > 0 ? list[list.length - 1].timeSec + 1.0 : 8.0
      );
    }
  }

  setVolumes(orig: number, bass: number, synth: number): void {
    this.origVol = orig;
    this.bassVol = bass;
    this.synthVol = synth;
    if (this.origGain) this.origGain.gain.value = orig;
    if (this.bassGain) this.bassGain.gain.value = bass;
    if (this.synthGain) this.synthGain.gain.value = synth;
  }

  setPlaybackRate(rate: number): void {
    const cur = this.getCurrentTimeSec();
    this.playbackRate = rate;
    if (this.isPlaying) {
      this.play(cur);
    }
  }

  setLoop(startSec: number | null, endSec: number | null): void {
    this.loopStartSec = startSec;
    this.loopEndSec = endSec;
  }

  getDurationSec(): number {
    return this.durationSec;
  }

  getIsPlaying(): boolean {
    return this.isPlaying;
  }

  getCurrentTimeSec(): number {
    if (!this.isPlaying || !this.ctx) {
      return this.startOffsetSec;
    }
    const elapsed = (this.ctx.currentTime - this.startedAtCtxTime) * this.playbackRate;
    return Math.max(0, this.startOffsetSec + elapsed);
  }

  play(offsetSec?: number): void {
    const ctx = this.ensureContext();
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    this.stopSourcesOnly();

    const startFrom = offsetSec !== undefined ? Math.max(0, offsetSec) : this.startOffsetSec;
    this.startOffsetSec = startFrom;
    this.startedAtCtxTime = ctx.currentTime;
    this.lastSynthCursorSec = startFrom - 0.005;
    this.isPlaying = true;

    if (this.originalBuffer && this.origGain && startFrom < this.originalBuffer.duration) {
      const src = ctx.createBufferSource();
      src.buffer = this.originalBuffer;
      src.playbackRate.value = this.playbackRate;
      src.connect(this.origGain);
      src.start(0, startFrom);
      this.origSource = src;
    }
    if (this.bassBuffer && this.bassGain && startFrom < this.bassBuffer.duration) {
      const src = ctx.createBufferSource();
      src.buffer = this.bassBuffer;
      src.playbackRate.value = this.playbackRate;
      src.connect(this.bassGain);
      src.start(0, startFrom);
      this.bassSource = src;
    }
  }

  pause(): number {
    const cur = this.getCurrentTimeSec();
    this.stopSourcesOnly();
    this.isPlaying = false;
    this.startOffsetSec = cur;
    return cur;
  }

  stop(): void {
    this.stopSourcesOnly();
    this.isPlaying = false;
    this.startOffsetSec = 0;
    this.lastSynthCursorSec = -1;
  }

  seek(timeSec: number): void {
    const clamped = Math.max(0, Math.min(this.durationSec || timeSec, timeSec));
    if (this.isPlaying) {
      this.play(clamped);
    } else {
      this.startOffsetSec = clamped;
    }
  }

  /**
   * アニメーションフレームごとに呼び出し、ループ処理とTABシンセ音の発音を行う。
   */
  tick(): { currentTimeSec: number; ended: boolean } {
    const cur = this.getCurrentTimeSec();
    if (!this.isPlaying) {
      return { currentTimeSec: cur, ended: false };
    }

    // A-Bループ判定
    if (
      this.loopStartSec !== null &&
      this.loopEndSec !== null &&
      this.loopEndSec > this.loopStartSec &&
      cur >= this.loopEndSec
    ) {
      this.play(this.loopStartSec);
      return { currentTimeSec: this.loopStartSec, ended: false };
    }

    // TABシンセ発音
    if (this.synthVol > 0.01) {
      for (const n of this.notesTimeline) {
        if (n.timeSec > this.lastSynthCursorSec && n.timeSec <= cur) {
          this.triggerBassNote(n.midi, n.durationSec / this.playbackRate, n.ghost);
        }
      }
    }
    this.lastSynthCursorSec = cur;

    if (this.durationSec > 0 && cur >= this.durationSec) {
      this.stop();
      return { currentTimeSec: 0, ended: true };
    }
    return { currentTimeSec: cur, ended: false };
  }

  previewNote(midi: number, ghost = false): void {
    this.triggerBassNote(midi, 0.32, ghost);
  }

  private triggerBassNote(midi: number, durationSec: number, ghost: boolean): void {
    const ctx = this.ensureContext();
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    if (!this.synthGain) return;

    const now = ctx.currentTime;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);

    const osc = ctx.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freq, now);

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(ghost ? 220 : 620, now);
    filter.frequency.exponentialRampToValueAtTime(140, now + Math.min(0.4, durationSec));

    const env = ctx.createGain();
    const peak = ghost ? 0.14 : 0.42;
    const dur = ghost ? 0.07 : Math.min(1.4, Math.max(0.1, durationSec));
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.008);
    env.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.synthGain);

    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private stopSourcesOnly(): void {
    if (this.origSource) {
      try {
        this.origSource.stop();
      } catch {
        // ignore
      }
      this.origSource.disconnect();
      this.origSource = null;
    }
    if (this.bassSource) {
      try {
        this.bassSource.stop();
      } catch {
        // ignore
      }
      this.bassSource.disconnect();
      this.bassSource = null;
    }
  }

  private extractWaveformPeaks(buffer: AudioBuffer, numBars: number): number[] {
    const data = buffer.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / numBars));
    const peaks: number[] = [];
    for (let i = 0; i < numBars; i++) {
      const start = i * step;
      const end = Math.min(data.length, start + step);
      let maxVal = 0;
      for (let j = start; j < end; j += 4) {
        const v = Math.abs(data[j]);
        if (v > maxVal) maxVal = v;
      }
      peaks.push(maxVal);
    }
    const globalMax = Math.max(...peaks, 0.001);
    return peaks.map((p) => p / globalMax);
  }
}
