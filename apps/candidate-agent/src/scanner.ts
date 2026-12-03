import { exec, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs';

const execFileAsync = promisify(execFile);
const execAsync = promisify(exec);

export type ObservedStatus = 'confirmed' | 'unsupported' | 'permission_denied' | 'unknown';

export type ObservedValue<T> =
  | { status: 'confirmed'; value: T }
  | { status: 'unsupported' }
  | { status: 'permission_denied' }
  | { status: 'unknown' };

export type CaptureAffinity =
  | 'none'
  | 'monitor_only'
  | 'exclude_from_capture'
  | { unrecognized_value: number };

export type CapabilityStatus = 'supported' | 'unsupported' | 'requires_elevation' | 'unknown';

export interface WindowObservation {
  windowId: string;
  processName: ObservedValue<string>;
  windowTitle?: ObservedValue<string>;
  executableHash: ObservedValue<string>;
  executablePath?: ObservedValue<string>;
  authenticodeVerified?: ObservedValue<boolean>;
  captureAffinity: ObservedValue<CaptureAffinity>;
  alwaysOnTop: ObservedValue<boolean>;
  opacity: ObservedValue<number>;
  ownerProcessId: ObservedValue<number>;
  isVisible: ObservedValue<boolean>;
  sourceApi: string;
}

export interface ScannerError {
  errorType: string;
  message: string;
  windowId?: string | null;
  apiCall?: string | null;
  osErrorCode?: number | null;
}

export interface PlatformCapabilities {
  captureAffinityInspection: CapabilityStatus;
  executableHashReading: CapabilityStatus;
  opacityInspection: CapabilityStatus;
  ownerProcessInspection: CapabilityStatus;
  alwaysOnTopInspection: CapabilityStatus;
}

export interface ScanResult {
  schemaVersion: number;
  timestamp: string;
  platform: string;
  scannerVersion: string;
  observations: WindowObservation[];
  scannerErrors: ScannerError[];
  capabilities: PlatformCapabilities;
  foregroundWindowId?: string | null;
}

export interface ScanEvaluation {
  eventType:
    | 'suspicious_window_flagged'
    | 'suspicious_process_keyword_matched'
    | 'focus_velocity_anomaly'
    | 'window_metadata_observed'
    | 'scanner_degraded';
  severity: 'high' | 'medium' | 'info' | 'operational';
  flaggedHigh: string[];
  flaggedMedium: string[];
  unverifiedCount: number;
  focusSwitches60s?: number;
  degradedReason?: string;
}

export class FocusVelocityTracker {
  private lastForegroundId: string | null = null;
  private switchTimestamps: number[] = [];
  private readonly windowMs: number;
  private readonly threshold: number;

  constructor(threshold: number = 15, windowMs: number = 60_000) {
    this.threshold = threshold;
    this.windowMs = windowMs;
  }

  record(foregroundWindowId: string | null | undefined, nowMs: number = Date.now()): {
    switchesInWindow: number;
    isAnomalous: boolean;
  } {
    if (foregroundWindowId) {
      if (this.lastForegroundId && this.lastForegroundId !== foregroundWindowId) {
        this.switchTimestamps.push(nowMs);
      }
      this.lastForegroundId = foregroundWindowId;
    }

    const cutoff = nowMs - this.windowMs;
    this.switchTimestamps = this.switchTimestamps.filter((ts) => ts >= cutoff);

    return {
      switchesInWindow: this.switchTimestamps.length,
      isAnomalous: this.switchTimestamps.length >= this.threshold,
    };
  }
}

/**
 * Documented allowlist of legitimate Windows system, security, password-manager,
 * and meeting applications that may set WDA_EXCLUDEFROMCAPTURE or WDA_MONITOR.
 */
export const ALLOWLISTED_PROCESSES = new Set<string>([
  'interview-integrity-agent.exe',
  'electron.exe',
  'window-scanner.exe',
  'zoom.exe',
  'teams.exe',
  'ms-teams.exe',
  '1password.exe',
  'bitwarden.exe',
  'keepassxc.exe',
  'keepass.exe',
  'lastpass.exe',
  'dashlane.exe',
  'lockapp.exe',
  'logonui.exe',
  'searchhost.exe',
  'shellexperiencehost.exe',
  'startmenuexperiencehost.exe',
  'textinputhost.exe',
]);

/**
 * Secondary heuristic keywords (medium severity at most; never overrides measured OS affinity).
 */
const SECONDARY_KEYWORDS = [
  'interviewcoder',
  'cluely',
  'ghostly',
  'teleprompter',
  'finalround',
  'pyoverlay',
  'parakeet',
];

/**
 * Window-title keywords for browser-based AI assistants and interview copilot tabs.
 * Treated as medium-severity indicators (never overrides OS capture affinity).
 */
const AI_TITLE_KEYWORDS = [
  'chatgpt',
  'claude',
  'perplexity',
  'parakeet',
  'interviewcoder',
  'interview coder',
  'cluely',
  'finalround',
  'final round',
  'google gemini',
  'microsoft copilot',
  'github copilot',
  'poe.com',
  'blackbox ai',
  'phind',
];

export function isNonNoneAffinity(val: CaptureAffinity | undefined): boolean {
  if (val === undefined || val === 'none') return false;
  return true;
}

export function formatAffinity(ca: ObservedValue<CaptureAffinity>): string {
  if (ca.status !== 'confirmed') return ca.status;
  if (typeof ca.value === 'string') return ca.value;
  return `unrecognized(${ca.value.unrecognized_value})`;
}

export function isValidProcessName(name?: string): boolean {
  if (!name) return false;
  const trimmed = name.trim().toLowerCase();
  return trimmed.length > 0 && trimmed !== 'unknown' && trimmed !== '.exe';
}

const WINDOWS_SYSTEM_ALLOWLIST = new Set<string>([
  'lockapp.exe',
  'logonui.exe',
  'searchhost.exe',
  'shellexperiencehost.exe',
  'startmenuexperiencehost.exe',
  'textinputhost.exe',
]);

export function verifyAllowlistEntry(
  obs: WindowObservation,
  procName: string
): { allowed: boolean; spoofedReason?: string } {
  if (!ALLOWLISTED_PROCESSES.has(procName)) {
    return { allowed: false };
  }

  // Reject any allowlisted name whose Authenticode signature check explicitly fails.
  if (obs.authenticodeVerified?.status === 'confirmed' && obs.authenticodeVerified.value === false) {
    return { allowed: false, spoofedReason: 'unsigned/untrusted binary' };
  }

  // Windows system processes must live under C:\Windows\ (prevents renaming a cheat binary).
  if (WINDOWS_SYSTEM_ALLOWLIST.has(procName) && obs.executablePath?.status === 'confirmed') {
    const normalizedPath = obs.executablePath.value.trim().toLowerCase().replace(/\//g, '\\');
    if (!normalizedPath.startsWith('c:\\windows\\')) {
      return { allowed: false, spoofedReason: 'non-system path' };
    }
  }

  return { allowed: true };
}

export function evaluateScan(scan: ScanResult, agentPid: number = process.pid): ScanEvaluation {
  const flaggedHigh: string[] = [];
  const flaggedMedium: string[] = [];
  let unverifiedCount = 0;

  for (const obs of scan.observations) {
    const isVisible = obs.isVisible.status === 'confirmed' && obs.isVisible.value === true;
    if (!isVisible) continue;

    const pid = obs.ownerProcessId.status === 'confirmed' ? obs.ownerProcessId.value : undefined;
    if (pid === agentPid) continue;

    const rawName = obs.processName.status === 'confirmed' ? obs.processName.value.toLowerCase() : '';
    const procName = isValidProcessName(rawName) ? rawName : 'unknown';

    const allowlistCheck = verifyAllowlistEntry(obs, procName);
    if (allowlistCheck.allowed) continue;

    if (allowlistCheck.spoofedReason) {
      flaggedHigh.push(`${procName} [SPOOFED: ${allowlistCheck.spoofedReason}]`);
      continue;
    }

    if (obs.captureAffinity.status === 'confirmed') {
      if (isNonNoneAffinity(obs.captureAffinity.value)) {
        const label =
          procName !== 'unknown'
            ? procName
            : pid
              ? `pid-${pid} [${obs.windowId}]`
              : obs.windowId;
        flaggedHigh.push(label);
        continue;
      }
    } else if (
      obs.captureAffinity.status === 'permission_denied' ||
      obs.captureAffinity.status === 'unknown'
    ) {
      unverifiedCount += 1;
    }

    // Never flag on alwaysOnTop alone. Secondary keyword / AI title check is medium at most.
    if (procName !== 'unknown' && SECONDARY_KEYWORDS.some((kw) => procName.includes(kw))) {
      flaggedMedium.push(procName);
    } else if (obs.windowTitle?.status === 'confirmed') {
      const cleanTitle = obs.windowTitle.value.trim();
      const titleLower = cleanTitle.toLowerCase();
      if (cleanTitle.length > 0 && AI_TITLE_KEYWORDS.some((kw) => titleLower.includes(kw))) {
        const snippet = cleanTitle.length > 60 ? `${cleanTitle.slice(0, 57)}...` : cleanTitle;
        const procLabel = procName !== 'unknown' ? procName : pid ? `pid-${pid}` : obs.windowId;
        flaggedMedium.push(`${procLabel} ("${snippet}")`);
      }
    }
  }

  if (flaggedHigh.length > 0) {
    return {
      eventType: 'suspicious_window_flagged',
      severity: 'high',
      flaggedHigh: Array.from(new Set(flaggedHigh)),
      flaggedMedium: Array.from(new Set(flaggedMedium)),
      unverifiedCount,
    };
  }

  if (flaggedMedium.length > 0) {
    return {
      eventType: 'suspicious_process_keyword_matched',
      severity: 'medium',
      flaggedHigh: [],
      flaggedMedium: Array.from(new Set(flaggedMedium)),
      unverifiedCount,
    };
  }

  return {
    eventType: 'window_metadata_observed',
    severity: 'info',
    flaggedHigh: [],
    flaggedMedium: [],
    unverifiedCount,
  };
}

export function mapObservationForDashboard(obs: WindowObservation, foregroundWindowId?: string | null) {
  const procName =
    obs.processName.status === 'confirmed' ? obs.processName.value : `(${obs.processName.status})`;
  const pid = obs.ownerProcessId.status === 'confirmed' ? obs.ownerProcessId.value : 0;
  const isVisible = obs.isVisible.status === 'confirmed' ? obs.isVisible.value : false;
  const topmost = obs.alwaysOnTop.status === 'confirmed' ? obs.alwaysOnTop.value : false;
  const affinity = formatAffinity(obs.captureAffinity);
  const active = Boolean(foregroundWindowId && obs.windowId === foregroundWindowId);
  const title =
    obs.windowTitle?.status === 'confirmed' && obs.windowTitle.value.trim().length > 0
      ? obs.windowTitle.value.trim()
      : `${procName} [${obs.windowId}]`;

  return {
    id: obs.windowId,
    pid,
    name: procName,
    title,
    active,
    is_visible: isVisible,
    topmost,
    capture_affinity: affinity,
    affinity_status: obs.captureAffinity.status,
    allowlisted: verifyAllowlistEntry(
      obs,
      obs.processName.status === 'confirmed' ? obs.processName.value.toLowerCase() : 'unknown'
    ).allowed,
  };
}

export class ScannerManager {
  private binaryPath: string;
  private backendUrl: string;
  private sessionId: string = '';
  private sessionToken: string = '';
  private intervalTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private isScanning: boolean = false;
  private sequenceNumber: number = 0;
  private focusTracker: FocusVelocityTracker = new FocusVelocityTracker(8, 60_000);

  constructor(backendUrl: string = 'http://localhost:3000', binaryPathOverride?: string) {
    this.backendUrl = backendUrl;
    this.binaryPath =
      binaryPathOverride ||
      process.env['WINDOW_SCANNER_PATH'] ||
      path.join((process as any).resourcesPath || '', 'bin', 'window-scanner.exe');
  }

  setSession(sessionId: string, token: string) {
    this.sessionId = sessionId;
    this.sessionToken = token;
  }

  setBackendUrl(url: string) {
    if (url) {
      this.backendUrl = url;
    }
  }

  /**
   * Fallback-only PID -> process image name map via `tasklist /fo csv /nh`.
   * Used exclusively to enrich missing processName entries; never fabricates OS flags.
   */
  private async fetchTasklistNameMap(): Promise<Map<number, string>> {
    const map = new Map<number, string>();
    if (process.platform !== 'win32') return map;

    try {
      const { stdout } = await execAsync('tasklist /fo csv /nh');
      for (const raw of stdout.trim().split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        const matches = line.match(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g);
        if (!matches || matches.length < 2) continue;
        const imageName = matches[0].replace(/^,?"?|"?$/g, '').toLowerCase();
        const pid = parseInt(matches[1].replace(/^,?"?|"?$/g, ''), 10);
        if (isValidProcessName(imageName) && !Number.isNaN(pid) && pid > 0) {
          map.set(pid, imageName);
        }
      }
    } catch (err: any) {
      console.warn('[ScannerManager] Tasklist name fallback warning:', err.message);
    }
    return map;
  }

  async runSingleScan(): Promise<{ scan: ScanResult | null; degradedReason?: string }> {
    if (!fs.existsSync(this.binaryPath)) {
      const reason = `Native scanner binary missing at ${this.binaryPath}`;
      console.error(`[ScannerManager] ${reason}`);
      return { scan: null, degradedReason: reason };
    }

    try {
      const { stdout } = await execFileAsync(this.binaryPath, ['--once', '--json'], {
        maxBuffer: 10 * 1024 * 1024,
      });
      const parsed = JSON.parse(stdout) as ScanResult;

      if (!parsed || typeof parsed.schemaVersion !== 'number' || !Array.isArray(parsed.observations)) {
        const reason = 'Native scanner returned malformed ScanResult JSON';
        console.error(`[ScannerManager] ${reason}`);
        return { scan: null, degradedReason: reason };
      }

      // Fallback to tasklist ONLY for unresolved or invalid (e.g. ".exe") processName values
      const needsNameFallback = parsed.observations.some(
        (o) =>
          (o.processName?.status !== 'confirmed' || !isValidProcessName(o.processName.value)) &&
          o.ownerProcessId?.status === 'confirmed'
      );

      if (needsNameFallback) {
        const nameMap = await this.fetchTasklistNameMap();
        for (const obs of parsed.observations) {
          if (
            (obs.processName?.status !== 'confirmed' || !isValidProcessName(obs.processName.value)) &&
            obs.ownerProcessId?.status === 'confirmed'
          ) {
            const fallbackName = nameMap.get(obs.ownerProcessId.value);
            if (fallbackName) {
              obs.processName = { status: 'confirmed', value: fallbackName };
            } else if (obs.processName?.status === 'confirmed' && !isValidProcessName(obs.processName.value)) {
              obs.processName = { status: 'unknown' };
            }
          }
        }
      }

      return { scan: parsed };
    } catch (err: any) {
      const reason = `Native scanner execution failed: ${err?.message || String(err)}`;
      console.error(`[ScannerManager] ${reason}`);
      return { scan: null, degradedReason: reason };
    }
  }

  async start(
    onScan?: (result: ScanResult) => void,
    onError?: (err: Error) => void
  ) {
    if (this.isScanning) return;
    this.isScanning = true;

    if (this.sessionId && this.sessionToken) {
      try {
        await fetch(`${this.backendUrl}/api/agent/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: this.sessionId,
            sessionToken: this.sessionToken,
          }),
        });
      } catch (err: any) {
        console.warn('[ScannerManager] Agent start notification error:', err.message);
      }
    }

    this.intervalTimer = setInterval(async () => {
      try {
        const { scan, degradedReason } = await this.runSingleScan();
        if (scan) {
          onScan?.(scan);
          await this.submitScan(scan);
        } else {
          const reason = degradedReason || 'Native scanner unavailable';
          onError?.(new Error(reason));
          await this.submitDegraded(reason);
        }
      } catch (err: any) {
        onError?.(err);
      }
    }, 3000);

    this.sendHeartbeat().catch(() => {});
    this.heartbeatTimer = setInterval(async () => {
      try {
        await this.sendHeartbeat();
      } catch (err) {
        console.error('[ScannerManager] Heartbeat failed:', err);
      }
    }, 10000);
  }

  stop() {
    this.isScanning = false;
    if (this.intervalTimer) clearInterval(this.intervalTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.intervalTimer = null;
    this.heartbeatTimer = null;
  }

  async submitDegraded(reason: string) {
    if (!this.sessionToken || !this.sessionId) return;
    this.sequenceNumber += 1;

    const body = {
      sessionId: this.sessionId,
      sessionToken: this.sessionToken,
      events: [
        {
          eventType: 'scanner_degraded',
          severity: 'operational',
          eventPayload: {
            reason,
            binaryPath: this.binaryPath,
            platform: process.platform,
            sequence: this.sequenceNumber,
          },
          occurredAt: new Date().toISOString(),
        },
      ],
    };

    try {
      await fetch(`${this.backendUrl}/api/agent/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err: any) {
      console.warn('[ScannerManager] Submit degraded event error:', err.message);
    }
  }

  async submitScan(scan: ScanResult) {
    if (!this.sessionToken || !this.sessionId) return;

    this.sequenceNumber += 1;
    const evaluation = evaluateScan(scan);
    const focusStats = this.focusTracker.record(scan.foregroundWindowId);

    const visibleMapped = scan.observations
      .filter((o) => o.isVisible.status === 'confirmed' && o.isVisible.value === true)
      .map((o) => mapObservationForDashboard(o, scan.foregroundWindowId))
      .sort((a, b) => Number(b.active) - Number(a.active));

    const activeWin = visibleMapped.find((w) => w.active);
    const occurredAt = scan.timestamp || new Date().toISOString();

    const events: Array<{
      eventType: string;
      severity: string;
      eventPayload: Record<string, unknown>;
      occurredAt: string;
    }> = [
      {
        eventType: evaluation.eventType,
        severity: evaluation.severity,
        eventPayload: {
          observation_count: visibleMapped.length,
          total_window_count: scan.observations.length,
          platform: scan.platform,
          active_window: activeWin?.title || activeWin?.name || 'Desktop',
          focus_switches_60s: focusStats.switchesInWindow,
          is_suspicious: evaluation.severity === 'high' || evaluation.severity === 'medium',
          suspicious_apps:
            evaluation.flaggedHigh.length > 0 ? evaluation.flaggedHigh : evaluation.flaggedMedium,
          unverified_count: evaluation.unverifiedCount,
          scanResult: scan,
          windows: visibleMapped,
        },
        occurredAt,
      },
    ];

    // Emit AI tab / keyword matches independently even when a HIGH capture-excluded window is also open
    if (evaluation.flaggedHigh.length > 0 && evaluation.flaggedMedium.length > 0) {
      events.push({
        eventType: 'suspicious_process_keyword_matched',
        severity: 'medium',
        eventPayload: {
          observation_count: visibleMapped.length,
          platform: scan.platform,
          active_window: activeWin?.title || activeWin?.name || 'Desktop',
          is_suspicious: true,
          suspicious_apps: evaluation.flaggedMedium,
        },
        occurredAt,
      });
    }

    // Emit focus-switch velocity anomaly independently of other high/medium alerts
    if (focusStats.isAnomalous) {
      events.push({
        eventType: 'focus_velocity_anomaly',
        severity: 'medium',
        eventPayload: {
          platform: scan.platform,
          active_window: activeWin?.title || activeWin?.name || 'Desktop',
          focus_switches_60s: focusStats.switchesInWindow,
          is_suspicious: true,
        },
        occurredAt,
      });
    }

    const body = {
      sessionId: this.sessionId,
      sessionToken: this.sessionToken,
      events,
    };

    try {
      const res = await fetch(`${this.backendUrl}/api/agent/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        console.warn(`[ScannerManager] Submit event status: ${res.status}`);
      }
    } catch (err: any) {
      console.warn('[ScannerManager] Submit event network error:', err.message);
    }
  }

  async sendHeartbeat() {
    if (!this.sessionToken || !this.sessionId) return;
    try {
      await fetch(`${this.backendUrl}/api/agent/heartbeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: this.sessionId,
          sessionToken: this.sessionToken,
          component: 'agent',
          status: 'ok',
        }),
      });
    } catch (err: any) {
      console.warn('[ScannerManager] Heartbeat network error:', err.message);
    }
  }

  async notifyStop() {
    if (!this.sessionToken || !this.sessionId) return;
    try {
      await fetch(`${this.backendUrl}/api/agent/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: this.sessionId,
          sessionToken: this.sessionToken,
        }),
      });
    } catch {
      // Ignore on exit
    }
  }
}
