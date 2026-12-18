const { app, BrowserWindow, dialog, Menu, utilityProcess, safeStorage } = require('electron');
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
    return { config, firstRun: config.setupComplete !== true, isNew: false };
  }
  const config = {
    adminPin: crypto.randomInt(10000000, 100000000).toString(),
    sessionSecret: crypto.randomBytes(48).toString('hex'),
    installationName: 'My Light Show',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Chicago',
    setupComplete: false,
    createdAt: new Date().toISOString()
  };
  return { config, firstRun: true, isNew: true };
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
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Secure operating-system storage is unavailable. Beck Family Spectacular cannot safely open local secrets on this computer.');
  }
  const { config, firstRun, isNew } = loadOrCreateDesktopConfig(userDataPath);
  const { protectDesktopSecrets } = require('../lib/desktop-secrets');
  let secrets;
  try {
    const protectedResult = protectDesktopSecrets(config, safeStorage);
    secrets = protectedResult.secrets;
    if (protectedResult.changed || isNew) saveDesktopConfig(config);
  } catch {
    throw new Error('Administrator sign-in secrets could not be unlocked or protected by the operating system. No credential data was changed. Restore access to this computer account or a known-good backup.');
  }
  if (!config.webhookVaultKeyEncrypted) {
    config.webhookVaultKeyEncrypted = safeStorage.encryptString(crypto.randomBytes(32).toString('base64')).toString('base64');
    saveDesktopConfig(config);
  }
  let webhookVaultKey;
  try {
    webhookVaultKey = safeStorage.decryptString(Buffer.from(config.webhookVaultKeyEncrypted, 'base64'));
    if (Buffer.from(webhookVaultKey, 'base64').length !== 32) throw new Error('Invalid secure key length.');
  } catch {
    throw new Error('The operating-system protected webhook key could not be unlocked. No credential data was changed. Restore access to this computer account or a known-good backup.');
  }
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
      ADMIN_PIN: secrets.adminPin,
      SESSION_SECRET: secrets.sessionSecret,
      WEBHOOK_VAULT_KEY: webhookVaultKey,
      TIME_ZONE: config.timeZone || 'America/Chicago'
    }
  });
  serverProcess.on('exit', code => {
    if (!shuttingDown && code !== 0) {
      dialog.showErrorBox('Application server stopped', 'Beck Family Spectacular could not keep its local server running. Please restart the app.');
    }
  });
  await waitForServer(serverPort, serverProcess);
  return { firstRun, adminPin: secrets.adminPin, installationName: config.installationName };
}


