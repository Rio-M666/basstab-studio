import {
  BassTabProject,
  BeatPoint,
  Measure,
  PPQ,
  SLOTS_PER_BEAT,
  STEP_TICK,
  TabNote,
  TuningPreset,
} from "../types/tab";

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export const TUNING_PRESETS: TuningPreset[] = [
  { id: "standard_4", label: "4弦標準 (E-A-D-G)", tuning: [28, 33, 38, 43] },
  { id: "drop_d_4", label: "4弦 Drop D (D-A-D-G)", tuning: [26, 33, 38, 43] },
  { id: "half_step_down_4", label: "4弦 半音下げ (Eb-Ab-Db-Gb)", tuning: [27, 32, 37, 42] },
  { id: "standard_5", label: "5弦標準 (B-E-A-D-G)", tuning: [23, 28, 33, 38, 43] },
];

export function midiToNoteName(midi: number): string {
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const oct = Math.floor(midi / 12) - 1;
  return `${name}${oct}`;
}

export function midiToStringLabel(midi: number): string {
  return NOTE_NAMES[((midi % 12) + 12) % 12];
}

export function getBeatsPerMeasure(project: BassTabProject): number {
  return project.meta.timeSignature?.[0] || 4;
}

export function getMeasureTicks(project: BassTabProject): number {
  return getBeatsPerMeasure(project) * PPQ;
}

export function tickToTimeSec(
  measureIndex: number,
  startTick: number,
  beatMap: BeatPoint[],
  bpm: number,
  beatsPerMeasure = 4
): number {
  const absBeat = measureIndex * beatsPerMeasure + startTick / PPQ;
  if (!beatMap || beatMap.length < 2) {
    return absBeat * (60 / (bpm || 120));
  }
  const idx = Math.floor(absBeat);
  const frac = absBeat - idx;
  if (idx < 0) return 0;
  if (idx >= beatMap.length - 1) {
    const last = beatMap[beatMap.length - 1];
    const lastBeat = last.measureIndex * beatsPerMeasure + last.beat;
    return last.timeSec + (absBeat - lastBeat) * (60 / (bpm || 120));
  }
  const t0 = beatMap[idx].timeSec;
  const t1 = beatMap[idx + 1].timeSec;
  return t0 + frac * (t1 - t0);
}

export function timeSecToMusicalPos(
  timeSec: number,
  beatMap: BeatPoint[],
  bpm: number,
  beatsPerMeasure = 4
): { measureIndex: number; tickInMeasure: number } {
  let absBeat = 0;
  if (!beatMap || beatMap.length < 2) {
    absBeat = Math.max(0, timeSec * ((bpm || 120) / 60));
  } else if (timeSec <= beatMap[0].timeSec) {
    absBeat = 0;
  } else if (timeSec >= beatMap[beatMap.length - 1].timeSec) {
    const last = beatMap[beatMap.length - 1];
    const lastBeat = last.measureIndex * beatsPerMeasure + last.beat;
    absBeat = lastBeat + (timeSec - last.timeSec) * ((bpm || 120) / 60);
  } else {
    let lo = 0;
    let hi = beatMap.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (beatMap[mid].timeSec <= timeSec) lo = mid;
      else hi = mid;
    }
    const t0 = beatMap[lo].timeSec;
    const t1 = beatMap[hi].timeSec;
    const frac = t1 > t0 ? (timeSec - t0) / (t1 - t0) : 0;
    absBeat = lo + frac;
  }

  const totalTicks = Math.max(0, absBeat * PPQ);
  const measureTicks = beatsPerMeasure * PPQ;
  const measureIndex = Math.floor(totalTicks / measureTicks);
  const tickInMeasure = totalTicks - measureIndex * measureTicks;
  return { measureIndex, tickInMeasure };
}

/**
 * 同音程を保ったまま、隣接する上または下の弦へ移動する。
 * direction: +1 (より高音弦へ), -1 (より低音弦へ)
 */
export function moveNoteToAdjacentString(
  note: TabNote,
  direction: 1 | -1,
  tuning: number[],
  maxFret: number
): TabNote | null {
  for (let s = note.string + direction; s >= 0 && s < tuning.length; s += direction) {
    const newFret = note.midi - tuning[s];
    if (newFret >= 0 && newFret <= maxFret) {
      return {
        ...note,
        string: s,
        fret: newFret,
      };
    }
  }
  return null;
}

/**
 * オクターブ上下（±12半音）にシフトし、最も自然な弦・フレットへ配置する。
 */
