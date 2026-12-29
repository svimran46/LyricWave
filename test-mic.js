/**
 * Unit Test for MicSource Logic, Lifecycle & Error Handling
 */

import { MicSource, computeTrackPosition, DEFAULT_ATTEMPT_SECONDS } from './mic.js';

let passed = 0;
let failed = 0;

function assert(condition, desc) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${desc}`);
  } else {
    failed++;
    console.error(`  ✗ FAIL: ${desc}`);
  }
}

console.log('--- Testing MicSource Logic & State Management ---');

// Polyfill in-memory localStorage for Node testing
if (typeof localStorage === 'undefined') {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear()
  };
}

async function runTests() {
  // 1. Initial State
  const mic = new MicSource();
  assert(mic.name === 'mic', 'Source name is mic');
  assert(mic.isListening === false, 'Initially not listening');
  assert(mic.currentTrack === null, 'Initial track is null');

  // 2. Consent Storage
  MicSource.setConsent(false);
  assert(MicSource.hasConsent() === false, 'Consent starts false when cleared');
  MicSource.setConsent(true);
  assert(MicSource.hasConsent() === true, 'Consent persists as true when granted');

  // 3. Browser Feature Support Check
  // Node doesn't have navigator.mediaDevices by default
  const supported = MicSource.isSupported();
  assert(typeof supported === 'boolean', 'isSupported() returns a boolean');

  // 4. Lifecycle state events
  let stateReceived = null;
  let statusReceived = null;
  let countdownReceived = null;
  let levelReceived = null;

  const testSource = new MicSource({
    onListeningStateChange: (state) => { stateReceived = state; },
    onStatusChange: (status) => { statusReceived = status; },
    onCountdown: (cd) => { countdownReceived = cd; },
    onAudioLevel: (lvl) => { levelReceived = lvl; }
  });

  // Trigger stop state check
  testSource.stop();
  assert(stateReceived === false, 'Stopping triggers onListeningStateChange(false)');
  assert(testSource.isListening === false, 'isListening is false after stop');

  // 5. Error callback formatting
  let errorMsg = null;
  let errorType = null;
  const errSource = new MicSource({
    onError: (msg, type) => {
      errorMsg = msg;
      errorType = type;
    }
  });

  errSource.onError('Audio was too quiet', 'too_quiet');
  assert(errorType === 'too_quiet', 'Error type correctly emitted');
  assert(errorMsg === 'Audio was too quiet', 'Error message correctly emitted');

  // 6. Auto Re-listen toggle & scheduling
  mic.setAutoRelisten(true);
  assert(mic.autoRelistenEnabled === true, 'Auto re-listen can be enabled');
  mic.setAutoRelisten(false);
  assert(mic.autoRelistenEnabled === false, 'Auto re-listen can be disabled');
  assert(mic.autoRelistenTimer === null, 'Auto re-listen timer cleared when disabled');

  // 7. Position compensation
  // ACRCloud/AudD: offset marks the END of the sample -> add only the time since capture ended.
  const acrPos = computeTrackPosition({ offsetMs: 45000 }, { sampleMs: 8000, captureEndAt: 1000, now: 1850 });
  assert(Math.abs(acrPos - 45.85) < 1e-9, 'End-anchored offset adds only post-capture delay (45.85s)');
  // Shazam: offset marks the START of the sample -> add sample length + time since capture ended.
  const szPos = computeTrackPosition({ offsetMs: 45000, offsetRef: 'start' }, { sampleMs: 4000, captureEndAt: 1000, now: 1850 });
  assert(Math.abs(szPos - 49.85) < 1e-9, 'Start-anchored (Shazam) offset adds sample length + delay (49.85s)');
  assert(computeTrackPosition({ offsetMs: null }, { sampleMs: 0, captureEndAt: 0, now: 0 }) === null, 'No offset -> null position');

  // 8. Cancellation behavior
  const cancelSource = new MicSource();
  let recorderStopped = false;
  cancelSource.mediaRecorder = {
    state: 'recording',
    onstop: () => {},
    stop: () => { recorderStopped = true; }
  };
  cancelSource.audioChunks = [new Uint8Array([1, 2, 3])];
  cancelSource.isListening = true;
  cancelSource.stop();

  assert(cancelSource.isCancelled === true, 'Stopping mic sets isCancelled flag to prevent upload');
  // 9. Recognition Provider Setting & Persistence
  const provMic = new MicSource({ provider: 'shazam' });
  assert(provMic.provider === 'shazam', 'Initial provider is shazam');
  provMic.setProvider('acrcloud');
  assert(provMic.provider === 'acrcloud', 'setProvider updates provider to acrcloud');
  assert(localStorage.getItem('lyricwave_recognition_provider') === 'acrcloud', 'Provider is saved to localStorage');
  provMic.setProvider('shazam');
  assert(provMic.provider === 'shazam', 'Switched to shazam in memory');
  assert(localStorage.getItem('lyricwave_recognition_provider') === 'shazam', 'Saved shazam in localStorage');
  provMic.setProvider('audd');
  assert(localStorage.getItem('lyricwave_recognition_provider') === 'audd', 'Switched back to audd in localStorage');

  // 10. Progressive attempts (4s, 8s, 12s by default; the longest is the capture limit)
  assert(JSON.stringify(mic.attemptSeconds) === JSON.stringify(DEFAULT_ATTEMPT_SECONDS), 'Default attempts are 4s, 8s, 12s, 18s');
  assert(mic.sampleDurationSec === 18, 'Capture stops after the last attempt (18s)');
  const customDurationMic = new MicSource({ sampleDurationSec: 6 });
  assert(customDurationMic.sampleDurationSec === 6 && customDurationMic.attemptSeconds.length === 1, 'Legacy sampleDurationSec gives one 6s attempt');
  const customAttempts = new MicSource({ attemptSeconds: [9, 3] });
  assert(JSON.stringify(customAttempts.attemptSeconds) === '[3,9]', 'Custom attempts are sorted');

  // 11. snapshotPcm returns the newest audio across chunk boundaries
  const snap = new MicSource();
  snap.captureRate = 4;
  snap.pcmChunks = [new Float32Array([1, 2, 3]), new Float32Array([4, 5, 6])];
  snap.pcmFrames = 6;
  assert(JSON.stringify(Array.from(snap.snapshotPcm(1))) === '[3,4,5,6]', 'snapshotPcm(1s) takes the newest 4 frames');
  assert(snap.snapshotPcm(10).length === 6, 'snapshotPcm never returns more than was captured');

  // 12. A stale session never reports a result after stop()
  const stale = new MicSource();
  const sessionBefore = stale.session;
  stale.stop();
  assert(stale.session !== sessionBefore, 'stop() invalidates the running capture session');

  console.log(`\nResults: ${passed} passed, ${failed} failed.`);

}

runTests();