function saveDesktopConfig(config) {
  const configPath = path.join(app.getPath('userData'), 'desktop-config.json');
  const temporaryPath = configPath + '.tmp';
  fs.writeFileSync(temporaryPath, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.renameSync(temporaryPath, configPath);
  try { fs.chmodSync(configPath, 0o600); } catch {}
}

function showSetupWizard(config) {
  return new Promise(resolve => {
    if (!mainWindow) return resolve(false);
    const wizard = new BrowserWindow({
      parent: mainWindow,
      modal: true,
      width: 560,
      height: 590,
      resizable: false,
      minimizable: false,
      maximizable: false,
      title: 'Welcome — Initial Setup',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    let completed = false;
    wizard.on('closed', () => resolve(completed));
    wizard.webContents.on('will-navigate', (event, url) => {
      let parsed;
      try { parsed = new URL(url); } catch { return; }
      if (parsed.hostname !== 'setup.local') return;
      event.preventDefault();
      if (parsed.pathname !== '/complete') return;
      const installationName = (parsed.searchParams.get('name') || '').trim();
      const timeZone = parsed.searchParams.get('timezone') || '';
      const pinConfirmed = parsed.searchParams.get('pin') === 'yes';
      try { new Intl.DateTimeFormat('en-US', { timeZone }).format(); } catch { return; }
      if (!installationName || installationName.length > 80 || !pinConfirmed) return;
      config.installationName = installationName;
      config.timeZone = timeZone;
      config.setupComplete = true;
      config.setupCompletedAt = new Date().toISOString();
      saveDesktopConfig(config);
      completed = true;
      wizard.close();
      if (mainWindow) mainWindow.setTitle(installationName);
      resolve(true);
    });
    const currentZone = config.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Chicago';
    const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
    *{box-sizing:border-box}body{font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#f4f7fb;color:#172033;margin:0;padding:28px}
    h1{font-size:25px;margin:0 0 8px}h2{font-size:16px;margin:24px 0 8px;color:#175cd3}p{line-height:1.5;color:#536176}
    label{display:block;font-weight:600;margin:16px 0 6px}input,select{width:100%;padding:11px;border:1px solid #b8c2d0;border-radius:7px;background:white;font-size:14px}
    .note{background:#eaf1fb;padding:12px;border-radius:8px;font-size:13px}.check{display:flex;gap:10px;align-items:flex-start;font-weight:400;line-height:1.4}.check input{width:auto;margin-top:3px}
    button{margin-top:24px;width:100%;padding:12px;border:0;border-radius:7px;background:#175cd3;color:white;font-weight:700;font-size:14px;cursor:pointer}
    </style></head><body><h1>Welcome to Beck Family Spectacular</h1><p>Let's prepare your installation. You can change these details later.</p>
    <h2>1. Name your installation</h2><label for="name">Installation name</label><input id="name" maxlength="80" required value="${String(config.installationName || 'My Light Show').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}" placeholder="The Beck Family Spectacular">
    <h2>2. Local time zone</h2><label for="timezone">Time zone</label><select id="timezone"><option value="${currentZone}">${currentZone}</option><option value="America/Chicago">Central — America/Chicago</option><option value="America/New_York">Eastern — America/New_York</option><option value="America/Denver">Mountain — America/Denver</option><option value="America/Los_Angeles">Pacific — America/Los_Angeles</option><option value="America/Phoenix">Arizona — America/Phoenix</option><option value="Europe/London">London — Europe/London</option><option value="Australia/Sydney">Sydney — Australia/Sydney</option></select>
    <h2>3. Confirm owner access and safe mode</h2><div class="note">Your owner PIN was shown when the app was first opened. Keep it private. This initial desktop version remains in simulation mode and will not trigger a physical light controller.</div>
    <label class="check"><input id="pin" type="checkbox"> I have saved my owner PIN and understand playback is currently simulation-only.</label>
    <button id="finish">SAVE SETUP AND OPEN DASHBOARD</button>
    <script>document.getElementById('finish').addEventListener('click',()=>{const name=document.getElementById('name').value.trim();const timezone=document.getElementById('timezone').value;if(!name||!document.getElementById('pin').checked){alert('Enter an installation name and confirm your PIN and simulation mode.');return;}location.href='https://setup.local/complete?name='+encodeURIComponent(name)+'&timezone='+encodeURIComponent(timezone)+'&pin=yes';});</script>
    </body></html>`;
    wizard.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  });
}

function localUrl(page = '/') {
  return 'http://127.0.0.1:' + serverPort + page;
}

function navigateTo(page) {
  if (!mainWindow || !serverPort) return;
  mainWindow.loadURL(localUrl(page));
}

async function promptForExperience() {
  if (!mainWindow || !serverPort) return;
  const previewWindow = new BrowserWindow({
    parent: mainWindow,
    modal: true,
    width: 680,
    height: 320,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: 'Preview Experience',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });

  let options = [];
  try {
    const cookies = await mainWindow.webContents.session.cookies.get({ url: localUrl('/') });
    const cookieHeader = cookies.map(cookie => cookie.name + '=' + encodeURIComponent(cookie.value)).join('; ');
    const response = await fetch(localUrl('/api/admin/experiences'), {
      headers: cookieHeader ? { Cookie: cookieHeader } : {}
    });
    if (!response.ok) throw new Error(response.status === 401 ? 'Please sign in to the Owner Dashboard first.' : 'Could not load experiences.');
    const data = await response.json();
    options = (data.experiences || []).filter(item => item && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(item.id));
  } catch (error) {
    previewWindow.close();
    dialog.showMessageBox(mainWindow, { type: 'info', title: 'Preview Experience', message: error.message || 'Could not load experiences.' });
    return;
  }

  if (!options.length) {
    previewWindow.close();
    dialog.showMessageBox(mainWindow, { type: 'info', title: 'Preview Experience', message: 'No experiences are available to preview. Create one in the Owner Dashboard first.' });
    return;
  }

  previewWindow.webContents.on('will-navigate', (event, url) => {
    let parsed;
    try { parsed = new URL(url); } catch { return; }
    if (parsed.hostname !== 'preview.local') return;
    event.preventDefault();
    const experienceId = parsed.searchParams.get('id') || '';
    if (options.some(item => item.id === experienceId)) {
      previewWindow.close();
      navigateTo('/?experience=' + encodeURIComponent(experienceId));
    }
  });

  const optionHtml = options.map(item =>
    '<option value="' + String(item.id).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])) + '">' +
    [item.name || item.id, item.tagline, item.id].filter(Boolean).map(value => String(value).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))).join(' — ') +
    (item.published ? '' : ' — Draft') + '</option>'
  ).join('');
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}body{font:14px -apple-system,BlinkMacSystemFont,sans-serif;background:#f5f7fa;color:#172033;padding:24px}
label{display:block;margin-bottom:8px;font-weight:600}
select{width:100%;padding:11px;border:1px solid #aab4c3;border-radius:6px;font-size:14px;background:white}
p{color:#596579;font-size:12px;margin:10px 0 18px}
.actions{display:flex;justify-content:flex-end;gap:8px}
button{padding:9px 15px;border:0;border-radius:6px;font-size:13px;cursor:pointer}
.cancel{background:#e4e8ee}.submit{background:#175cd3;color:white}
</style></head><body>
<form id="previewForm">
<label for="experienceId">Choose an experience to preview</label>
<select id="experienceId">${optionHtml}</select>
<p>Draft and published experiences are available. Previewing does not publish an experience or activate a physical controller.</p>
<div class="actions"><button class="cancel" type="button" id="cancel">Cancel</button><button class="submit" type="submit">Preview</button></div>
</form>
<script>
document.getElementById('cancel').addEventListener('click',()=>window.close());
document.getElementById('previewForm').addEventListener('submit',event=>{
 event.preventDefault();
 const id=document.getElementById('experienceId').value;
 if(id) window.location.href='https://preview.local/?id='+encodeURIComponent(id);
});
</script></body></html>`;
  previewWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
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
          click: () => promptForExperience()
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
  mainWindow.loadURL(localUrl('/owner.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(async () => {
  app.setAppUserModelId('com.beckfamilyspectacular.desktop');
  try {
    const setup = await startLocalServer();
    installAppMenu();
    createWindow();
    if (setup.firstRun) {
      await dialog.showMessageBox({
        type: 'info',
        title: 'Your owner sign-in PIN',
        message: 'Beck Family Spectacular is ready for its first setup.',
        detail: `Your initial owner PIN is: ${setup.adminPin}\n\nKeep this PIN private. You can change it in the setup process in a later update.`,
        buttons: ['I have saved my PIN']
      });
      await showSetupWizard(loadOrCreateDesktopConfig(app.getPath('userData')).config);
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
