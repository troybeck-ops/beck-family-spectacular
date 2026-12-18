const { app, BrowserWindow, dialog, Menu, utilityProcess } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const net = require('net');

let serverProcess = null;
let mainWindow = null;
let serverPort = null;
let shuttingDown = false;

function choosePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function loadOrCreateDesktopConfig(userDataPath) {
  fs.mkdirSync(userDataPath, { recursive: true });
  const configPath = path.join(userDataPath, 'desktop-config.json');
  if (fs.existsSync(configPath)) {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (!config.adminPin || !config.sessionSecret) throw new Error('Desktop configuration is incomplete.');
    return { config, firstRun: false };
  }
  const config = {
    adminPin: crypto.randomInt(10000000, 100000000).toString(),
    sessionSecret: crypto.randomBytes(48).toString('hex'),
    createdAt: new Date().toISOString()
  };
  const temporaryPath = configPath + '.tmp';
  fs.writeFileSync(temporaryPath, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.renameSync(temporaryPath, configPath);
  try { fs.chmodSync(configPath, 0o600); } catch {}
  return { config, firstRun: true };
}

function waitForServer(port, child) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (child.exitCode !== null && child.exitCode !== undefined) {
        reject(new Error('The local application server stopped during startup.'));
        return;
      }
      const request = require('http').get({ hostname: '127.0.0.1', port, path: '/', timeout: 1000 }, response => {
        response.resume();
        resolve();
      });
      request.on('error', () => {
        if (Date.now() - started > 20000) reject(new Error('The local application server did not start within 20 seconds.'));
        else setTimeout(attempt, 250);
      });
      request.on('timeout', () => request.destroy());
    };
    attempt();
  });
}

async function startLocalServer() {
  const userDataPath = app.getPath('userData');
  const { config, firstRun } = loadOrCreateDesktopConfig(userDataPath);
  const appPath = app.getAppPath();
  serverPort = await choosePort();
  serverProcess = utilityProcess.fork(path.join(appPath, 'server.js'), [], {
    serviceName: 'Beck Family Spectacular Local Server',
    stdio: 'pipe',
    env: {
      ...process.env,
      DESKTOP_APP: 'true',
      APP_DATA_DIR: userDataPath,
      PORT: String(serverPort),
      PLAYBACK_MODE: 'simulate',
      ADMIN_PIN: config.adminPin,
      SESSION_SECRET: config.sessionSecret
    }
  });
  serverProcess.on('exit', code => {
    if (!shuttingDown && code !== 0) {
      dialog.showErrorBox('Application server stopped', 'Beck Family Spectacular could not keep its local server running. Please restart the app.');
    }
  });
  await waitForServer(serverPort, serverProcess);
  return { firstRun, adminPin: config.adminPin };
}

function localUrl(page = '/') {
  return 'http://127.0.0.1:' + serverPort + page;
}

function navigateTo(page) {
  if (!mainWindow || !serverPort) return;
  mainWindow.loadURL(localUrl(page));
}

function installAppMenu() {
  const template = [
    { label: app.name, submenu: [{ label: 'About Beck Family Spectacular', role: 'about' }, { type: 'separator' }, { label: 'Quit', role: 'quit' }] },
    {
      label: 'Navigate',
      submenu: [
        { label: 'Guest Display', accelerator: 'CmdOrCtrl+1', click: () => navigateTo('/') },
        { label: 'Owner Dashboard', accelerator: 'CmdOrCtrl+2', click: () => navigateTo('/owner.html') },
        { type: 'separator' },
        {
          label: 'Preview Experience…',
          accelerator: 'CmdOrCtrl+3',
          click: async () => {
            if (!mainWindow) return;
            try {
              const entered = await mainWindow.webContents.executeJavaScript('window.prompt("Enter the experience URL ID to preview (for example: halloween or birthday):", "")');
              const experienceId = String(entered || '').trim();
              if (experienceId) navigateTo('/?experience=' + encodeURIComponent(experienceId));
            } catch { navigateTo('/owner.html'); }
          }
        }
      ]
    },
    { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'close' }] }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 900,
    minHeight: 650,
    title: 'Beck Family Spectacular',
    backgroundColor: '#081426',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${serverPort}/`)) event.preventDefault();
  });
  mainWindow.loadURL(localUrl('/'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  app.setAppUserModelId('com.beckfamilyspectacular.desktop');
  try {
    const setup = await startLocalServer();
    installAppMenu();
    createWindow();
    if (setup.firstRun) {
      dialog.showMessageBox({
        type: 'info',
        title: 'Your owner sign-in PIN',
        message: 'Beck Family Spectacular is ready for its first setup.',
        detail: `Your initial owner PIN is: ${setup.adminPin}\n\nKeep this PIN private. You can change it in the setup process in a later update.`,
        buttons: ['I have saved my PIN']
      });
    }
  } catch (error) {
    dialog.showErrorBox('Could not start Beck Family Spectacular', error.message || String(error));
    app.quit();
  }
});

app.on('before-quit', () => {
  shuttingDown = true;
  if (serverProcess) serverProcess.kill();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0 && serverPort) createWindow();
});
