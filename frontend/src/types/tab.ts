export const PPQ = 480;
export const SLOTS_PER_BEAT = 4; // 16分音符グリッド
export const STEP_TICK = PPQ / SLOTS_PER_BEAT; // 120 ticks

export interface TabNote {
  id: string;
  startTick: number;
  durationTick: number;
  string: number; // 0 = 最低音弦
  fret: number;
  midi: number;
  ghost?: boolean;
  tiedToNext?: boolean;
  confidence?: number;
}

export interface Measure {
  index: number;
  bpm?: number | null;
  timeSignature?: [number, number] | null;
  notes: TabNote[];
}

export interface BeatPoint {
  measureIndex: number;
  beat: number;
  timeSec: number;
}

export interface ProjectMeta {
  title: string;
  durationSec: number;
  bpm: number;
  timeSignature: [number, number];
  tuning: number[];
  frets: number;
  separationMethod?: string;
}

export interface BassTabProject {
  version: "1.0";
  meta: ProjectMeta;
  beatMap: BeatPoint[];
  measures: Measure[];
}

export interface JobStatusResponse {
  jobId: string;
  status: "queued" | "processing" | "done" | "error";
  progress: number;
  step: string;
  error?: string | null;
  project?: BassTabProject | null;
  originalAudioUrl?: string | null;
  bassAudioUrl?: string | null;
}

export interface CursorPos {
  measureIndex: number;
  slot: number; // 0..15 (16分音符位置)
  string: number; // 0..tuning.length-1
}

export interface TuningPreset {
  id: string;
  label: string;
  tuning: number[];
}
