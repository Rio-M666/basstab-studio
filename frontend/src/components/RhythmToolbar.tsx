import React from "react";
import { TabNote } from "../types/tab";
import { midiToNoteName } from "../utils/music";
import { IconArrowDown, IconArrowUp, IconRedo, IconTrash, IconUndo } from "./Icons";

interface RhythmToolbarProps {
  selectedNote: TabNote | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSetDuration: (durationTick: number) => void;
  onMoveString: (direction: 1 | -1) => void;
  onShiftOctave: (delta: 1 | -1) => void;
  onToggleGhost: () => void;
  onDeleteNote: () => void;
  onShiftOffset: (deltaTicks: number) => void;
}

const DURATION_OPTIONS = [
  { label: "4分", ticks: 480 },
  { label: "8分", ticks: 240 },
  { label: "16分", ticks: 120 },
  { label: "付点8分", ticks: 360 },
];

export const RhythmToolbar: React.FC<RhythmToolbarProps> = ({
  selectedNote,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSetDuration,
  onMoveString,
  onShiftOctave,
  onToggleGhost,
  onDeleteNote,
  onShiftOffset,
}) => {
  return (
    <section className="panel edit-toolbar" aria-label="TAB編集ツールバー">
      <div className="toolbar-group">
        <button type="button" onClick={onUndo} disabled={!canUndo} title="元に戻す (Cmd/Ctrl+Z)">
          <IconUndo size={14} />
        </button>
        <button type="button" onClick={onRedo} disabled={!canRedo} title="やり直す (Shift+Cmd/Ctrl+Z)">
          <IconRedo size={14} />
        </button>

        <span className="toolbar-divider" />

        <span className="toolbar-label">音価</span>
        {DURATION_OPTIONS.map((opt) => (
          <button
            key={opt.ticks}
            type="button"
            disabled={!selectedNote}
            className={selectedNote?.durationTick === opt.ticks ? "btn-active" : ""}
            style={{ padding: "4px 8px", fontSize: 12 }}
            onClick={() => onSetDuration(opt.ticks)}
          >
            {opt.label}
          </button>
        ))}

        <span className="toolbar-divider" />

        <span className="toolbar-label">弦移動</span>
        <button
          type="button"
          disabled={!selectedNote}
          style={{ padding: "4px 8px", fontSize: 12 }}
          onClick={() => onMoveString(1)}
          title="同音程のまま高音弦へ (Shift+↑)"
        >
          <IconArrowUp size={13} />
        </button>
        <button
          type="button"
          disabled={!selectedNote}
          style={{ padding: "4px 8px", fontSize: 12 }}
          onClick={() => onMoveString(-1)}
          title="同音程のまま低音弦へ (Shift+↓)"
        >
          <IconArrowDown size={13} />
        </button>

        <span className="toolbar-divider" />

        <span className="toolbar-label">Oct</span>
        <button
          type="button"
          disabled={!selectedNote}
          style={{ padding: "4px 8px", fontSize: 12 }}
          onClick={() => onShiftOctave(-1)}
          title="1オクターブ下げる ([)"
        >
          -1
        </button>
        <button
          type="button"
          disabled={!selectedNote}
          style={{ padding: "4px 8px", fontSize: 12 }}
          onClick={() => onShiftOctave(1)}
          title="1オクターブ上げる (])"
        >
          +1
        </button>

        <button
          type="button"
          disabled={!selectedNote}
          className={selectedNote?.ghost ? "btn-active" : ""}
          style={{ padding: "4px 8px", fontSize: 12 }}
          onClick={onToggleGhost}
          title="ゴーストノート切替 (x)"
        >
          x ゴースト
        </button>

        <button
          type="button"
          disabled={!selectedNote}
          className="btn-danger"
          style={{ padding: "4px 8px", fontSize: 12 }}
          onClick={onDeleteNote}
          title="ノート削除 (Delete)"
        >
          <IconTrash size={13} />
        </button>
      </div>

      <div className="toolbar-group">
        {selectedNote && (
          <span className="tabular-nums" style={{ fontSize: 12, color: "var(--ink-sub)", marginRight: 6 }}>
            選択中: {midiToNoteName(selectedNote.midi)} (F{selectedNote.fret})
          </span>
        )}
        <span className="toolbar-label">小節ズレ補正</span>
        <button
          type="button"
          style={{ padding: "4px 8px", fontSize: 12 }}
          onClick={() => onShiftOffset(-240)}
          title="全ノートを半拍前へずらす"
        >
          -半拍
        </button>
        <button
          type="button"
          style={{ padding: "4px 8px", fontSize: 12 }}
          onClick={() => onShiftOffset(240)}
          title="全ノートを半拍後ろへずらす"
        >
          +半拍
        </button>
      </div>
    </section>
  );
};