export function shiftNoteOctave(
  note: TabNote,
  deltaOctave: 1 | -1,
  tuning: number[],
  maxFret: number
): TabNote | null {
  const targetMidi = note.midi + deltaOctave * 12;
  let best: { string: number; fret: number; score: number } | null = null;
  for (let s = 0; s < tuning.length; s++) {
    const fret = targetMidi - tuning[s];
    if (fret >= 0 && fret <= maxFret) {
      const score = Math.abs(fret - note.fret) + Math.abs(s - note.string) * 1.5 + fret * 0.1;
      if (!best || score < best.score) {
        best = { string: s, fret, score };
      }
    }
  }
  if (!best) return null;
  return {
    ...note,
    midi: targetMidi,
    string: best.string,
    fret: best.fret,
  };
}

/**
 * 全ノートの開始位置を deltaTicks だけ一括シフトして小節ズレを補正する。
 */
export function shiftProjectOffset(project: BassTabProject, deltaTicks: number): BassTabProject {
  const measureTicks = getMeasureTicks(project);
  const flat: Array<{ absStart: number; note: TabNote }> = [];
  for (const m of project.measures) {
    for (const n of m.notes) {
      const absStart = m.index * measureTicks + n.startTick + deltaTicks;
      if (absStart >= 0) {
        flat.push({ absStart, note: n });
      }
    }
  }

  let maxMeasure = Math.max(project.measures.length - 1, 3);
  for (const item of flat) {
    const mIdx = Math.floor(item.absStart / measureTicks);
    if (mIdx > maxMeasure) maxMeasure = mIdx;
  }

  const nextMeasures: Measure[] = Array.from({ length: maxMeasure + 1 }, (_, i) => ({
    index: i,
    notes: [],
  }));

  for (const item of flat) {
    const mIdx = Math.floor(item.absStart / measureTicks);
    const localStart = item.absStart - mIdx * measureTicks;
    nextMeasures[mIdx].notes.push({
      ...item.note,
      startTick: localStart,
      durationTick: Math.min(item.note.durationTick, measureTicks - localStart),
    });
  }

  for (const m of nextMeasures) {
    m.notes.sort((a, b) => a.startTick - b.startTick);
  }

  return {
    ...project,
    measures: nextMeasures,
  };
}

export function rebuildBeatMapForBpm(project: BassTabProject, newBpm: number): BassTabProject {
  const bpm = Math.max(40, Math.min(260, newBpm));
  const beatsPerMeasure = getBeatsPerMeasure(project);
  const beatSec = 60 / bpm;
  const totalBeats = Math.max(project.measures.length * beatsPerMeasure, project.beatMap.length);
  const anchor = project.beatMap[0]?.timeSec ?? 0;

  const beatMap: BeatPoint[] = Array.from({ length: totalBeats }, (_, i) => ({
    measureIndex: Math.floor(i / beatsPerMeasure),
    beat: i % beatsPerMeasure,
    timeSec: Number((anchor + i * beatSec).toFixed(4)),
  }));

  return {
    ...project,
    meta: {
      ...project.meta,
      bpm,
    },
    beatMap,
  };
}

export function formatAsciiTab(project: BassTabProject, measuresPerLine = 4): string {
  const tuning = project.meta.tuning;
  const nStrings = tuning.length;
  const beatsPerMeasure = getBeatsPerMeasure(project);
  const slotsPerMeasure = beatsPerMeasure * SLOTS_PER_BEAT;
  const lines: string[] = [
    `# ${project.meta.title}`,
    `# BPM: ${project.meta.bpm.toFixed(1)} | Time: ${project.meta.timeSignature[0]}/${project.meta.timeSignature[1]}`,
    "",
  ];

  const stringOrder = Array.from({ length: nStrings }, (_, i) => nStrings - 1 - i);
  const labels = stringOrder.map((s) => midiToStringLabel(tuning[s]).padEnd(2, " "));

  for (let startM = 0; startM < project.measures.length; startM += measuresPerLine) {
    const chunk = project.measures.slice(startM, startM + measuresPerLine);
    let header = "   ";
    for (const m of chunk) {
      header += `M${m.index + 1}`.padEnd(slotsPerMeasure * 2 + 1, " ");
    }
    lines.push(header.trimEnd());

    stringOrder.forEach((sIdx, rowIdx) => {
      let row = `${labels[rowIdx]}|`;
      for (const m of chunk) {
        const slotMap = new Map<number, TabNote>();
        for (const n of m.notes) {
          if (n.string === sIdx) {
            const slot = Math.min(slotsPerMeasure - 1, Math.max(0, Math.round(n.startTick / STEP_TICK)));
            slotMap.set(slot, n);
          }
        }
        for (let slot = 0; slot < slotsPerMeasure; slot++) {
          const n = slotMap.get(slot);
          if (!n) {
            row += "--";
          } else if (n.ghost) {
            row += "x-";
          } else {
            const f = String(n.fret);
            row += f.length >= 2 ? f : `${f}-`;
          }
        }
        row += "|";
      }
      lines.push(row);
    });
    lines.push("");
  }
  return lines.join("\n");
}

export function formatTimeSec(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}
