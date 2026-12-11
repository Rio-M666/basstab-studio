from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field

PPQ = 480

TUNING_PRESETS: dict[str, list[int]] = {
    "standard_4": [28, 33, 38, 43],       # E1, A1, D2, G2
    "drop_d_4": [26, 33, 38, 43],         # D1, A1, D2, G2
    "half_step_down_4": [27, 32, 37, 42], # Eb1, Ab1, Db2, Gb2
    "standard_5": [23, 28, 33, 38, 43],   # B0, E1, A1, D2, G2
}


class TabNote(BaseModel):
    id: str
    startTick: int = Field(ge=0)
    durationTick: int = Field(gt=0)
    string: int = Field(ge=0)
    fret: int = Field(ge=0)
    midi: int = Field(ge=0, le=127)
    ghost: bool = False
    tiedToNext: bool = False
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)


class Measure(BaseModel):
    index: int = Field(ge=0)
    bpm: Optional[float] = None
    timeSignature: Optional[list[int]] = None
    notes: list[TabNote] = Field(default_factory=list)


class BeatPoint(BaseModel):
    measureIndex: int = Field(ge=0)
    beat: int = Field(ge=0)
    timeSec: float = Field(ge=0.0)


class ProjectMeta(BaseModel):
    title: str
    durationSec: float = Field(ge=0.0)
    bpm: float = Field(gt=0.0)
    timeSignature: list[int] = Field(default_factory=lambda: [4, 4])
    tuning: list[int] = Field(default_factory=lambda: [28, 33, 38, 43])
    frets: int = Field(default=24, ge=12, le=30)
    separationMethod: str = "skipped"


class BassTabProject(BaseModel):
    version: Literal["1.0"] = "1.0"
    meta: ProjectMeta
    beatMap: list[BeatPoint] = Field(default_factory=list)
    measures: list[Measure] = Field(default_factory=list)


class JobStatusResponse(BaseModel):
    jobId: str
    status: Literal["queued", "processing", "done", "error"]
    progress: int = Field(ge=0, le=100)
    step: str
    error: Optional[str] = None
    project: Optional[BassTabProject] = None
    originalAudioUrl: Optional[str] = None
    bassAudioUrl: Optional[str] = None
