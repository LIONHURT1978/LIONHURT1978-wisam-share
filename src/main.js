const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

const selectedFiles = new Map();
const receivedFiles = new Map();

function createWindow() {
  const win = new BrowserWindow({
    width: 1240, height: 850, minWidth: 980, minHeight: 680,
    backgroundColor: '#0b1220',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}
app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

ipcMain.handle('select-files', async () => {
  const result = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] });
  if (result.canceled) return [];
  return result.filePaths.map(filePath => {
    const stat = fs.statSync(filePath);
    const id = randomUUID();
    selectedFiles.set(id, filePath);
    return { id, name: path.basename(filePath), size: stat.size };
  });
});
ipcMain.handle('read-file-chunk', async (_event, { id, offset, length }) => {
  const filePath = selectedFiles.get(id);
  if (!filePath || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > 256 * 1024) {
    throw new Error('طلب قراءة ملف غير صالح');
  }
  const handle = await fsp.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    return buffer.subarray(0, bytesRead);
  } finally { await handle.close(); }
});
ipcMain.handle('begin-received-file', async (_event, { name }) => {
  const safeName = path.basename(String(name || 'received-file')).split('').map(ch => '<>:"/\\\\|?*'.includes(ch) ? '_' : ch).join('').slice(0, 180) || 'received-file';
  const result = await dialog.showSaveDialog({ defaultPath: safeName, title: 'حفظ الملف المستلم' });
  if (result.canceled || !result.filePath) return null;
  await fsp.writeFile(result.filePath, Buffer.alloc(0));
  const id = randomUUID();
  receivedFiles.set(id, result.filePath);
  return id;
});
ipcMain.handle('append-received-file', async (_event, { id, data }) => {
  const filePath = receivedFiles.get(id);
  if (!filePath || !data) throw new Error('ملف الاستلام غير معروف');
  await fsp.appendFile(filePath, Buffer.from(data));
  return true;
});
ipcMain.handle('finish-received-file', async (_event, { id }) => {
  const filePath = receivedFiles.get(id);
  if (!filePath) return false;
  receivedFiles.delete(id);
  return true;
});
