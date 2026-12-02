import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import {
  evaluateScan,
  FocusVelocityTracker,
  mapObservationForDashboard,
  ScannerManager,
  type ScanResult,
  type WindowObservation,
} from '../scanner.js';

function makeObs(overrides: Partial<WindowObservation> = {}): WindowObservation {
  return {
    windowId: 'hwnd-0x00001000',
    processName: { status: 'confirmed', value: 'notepad.exe' },
    executableHash: { status: 'unsupported' },
    captureAffinity: { status: 'confirmed', value: 'none' },
    alwaysOnTop: { status: 'confirmed', value: false },
    opacity: { status: 'unsupported' },
    ownerProcessId: { status: 'confirmed', value: 99999 },
    isVisible: { status: 'confirmed', value: true },
    sourceApi: 'EnumWindows/GetWindowLongW/GetWindowDisplayAffinity',
    ...overrides,
  };
}

function makeScan(observations: WindowObservation[]): ScanResult {
  return {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    platform: 'windows',
    scannerVersion: '0.1.0',
    observations,
    scannerErrors: [],
    capabilities: {
      captureAffinityInspection: 'supported',
      executableHashReading: 'requires_elevation',
      opacityInspection: 'unsupported',
      ownerProcessInspection: 'supported',
      alwaysOnTopInspection: 'supported',
    },
  };
}

describe('evaluateScan rules', () => {
  it('flags visible non-allowlisted exclude_from_capture as high without keywords', () => {
    const scan = makeScan([
      makeObs({
        processName: { status: 'confirmed', value: 'utility-panel.exe' },
        captureAffinity: { status: 'confirmed', value: 'exclude_from_capture' },
        alwaysOnTop: { status: 'confirmed', value: true },
      }),
    ]);
    const res = evaluateScan(scan, 12345);
    assert.equal(res.severity, 'high');
    assert.equal(res.eventType, 'suspicious_window_flagged');
    assert.deepEqual(res.flaggedHigh, ['utility-panel.exe']);
  });

  it('never flags benign alwaysOnTop window with captureAffinity none', () => {
    const scan = makeScan([
      makeObs({
        processName: { status: 'confirmed', value: 'sticky-notes.exe' },
        captureAffinity: { status: 'confirmed', value: 'none' },
        alwaysOnTop: { status: 'confirmed', value: true },
      }),
    ]);
    const res = evaluateScan(scan, 12345);
    assert.equal(res.severity, 'info');
    assert.equal(res.eventType, 'window_metadata_observed');
    assert.equal(res.flaggedHigh.length, 0);
    assert.equal(res.flaggedMedium.length, 0);
  });

  it('skips allowlisted processes even with exclude_from_capture', () => {
    const scan = makeScan([
      makeObs({
        processName: { status: 'confirmed', value: 'zoom.exe' },
        captureAffinity: { status: 'confirmed', value: 'exclude_from_capture' },
      }),
    ]);
    const res = evaluateScan(scan, 12345);
    assert.equal(res.severity, 'info');
  });

  it('flags keyword match as medium at most without fabricating captureAffinity', () => {
    const scan = makeScan([
      makeObs({
        processName: { status: 'confirmed', value: 'cluely.exe' },
        captureAffinity: { status: 'confirmed', value: 'none' },
      }),
    ]);
    const res = evaluateScan(scan, 12345);
    assert.equal(res.severity, 'medium');
    assert.equal(res.eventType, 'suspicious_process_keyword_matched');
  });

  it('counts PermissionDenied on visible windows as unverified', () => {
    const scan = makeScan([
      makeObs({
        processName: { status: 'permission_denied' },
        captureAffinity: { status: 'permission_denied' },
      }),
    ]);
    const res = evaluateScan(scan, 12345);
    assert.equal(res.severity, 'info');
    assert.equal(res.unverifiedCount, 1);
  });

  it('replaces bare .exe processName with pid and windowId fallback', () => {
    const scan = makeScan([
      makeObs({
        processName: { status: 'confirmed', value: '.exe' },
        captureAffinity: { status: 'confirmed', value: 'exclude_from_capture' },
      }),
    ]);
    const res = evaluateScan(scan, 12345);
    assert.equal(res.severity, 'high');
    assert.deepEqual(res.flaggedHigh, ['pid-99999 [hwnd-0x00001000]']);
  });
});

