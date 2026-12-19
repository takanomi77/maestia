/**
 * skipper-sounds.js - SKIPPER app sound player. The sound data lives in sounds-a.js, sounds-b.js, sounds-c.js
 * (keep all four files in the same folder). No audio files are needed.
 *
 * USAGE:
 *   import { playSound, stopSound, setSoundEnabled, isSoundEnabled, setSoundVolume } from "./skipper-sounds.js";
 *   playSound("click");
 *
 * SOUND MAP (name -> where to use it):
 *   click          any button tap (very short, quiet)
 *   page           open a material / lecture, turn to the next stage in the visual explainer
 *   whoosh         screen or sheet transition, penguin walking in or out
 *   thinking-hmm   AI request started (penguin thinking pose)
 *   typewriter     LOOP while the AI reply text is appearing; stop when it finishes
 *   typing-ui      LOOP while the penguin works at the laptop (computer topics); stop when it stands up
 *   camera         file or photo uploaded / saved to the library
 *   correct        correct quiz answer, or the "I found it" moment when the AI answer is ready
 *   badge          achievement or streak badge earned
 *   level-up       daily goal completed / level up
 *   intro-data     app start (splash) or "lesson generated" moment
 *
 * Browsers block sound until the first tap, so playSound() fails silently before that.
 * Sounds can be switched off (saved on the device) and have per-sound volume.
 */
import { SOUNDS_A } from "./sounds-a.js";
import { SOUNDS_B } from "./sounds-b.js";
import { SOUNDS_C } from "./sounds-c.js";

export const SOUNDS = Object.assign({}, SOUNDS_A, SOUNDS_B, SOUNDS_C);

// Loop sounds and base volumes (0 to 1). The master volume multiplies these.
const CONFIG = {
  "click": { volume: 0.5 },
  "page": { volume: 0.6 },
  "whoosh": { volume: 0.5 },
  "thinking-hmm": { volume: 0.7 },
  "typewriter": { volume: 0.35, loop: true },
  "typing-ui": { volume: 0.35, loop: true },
  "camera": { volume: 0.6 },
  "correct": { volume: 0.7 },
  "badge": { volume: 0.7 },
  "level-up": { volume: 0.7 },
  "intro-data": { volume: 0.5 }
};

const KEY_ON = "skipper_sound_on";
const KEY_VOL = "skipper_sound_volume";
const cache = {};

function readStore(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

function writeStore(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch (e) {}
}

export function isSoundEnabled() {
  return readStore(KEY_ON, "1") !== "0";
}

export function setSoundEnabled(on) {
  writeStore(KEY_ON, on ? "1" : "0");
  if (!on) Object.keys(cache).forEach(stopSound);
}

export function getSoundVolume() {
  const v = parseFloat(readStore(KEY_VOL, "1"));
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
}

export function setSoundVolume(v) {
  writeStore(KEY_VOL, Math.min(1, Math.max(0, Number(v) || 0)));
}

function getAudio(name) {
  if (!SOUNDS[name]) return null;
  if (!cache[name]) {
    const a = new Audio(SOUNDS[name]);
    a.preload = "auto";
    a.loop = !!(CONFIG[name] && CONFIG[name].loop);
    cache[name] = a;
  }
  return cache[name];
}

export function playSound(name, options) {
  try {
    if (!isSoundEnabled()) return;
    const a = getAudio(name);
    if (!a) return;
    const base = (CONFIG[name] && CONFIG[name].volume) || 0.6;
    const own = options && typeof options.volume === "number" ? options.volume : 1;
    a.volume = Math.min(1, Math.max(0, base * own * getSoundVolume()));
    a.currentTime = 0;
    const p = a.play();
    if (p && p.catch) p.catch(function () {}); // blocked before the first tap: ignore
  } catch (e) {}
}

export function stopSound(name) {
  try {
    const a = cache[name];
    if (a) {
      a.pause();
      a.currentTime = 0;
    }
  } catch (e) {}
}
