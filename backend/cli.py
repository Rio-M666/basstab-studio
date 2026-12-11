#!/usr/bin/env python3
from __future__ import annotations

import argparse
from pathlib import Path

import librosa

from app.models import TUNING_PRESETS
from app.pipeline.audio import generate_demo_bass_wav
from app.pipeline.exporter import export_ascii, export_gp5, export_midi
from app.pipeline.runner import analyze_audio


def parse_tuning(value: str) -> list[int]:
    if value in TUNING_PRESETS:
        return TUNING_PRESETS[value]
    parts = [p.strip() for p in value.split(",") if p.strip()]
    midis: list[int] = []
    for p in parts:
        if p.isdigit():
            midis.append(int(p))
        else:
            midis.append(int(round(float(librosa.note_to_midi(p)))))
    if not midis:
        raise ValueError(f"不正なチューニング指定です: {value}")
    return midis


def main() -> None:
    parser = argparse.ArgumentParser(description="BassTab Studio CLI: mp3/wav からベースTAB譜を生成")
    parser.add_argument("input", nargs="?", help="入力音声ファイル (.mp3 / .wav)")
    parser.add_argument("--demo", action="store_true", help="合成ベースデモ音源を生成して解析する")
    parser.add_argument("--output", "-o", default="out", help="出力ディレクトリ")
    parser.add_argument(
        "--tuning",
        default="standard_4",
        help="チューニング（プリセット名またはカンマ区切り音名 例: E1,A1,D2,G2）",
    )
    parser.add_argument("--frets", type=int, default=24, help="最大フレット数")
    parser.add_argument("--skip-separation", action="store_true", help="音源分離をスキップする")
    parser.add_argument("--quantize", type=int, default=4, choices=[2, 4], help="1拍あたりの分割数 (2=8分, 4=16分)")
    parser.add_argument("--bpm", type=float, default=None, help="BPMを手動固定する場合に指定")
    args = parser.parse_args()

    out_dir = Path(args.output).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    tuning = parse_tuning(args.tuning)

    if args.demo:
        demo_wav = out_dir / "demo_input.wav"
        demo_info = generate_demo_bass_wav(demo_wav)
        input_path = demo_wav
        title = demo_info["title"]
        skip_sep = True
    else:
        if not args.input:
            parser.error("入力ファイルを指定するか --demo を付けてください。")
        input_path = Path(args.input).resolve()
        if not input_path.exists():
            parser.error(f"ファイルが見つかりません: {input_path}")
        title = input_path.stem
        skip_sep = args.skip_separation

    def on_progress(pct: int, step: str) -> None:
        print(f"[{pct:3d}%] {step}")

    project, _, _ = analyze_audio(
        input_path=input_path,
        work_dir=out_dir / "work",
        title=title,
        tuning=tuning,
        frets=args.frets,
        skip_separation=skip_sep,
        quantize_subdiv=args.quantize,
        forced_bpm=args.bpm,
        progress_cb=on_progress,
    )

    (out_dir / "project.json").write_text(project.model_dump_json(indent=2), encoding="utf-8")
    ascii_tab = export_ascii(project)
    (out_dir / "tab.txt").write_text(ascii_tab, encoding="utf-8")
    (out_dir / "bass.mid").write_bytes(export_midi(project))
    (out_dir / "tab.gp5").write_bytes(export_gp5(project))

    print("\n--- 出力完了 ---")
    print(f"出力先: {out_dir}")
    print(f"BPM: {project.meta.bpm} | 小節数: {len(project.measures)} | 分離方式: {project.meta.separationMethod}")
    print("\n" + ascii_tab)


if __name__ == "__main__":
    main()
