import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { db, many, one } from "../db/pool.js";
import { audit } from "../lib/audit.js";
import { pathForKey } from "../storage/store.js";
import { addAsset } from "./service.js";

const run = promisify(execFile);

export interface ExtractOptions {
  sceneThreshold?: number;       // ffmpeg scene score for "significant visual change"
  motionSamplesPerShot?: number; // evenly spaced across the WHOLE shot, not consecutive frames
  motionClipSeconds?: number;
  maxSceneFrames?: number;
}

export async function probeDuration(file: string): Promise<{ duration: number; width: number; height: number; fps: number }> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate:format=duration", "-of", "json", file]);
  const j = JSON.parse(stdout);
  const [n, d] = String(j.streams?.[0]?.r_frame_rate ?? "30/1").split("/").map(Number);
  return { duration: Number(j.format?.duration ?? 0), width: j.streams?.[0]?.width ?? 0, height: j.streams?.[0]?.height ?? 0, fps: n! / (d || 1) };
}

/** Extract one frame. Returns false (instead of throwing later) when ffmpeg produced nothing, e.g. past the end. */
async function frameAt(src: string, t: number, out: string, width = 540): Promise<boolean> {
  await run("ffmpeg", ["-v", "error", "-y", "-ss", t.toFixed(3), "-i", src, "-frames:v", "1", "-vf", `scale=${width}:-2`, "-q:v", "3", out]);
  return stat(out).then((s) => s.size > 0, () => false);
}

/**
 * Build the visual production package for a registered render version. Idempotent: assets are
 * content-addressed and de-duplicated, so re-running only adds what is missing.
 */