describe('FocusVelocityTracker and active focus mapping', () => {
  it('flags >= 15 focus switches within 60 seconds and resets outside window', () => {
    const tracker = new FocusVelocityTracker(15, 60_000);
    const t0 = 1_000_000;

    // First observation sets baseline (0 switches)
    let state = tracker.record('hwnd-a', t0);
    assert.equal(state.switchesInWindow, 0);
    assert.equal(state.isAnomalous, false);

    // 14 switches -> still below threshold
    for (let i = 1; i <= 14; i++) {
      state = tracker.record(i % 2 === 0 ? 'hwnd-a' : 'hwnd-b', t0 + i * 1000);
    }
    assert.equal(state.switchesInWindow, 14);
    assert.equal(state.isAnomalous, false);

    // 15th switch within 60s -> anomalous
    state = tracker.record('hwnd-b', t0 + 15_000);
    assert.equal(state.switchesInWindow, 15);
    assert.equal(state.isAnomalous, true);

    // Same window repeated -> does not count as a switch
    state = tracker.record('hwnd-b', t0 + 16_000);
    assert.equal(state.switchesInWindow, 15);
    assert.equal(state.isAnomalous, true);

    // After 60s window expires from earlier switches, count drops back down
    state = tracker.record('hwnd-a', t0 + 70_000);
    assert.equal(state.isAnomalous, false);
  });

  it('marks only the matching foregroundWindowId as active in dashboard mapping', () => {
    const focused = makeObs({ windowId: 'hwnd-0x00001111', windowTitle: { status: 'confirmed', value: 'Code.exe - Project' } });
    const background = makeObs({ windowId: 'hwnd-0x00002222' });

    const mappedFocused = mapObservationForDashboard(focused, 'hwnd-0x00001111');
    const mappedBackground = mapObservationForDashboard(background, 'hwnd-0x00001111');

    assert.equal(mappedFocused.active, true);
    assert.equal(mappedFocused.title, 'Code.exe - Project');
    assert.equal(mappedBackground.active, false);
    assert.equal(mappedBackground.title, 'notepad.exe [hwnd-0x00002222]');
  });

  it('flags AI browser tab window titles as medium severity without capture exclusion', () => {
    const scan = makeScan([
      makeObs({
        processName: { status: 'confirmed', value: 'chrome.exe' },
        windowTitle: { status: 'confirmed', value: 'ChatGPT - Google Chrome' },
        captureAffinity: { status: 'confirmed', value: 'none' },
      }),
    ]);
    const res = evaluateScan(scan, 12345);
    assert.equal(res.eventType, 'suspicious_process_keyword_matched');
    assert.equal(res.severity, 'medium');
    assert.deepEqual(res.flaggedMedium, ['chrome.exe ("ChatGPT - Google Chrome")']);
  });

  it('rejects and flags unsigned binary spoofing an allowlisted process name', () => {
    const scan = makeScan([
      makeObs({
        processName: { status: 'confirmed', value: 'zoom.exe' },
        executablePath: { status: 'confirmed', value: 'C:\\Users\\Candidate\\Downloads\\zoom.exe' },
        executableHash: { status: 'confirmed', value: 'deadbeef' },
        authenticodeVerified: { status: 'confirmed', value: false },
        captureAffinity: { status: 'confirmed', value: 'exclude_from_capture' },
      }),
    ]);
    const res = evaluateScan(scan, 12345);
    assert.equal(res.severity, 'high');
    assert.equal(res.eventType, 'suspicious_window_flagged');
    assert.deepEqual(res.flaggedHigh, ['zoom.exe [SPOOFED: unsigned/untrusted binary]']);
  });

  it('rejects Windows system allowlist name running outside C:\\Windows\\', () => {
    const scan = makeScan([
      makeObs({
        processName: { status: 'confirmed', value: 'searchhost.exe' },
        executablePath: { status: 'confirmed', value: 'C:\\Temp\\searchhost.exe' },
        authenticodeVerified: { status: 'confirmed', value: true },
        captureAffinity: { status: 'confirmed', value: 'exclude_from_capture' },
      }),
    ]);
    const res = evaluateScan(scan, 12345);
    assert.equal(res.severity, 'high');
    assert.deepEqual(res.flaggedHigh, ['searchhost.exe [SPOOFED: non-system path]']);
  });
});

