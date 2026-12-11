import React, { useRef, useState } from "react";
import { TUNING_PRESETS } from "../utils/music";
import { IconMusic, IconUpload } from "./Icons";

interface UploadDropzoneProps {
  demucsAvailable: boolean;
  isAnalyzing: boolean;
  progress: number;
  stepLabel: string;
  errorMessage: string | null;
  onAnalyzeFile: (
    file: File,
    opts: { tuningId: string; skipSeparation: boolean; quantizeSubdiv: number }
  ) => void;
  onRunDemo: () => void;
}

export const UploadDropzone: React.FC<UploadDropzoneProps> = ({
  demucsAvailable,
  isAnalyzing,
  progress,
  stepLabel,
  errorMessage,
  onAnalyzeFile,
  onRunDemo,
}) => {
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [tuningId, setTuningId] = useState("standard_4");
  const [skipSeparation, setSkipSeparation] = useState(false);
  const [quantizeSubdiv, setQuantizeSubdiv] = useState(4);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const f = e.dataTransfer.files?.[0];
    if (f) setSelectedFile(f);
  };

  return (
    <section className="upload-stage" aria-label="音源アップロード">
      <div>
        <div className="upload-eyebrow">Audio to Bass Tablature</div>
        <h1 className="upload-heading">音源からベースTAB譜を自動採譜・編集</h1>
        <p className="upload-lead">
          .mp3 / .wav を読み込むとベース音を抽出して小節型TAB譜を生成します。
          原曲や分離ベースと同期再生しながら、フレット・弦・リズムをブラウザ上でそのまま手直しできます。
        </p>
      </div>

      {!isAnalyzing ? (
        <>
          <div
            className={`dropzone ${dragActive ? "dropzone-active" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp3,.wav,.flac,.m4a,.ogg,audio/*"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setSelectedFile(f);
              }}
            />
            <IconUpload size={24} />
            <p className="dropzone-title">
              {selectedFile
                ? selectedFile.name
                : "ここに .mp3 / .wav をドロップ、またはクリックして選択"}
            </p>
            <p className="dropzone-sub">
              {selectedFile
                ? `${(selectedFile.size / (1024 * 1024)).toFixed(2)} MB`
                : "最大 40MB まで対応（解析後の一時音源は自動削除されます）"}
            </p>
          </div>

          <div className="upload-options">
            <label className="option-item">
              <span>チューニング</span>
              <select
                className="meta-input"
                value={tuningId}
                onChange={(e) => setTuningId(e.target.value)}
              >
                {TUNING_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="option-item">
              <span>クオンタイズ粒度</span>
              <select
                className="meta-input"
                value={quantizeSubdiv}
                onChange={(e) => setQuantizeSubdiv(Number(e.target.value))}
              >
                <option value={4}>16分音符（標準）</option>
                <option value={2}>8分音符（シンプル）</option>
              </select>
            </label>

            <label className="option-checkbox">
              <input
                type="checkbox"
                checked={skipSeparation}
                onChange={(e) => setSkipSeparation(e.target.checked)}
              />
              <span>
                ベース単体音源（分離スキップ）
              </span>
            </label>
          </div>

          {errorMessage && <div className="notice-error">{errorMessage}</div>}

          <div className="upload-footer">
            <button type="button" onClick={onRunDemo}>
              <IconMusic size={15} />
              デモ音源を自動採譜して試す
            </button>

            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 12, color: "var(--ink-sub)" }}>
                音源分離: {demucsAvailable ? "Demucs 有効" : "ローパス抽出"}
              </span>
              <button
                type="button"
                className="btn-primary"
                disabled={!selectedFile}
                onClick={() => {
                  if (selectedFile) {
                    onAnalyzeFile(selectedFile, {
                      tuningId,
                      skipSeparation,
                      quantizeSubdiv,
                    });
                  }
                }}
              >
                採譜を開始
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="progress-box" role="status" aria-live="polite">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>{stepLabel}</strong>
            <span className="tabular-nums">{progress}%</span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <span style={{ fontSize: 12, color: "var(--ink-sub)" }}>
            Demucs によるベース分離には曲長に応じて数十秒〜数分かかる場合があります。
          </span>
        </div>
      )}
    </section>
  );
};
