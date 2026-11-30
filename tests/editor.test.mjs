import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const {
  findHighlights, formatTime, parsePetCommand,
  computeRmsPerSecond, clampClipRange, computeCropRect,
  computeExportSize, fadeAlpha, EXPORT_MIME_TYPE, EXPORT_FILENAME,
} = require("../app.js");

// --- RMS energy analysis (the "highlight" signal: plain energy peaks) ---

test("RMS: silence gives zeros, constant amplitude gives that amplitude", () => {
  assert.deepEqual(computeRmsPerSecond(new Float32Array(48000).fill(0), 48000), [0]);
  assert.deepEqual(computeRmsPerSecond(new Float32Array(48000).fill(0.5), 48000), [0.5]);
});

test("RMS: one value per second, partial final second included", () => {
  const samples = new Float32Array(48000 * 2 + 24000).fill(0.25);
  const energy = computeRmsPerSecond(samples, 48000);
  assert.equal(energy.length, 3);
  assert.ok(energy.every((v) => Math.abs(v - 0.25) < 1e-9));
});

test("RMS: loud second stands out, and highlights rank it first", () => {
  const samples = new Float32Array(48000 * 3);
  samples.fill(0.1, 0, 48000);
  samples.fill(0.9, 48000, 96000);
  samples.fill(0.1, 96000);
  const energy = computeRmsPerSecond(samples, 48000);
  assert.ok(energy[1] > energy[0] * 5 && energy[1] > energy[2] * 5);
  assert.equal(findHighlights(energy, 1, 1)[0].start, 1);
});

test("RMS: empty input or bad sample rate gives no energy", () => {
  assert.deepEqual(computeRmsPerSecond([], 48000), []);
  assert.deepEqual(computeRmsPerSecond(new Float32Array([0.5]), 0), []);
});

// --- Clip boundaries ---

test("clip range: normal window passes through", () => {
  assert.deepEqual(clampClipRange(10, 25, 60), { start: 10, end: 25 });
});

test("clip range: reversed window is swapped", () => {
  assert.deepEqual(clampClipRange(25, 10, 60), { start: 10, end: 25 });
});

test("clip range: out-of-range ends are clamped to the video", () => {
  assert.deepEqual(clampClipRange(-5, 70, 60), { start: 0, end: 60 });
});

test("clip range: zero-length window keeps a 0.1s slice", () => {
  assert.deepEqual(clampClipRange(30, 30, 60), { start: 30, end: 30.1 });
});

// --- Crop / export geometry (the MediaRecorder export path, testable part) ---

test("crop: original keeps the full frame", () => {
  assert.deepEqual(
    computeCropRect(1280, 720, "original"),
    { sx: 0, sy: 0, sw: 1280, sh: 720, w: 1280, h: 720 },
  );
});

test("crop: 9:16 from 1280x720 centres a 405-wide window", () => {
  const r = computeCropRect(1280, 720, "9:16");
  assert.equal(r.w, 405);
  assert.equal(r.h, 720);
  assert.equal(r.sx, 438);
  assert.equal(r.sy, 0);
});

test("crop: 1:1 from 1280x720 is a centred 720 square", () => {
  assert.deepEqual(
    computeCropRect(1280, 720, "1:1"),
    { sx: 280, sy: 0, sw: 720, sh: 720, w: 720, h: 720 },
  );
});

test("export size: 90/270-degree rotation swaps width and height", () => {
  assert.deepEqual(computeExportSize({ w: 405, h: 720 }, 90), { width: 720, height: 405 });
  assert.deepEqual(computeExportSize({ w: 405, h: 720 }, 270), { width: 720, height: 405 });
  assert.deepEqual(computeExportSize({ w: 405, h: 720 }, 0), { width: 405, height: 720 });
  assert.deepEqual(computeExportSize({ w: 405, h: 720 }, 180), { width: 405, height: 720 });
});

test("export contract: WebM via MediaRecorder", () => {
  assert.equal(EXPORT_MIME_TYPE, "video/webm");
  assert.equal(EXPORT_FILENAME, "vclipper-clip.webm");
});

// --- Fade curves (export draw loop) ---

test("fade: no fades means full opacity throughout", () => {
  assert.equal(fadeAlpha(5, 0, 10, false, false), 1);
  assert.equal(fadeAlpha(0, 0, 10, false, false), 1);
});

test("fade: fade-in ramps from 0 at the start", () => {
  assert.equal(fadeAlpha(0, 0, 10, true, false), 0);
  assert.equal(fadeAlpha(0.5, 0, 10, true, false), 0.5);
  assert.equal(fadeAlpha(2, 0, 10, true, false), 1);
});

test("fade: fade-out ramps to 0 at the end", () => {
  assert.equal(fadeAlpha(10, 0, 10, false, true), 0);
  assert.equal(fadeAlpha(9.5, 0, 10, false, true), 0.5);
  assert.equal(fadeAlpha(5, 0, 10, false, true), 1);
});

test("fade: alpha never leaves 0..1", () => {
  assert.equal(fadeAlpha(-1, 0, 10, true, false), 0);
  assert.equal(fadeAlpha(11, 0, 10, false, true), 0);
});

// --- Highlight ranking extras ---

test("findHighlights scores a window by mean energy", () => {
  const energy = [0.1, 0.1, 0.9, 0.9, 0.1, 0.1];
  const clips = findHighlights(energy, 2, 5);
  const loudest = clips.find((c) => c.start === 2);
  assert.ok(loudest, "loudest window at 2s should be picked");
  assert.ok(Math.abs(loudest.score - 0.9) < 1e-9);
  assert.deepEqual(clips.map((c) => c.start), [...clips.map((c) => c.start)].sort((a, b) => a - b));
});

test("findHighlights respects maxClips", () => {
  const energy = Array(120).fill(0.5);
  assert.ok(findHighlights(energy, 15, 2).length <= 2);
});

// --- formatTime / pet parser extras ---

test("formatTime handles zero and whole seconds", () => {
  assert.equal(formatTime(0), "0.0s");
  assert.equal(formatTime(60), "60.0s");
});

test("pet parses mute/unmute and 1:1 aspect", () => {
  assert.deepEqual(parsePetCommand("mute karo"), { action: "mute", value: true });
  assert.deepEqual(parsePetCommand("unmute karo"), { action: "mute", value: false });
  assert.deepEqual(parsePetCommand("square karo"), { action: "aspect", value: "1:1" });
  assert.equal(parsePetCommand("play karo").action, "play");
  assert.equal(parsePetCommand("pause karo").action, "pause");
});
