import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import {
  evaluateScan,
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
