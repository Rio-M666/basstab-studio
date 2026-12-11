from __future__ import annotations

import io
from pathlib import Path

import guitarpro
import pretty_midi
from fastapi.testclient import TestClient

from app.main import app
from app.models import TUNING_PRESETS
from app.pipeline.audio import generate_demo_bass_wav
from app.pipeline.exporter import export_ascii, export_gp5, export_midi
from app.pipeline.runner import analyze_audio


def test_pipeline_end_to_end(tmp_path: Path) -> None:
    demo_wav = tmp_path / "demo.wav"
    info = generate_demo_bass_wav(demo_wav)

    project, orig_wav, bass_wav = analyze_audio(
        input_path=demo_wav,
        work_dir=tmp_path / "work",
        title=info["title"],
        tuning=TUNING_PRESETS["standard_4"],
        frets=24,
        skip_separation=True,
        quantize_subdiv=4,
    )

    assert orig_wav.exists()
    assert bass_wav.exists()
    assert 115.0 <= project.meta.bpm <= 125.0
    assert len(project.measures) >= 4

    detected_midis = [n.midi for m in project.measures for n in m.notes]
    assert len(detected_midis) >= 12

    # フレットとチューニングの整合性検証
    tuning = project.meta.tuning
    for m in project.measures:
        for n in m.notes:
            assert 0 <= n.string < len(tuning)
            assert 0 <= n.fret <= project.meta.frets
            assert tuning[n.string] + n.fret == n.midi

    # 正解ノート列との一致率チェック（順序ベースの部分一致率 >= 80%）
    expected = info["expected_midis"]
    matched = 0
    cursor = 0
    for exp_m in expected:
        for j in range(cursor, len(detected_midis)):
            if detected_midis[j] == exp_m:
                matched += 1
                cursor = j + 1
                break
    accuracy = matched / len(expected)
    assert accuracy >= 0.80, f"ピッチ検出一致率が低すぎます: {accuracy:.2%} ({detected_midis} vs {expected})"

    # エクスポート検証（ASCII / MIDI / GP5）
    ascii_tab = export_ascii(project)
    assert "G |" in ascii_tab or "G|" in ascii_tab
    assert "E |" in ascii_tab or "E|" in ascii_tab

    midi_bytes = export_midi(project)
    assert len(midi_bytes) > 50
    pm = pretty_midi.PrettyMIDI(io.BytesIO(midi_bytes))
    assert len(pm.instruments) == 1
    assert len(pm.instruments[0].notes) == len(detected_midis)

    gp5_bytes = export_gp5(project)
    assert len(gp5_bytes) > 100
    parsed = guitarpro.parse(io.BytesIO(gp5_bytes))
    assert parsed.title == project.meta.title
    assert len(parsed.tracks) == 1
    assert len(parsed.tracks[0].strings) == 4


def test_api_demo_and_exports() -> None:
    client = TestClient(app)

    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"

    demo_res = client.post("/api/demo")
    assert demo_res.status_code == 200
    job_id = demo_res.json()["jobId"]

    job_res = client.get(f"/api/jobs/{job_id}")
    assert job_res.status_code == 200
    body = job_res.json()
    assert body["status"] == "done"
    assert body["project"] is not None

    audio_res = client.get(f"/api/jobs/{job_id}/audio/bass")
    assert audio_res.status_code == 200
    assert len(audio_res.content) > 1000

    gp5_res = client.post("/api/export/gp5", json=body["project"])
    assert gp5_res.status_code == 200
    assert len(gp5_res.content) > 100

    midi_res = client.post("/api/export/midi", json=body["project"])
    assert midi_res.status_code == 200
    assert len(midi_res.content) > 50

    ascii_res = client.post("/api/export/ascii", json=body["project"])
    assert ascii_res.status_code == 200
    assert "E" in ascii_res.text
