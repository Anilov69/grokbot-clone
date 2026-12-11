import { BrowserWindow, shell } from 'electron';

/** The app window: a plain Chromium window pointed at the local server. */
export function createWindow(url: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    title: 'Grokbot',
    backgroundColor: '#0b0b0c',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  void win.loadURL(url);
  // Links to the outside world open in the user's browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (!target.startsWith('http://127.0.0.1')) void shell.openExternal(target);
    return { action: 'deny' };
  });
  return win;
}
