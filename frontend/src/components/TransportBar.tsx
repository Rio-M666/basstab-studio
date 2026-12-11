import React, { useEffect, useRef } from "react";
import { formatTimeSec } from "../utils/music";
import { IconLoop, IconPause, IconPlay, IconStop } from "./Icons";

interface TransportBarProps {
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  playbackRate: number;
  origVol: number;
  bassVol: number;
  synthVol: number;
  loopStartSec: number | null;
  loopEndSec: number | null;
  waveformPeaks: number[];
  onTogglePlay: () => void;
  onStop: () => void;
  onSeek: (sec: number) => void;
  onPlaybackRateChange: (rate: number) => void;
  onVolumesChange: (orig: number, bass: number, synth: number) => void;
  onSetLoopA: () => void;
  onSetLoopB: () => void;
  onClearLoop: () => void;
}

export const TransportBar: React.FC<TransportBarProps> = ({
  isPlaying,
  currentTimeSec,
  durationSec,
  playbackRate,
  origVol,
  bassVol,
  synthVol,
  loopStartSec,
  loopEndSec,
  waveformPeaks,
  onTogglePlay,
  onStop,
  onSeek,
  onPlaybackRateChange,
  onVolumesChange,
  onSetLoopA,
  onSetLoopB,
  onClearLoop,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 600;
    const height = canvas.clientHeight || 54;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    // ループ範囲ハイライト
    if (loopStartSec !== null && loopEndSec !== null && durationSec > 0 && loopEndSec > loopStartSec) {
      const xA = (loopStartSec / durationSec) * width;
      const xB = (loopEndSec / durationSec) * width;
      ctx.fillStyle = "rgba(196, 85, 37, 0.14)";
      ctx.fillRect(xA, 0, xB - xA, height);
    }

    // 波形バー
    const bars = waveformPeaks.length > 0 ? waveformPeaks : Array.from({ length: 120 }, () => 0.15);
    const barW = width / bars.length;
    const midY = height / 2;
    const playRatio = durationSec > 0 ? currentTimeSec / durationSec : 0;

    bars.forEach((p, idx) => {
      const ratio = idx / bars.length;
      const barH = Math.max(3, p * (height - 12));
      ctx.fillStyle = ratio <= playRatio ? "#C45525" : "rgba(38, 30, 24, 0.24)";
      ctx.fillRect(idx * barW + 1, midY - barH / 2, Math.max(1.5, barW - 2), barH);
    });

    // 再生ヘッド
    if (durationSec > 0) {
      const headX = Math.max(0, Math.min(width, playRatio * width));
      ctx.strokeStyle = "#C45525";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(headX, 0);
      ctx.lineTo(headX, height);
      ctx.stroke();
    }

    ctx.restore();
  }, [waveformPeaks, currentTimeSec, durationSec, loopStartSec, loopEndSec]);

  const handleWaveformClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || durationSec <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * durationSec);
  };

  const hasLoop = loopStartSec !== null && loopEndSec !== null;

  return (
    <section className="panel transport-bar" aria-label="同期再生コントロール">
      <div className="transport-row">
        <div className="transport-controls">
          <button type="button" className="btn-primary" onClick={onTogglePlay}>
            {isPlaying ? <IconPause size={15} /> : <IconPlay size={15} />}
            {isPlaying ? "一時停止" : "再生"}
          </button>
          <button type="button" onClick={onStop} aria-label="先頭へ停止">
            <IconStop size={14} />
          </button>

          <span className="time-readout tabular-nums">
            {formatTimeSec(currentTimeSec)} / {formatTimeSec(durationSec)}
          </span>

          <div style={{ display: "inline-flex", gap: 4 }}>
            {[0.5, 0.75, 1.0].map((r) => (
              <button
                key={r}
                type="button"
                className={`tabular-nums ${playbackRate === r ? "btn-active" : ""}`}
                style={{ padding: "4px 8px", fontSize: 12 }}
                onClick={() => onPlaybackRateChange(r)}
              >
                {r}x
              </button>
            ))}
          </div>

          <div style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
            <button
              type="button"
              style={{ padding: "4px 8px", fontSize: 12 }}
              className={loopStartSec !== null ? "btn-active" : ""}
              onClick={onSetLoopA}
            >
              <IconLoop size={13} />A点
            </button>
            <button
              type="button"
              style={{ padding: "4px 8px", fontSize: 12 }}
              className={loopEndSec !== null ? "btn-active" : ""}
              onClick={onSetLoopB}
            >
              B点
            </button>
            {hasLoop && (
              <button
                type="button"
                style={{ padding: "4px 8px", fontSize: 12 }}
                onClick={onClearLoop}
              >
                解除
              </button>
            )}
          </div>
        </div>

        <div className="mixer-group">
          <label className="mixer-slider">
            <span>原曲</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={origVol}
              onChange={(e) => onVolumesChange(Number(e.target.value), bassVol, synthVol)}
            />
          </label>
          <label className="mixer-slider">
            <span>ベース単体</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={bassVol}
              onChange={(e) => onVolumesChange(origVol, Number(e.target.value), synthVol)}
            />
          </label>
          <label className="mixer-slider">
            <span>TAB音</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={synthVol}
              onChange={(e) => onVolumesChange(origVol, bassVol, Number(e.target.value))}
            />
          </label>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        className="waveform-canvas"
        onClick={handleWaveformClick}
        title="クリックして再生位置を移動"
      />
    </section>
  );
};