export async function extractPackage(versionId: string, opts: ExtractOptions = {}) {
  const version = await one<{ id: string; content_id: string; version_no: number }>(db(), `SELECT * FROM content_versions WHERE id=$1`, [versionId]);
  const content = await one<{ code: string }>(db(), `SELECT code FROM content WHERE id=$1`, [version.content_id]);
  const render = await one<{ storage_key: string }>(db(), `SELECT storage_key FROM assets WHERE version_id=$1 AND kind='render' LIMIT 1`, [versionId]);
  const src = pathForKey(render.storage_key);
  const info = await probeDuration(src);
  const shots = await many<{ ref: string; start_s: number; end_s: number }>(db(),
    `SELECT ref, start_s, end_s FROM timeline_events WHERE content_id=$1 AND kind='shot' AND (version_id=$2 OR version_id IS NULL) ORDER BY start_s`, [version.content_id, versionId]);
  // QA: the shot timeline must match the render. A mismatch is reported, and only in-range shots are sampled.
  const timelineEnd = shots.length ? Math.max(...shots.map((s) => Number(s.end_s ?? s.start_s))) : null;
  const warnings: string[] = [];
  if (timelineEnd !== null && Math.abs(timelineEnd - info.duration) > 0.5) {
    warnings.push(`Shot timeline ends at ${timelineEnd.toFixed(2)} s but the render is ${info.duration.toFixed(2)} s — timeline and render do not match.`);
  }
  // No shot list → treat fixed 2 s windows as pseudo-shots (labelled so).
  const windows = shots.length
    ? shots.filter((s) => Number(s.start_s) < info.duration - 0.05).map((s) => ({ ref: s.ref, a: Number(s.start_s), b: Math.min(Number(s.end_s ?? info.duration), info.duration), pseudo: false }))
    : Array.from({ length: Math.ceil(info.duration / 2) }, (_, i) => ({ ref: `w${i + 1}`, a: i * 2, b: Math.min((i + 1) * 2, info.duration), pseudo: true }));

  const tmp = await mkdtemp(join(tmpdir(), "holdup-pkg-"));
  const counts = { frame: 0, motion_frames: 0, motion_clip: 0, scene_change: 0, contact_sheet: 0, thumbnail: 0 };
  const samples = opts.motionSamplesPerShot ?? 6;
  try {
    const repFrames: string[] = [];
    for (const w of windows) {
      const mid = (w.a + w.b) / 2;
      const f = join(tmp, `rep_${w.ref}.jpg`);
      if (!(await frameAt(src, mid, f))) { warnings.push(`No frame at ${mid.toFixed(2)} s (shot ${w.ref})`); continue; }
      repFrames.push(f);
      await addAsset(content.code, f, { kind: "frame", timestamp_s: mid, shot_ref: w.ref, meta: { role: "shot_representative", pseudo_shot: w.pseudo, shot_start_s: w.a, shot_end_s: w.b } }, versionId);
      counts.frame++;

      // Evenly spaced samples across the full shot (captures the whole movement, not 5 adjacent frames).
      const dur = Math.max(0.001, w.b - w.a);
      const interval = dur / samples;
      for (let i = 0; i < samples; i++) {
        const t = w.a + interval * (i + 0.5);
        const mf = join(tmp, `mot_${w.ref}_${i}.jpg`);
        if (!(await frameAt(src, t, mf, 360))) continue;
        await addAsset(content.code, mf, { kind: "motion_frames", timestamp_s: t, sampling_interval_s: interval, shot_ref: w.ref, meta: { index: i, of: samples, shot_start_s: w.a, shot_end_s: w.b } }, versionId);
        counts.motion_frames++;
      }

      // Short low-res motion clip from the middle of each real shot.
      if (!w.pseudo) {
        const clipLen = Math.min(opts.motionClipSeconds ?? 2, dur);
        const start = Math.max(w.a, mid - clipLen / 2);
        const clip = join(tmp, `clip_${w.ref}.mp4`);
        await run("ffmpeg", ["-v", "error", "-y", "-ss", start.toFixed(3), "-i", src, "-t", clipLen.toFixed(3), "-an", "-vf", "scale=360:-2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "28", clip]);
        await addAsset(content.code, clip, { kind: "motion_clip", timestamp_s: start, shot_ref: w.ref, meta: { duration_s: clipLen } }, versionId);
        counts.motion_clip++;
      }
    }

    // Significant visual changes (scene-score detector).
    const thr = opts.sceneThreshold ?? 0.35;
    const sceneDir = join(tmp, "scene");
    await run("mkdir", ["-p", sceneDir]);
    const { stderr } = await run("ffmpeg", ["-v", "info", "-y", "-i", src, "-vf", `select='gt(scene,${thr})',showinfo,scale=540:-2`, "-vsync", "vfr", "-frames:v", String(opts.maxSceneFrames ?? 60), join(sceneDir, "s_%04d.jpg")], { maxBuffer: 32 * 1024 * 1024 });
    const times = [...stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
    const files = (await readdir(sceneDir)).sort();
    for (let i = 0; i < files.length; i++) {
      await addAsset(content.code, join(sceneDir, files[i]!), { kind: "frame", timestamp_s: times[i], meta: { role: "scene_change", scene_threshold: thr } }, versionId);
      counts.scene_change++;
    }

    // Contact sheet of representative frames + thumbnail candidate (first shot frame).
    const cols = 6;
    const rows = Math.ceil(repFrames.length / cols);
    const sheet = join(tmp, "contact_sheet.jpg");
    const inputs = repFrames.flatMap((f) => ["-i", f]);
    const scaled = repFrames.map((_, i) => `[${i}:v]scale=180:-2[s${i}]`).join(";");
    const pads = repFrames.length < rows * cols ? Array.from({ length: rows * cols - repFrames.length }, () => "") : [];
    const filter = pads.length
      ? `${scaled};${repFrames.map((_, i) => `[s${i}]`).join("")}xstack=inputs=${repFrames.length}:layout=${layout(repFrames.length, cols)}:fill=black`
      : `${scaled};${repFrames.map((_, i) => `[s${i}]`).join("")}xstack=inputs=${repFrames.length}:layout=${layout(repFrames.length, cols)}`;
    if (repFrames.length > 1) {
      await run("ffmpeg", ["-v", "error", "-y", ...inputs, "-filter_complex", filter, "-frames:v", "1", "-q:v", "3", sheet], { maxBuffer: 16 * 1024 * 1024 });
      await addAsset(content.code, sheet, { kind: "contact_sheet", meta: { shots: windows.length, cols } }, versionId);
      counts.contact_sheet++;
    }
    if (repFrames[0]) {
      await addAsset(content.code, repFrames[0], { kind: "thumbnail", timestamp_s: (windows[0]!.a + windows[0]!.b) / 2, meta: { role: "candidate", note: "first-shot frame; Shorts feed shows no thumbnail" } }, versionId);
      counts.thumbnail++;
    }
    await audit("system", "package.extracted", "content_version", versionId, { counts, duration: info.duration, warnings });
    return { counts, duration: info.duration, width: info.width, height: info.height, warnings };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

/** xstack layout string for an n-item grid of equal tiles (180 px wide, height from first input). */
function layout(n: number, cols: number): string {
  return Array.from({ length: n }, (_, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    const x = c === 0 ? "0" : Array.from({ length: c }, () => "w0").join("+");
    const y = r === 0 ? "0" : Array.from({ length: r }, () => "h0").join("+");
    return `${x}_${y}`;
  }).join("|");
}
