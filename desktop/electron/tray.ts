import { clipboard, Menu, nativeImage, Tray } from 'electron';

/** 16x16 green rounded square, embedded so no icon file is needed at runtime. */
const ICON =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQEAIAAADAAbR1AAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGYktHRP///////wlY99wAAAAHdElNRQfqDAsNAA0fkxeqAAAAm0lEQVQ4y2NUUjp6NC6OgWaAiXZGQwALppCkNvtsobCyyfJy4Yl+8iKNFq/wG7Hp4Zv6E2JduQ8frZz//OrP1HerkGUZkYMIYvSRTcbz+73Jc6+N39nEwq3I1qAEEcTVlAQIpgkoFhATIPgBpgk0j+RRCwaZBZAsQ4lxmCagWADJjZRYgGkCigWQHAjJjcT7BqISMw9DAOOQL00BbnlUlknSscgAAAAASUVORK5CYII=';

export function createTray(url: string, onOpen: () => void, onQuit: () => void): Tray {
  const tray = new Tray(nativeImage.createFromDataURL(ICON));
  tray.setToolTip('Grokbot');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Grokbot', click: onOpen },
      {
        label: 'Copy server address',
        click: () => clipboard.writeText(url),
      },
      { type: 'separator' },
      { label: 'Quit', click: onQuit },
    ]),
  );
  tray.on('click', onOpen);
  return tray;
}
