import { app, BrowserWindow, dialog } from 'electron';
import { startServer, stopServer } from './server.js';
import { createTray } from './tray.js';
import { createWindow } from './window.js';

let win: BrowserWindow | null = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.grokbot.desktop');
    try {
      const url = await startServer();
      win = createWindow(url);
      win.on('closed', () => {
        win = null;
      });
      createTray(
        url,
        () => {
          if (!win) win = createWindow(url);
          win.show();
          win.focus();
        },
        () => app.quit(),
      );
    } catch (err) {
      dialog.showErrorBox('Grokbot could not start', String(err));
      app.quit();
    }
  });

  // Closing the window keeps the server (and routines) running in the tray.
  app.on('window-all-closed', () => {});

  app.on('before-quit', () => stopServer());
}
