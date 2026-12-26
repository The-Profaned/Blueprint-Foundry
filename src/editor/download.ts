import { zipSync } from 'fflate';
import type { BlueprintFiles } from '../blueprint/types';

declare global {
  interface Window {
    /** A website that shows the editor in a frame without downloads can set this to save files its own way. */
    saveFile?(file: { filename: string; data: Blob }): Promise<unknown>;
  }
}

const toBlob = (bytes: Uint8Array) => new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' });

function downloadFile(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(toBlob(bytes));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Hands the person a blueprint's two files, or both in one zip where the website saves them, because it may refuse the game's file types. */
export async function download({ name, sbp, sbpcfg }: BlueprintFiles): Promise<'files' | 'zip'> {
  if (!window.saveFile) {
    downloadFile(`${name}.sbp`, sbp);
    downloadFile(`${name}.sbpcfg`, sbpcfg);
    return 'files';
  }
  const zip = zipSync({ [`${name}.sbp`]: sbp, [`${name}.sbpcfg`]: sbpcfg });
  await window.saveFile({ filename: `${name}.zip`, data: toBlob(zip) });
  return 'zip';
}
