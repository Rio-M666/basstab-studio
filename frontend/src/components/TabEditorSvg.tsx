import React from "react";
import { BassTabProject, CursorPos, SLOTS_PER_BEAT, STEP_TICK, TabNote } from "../types/tab";
import { getBeatsPerMeasure, midiToStringLabel, timeSecToMusicalPos } from "../utils/music";

interface TabEditorSvgProps {
  project: BassTabProject;
  cursor: CursorPos;
  currentTimeSec: number;
  isPlaying: boolean;
  onSelectCell: (pos: CursorPos, note?: TabNote) => void;
}

const STRING_GAP = 24;
const ROW_PADDING_TOP = 30;
const ROW_PADDING_BOTTOM = 34;
const LABEL_COL_W = 36;
const MEASURE_W = 286;
const MEASURES_PER_ROW = 4;

export const TabEditorSvg: React.FC<TabEditorSvgProps> = ({
  project,
  cursor,
  currentTimeSec,
  isPlaying,
  onSelectCell,
}) => {
  const tuning = project.meta.tuning;
  const nStrings = tuning.length;
  const beatsPerMeasure = getBeatsPerMeasure(project);
  const slotsPerMeasure = beatsPerMeasure * SLOTS_PER_BEAT;
  const slotW = MEASURE_W / slotsPerMeasure;

  const staffHeight = (nStrings - 1) * STRING_GAP;
  const rowHeight = ROW_PADDING_TOP + staffHeight + ROW_PADDING_BOTTOM;

  const playPos = timeSecToMusicalPos(
    currentTimeSec,
    project.beatMap,
    project.meta.bpm,
    beatsPerMeasure
  );

  // 高音弦を上に描画: rowIndex 0 = 最高音弦 (string = nStrings - 1)
  const stringY = (stringIdx: number) =>
    ROW_PADDING_TOP + (nStrings - 1 - stringIdx) * STRING_GAP;

  const rows: number[][] = [];
  for (let i = 0; i < project.measures.length; i += MEASURES_PER_ROW) {
    const indices: number[] = [];
    for (let j = i; j < Math.min(project.measures.length, i + MEASURES_PER_ROW); j++) {
      indices.push(j);
    }
    rows.push(indices);
  }

  const totalWidth = LABEL_COL_W + MEASURES_PER_ROW * MEASURE_W + 16;

  return (
    <section className="panel sheet-panel" aria-label="小節型ベースTABエディタ">
      <div className="sheet-header-row">
        <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <strong>TAB譜エディタ</strong>
          <span className="tabular-nums" style={{ fontSize: 12, color: "var(--ink-sub)" }}>
            全 {project.measures.length} 小節 / 分離方式: {project.meta.separationMethod || "skipped"}
          </span>
        </div>
        <div className="sheet-legend">
          <span>
            <span className="legend-swatch" style={{ backgroundColor: "var(--accent)" }} />
            選択セル / 再生カーソル
          </span>
          <span>
            <span className="legend-swatch" style={{ backgroundColor: "var(--warn-bg)", border: "1px solid var(--warn-ink)" }} />
            AI低信頼度ノート（確認推奨）
          </span>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {rows.map((measureIndices, rIdx) => {
          const rowWidth = LABEL_COL_W + measureIndices.length * MEASURE_W + 12;
          return (
            <svg
              key={rIdx}
              viewBox={`0 0 ${totalWidth} ${rowHeight}`}
              width="100%"
              style={{ maxWidth: totalWidth, display: "block", userSelect: "none" }}
              role="grid"
              aria-label={`TAB段 ${rIdx + 1}`}
            >
              {/* 弦の横線 */}
              {tuning.map((openMidi, sIdx) => {
                const y = stringY(sIdx);
                return (
                  <g key={sIdx}>
                    <text
                      x={14}
                      y={y + 4}
                      fontSize="11"
                      fontFamily="var(--font-mono)"
                      fontWeight="600"
                      fill="#6E6156"
                      textAnchor="middle"
                    >
                      {midiToStringLabel(openMidi)}
                    </text>
                    <line
                      x1={LABEL_COL_W}
                      y1={y}
                      x2={rowWidth - 12}
                      y2={y}
                      stroke="rgba(38, 30, 24, 0.28)"
                      strokeWidth="1"
                    />
                  </g>
                );
              })}

              {/* 左端小節線 */}
              <line
                x1={LABEL_COL_W}
                y1={ROW_PADDING_TOP}
                x2={LABEL_COL_W}
                y2={ROW_PADDING_TOP + staffHeight}
                stroke="#261E18"
                strokeWidth="1.6"
              />

              {/* 各小節 */}
              {measureIndices.map((mIdx, localCol) => {
                const measure = project.measures[mIdx];
                const mX = LABEL_COL_W + localCol * MEASURE_W;

                // ノートを (slot, string) マップへ
                const noteByCell = new Map<string, TabNote>();
                for (const n of measure.notes) {
                  const slot = Math.min(
                    slotsPerMeasure - 1,
                    Math.max(0, Math.round(n.startTick / STEP_TICK))
                  );
                  noteByCell.set(`${slot}:${n.string}`, n);
                }

                const showPlayhead =
                  (isPlaying || currentTimeSec > 0) && playPos.measureIndex === mIdx;
                const playheadX =
                  mX + (playPos.tickInMeasure / (beatsPerMeasure * 480)) * MEASURE_W;

                return (
                  <g key={mIdx}>
                    {/* 小節番号 */}
                    <text
                      x={mX + 4}
                      y={16}
                      fontSize="11"
                      fontFamily="var(--font-mono)"
                      fill="#6E6156"
                    >
                      {mIdx + 1}
                    </text>

                    {/* 拍の薄いガイド線 */}
                    {Array.from({ length: beatsPerMeasure }, (_, b) => {
                      if (b === 0) return null;
                      const bx = mX + b * SLOTS_PER_BEAT * slotW;
                      return (
                        <line
                          key={b}
                          x1={bx}
                          y1={ROW_PADDING_TOP}
                          x2={bx}
                          y2={ROW_PADDING_TOP + staffHeight}
                          stroke="rgba(38, 30, 24, 0.08)"
                          strokeWidth="1"
                          strokeDasharray="2 3"
                          pointerEvents="none"
                        />
                      );
                    })}

                    {/* 小節末の縦線 */}
                    <line
                      x1={mX + MEASURE_W}
                      y1={ROW_PADDING_TOP}
                      x2={mX + MEASURE_W}
                      y2={ROW_PADDING_TOP + staffHeight}
                      stroke="#261E18"
                      strokeWidth={mIdx === project.measures.length - 1 ? "2.4" : "1.2"}
                    />

                    {/* 16分グリッドのクリック可能セル */}
                    {Array.from({ length: slotsPerMeasure }, (_, slot) =>
                      tuning.map((_, sIdx) => {
                        const cx = mX + slot * slotW + slotW / 2;
                        const cy = stringY(sIdx);
                        const note = noteByCell.get(`${slot}:${sIdx}`);
                        const isSelected =
                          cursor.measureIndex === mIdx &&
                          cursor.slot === slot &&
                          cursor.string === sIdx;

                        return (
                          <g
                            key={`${slot}-${sIdx}`}
                            style={{ cursor: "pointer" }}
                            onClick={() =>
                              onSelectCell({ measureIndex: mIdx, slot, string: sIdx }, note)
                            }
                          >
                            {/* 透明ヒットエリア */}
                            <rect
                              x={mX + slot * slotW}
                              y={cy - STRING_GAP / 2}
                              width={slotW}
                              height={STRING_GAP}
                              fill={isSelected ? "rgba(196, 85, 37, 0.14)" : "transparent"}
                            />

                            {/* 選択枠 */}
                            {isSelected && (
                              <rect
                                x={cx - 9}
                                y={cy - 9}
                                width={18}
                                height={18}
                                rx={3}
                                fill="rgba(196, 85, 37, 0.12)"
                                stroke="#C45525"
                                strokeWidth="1.5"
                                pointerEvents="none"
                              />
                            )}

                            {/* ノート描画 */}
                            {note && (
                              <g pointerEvents="none">
                                <rect
                                  x={cx - 8}
                                  y={cy - 8}
                                  width={16}
                                  height={16}
                                  rx={3}
                                  fill={
                                    (note.confidence ?? 1) < 0.55
                                      ? "rgba(194, 134, 24, 0.26)"
                                      : "#FCF9F5"
                                  }
                                />
                                <text
                                  x={cx}
                                  y={cy + 4}
                                  fontSize="12"
                                  fontFamily="var(--font-mono)"
                                  fontWeight="600"
                                  fill={isSelected ? "#C45525" : "#261E18"}
                                  textAnchor="middle"
                                >
                                  {note.ghost ? "x" : note.fret}
                                </text>
                              </g>
                            )}
                          </g>
                        );
                      })
                    )}

                    {/* 音価ステム（五線の下にシンプルに表示） */}
                    {measure.notes.map((n) => {
                      const slot = Math.min(
                        slotsPerMeasure - 1,
                        Math.max(0, Math.round(n.startTick / STEP_TICK))
                      );
                      const cx = mX + slot * slotW + slotW / 2;
                      const stemTop = ROW_PADDING_TOP + staffHeight + 7;
                      const stemBottom = stemTop + 13;
                      const isSixteenth = n.durationTick <= 120;
                      const isEighth = n.durationTick > 120 && n.durationTick <= 240;

                      return (
                        <g key={`stem-${n.id}`} pointerEvents="none">
                          <line
                            x1={cx}
                            y1={stemTop}
                            x2={cx}
                            y2={stemBottom}
                            stroke="rgba(38, 30, 24, 0.58)"
                            strokeWidth="1.2"
                          />
                          {(isEighth || isSixteenth) && (
                            <line
                              x1={cx}
                              y1={stemBottom}
                              x2={cx + 6}
                              y2={stemBottom - 2}
                              stroke="rgba(38, 30, 24, 0.58)"
                              strokeWidth="1.3"
                            />
                          )}
                          {isSixteenth && (
                            <line
                              x1={cx}
                              y1={stemBottom - 4}
                              x2={cx + 6}
                              y2={stemBottom - 6}
                              stroke="rgba(38, 30, 24, 0.58)"
                              strokeWidth="1.3"
                            />
                          )}
                        </g>
                      );
                    })}

                    {/* 再生カーソル */}
                    {showPlayhead && (
                      <line
                        x1={playheadX}
                        y1={ROW_PADDING_TOP - 8}
                        x2={playheadX}
                        y2={ROW_PADDING_TOP + staffHeight + 18}
                        stroke="#C45525"
                        strokeWidth="2"
                        pointerEvents="none"
                      />
                    )}
                  </g>
                );
              })}
            </svg>
          );
        })}
      </div>

      <div className="shortcut-strip">
        <span>
          <span className="kbd">←↑↓→</span> セル移動
        </span>
        <span>
          <span className="kbd">0–9</span> フレット入力（2桁対応）
        </span>
        <span>
          <span className="kbd">Shift+↑/↓</span> 同音程の弦移動
        </span>
        <span>
          <span className="kbd">[</span> / <span className="kbd">]</span> オクターブ
        </span>
        <span>
          <span className="kbd">x</span> ゴースト
        </span>
        <span>
          <span className="kbd">Del</span> 削除
        </span>
        <span>
          <span className="kbd">Space</span> 再生/停止
        </span>
      </div>
    </section>
  );
};
