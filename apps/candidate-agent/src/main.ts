import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import { ScannerManager } from './scanner.js';

const DEFAULT_BACKEND_URL = process.env.BACKEND_URL || 'https://interview-integrity-backend.onrender.com';
let mainWindow: BrowserWindow | null = null;
const scanner = new ScannerManager(DEFAULT_BACKEND_URL);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 520,
    height: 700,
    minWidth: 460,
    minHeight: 620,
    frame: true,
    autoHideMenuBar: true,
    backgroundColor: '#FDF4EC',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile(path.join(__dirname, '../src/renderer/index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', async () => {
  scanner.stop();
  await scanner.notifyStop();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// IPC handlers
ipcMain.handle('pairing:validate', async (_event, { code, backendUrl }) => {
  const url = backendUrl || DEFAULT_BACKEND_URL;
  scanner.setBackendUrl(url);
  const res = await fetch(`${url}/api/pairing/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: code.toUpperCase() }),
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.error || 'Invalid or expired pairing code.');
  }

  return await res.json();
});

ipcMain.handle('monitoring:start', async (_event, { sessionId, sessionToken, backendUrl }) => {
  if (backendUrl) {
    scanner.setBackendUrl(backendUrl);
  }
  scanner.setSession(sessionId, sessionToken);
  scanner.start(
    (scan) => {
      const visibleObs = scan.observations.filter(
        (o) => o.isVisible.status === 'confirmed' && o.isVisible.value === true
      );
      const focusedObs = scan.foregroundWindowId
        ? visibleObs.find((o) => o.windowId === scan.foregroundWindowId)
        : undefined;
      const fallbackProc = visibleObs.find((o) => o.processName.status === 'confirmed');
      const targetObs = focusedObs || fallbackProc;
      const activeLabel =
        targetObs && targetObs.processName.status === 'confirmed'
          ? targetObs.processName.value
          : 'Desktop';
      mainWindow?.webContents.send('scanner:observation', {
        timestamp: scan.timestamp,
        count: visibleObs.length,
        active: activeLabel,
      });
    },
    (err) => {
      mainWindow?.webContents.send('scanner:error', err.message);
    }
  );
  return { status: 'monitoring' };
});

ipcMain.handle('monitoring:stop', async () => {
  scanner.stop();
  await scanner.notifyStop();
  return { status: 'stopped' };
});