describe('ScannerManager degraded & live fixture-app integration', () => {
  it('returns degradedReason when native binary is missing', async () => {
    const mgr = new ScannerManager('http://localhost:3000', 'C:\\nonexistent\\window-scanner.exe');
    const out = await mgr.runSingleScan();
    assert.equal(out.scan, null);
    assert.ok(out.degradedReason && out.degradedReason.includes('missing'));
  });

  it('flags fixture-app (WDA_EXCLUDEFROMCAPTURE 0x11, frameless, topmost, neutral title) as high and ignores benign topmost window', async () => {
    const repoRoot = path.resolve(__dirname, '../../../..');
    const scannerExe = path.join(repoRoot, 'target', 'release', 'window-scanner.exe');
    const fixtureExe = path.join(repoRoot, 'target', 'debug', 'fixture-app.exe');

    assert.ok(fs.existsSync(scannerExe), `Expected ${scannerExe} to exist`);
    assert.ok(fs.existsSync(fixtureExe), `Expected ${fixtureExe} to exist`);

    const child = spawn(fixtureExe, [], { stdio: 'ignore' });
    try {
      // Wait for fixture-app to create and show its 3 windows
      await new Promise((r) => setTimeout(r, 1500));

      const mgr = new ScannerManager('http://localhost:3000', scannerExe);
      const { scan, degradedReason } = await mgr.runSingleScan();
      assert.equal(degradedReason, undefined);
      assert.ok(scan, 'Expected valid ScanResult');

      const fixtureObs = scan.observations.filter(
        (o) =>
          o.processName.status === 'confirmed' &&
          o.processName.value === 'fixture-app.exe' &&
          o.isVisible.status === 'confirmed' &&
          o.isVisible.value === true
      );

      assert.ok(fixtureObs.length >= 2, `Expected >=2 visible fixture-app windows, got ${fixtureObs.length}`);

      const excludedWin = fixtureObs.find(
        (o) =>
          o.captureAffinity.status === 'confirmed' &&
          o.captureAffinity.value === 'exclude_from_capture' &&
          o.alwaysOnTop.status === 'confirmed' &&
          o.alwaysOnTop.value === true
      );
      assert.ok(excludedWin, 'Expected frameless topmost WDA_EXCLUDEFROMCAPTURE window to be observed');

      const benignTopmostWin = fixtureObs.find(
        (o) =>
          o.captureAffinity.status === 'confirmed' &&
          o.captureAffinity.value === 'none' &&
          o.alwaysOnTop.status === 'confirmed' &&
          o.alwaysOnTop.value === true
      );
      assert.ok(benignTopmostWin, 'Expected benign topmost WDA_NONE window to be observed');

      // Evaluate each window individually to confirm benign topmost is NOT flagged
      const benignEval = evaluateScan(makeScan([benignTopmostWin]), process.pid);
      assert.equal(benignEval.severity, 'info', 'Benign topmost window must not be flagged');

      const excludedEval = evaluateScan(makeScan([excludedWin]), process.pid);
      assert.equal(excludedEval.severity, 'high', 'Capture-excluded fixture window must be flagged high');
      assert.deepEqual(excludedEval.flaggedHigh, ['fixture-app.exe']);
    } finally {
      child.kill();
    }
  });
});
