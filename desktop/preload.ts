import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge } from '../src/desktop/bridge';

const bridge: DesktopBridge = {
  info: () => ipcRenderer.invoke('info'),
  listWorlds: () => ipcRenderer.invoke('listWorlds'),
  openBlueprint: (world, name) => ipcRenderer.invoke('openBlueprint', world, name),
  saveBlueprint: (world, files, replace) => ipcRenderer.invoke('saveBlueprint', world, files, replace),
  chooseArtFolder: () => ipcRenderer.invoke('chooseArtFolder'),
  readArt: (path) => ipcRenderer.invoke('readArt', path),
};

contextBridge.exposeInMainWorld('desktop', bridge);
