import React, { useRef, useState } from "react";
import { BassTabProject } from "../types/tab";
import { TUNING_PRESETS } from "../utils/music";
import { IconDownload, IconMusic, IconUpload } from "./Icons";

interface HeaderBarProps {
  project: BassTabProject | null;
  onTitleChange: (title: string) => void;
  onBpmChange: (bpm: number) => void;
  onTuningChange: (tuning: number[]) => void;
  onNewUpload: () => void;
  onImportJson: (project: BassTabProject) => void;
  onExport: (format: "gp5" | "midi" | "ascii" | "json") => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  project,
  onTitleChange,
  onBpmChange,
  onTuningChange,
  onNewUpload,
  onImportJson,
  onExport,
}) => {
  const [exportOpen, setExportOpen] = useState(false);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const currentPresetId =
    project &&
    TUNING_PRESETS.find((p) => p.tuning.join(",") === project.meta.tuning.join(","))?.id;

  const handleJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as BassTabProject;
      if (parsed && parsed.meta && Array.isArray(parsed.measures)) {
        onImportJson(parsed);
      }
    } catch {
      // ignore invalid json
    } finally {
      e.target.value = "";
    }
  };

  return (
    <header className="header-bar">
      <div className="brand-group">
        <span className="brand-mark">
          <IconMusic size={16} />
        </span>
        <span className="brand-title">BassTab Studio</span>
      </div>

      {project && (
        <div className="meta-inline">
          <input
            type="text"
            className="meta-input meta-input-title"
            value={project.meta.title}
            onChange={(e) => onTitleChange(e.target.value)}
            aria-label="曲タイトル"
          />

          <label className="meta-field">
            <span>BPM</span>
            <input
              type="number"
              className="meta-input meta-input-bpm tabular-nums"
              min={40}
              max={260}
              step={1}
              value={Math.round(project.meta.bpm)}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (!Number.isNaN(val) && val >= 40 && val <= 260) {
                  onBpmChange(val);
                }
              }}
            />
          </label>

          <span className="meta-field tabular-nums">
            {project.meta.timeSignature[0]}/{project.meta.timeSignature[1]}
          </span>

          <select
            className="meta-input"
            aria-label="チューニング"
            value={currentPresetId || "custom"}
            onChange={(e) => {
              const preset = TUNING_PRESETS.find((p) => p.id === e.target.value);
              if (preset) onTuningChange(preset.tuning);
            }}
          >
            {TUNING_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            {!currentPresetId && <option value="custom">カスタム</option>}
          </select>
        </div>
      )}

      <div className="header-actions">
        <input
          ref={jsonInputRef}
          type="file"
          accept="application/json,.json"
          style={{ display: "none" }}
          onChange={handleJsonFile}
        />
        <button type="button" onClick={() => jsonInputRef.current?.click()}>
          JSON読込
        </button>

        {project && (
          <>
            <button type="button" onClick={onNewUpload}>
              <IconUpload size={15} />
              別の音源
            </button>

            <div className="export-menu-wrap">
              <button
                type="button"
                className="btn-primary"
                onClick={() => setExportOpen((v) => !v)}
              >
                <IconDownload size={15} />
                エクスポート
              </button>
              {exportOpen && (
                <div className="export-dropdown" role="menu">
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false);
                      onExport("gp5");
                    }}
                  >
                    Guitar Pro (.gp5)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false);
                      onExport("midi");
                    }}
                  >
                    MIDI (.mid)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false);
                      onExport("ascii");
                    }}
                  >
                    ASCII TAB (.txt)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExportOpen(false);
                      onExport("json");
                    }}
                  >
                    プロジェクト保存 (.json)
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </header>
  );
};
