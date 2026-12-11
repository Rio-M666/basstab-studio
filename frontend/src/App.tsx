import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HeaderBar } from "./components/HeaderBar";
import { RhythmToolbar } from "./components/RhythmToolbar";
import { TabEditorSvg } from "./components/TabEditorSvg";
import { TransportBar } from "./components/TransportBar";
import { UploadDropzone } from "./components/UploadDropzone";
import {
  BassTabProject,
  CursorPos,
  JobStatusResponse,
  SLOTS_PER_BEAT,
  STEP_TICK,
  TabNote,
} from "./types/tab";
import { useHistoryState } from "./utils/history";
import {
  formatAsciiTab,
  getBeatsPerMeasure,
  moveNoteToAdjacentString,
  rebuildBeatMapForBpm,
  shiftNoteOctave,
  shiftProjectOffset,
  tickToTimeSec,
} from "./utils/music";
import { SyncAudioEngine } from "./utils/synth";

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function App() {
  const {
    state: project,
    canUndo,
    canRedo,
    reset: resetProject,
    commit: commitProject,
    undo,
    redo,
  } = useHistoryState<BassTabProject>(null);

  const [demucsAvailable, setDemucsAvailable] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stepLabel, setStepLabel] = useState("待機中");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [cursor, setCursor] = useState<CursorPos>({ measureIndex: 0, slot: 0, string: 0 });
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [origVol, setOrigVol] = useState(0.65);
  const [bassVol, setBassVol] = useState(0.85);
  const [synthVol, setSynthVol] = useState(0.45);
  const [loopStartSec, setLoopStartSec] = useState<number | null>(null);
  const [loopEndSec, setLoopEndSec] = useState<number | null>(null);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);

  const engineRef = useRef<SyncAudioEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new SyncAudioEngine();
  }

  // 2桁フレット入力用のバッファ
  const digitBufRef = useRef<{ digits: string; ts: number }>({ digits: "", ts: 0 });

  useEffect(() => {
    fetch("/api/health")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.demucs_available === "boolean") {
          setDemucsAvailable(data.demucs_available);
        }
      })
      .catch(() => {
        // backend offline
      });
  }, []);

  // プロジェクト更新を再生エンジンへ反映
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !project) return;
    engine.setProject(project);
    setDurationSec(engine.getDurationSec() || project.meta.durationSec);
  }, [project]);

  // 再生ループ（requestAnimationFrame）
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const step = () => {
      const engine = engineRef.current;
      if (!engine) return;
      const { currentTimeSec: t, ended } = engine.tick();
      setCurrentTimeSec(t);
      if (ended) {
        setIsPlaying(false);
        return;
      }
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  const pollJob = useCallback(async (jobId: string) => {
    setIsAnalyzing(true);
    setErrorMessage(null);
    setProgress(5);
    setStepLabel("ジョブを開始中");

    const poll = async () => {
      try {
        const res = await fetch(`/api/jobs/${jobId}`);
        if (!res.ok) throw new Error("ジョブ状態の取得に失敗しました。");
        const data = (await res.json()) as JobStatusResponse;
        setProgress(data.progress);
        setStepLabel(data.step);

        if (data.status === "done" && data.project) {
          resetProject(data.project);
          setCursor({ measureIndex: 0, slot: 0, string: 0 });
          setLoopStartSec(null);
          setLoopEndSec(null);
          setCurrentTimeSec(0);
          setIsPlaying(false);

          const engine = engineRef.current!;
          engine.setProject(data.project);
          const peaks = await engine.loadAudio(data.originalAudioUrl, data.bassAudioUrl);
          setWaveformPeaks(peaks);
          setDurationSec(engine.getDurationSec() || data.project.meta.durationSec);
          setIsAnalyzing(false);
          return;
        }
        if (data.status === "error") {
          setErrorMessage(data.error || "解析中にエラーが発生しました。");
          setIsAnalyzing(false);
          return;
        }
        setTimeout(poll, 700);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "通信エラーが発生しました。");
        setIsAnalyzing(false);
      }
    };

    void poll();
  }, [resetProject]);

  const handleAnalyzeFile = async (
    file: File,
    opts: { tuningId: string; skipSeparation: boolean; quantizeSubdiv: number }
  ) => {
    setErrorMessage(null);
    setIsAnalyzing(true);
    setProgress(2);
    setStepLabel("音源をアップロード中");

    try {
      const form = new FormData();
      form.append("file", file);
      form.append("tuning", opts.tuningId);
      form.append("skip_separation", String(opts.skipSeparation));
      form.append("quantize_subdiv", String(opts.quantizeSubdiv));
      const res = await fetch("/api/analyze", { method: "POST", body: form });
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(errBody?.detail || "アップロードに失敗しました。");
      }
      const { jobId } = (await res.json()) as { jobId: string };
      void pollJob(jobId);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "アップロードに失敗しました。");
      setIsAnalyzing(false);
    }
  };

  const handleRunDemo = async () => {
    setErrorMessage(null);
    setIsAnalyzing(true);
    setProgress(2);
    setStepLabel("デモ音源を準備中");
    try {
      const res = await fetch("/api/demo", { method: "POST" });
      if (!res.ok) throw new Error("デモ解析の開始に失敗しました。");
      const { jobId } = (await res.json()) as { jobId: string };
      void pollJob(jobId);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "デモの起動に失敗しました。");
      setIsAnalyzing(false);
    }
  };

  const selectedNote = useMemo<TabNote | null>(() => {
    if (!project) return null;
    const measure = project.measures[cursor.measureIndex];
    if (!measure) return null;
    return (
      measure.notes.find(
        (n) =>
          n.string === cursor.string &&
          Math.round(n.startTick / STEP_TICK) === cursor.slot
      ) || null
    );
  }, [project, cursor]);

  const upsertFretAtCursor = useCallback(
    (fret: number) => {
      if (!project) return;
      const clampedFret = Math.max(0, Math.min(project.meta.frets, fret));
      const midi = project.meta.tuning[cursor.string] + clampedFret;
      engineRef.current?.previewNote(midi, false);

      commitProject((prev) => {
        const measures = prev.measures.map((m, idx) => {
          if (idx !== cursor.measureIndex) return m;
          const targetTick = cursor.slot * STEP_TICK;
          const existing = m.notes.find(
            (n) => n.string === cursor.string && Math.round(n.startTick / STEP_TICK) === cursor.slot
          );
          let nextNotes: TabNote[];
          if (existing) {
            nextNotes = m.notes.map((n) =>
              n.id === existing.id
                ? { ...n, fret: clampedFret, midi, ghost: false, confidence: 1.0 }
                : n
            );
          } else {
            // 同一スロットに別弦のノートがあれば単音ベースとして置き換え
            const filtered = m.notes.filter((n) => Math.round(n.startTick / STEP_TICK) !== cursor.slot);
            nextNotes = [
              ...filtered,
              {
                id: Math.random().toString(36).slice(2, 11),
                startTick: targetTick,
                durationTick: 240,
                string: cursor.string,
                fret: clampedFret,
                midi,
                ghost: false,
                confidence: 1.0,
              },
            ];
          }
          nextNotes.sort((a, b) => a.startTick - b.startTick);
          return { ...m, notes: nextNotes };
        });
        return { ...prev, measures };
      });
    },
    [project, cursor, commitProject]
  );

  const updateSelectedNote = useCallback(
    (fn: (note: TabNote, prev: BassTabProject) => TabNote | null) => {
      if (!project || !selectedNote) return;
      let movedString: number | null = null;
      commitProject((prev) => {
        const updated = fn(selectedNote, prev);
        if (!updated) return prev;
        movedString = updated.string;
        engineRef.current?.previewNote(updated.midi, Boolean(updated.ghost));
        const measures = prev.measures.map((m, idx) =>
          idx !== cursor.measureIndex
            ? m
            : {
                ...m,
                notes: m.notes.map((n) => (n.id === selectedNote.id ? updated : n)),
              }
        );
        return { ...prev, measures };
      });
      if (movedString !== null && movedString !== cursor.string) {
        setCursor((c) => ({ ...c, string: movedString! }));
      }
    },
    [project, selectedNote, cursor.measureIndex, cursor.string, commitProject]
  );

  const deleteSelectedNote = useCallback(() => {
    if (!project || !selectedNote) return;
    commitProject((prev) => ({
      ...prev,
      measures: prev.measures.map((m, idx) =>
        idx !== cursor.measureIndex
          ? m
          : { ...m, notes: m.notes.filter((n) => n.id !== selectedNote.id) }
      ),
    }));
  }, [project, selectedNote, cursor.measureIndex, commitProject]);

  const handleTogglePlay = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.getIsPlaying()) {
      const pausedAt = engine.pause();
      setCurrentTimeSec(pausedAt);
      setIsPlaying(false);
    } else {
      engine.play();
      setIsPlaying(true);
    }
  }, []);

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
    setIsPlaying(false);
    setCurrentTimeSec(0);
  }, []);

  // グローバルキーボード操作
  useEffect(() => {
    if (!project) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }

      const slotsPerMeasure = getBeatsPerMeasure(project) * SLOTS_PER_BEAT;
      const nStrings = project.meta.tuning.length;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }

      if (e.code === "Space") {
        e.preventDefault();
        handleTogglePlay();
        return;
      }

      if (e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        const dir: 1 | -1 = e.key === "ArrowUp" ? 1 : -1;
        updateSelectedNote((note, prev) =>
          moveNoteToAdjacentString(note, dir, prev.meta.tuning, prev.meta.frets)
        );
        return;
      }

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setCursor((c) => {
          if (c.slot > 0) return { ...c, slot: c.slot - 1 };
          if (c.measureIndex > 0) {
            return { ...c, measureIndex: c.measureIndex - 1, slot: slotsPerMeasure - 1 };
          }
          return c;
        });
        return;
      }

      if (e.key === "ArrowRight") {
        e.preventDefault();
        setCursor((c) => {
          if (c.slot < slotsPerMeasure - 1) return { ...c, slot: c.slot + 1 };
          if (c.measureIndex < project.measures.length - 1) {
            return { ...c, measureIndex: c.measureIndex + 1, slot: 0 };
          }
          return c;
        });
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        setCursor((c) => ({ ...c, string: Math.min(nStrings - 1, c.string + 1) }));
        return;
      }

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setCursor((c) => ({ ...c, string: Math.max(0, c.string - 1) }));
        return;
      }

      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        const now = Date.now();
        const prevBuf = digitBufRef.current;
        let combined = e.key;
        if (now - prevBuf.ts < 420 && prevBuf.digits.length === 1) {
          const candidate = Number(prevBuf.digits + e.key);
          if (candidate <= project.meta.frets) {
            combined = prevBuf.digits + e.key;
          }
        }
        digitBufRef.current = { digits: combined, ts: now };
        upsertFretAtCursor(Number(combined));
        return;
      }

      if (e.key === "[" || e.key === "]") {
        e.preventDefault();
        const delta: 1 | -1 = e.key === "]" ? 1 : -1;
        updateSelectedNote((note, prev) =>
          shiftNoteOctave(note, delta, prev.meta.tuning, prev.meta.frets)
        );
        return;
      }

      if (e.key.toLowerCase() === "x") {
        e.preventDefault();
        updateSelectedNote((note) => ({ ...note, ghost: !note.ghost }));
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        deleteSelectedNote();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [project, undo, redo, handleTogglePlay, updateSelectedNote, upsertFretAtCursor, deleteSelectedNote]);

  const handleExport = async (format: "gp5" | "midi" | "ascii" | "json") => {
    if (!project) return;
    const safeName = (project.meta.title || "basstab").replace(/[^a-zA-Z0-9_-]/g, "_");
    if (format === "json") {
      downloadBlob(
        new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }),
        `${safeName}.json`
      );
      return;
    }
    if (format === "ascii") {
      const txt = formatAsciiTab(project);
      downloadBlob(new Blob([txt], { type: "text/plain;charset=utf-8" }), `${safeName}.txt`);
      return;
    }
    const endpoint = format === "gp5" ? "/api/export/gp5" : "/api/export/midi";
    const ext = format === "gp5" ? "gp5" : "mid";
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(project),
    });
    if (res.ok) {
      const blob = await res.blob();
      downloadBlob(blob, `${safeName}.${ext}`);
    }
  };

  return (
    <div className="app-shell">
      <HeaderBar
        project={project}
        onTitleChange={(title) =>
          commitProject((prev) => ({ ...prev, meta: { ...prev.meta, title } }))
        }
        onBpmChange={(bpm) => commitProject((prev) => rebuildBeatMapForBpm(prev, bpm))}
        onTuningChange={(tuning) =>
          commitProject((prev) => ({
            ...prev,
            meta: { ...prev.meta, tuning },
            measures: prev.measures.map((m) => ({
              ...m,
              notes: m.notes.map((n) => {
                const s = Math.min(tuning.length - 1, n.string);
                const f = Math.max(0, Math.min(prev.meta.frets, n.midi - tuning[s]));
                return { ...n, string: s, fret: f, midi: tuning[s] + f };
              }),
            })),
          }))
        }
        onNewUpload={() => {
          handleStop();
          resetProject(null);
          setWaveformPeaks([]);
          setErrorMessage(null);
        }}
        onImportJson={(loaded) => {
          handleStop();
          resetProject(loaded);
          setWaveformPeaks([]);
          setCursor({ measureIndex: 0, slot: 0, string: 0 });
        }}
        onExport={(fmt) => void handleExport(fmt)}
      />

      <main className="main-container">
        {!project ? (
          <UploadDropzone
            demucsAvailable={demucsAvailable}
            isAnalyzing={isAnalyzing}
            progress={progress}
            stepLabel={stepLabel}
            errorMessage={errorMessage}
            onAnalyzeFile={(file, opts) => void handleAnalyzeFile(file, opts)}
            onRunDemo={() => void handleRunDemo()}
          />
        ) : (
          <>
            <TransportBar
              isPlaying={isPlaying}
              currentTimeSec={currentTimeSec}
              durationSec={durationSec}
              playbackRate={playbackRate}
              origVol={origVol}
              bassVol={bassVol}
              synthVol={synthVol}
              loopStartSec={loopStartSec}
              loopEndSec={loopEndSec}
              waveformPeaks={waveformPeaks}
              onTogglePlay={handleTogglePlay}
              onStop={handleStop}
              onSeek={(sec) => {
                engineRef.current?.seek(sec);
                setCurrentTimeSec(sec);
              }}
              onPlaybackRateChange={(rate) => {
                setPlaybackRate(rate);
                engineRef.current?.setPlaybackRate(rate);
              }}
              onVolumesChange={(o, b, s) => {
                setOrigVol(o);
                setBassVol(b);
                setSynthVol(s);
                engineRef.current?.setVolumes(o, b, s);
              }}
              onSetLoopA={() => {
                setLoopStartSec(currentTimeSec);
                engineRef.current?.setLoop(currentTimeSec, loopEndSec);
              }}
              onSetLoopB={() => {
                setLoopEndSec(currentTimeSec);
                engineRef.current?.setLoop(loopStartSec, currentTimeSec);
              }}
              onClearLoop={() => {
                setLoopStartSec(null);
                setLoopEndSec(null);
                engineRef.current?.setLoop(null, null);
              }}
            />

            <RhythmToolbar
              selectedNote={selectedNote}
              canUndo={canUndo}
              canRedo={canRedo}
              onUndo={undo}
              onRedo={redo}
              onSetDuration={(durationTick) =>
                updateSelectedNote((note) => ({ ...note, durationTick }))
              }
              onMoveString={(dir) =>
                updateSelectedNote((note, prev) =>
                  moveNoteToAdjacentString(note, dir, prev.meta.tuning, prev.meta.frets)
                )
              }
              onShiftOctave={(delta) =>
                updateSelectedNote((note, prev) =>
                  shiftNoteOctave(note, delta, prev.meta.tuning, prev.meta.frets)
                )
              }
              onToggleGhost={() =>
                updateSelectedNote((note) => ({ ...note, ghost: !note.ghost }))
              }
              onDeleteNote={deleteSelectedNote}
              onShiftOffset={(deltaTicks) =>
                commitProject((prev) => shiftProjectOffset(prev, deltaTicks))
              }
            />

            <TabEditorSvg
              project={project}
              cursor={cursor}
              currentTimeSec={currentTimeSec}
              isPlaying={isPlaying}
              onSelectCell={(pos, note) => {
                setCursor(pos);
                if (note) {
                  engineRef.current?.previewNote(note.midi, Boolean(note.ghost));
                }
                const t = tickToTimeSec(
                  pos.measureIndex,
                  pos.slot * STEP_TICK,
                  project.beatMap,
                  project.meta.bpm,
                  getBeatsPerMeasure(project)
                );
                if (!isPlaying) {
                  engineRef.current?.seek(t);
                  setCurrentTimeSec(t);
                }
              }}
            />
          </>
        )}
      </main>
    </div>
  );
}
