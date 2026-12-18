const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const https = require('https');
const { requestWindowOpen: availabilityWindowOpen, normalizeAvailability } = require('./lib/availability');
const { createBackup, openBackup, MAX_ARCHIVE_BYTES } = require('./lib/backup-archive');
const { validatePortableFiles, validateWebhookCredentials } = require('./lib/backup-data');
const { applyBackupFiles } = require('./lib/backup-restore');

const ROOT = __dirname, PUBLIC = path.join(ROOT, 'public');

function loadEnvFile() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim(); if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('='); if (i < 1) continue;
    const k = t.slice(0, i).trim(), v = t.slice(i + 1).trim();
    if (!process.env[k]) process.env[k] = v;
  }
}
loadEnvFile();
const PORT = Number(process.env.PORT || 8787);
const DESKTOP_MODE = process.env.DESKTOP_APP === 'true';
// Desktop builds are intentionally simulation-only until an explicit, separately reviewed live-activation flow exists.
if (DESKTOP_MODE) process.env.PLAYBACK_MODE = 'simulate';
const SERVER_HOST = DESKTOP_MODE ? '127.0.0.1' : '0.0.0.0';
const DATA_DIR = process.env.APP_DATA_DIR ? path.resolve(process.env.APP_DATA_DIR) : path.join(ROOT, 'data');
const USER_ARTWORK_DIR = path.join(DATA_DIR, 'artwork');
const experienceConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'experiences.json'), 'utf8'));
const experienceTemplates = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'experience-templates.json'), 'utf8'));
const experiences = experienceConfig.experiences.map(item => ({
  ...item,
  shows: JSON.parse(fs.readFileSync(path.join(ROOT, item.showsFile), 'utf8'))
}));
let defaultExperience = experiences.find(item => item.id === experienceConfig.defaultExperience) || experiences[0];
function resolveExperience(req) {
  const hostname = String(req.headers.host || '').split(':')[0].toLowerCase();
  return experiences.find(item => (item.hosts || []).some(host => String(host).toLowerCase() === hostname)) || null;
}
function isCentralHost(req) {
  const hostname = String(req.headers.host || '').split(':')[0].toLowerCase();
  return String(process.env.CENTRAL_HOSTS || '').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean).includes(hostname);
}
const DATA_FILE = path.join(DATA_DIR, 'queue.json');
const EXPERIENCE_REGISTRY_FILE = path.join(DATA_DIR, 'experiences.json');
const GEOFENCE_FILE = path.join(DATA_DIR, 'geofence.json');
const CONTROLLERS_FILE = path.join(DATA_DIR, 'controllers.json');
const DEFAULT_GEOFENCE_RADIUS_FEET = 300;
const MIN_GEOFENCE_RADIUS_FEET = 50;
const MAX_GEOFENCE_RADIUS_FEET = 5000;
function geofenceRadiusFeet() {
  const value = Number(geofence?.radiusFeet);
  return Number.isFinite(value) && value >= MIN_GEOFENCE_RADIUS_FEET && value <= MAX_GEOFENCE_RADIUS_FEET ? Math.round(value) : DEFAULT_GEOFENCE_RADIUS_FEET;
}
const MAX_GPS_ACCURACY_METERS = 50;


const ADMIN_PIN = process.env.ADMIN_PIN || '';
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  throw new Error('SESSION_SECRET must be configured in the environment.');
}
const MAX_QUEUE = Number(process.env.MAX_QUEUE || 10);
const REQUESTS_PER_DEVICE_PER_NIGHT = Number(process.env.REQUESTS_PER_DEVICE_PER_NIGHT || 5);
const COOLDOWN_MS = 2 * 60 * 1000;
const TZ = process.env.TIME_ZONE || 'America/Chicago';
const ILLUMIBOT_HOST = process.env.ILLUMIBOT_HOST || '10.0.0.174';
const ILLUMIBOT_PORT = Number(process.env.ILLUMIBOT_PORT || 8843);
const PLAYBACK_BUFFER_MS = Number(process.env.PLAYBACK_BUFFER_SECONDS || 15) * 1000;

function initialState() { return { paused: false, queue: [], history: [], activeRequestId: null, createdAt: new Date().toISOString() }; }
fs.mkdirSync(DATA_DIR, { recursive: true });
const WEBHOOK_VAULT_FILE = path.join(DATA_DIR, 'webhooks.enc');
let webhookVaultNeedsMigration = false;
const OS_WEBHOOK_VAULT_KEY = process.env.WEBHOOK_VAULT_KEY || '';
function legacyWebhookVaultKey() {
  return crypto.createHmac('sha256', SESSION_SECRET).update('beck-family-spectacular:webhook-vault:v1').digest();
}
function webhookVaultKey() {
  if (DESKTOP_MODE) {
    const key = Buffer.from(OS_WEBHOOK_VAULT_KEY, 'base64');
    if (key.length !== 32) {
      const error = new Error('OS-protected webhook storage is unavailable. Restart the desktop app after checking your operating-system keychain.');
      error.code = 'WEBHOOK_OS_STORAGE_UNAVAILABLE';
      throw error;
    }
    return key;
  }
  return legacyWebhookVaultKey();
}
function readWebhookVault() {
  if (!fs.existsSync(WEBHOOK_VAULT_FILE)) return {};
  const envelope = JSON.parse(fs.readFileSync(WEBHOOK_VAULT_FILE, 'utf8'));
  if (envelope.version !== 1) throw new Error('Unsupported webhook vault format.');
  const decrypt = key => {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]);
  };
  let clear;
  if (DESKTOP_MODE) {
    try { clear = decrypt(webhookVaultKey()); }
    catch (primaryError) {
      // Existing installations used a SESSION_SECRET-derived key. Read it once, then migrate only after a verified decrypt.
      clear = decrypt(legacyWebhookVaultKey());
      const legacyBackup = WEBHOOK_VAULT_FILE + '.legacy-backup';
      if (!fs.existsSync(legacyBackup)) fs.copyFileSync(WEBHOOK_VAULT_FILE, legacyBackup, fs.constants.COPYFILE_EXCL);
      webhookVaultNeedsMigration = true;
    }
  } else clear = decrypt(webhookVaultKey());
  const value = JSON.parse(clear.toString('utf8'));
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
let webhookVault = {};
let webhookVaultHealthy = true;
try {
  webhookVault = readWebhookVault();
  if (webhookVaultNeedsMigration) persistWebhookVault();
} catch (err) {
  webhookVaultHealthy = false;
  console.error('FATAL: webhook vault could not be opened. Credential changes are disabled to protect the existing vault:', err.message);
}
function assertWebhookVaultHealthy() {
  if (!webhookVaultHealthy) {
    const error = new Error('The encrypted webhook vault could not be opened. No credential changes are allowed because saving could destroy the existing credentials. Restore the original desktop configuration or a known-good backup first.');
    error.code = 'WEBHOOK_VAULT_UNAVAILABLE';
    throw error;
  }
}
function persistWebhookVault() {
  assertWebhookVaultHealthy();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', webhookVaultKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(webhookVault), 'utf8'), cipher.final()]);
  const envelope = JSON.stringify({ version:1, iv:iv.toString('base64'), tag:cipher.getAuthTag().toString('base64'), data:encrypted.toString('base64') });
  const temp = WEBHOOK_VAULT_FILE + '.tmp';
  fs.writeFileSync(temp, envelope, { mode:0o600 });
  fs.renameSync(temp, WEBHOOK_VAULT_FILE);
}
function webhookCredential(name) {
  return String(webhookVault[name] || process.env[name] || '').trim();
}
function validWebhookEnvName(name) {
  return /^[A-Za-z][A-Za-z0-9_]{1,72}$/.test(String(name || ''));
}

function persistExperienceRegistry() {
  const temp = EXPERIENCE_REGISTRY_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify({ defaultExperience: experienceConfig.defaultExperience, experiences }, null, 2), { mode: 0o600 });
  fs.renameSync(temp, EXPERIENCE_REGISTRY_FILE);
}
try {
  if (fs.existsSync(EXPERIENCE_REGISTRY_FILE)) {
    const registry = JSON.parse(fs.readFileSync(EXPERIENCE_REGISTRY_FILE, 'utf8'));
    if (!registry || !Array.isArray(registry.experiences)) throw new Error('Invalid experience registry.');
    for (const saved of registry.experiences) {
      if (!saved || !/^[a-z0-9][a-z0-9-]{1,59}$/.test(String(saved.id || '')) || !Array.isArray(saved.hosts) || !Array.isArray(saved.shows)) continue;
      const existing = experiences.find(x => x.id === saved.id);
      if (existing) Object.assign(existing, saved); else experiences.push(saved);
    }
  }
} catch (err) { console.error('Could not load experience registry; using checked-in defaults:', err.message); }
const EXPERIENCE_SETTINGS_FILE = path.join(DATA_DIR, 'experience-settings.json');
let experienceSettings = {};
try { experienceSettings = JSON.parse(fs.readFileSync(EXPERIENCE_SETTINGS_FILE, 'utf8')); } catch {}
function applyExperienceSettings() {
  for (const experience of experiences) {
    const saved = experienceSettings[experience.id];
    if (!saved || typeof saved !== 'object') continue;
    for (const key of ['name','tagline','welcomeMessage','sectionTitle','touchBanner','footerMessage','mascotLeft','mascotRight']) {
      if (typeof saved[key] === 'string') experience[key] = saved[key];
    }
    if (saved.theme && typeof saved.theme === 'object') experience.theme = { ...experience.theme, ...saved.theme };
    if (Array.isArray(saved.shows)) experience.shows = saved.shows;
  }
}
applyExperienceSettings();
function persistExperienceSettings() {
  const temp = EXPERIENCE_SETTINGS_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(experienceSettings, null, 2), { mode: 0o600 });
  fs.renameSync(temp, EXPERIENCE_SETTINGS_FILE);
}
function ownerExperienceList() {
  return experiences.filter(x => !x.archived).map(x => ({
    id:x.id,category:x.category || 'holiday',hosts:x.hosts || [],published:x.published !== false,availabilityMode:x.availabilityMode || 'legacy',availability:normalizeAvailability(x.availability),manualOpen:x.manualOpen === true,controllerId:x.controllerId || 'default',name:x.name,tagline:x.tagline,welcomeMessage:x.welcomeMessage,
    sectionTitle:x.sectionTitle,touchBanner:x.touchBanner,footerMessage:x.footerMessage,
    mascotLeft:x.mascotLeft,mascotRight:x.mascotRight,theme:x.theme || {},
    shows:x.shows.map(({id,title,subtitle,description,durationSeconds,durationLabel,artwork,webhookEnv})=>({id,title,subtitle,description,durationSeconds,durationLabel,artwork:(x.id!=='christmas' && artwork==='/artwork/show-1.webp')?'/artwork/default-show.svg':artwork,webhookEnv}))
  }));
}
function experiencePublishReadiness(experience) {
  const blockers = [];
  const warnings = [];
  const add = message => blockers.push(message);
  if (!experience || experience.archived) return { ready:false, blockers:['Experience not found or archived.'], warnings };

  const name = String(experience.name || '').trim();
  if (!name || name.length > 80) add('Add a valid experience name (1–80 characters).');
  if (!String(experience.tagline || '').trim()) add('Add an experience tagline.');

  const hosts = Array.isArray(experience.hosts) ? experience.hosts : [];
  const publicHosts = hosts.filter(host => {
    const value = String(host || '').trim().toLowerCase();
    return value && value !== 'localhost' && value !== '127.0.0.1' && value !== '::1' &&
      !value.endsWith('.localhost') && !value.endsWith('.local') &&
      !value.endsWith('.example') && value !== 'example.com' && value.endsWith('.example.com') === false && value !== 'www.example.com' &&
      /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/.test(value) && value.includes('.') &&
      !value.split('.').some(label => !label || label.length > 63 || label.startsWith('-') || label.endsWith('-'));
  });
  if (!publicHosts.length) add('Add a real public hostname. Localhost and example/test placeholder domains do not count.');

  const controller = controllers.find(item => item.id === String(experience.controllerId || 'default'));
  if (!controller) add('Assign an existing playback controller to this experience.');
  else {
    if (!String(controller.host || '').trim()) add('The assigned controller needs a host or IP address.');
    if (!Number.isInteger(Number(controller.port)) || Number(controller.port) < 1 || Number(controller.port) > 65535) add('The assigned controller needs a valid port (1–65535).');
  }

  const shows = Array.isArray(experience.shows) ? experience.shows : [];
  if (!shows.length) add('Add at least one show to the catalog.');
  if (shows.length > 30) add('The catalog cannot contain more than 30 shows.');
  const ids = new Set();
  for (const [index, show] of shows.entries()) {
    const label = String(show.title || '').trim() || 'Show ' + (index + 1);
    const id = String(show.id || '').trim();
    if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(id) || ids.has(id)) add(label + ': give this show a unique valid ID.');
    ids.add(id);
    if (!String(show.title || '').trim()) add('Show ' + (index + 1) + ': add a title.');
    const duration = Number(show.durationSeconds);
    if (!Number.isInteger(duration) || duration < 1 || duration > 3600) add(label + ': set a duration between 1 and 3,600 seconds.');

    const envName = String(show.webhookEnv || '').trim();
    if (!validWebhookEnvName(envName)) add(label + ': configure a valid webhook variable mapping (start with a letter; use letters, numbers or underscores).');
    else if (!webhookCredential(envName)) add(label + ': missing credential for ' + envName + '.');

    const artwork = String(show.artwork || '').trim();
    if (!/^\/artwork\/(?:[a-z0-9][a-z0-9-]{1,59}\/)?[a-zA-Z0-9._-]+\.(svg|webp|png|jpg|jpeg)$/i.test(artwork)) {
      add(label + ': choose valid artwork under /artwork/.');
    } else {
      const relative = artwork.slice('/artwork/'.length);
      const userPath = path.resolve(USER_ARTWORK_DIR, relative);
      const publicPath = path.resolve(PUBLIC, artwork.slice(1));
      const inUserDir = userPath.startsWith(USER_ARTWORK_DIR + path.sep);
      const inPublicDir = publicPath.startsWith(PUBLIC + path.sep);
      if (!(inUserDir && fs.existsSync(userPath)) && !(inPublicDir && fs.existsSync(publicPath))) add(label + ': artwork file could not be found.');
    }
  }

  if (process.env.PLAYBACK_MODE === 'simulate') warnings.push('Playback is in simulation mode. Guest requests will not trigger a physical controller.');
  if (!hosts.length) warnings.push('No hostname is configured yet.');
  return { ready:blockers.length === 0, blockers, warnings };
}

function validateExperienceUpdate(body) {
  const experience = experiences.find(x => x.id === body.experienceId);
  if (!experience || experience.archived) throw new Error('Unknown experience.');
  const textFields = ['name','tagline','welcomeMessage','sectionTitle','touchBanner','footerMessage','mascotLeft','mascotRight'];
  const result = {};
  for (const key of textFields) {
    const value = String(body[key] ?? '').trim();
    if (!value || value.length > (key === 'welcomeMessage' || key === 'footerMessage' ? 240 : 100)) throw new Error('Please complete each branding field (maximum 100 characters, or 240 for messages).');
    result[key] = value;
  }
  const theme = body.theme || {};
  const color = value => /^#[0-9a-fA-F]{6}$/.test(String(value || ''));
  if (!color(theme.primary) || !color(theme.background) || !color(theme.accent)) throw new Error('Theme colors must be six-digit hex colors, such as #ff8800.');
  result.theme = { primary:theme.primary, background:theme.background, accent:theme.accent };
  if (!Array.isArray(body.shows) || body.shows.length > 30) throw new Error('A catalog can contain up to 30 shows.');
  const ids = new Set();
  result.shows = body.shows.map(show => {
    const id = String(show.id || '').trim();
    const title = String(show.title || '').trim();
    const durationSeconds = Number(show.durationSeconds);
    const webhookEnv = String(show.webhookEnv || '').trim();
    const artwork = String(show.artwork || '').trim();
    if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(id) || ids.has(id)) throw new Error('Each show needs a unique lowercase ID using letters, numbers, and hyphens.');
    ids.add(id);
    if (!title || title.length > 80) throw new Error('Each show needs a title of 1–80 characters.');
    if (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 3600) throw new Error('Show duration must be between 1 and 3,600 seconds.');
    if (!validWebhookEnvName(webhookEnv)) throw new Error('Webhook mapping must start with a letter and contain only letters, numbers or underscores.');
    if (!/^\/artwork\/(?:[a-z0-9][a-z0-9-]{1,59}\/)?[a-zA-Z0-9._-]+\.(svg|webp|png|jpg|jpeg)$/.test(artwork)) throw new Error('Artwork must use a valid file path under /artwork/.');
    const durationLabel = Math.floor(durationSeconds / 60) + ':' + String(durationSeconds % 60).padStart(2,'0');
    const short = (value, max) => String(value || '').trim().slice(0,max);
    return { id,title,subtitle:short(show.subtitle,100),description:short(show.description,240),durationSeconds,durationLabel,artwork,webhookEnv };
  });
  return { experience, result };
}
let state = initialState();
try { state = { ...initialState(), ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) }; } catch {}
function persist() { fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2)); }
let controllers = [{id:'default',name:'Primary IllumiBot controller',host:ILLUMIBOT_HOST,port:ILLUMIBOT_PORT,type:'illumibot'}];
try { const saved=JSON.parse(fs.readFileSync(CONTROLLERS_FILE,'utf8')); if(Array.isArray(saved)&&saved.length) controllers=saved; } catch {}
function persistControllers(){const temp=CONTROLLERS_FILE+'.tmp';fs.writeFileSync(temp,JSON.stringify(controllers,null,2),{mode:0o600});fs.renameSync(temp,CONTROLLERS_FILE);}
let geofence = null;
try { geofence = JSON.parse(fs.readFileSync(GEOFENCE_FILE, 'utf8')); } catch {}
function persistGeofence() { fs.writeFileSync(GEOFENCE_FILE, JSON.stringify(geofence, null, 2), { mode: 0o600 }); }
function distanceMeters(aLat, aLon, bLat, bLon) {
  const rad = n => n * Math.PI / 180;
  const dLat = rad(bLat - aLat), dLon = rad(bLon - aLon);
  const x = Math.sin(dLat/2)**2 + Math.cos(rad(aLat))*Math.cos(rad(bLat))*Math.sin(dLon/2)**2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1-x));
}
// A restart during the short trigger handshake is ambiguous; never fire it again automatically.
for (const item of state.queue) { if (item.status === 'starting') { item.status = 'error'; item.error = 'Server restarted while the trigger was being sent. Check IllumiBot before retrying.'; } }
function json(res, status, body, headers = {}) { res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'same-origin', ...headers }); res.end(JSON.stringify(body)); }
function readBody(req, maxBytes = 32768) { return new Promise((resolve, reject) => { let s=''; req.on('data', c => { s += c; if (s.length > maxBytes) reject(new Error('Request too large')); }); req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error('Invalid JSON')); } }); req.on('error', reject); }); }
function clientIp(req) { return req.socket.remoteAddress || 'unknown'; } // Do not trust forwarded headers unless a trusted proxy is explicitly configured.
function hash(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function cookieMap(req) { return Object.fromEntries((req.headers.cookie || '').split(';').map(x=>x.trim()).filter(Boolean).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),decodeURIComponent(x.slice(i+1))];})); }
function makeSession() { const payload = `${Date.now()}.${crypto.randomBytes(24).toString('hex')}`; const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex'); return `${payload}.${sig}`; }
function isAdmin(req) {
  if (!SESSION_SECRET) return false;
  const token = cookieMap(req).beck_admin; if (!token) return false;
  const parts = token.split('.'); if (parts.length !== 3) return false;
  const payload = `${parts[0]}.${parts[1]}`;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  if (parts[2].length !== expected.length || !crypto.timingSafeEqual(Buffer.from(parts[2]), Buffer.from(expected))) return false;
  const created = Number(parts[0]); return Number.isFinite(created) && Date.now() - created < 12 * 60 * 60 * 1000;
}
function localMinutes() {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(new Date());
  const hour = Number(p.find(x=>x.type==='hour')?.value ?? 0);
  const minute = Number(p.find(x=>x.type==='minute')?.value ?? 0);
  return hour * 60 + minute;}

function requestWindowOpen(experience) {
  if (!experience) return false;
  if (process.env.PLAYBACK_MODE === 'simulate' && process.env.TEST_REQUESTS_ALWAYS_OPEN === 'true') return true;
  const mode = experience.availabilityMode || 'legacy';
  if (mode === 'legacy') {
    if (process.env.REQUESTS_ALWAYS_OPEN === 'true') return true;
    const minutes = localMinutes();
    return minutes >= 1005 && minutes < 1320;
  }
  return availabilityWindowOpen(experience, new Date());
}

function cleanQueue() { const cutoff = Date.now() - 24*60*60*1000; state.history = state.history.filter(x => Date.parse(x.requestedAt) > cutoff).slice(-100); }
function safeQueue(experienceId) { return state.queue.filter(x => !experienceId || (x.experienceId || defaultExperience.id) === experienceId).map(({id,experienceId,showId,title,durationLabel,requestedAt,status})=>({id,experienceId,showId,title,durationLabel,requestedAt,status})); }
function publicStatus(experience) {
  const experienceId = experience?.id;
  const visibleQueue = safeQueue(experienceId);
  const active = state.queue.find(x => x.id === state.activeRequestId && (!experienceId || (x.experienceId || defaultExperience.id) === experienceId));
  return { testMode: process.env.PLAYBACK_MODE === 'simulate' && process.env.TEST_BYPASS_GEOFENCE === 'true', paused: state.paused, acceptingRequests: !state.paused && requestWindowOpen(experience), requestWindowOpen: requestWindowOpen(experience), geofenceEnabled: !!(geofence && Number.isFinite(geofence.latitude) && Number.isFinite(geofence.longitude)), geofenceRadiusFeet: geofenceRadiusFeet(), queue: visibleQueue, queueLength: visibleQueue.length, queueLimit: MAX_QUEUE, activeShow: active ? { id: active.id, title: active.title, estimatedEndAt: active.estimatedEndAt } : null, message: state.paused ? 'Guest requests are temporarily paused.' : requestWindowOpen(experience) ? (experience?.welcomeMessage || 'Pick a show and make a little magic!') : 'Guest requests are currently closed.' };
}
function safeShows(experience) { return (experience?.shows || []).map(({id,title,subtitle,description,durationSeconds,durationLabel,artwork})=>({id,title,subtitle,description,durationSeconds,durationLabel,artwork:(experience?.id!=='christmas' && artwork==='/artwork/show-1.webp')?'/artwork/default-show.svg':artwork})); }

let playbackTimer = null;
let workerBusy = false;
function fireIllumiBotTrigger(token, controller = controllers[0]) {
  if (process.env.PLAYBACK_MODE === 'simulate') return Promise.resolve({success:true,simulated:true});
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: controller.host,
      port: controller.port,
      path: `/triggers/${encodeURIComponent(token)}`,
      method: 'POST',
      rejectUnauthorized: false,
      timeout: 15000,
      headers: { 'Content-Length': '0' }
    }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        let parsed = {};
        try { parsed = body ? JSON.parse(body) : {}; } catch {}
        if (res.statusCode >= 200 && res.statusCode < 300 && parsed.success !== false) resolve(parsed);
        else reject(new Error(`IllumiBot trigger returned HTTP ${res.statusCode}: ${body.slice(0,250)}`));
      });
    });
    req.on('timeout', () => req.destroy(new Error('IllumiBot trigger timed out.')));
    req.on('error', reject);
    req.end();
  });
}
function schedulePlaybackFinish(item) {
  if (playbackTimer) clearTimeout(playbackTimer);
  const remaining = Math.max(1000, Date.parse(item.estimatedEndAt) - Date.now());
  playbackTimer = setTimeout(() => {
    playbackTimer = null;
    const active = state.queue.find(x => x.id === state.activeRequestId);
    if (!active) { state.activeRequestId = null; persist(); processQueue(); return; }
    state.history.push({ ...active, status: 'completed', completedAt: new Date().toISOString() });
    state.queue = state.queue.filter(x => x.id !== active.id);
    state.activeRequestId = null;
    cleanQueue(); persist(); processQueue();
  }, remaining);
}
async function processQueue() {
  if (workerBusy) return;
  workerBusy = true;
  try {
    if (state.activeRequestId) {
      const active = state.queue.find(x => x.id === state.activeRequestId);
      if (!active) { state.activeRequestId = null; persist(); }
      else { schedulePlaybackFinish(active); return; }
    }
    const item = state.queue[0];
    if (!item || item.status !== 'waiting') return;
    const experience = experiences.find(x => x.id === (item.experienceId || defaultExperience.id)) || defaultExperience;
    const show = experience.shows.find(x => x.id === item.showId);
    const envName = item.webhookEnv || (show && show.webhookEnv);
    const token = envName && webhookCredential(envName);
    const controller = controllers.find(x=>x.id===(item.controllerId||experience.controllerId||'default')) || controllers[0];
    if (!token && process.env.PLAYBACK_MODE !== 'simulate') {
      item.status = 'error'; item.error = `Missing ${envName || 'show webhook'} in .env`;
      persist(); return;
    }
    item.status = 'starting'; item.error = null; persist();
    try {
      await fireIllumiBotTrigger(token, controller);
      item.status = 'playing';
      item.startedAt = new Date().toISOString();
      item.estimatedEndAt = new Date(Date.now() + (Number(item.durationSeconds) + PLAYBACK_BUFFER_MS / 1000) * 1000).toISOString();
      state.activeRequestId = item.id;
      persist(); schedulePlaybackFinish(item);
    } catch (err) {
      item.status = 'error'; item.error = String(err.message || err).slice(0,300);
      state.activeRequestId = null; persist();
    }
  } finally { workerBusy = false; }
}

function serveStatic(req,res) {
  let pathname; try { pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname); } catch { return json(res,400,{error:'Bad URL'}); }
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let file;
  if (pathname.startsWith('/artwork/')) {
    const artworkRelative = pathname.slice('/artwork/'.length);
    const overrideFile = path.resolve(USER_ARTWORK_DIR, artworkRelative);
    if (!overrideFile.startsWith(USER_ARTWORK_DIR + path.sep)) return json(res,403,{error:'Forbidden'});
    file = fs.existsSync(overrideFile) ? overrideFile : path.resolve(PUBLIC, relative);
  } else {
    file = path.resolve(PUBLIC, relative);
  }
  if (!file.startsWith(PUBLIC + path.sep) && !file.startsWith(USER_ARTWORK_DIR + path.sep)) return json(res,403,{error:'Forbidden'});
  fs.readFile(file,(err,data)=>{ if(err)return json(res,404,{error:'Not found'}); const ext=path.extname(file).toLowerCase(); const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg'}; res.writeHead(200,{'Content-Type':types[ext]||'application/octet-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'"}); res.end(data); });
}

const rate = new Map();
const loginAttempts = new Map();
const server = http.createServer(async (req,res)=>{
  const url = new URL(req.url,'http://localhost');
  let experience = resolveExperience(req);
  if (url.searchParams.has('experience')) {
    const requestedId = url.searchParams.get('experience');
    const requestedExperience = process.env.PLAYBACK_MODE === 'simulate'
      ? experiences.find(x => x.id === requestedId && !x.archived)
      : null;
    if (!requestedExperience) {
      res.writeHead(404, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'same-origin'
      });
      return res.end(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Experience Not Found</title>
<style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#101827;color:#fff;font-family:Arial,sans-serif;text-align:center}
main{max-width:520px;padding:40px 24px}h1{font-size:clamp(2rem,6vw,3rem);margin:0 0 14px}p{color:#cbd5e1;line-height:1.6}
</style>
</head>
<body><main><h1>Experience Not Found</h1><p>This link may be incorrect or the experience is no longer available. Please check the link or contact your host.</p></main></body>
</html>`);
    }
    experience = requestedExperience;
  }
  try {
    if (url.pathname === '/api/experiences' && req.method === 'GET') {
      const list = experiences.filter(x=>!x.archived && x.published !== false).map(x=>({id:x.id,name:x.name,tagline:x.tagline,hosts:x.hosts||[],theme:x.theme||{},availabilityMode:x.availabilityMode||'legacy'}));
      return json(res,200,{experiences:list,testMode:process.env.PLAYBACK_MODE==='simulate'});
    }
    if (url.pathname === '/experiences' && req.method === 'GET') { req.url='/experiences.html'; return serveStatic(req,res); }
    if (!experience && !url.pathname.startsWith('/api/admin/') && url.pathname !== '/owner.html' && url.pathname !== '/owner.js' && url.pathname !== '/experiences.html' && url.pathname !== '/experiences.js' && url.pathname !== '/styles.css' && !url.pathname.startsWith('/artwork/')) {
      if (url.pathname === '/' && isCentralHost(req)) { req.url='/experiences.html'; return serveStatic(req,res); }
      if (url.pathname.startsWith('/api/')) return json(res,404,{error:'No experience is configured for this hostname.'});
      return json(res,404,{error:'This hostname is not configured.'});
    }
    if (experience && experience.archived) return json(res,404,{error:'This experience is unavailable.'});
    if (experience && experience.published === false && ['/api/site','/api/shows','/api/status','/api/requests'].includes(url.pathname) && !(process.env.PLAYBACK_MODE === 'simulate' && url.searchParams.get('experience') === experience.id)) return json(res,404,{error:'This experience is not published yet.'});
    if (req.method==='GET' && url.pathname==='/api/site') return json(res,200,{id:experience.id,name:experience.name,tagline:experience.tagline,welcomeMessage:experience.welcomeMessage,sectionTitle:experience.sectionTitle,touchBanner:experience.touchBanner,footerMessage:experience.footerMessage,mascotLeft:experience.mascotLeft,mascotRight:experience.mascotRight,theme:experience.theme || {},availabilityMode:experience.availabilityMode||'legacy'});
    if (req.method==='GET' && url.pathname==='/api/shows') return json(res,200,{shows:safeShows(experience)});
    if (req.method==='GET' && url.pathname==='/api/status') return json(res,200,publicStatus(experience));
    if (req.method==='POST' && url.pathname==='/api/requests') {
      if (!requestWindowOpen(experience)) return json(res,403,{error:'Requests are currently closed for this experience.'});
      if (state.paused) return json(res,423,{error:'Guest requests are paused right now.'});
      cleanQueue();
      if (state.queue.length >= MAX_QUEUE) return json(res,429,{error:'The request queue is full. Please try again in a little while.'});
      const body=await readBody(req), show=experience.shows.find(s=>s.id===body.showId);
      if (!show) return json(res,400,{error:'Please choose one of the available shows.'});
      const testBypass = process.env.PLAYBACK_MODE === 'simulate' && process.env.TEST_BYPASS_GEOFENCE === 'true';
      if (!testBypass) {
        if (!geofence || !Number.isFinite(geofence.latitude) || !Number.isFinite(geofence.longitude)) return json(res,503,{error:'The show-request location has not been set up yet. Please let the host know.'});
        const loc=body.location || {};
        const lat=Number(loc.latitude), lon=Number(loc.longitude), accuracy=Number(loc.accuracy);
        if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) return json(res,400,{error:'Please allow location access so we can confirm you are nearby.'});
        if (!Number.isFinite(accuracy) || accuracy > MAX_GPS_ACCURACY_METERS) return json(res,403,{error:'We could not get an accurate location. Please try again outdoors with location services enabled.'});
        if (distanceMeters(lat, lon, geofence.latitude, geofence.longitude) > geofenceRadiusFeet() * 0.3048) return json(res,403,{error:`You need to be within ${geofenceRadiusFeet()} feet of the show to request a song.`});
      }
      const device=String(body.deviceId||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80);
      if (device.length < 16) return json(res,400,{error:'Please refresh the page and try again.'});
      const key=hash(clientIp(req)+'|'+device), now=Date.now(), previous=rate.get(key)||[];
      const recent=previous.filter(t=>now-t<24*60*60*1000);
      if (recent.length >= REQUESTS_PER_DEVICE_PER_NIGHT) return json(res,429,{error:'You have reached tonight’s request limit. Thanks for joining us!'});
      if (recent.length && now-recent[recent.length-1] < COOLDOWN_MS) return json(res,429,{error:'Please wait two minutes before making another request.'});
      rate.set(key,[...recent,now]);
      const item={id:crypto.randomUUID(),experienceId:experience.id,controllerId:experience.controllerId||'default',showId:show.id,webhookEnv:show.webhookEnv,title:show.title,durationSeconds:show.durationSeconds,durationLabel:show.durationLabel,requestedAt:new Date().toISOString(),status:'waiting'};
      state.queue.push(item); persist(); processQueue();
      return json(res,201,{ok:true,request:{id:item.id,title:item.title,durationLabel:item.durationLabel,position:state.queue.length},status:publicStatus(experience)});
    }
    if (req.method==='POST' && url.pathname==='/api/admin/login') {
      if (!ADMIN_PIN || !SESSION_SECRET) return json(res,503,{error:'Owner access has not been configured.'});

      const now = Date.now();
      const ip = clientIp(req);
      let attempt = loginAttempts.get(ip);

      if (attempt && now < attempt.lockedUntil) {
        return json(res,429,{error:'Too many incorrect attempts. Please try again in 15 minutes.'});
      }

      if (!attempt || now - attempt.windowStarted >= 15 * 60 * 1000) {
        attempt = { failures: 0, windowStarted: now, lockedUntil: 0 };
        loginAttempts.set(ip, attempt);
      }

      const body = await readBody(req);
      const pin = String(body.pin || '');
      const a = Buffer.from(pin);      const b = Buffer.from(ADMIN_PIN);

      if (a.length !== b.length || !crypto.timingSafeEqual(a,b)) {
        attempt.failures++;
        if (attempt.failures >= 5) attempt.lockedUntil = now + 15 * 60 * 1000;
        loginAttempts.set(ip, attempt);
        return json(res,401,{error:'That passcode was not accepted.'});
      }

      loginAttempts.delete(ip);
      const token = makeSession();
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return json(res,200,{ok:true},{'Set-Cookie':`beck_admin=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secure}`});
    }
    if (req.method==='POST' && url.pathname==='/api/admin/logout') {
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return json(res,200,{ok:true},{'Set-Cookie':`beck_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`});
    }
    if (url.pathname.startsWith('/api/admin/')) {
      if (!isAdmin(req)) return json(res,401,{error:'Owner sign-in required.'});
      if (req.method==='POST' && url.pathname==='/api/admin/backup/restore') {
        assertWebhookVaultHealthy();
        const body = await readBody(req, 36 * 1024 * 1024);
        const password = String(body.password || '');
        const encoded = String(body.archive || '');
        if (!encoded || encoded.length > 34 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return json(res,400,{error:'Choose a valid Beck Family Spectacular backup file.'});
        const archive = Buffer.from(encoded, 'base64');
        if (archive.length > MAX_ARCHIVE_BYTES) return json(res,400,{error:'Backup file is larger than the 25 MB limit.'});
        const opened = openBackup(archive, password);
        if (!Object.prototype.hasOwnProperty.call(opened.files, 'webhook-credentials.json')) return json(res,400,{error:'This backup does not contain its encrypted webhook credential payload.'});
        const credentialData = JSON.parse(opened.files['webhook-credentials.json'].toString('utf8'));
        validateWebhookCredentials(credentialData);
        const portableFiles = {...opened.files};
        delete portableFiles['webhook-credentials.json'];
        const checked = validatePortableFiles(opened.files);
        if (!checked.parsed['experiences.json'] || !checked.parsed['experience-settings.json'] || !checked.parsed['controllers.json']) throw new Error('Backup is missing required application settings.');
        // Prepare every in-memory value before changing disk or the webhook vault.
        const registry = checked.parsed['experiences.json'];
        if (!Array.isArray(registry.experiences) || registry.experiences.length < 1) throw new Error('Backup must contain at least one experience.');
        const nextExperiences = registry.experiences.map(saved => ({...saved}));
        const nextDefaultExperienceId = registry.defaultExperience || nextExperiences[0].id;
        const nextDefaultExperience = nextExperiences.find(item => item.id === nextDefaultExperienceId);
        if (!nextDefaultExperience) throw new Error('Backup default experience does not exist in its experience registry.');
        const nextExperienceSettings = checked.parsed['experience-settings.json'];
        for (const experience of nextExperiences) {
          const saved = nextExperienceSettings[experience.id];
          if (!saved || typeof saved !== 'object' || Array.isArray(saved)) continue;
          for (const key of ['name','tagline','welcomeMessage','sectionTitle','touchBanner','footerMessage','mascotLeft','mascotRight']) {
            if (typeof saved[key] === 'string') experience[key] = saved[key];
          }
          if (saved.theme && typeof saved.theme === 'object' && !Array.isArray(saved.theme)) experience.theme = { ...(experience.theme || {}), ...saved.theme };
          if (Array.isArray(saved.shows)) experience.shows = saved.shows;
        }
        const nextState = checked.parsed['queue.json'] ? {...initialState(), ...checked.parsed['queue.json']} : initialState();
        const nextControllers = checked.parsed['controllers.json'];
        const nextGeofence = Object.prototype.hasOwnProperty.call(checked.parsed, 'geofence.json') ? checked.parsed['geofence.json'] : null;
        const oldVault = webhookVault;
        const oldVaultFile = fs.existsSync(WEBHOOK_VAULT_FILE) ? fs.readFileSync(WEBHOOK_VAULT_FILE) : null;
        try {
          webhookVault = credentialData;
          persistWebhookVault();
          applyBackupFiles(DATA_DIR, portableFiles);
        } catch (error) {
          webhookVault = oldVault;
          try {
            if (oldVaultFile) {
              const rollbackTemp = WEBHOOK_VAULT_FILE + '.rollback';
              fs.writeFileSync(rollbackTemp, oldVaultFile, {mode:0o600});
              fs.renameSync(rollbackTemp, WEBHOOK_VAULT_FILE);
            } else fs.rmSync(WEBHOOK_VAULT_FILE, {force:true});
          } catch (rollbackError) {
            webhookVaultHealthy = false;
            throw new Error(error.message + ' The previous webhook vault could not be restored; credential changes have been disabled.');
          }
          throw error;
        }
        state = nextState;
        controllers = nextControllers;
        geofence = nextGeofence;
        experiences.splice(0, experiences.length, ...nextExperiences);
        experienceConfig.defaultExperience = nextDefaultExperienceId;
        experienceSettings = nextExperienceSettings;
        defaultExperience = nextDefaultExperience;
        return json(res,200,{ok:true,restoredFiles:Object.keys(portableFiles).length + 1,restartRequired:false});
      }
      if (req.method==='POST' && url.pathname==='/api/admin/backup/export') {
        assertWebhookVaultHealthy();
        const body = await readBody(req, 4096);
        const password = String(body.password || '');
        const files = {};
        for (const file of ['queue.json','experiences.json','experience-settings.json','controllers.json','geofence.json']) {
          const full = path.join(DATA_DIR, file);
          if (fs.existsSync(full)) files[file] = fs.readFileSync(full);
        }
        files['experiences.json'] ||= Buffer.from(JSON.stringify({defaultExperience:experienceConfig.defaultExperience,experiences}, null, 2));
        files['experience-settings.json'] ||= Buffer.from(JSON.stringify(experienceSettings, null, 2));
        files['controllers.json'] ||= Buffer.from(JSON.stringify(controllers, null, 2));
        files['queue.json'] ||= Buffer.from(JSON.stringify(state, null, 2));
        files['webhook-credentials.json'] = Buffer.from(JSON.stringify(webhookVault, null, 2));
        if (fs.existsSync(USER_ARTWORK_DIR)) {
          const walk = (dir, prefix='artwork') => {
            for (const entry of fs.readdirSync(dir, {withFileTypes:true})) {
              const full = path.join(dir, entry.name), relative = prefix + '/' + entry.name;
              if (entry.isSymbolicLink()) throw new Error('Artwork backup cannot include symbolic links.');
              if (entry.isDirectory()) walk(full, relative);
              else if (entry.isFile() && /\\.(png|jpe?g|webp)$/i.test(entry.name)) files[relative] = fs.readFileSync(full);
            }
          };
          walk(USER_ARTWORK_DIR);
        }
        const validated = validatePortableFiles(files);
        validateWebhookCredentials(webhookVault);
        const archive = createBackup(files, password, {app:'Beck Family Spectacular',version:1});
        res.writeHead(200, {'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="beck-family-spectacular-backup.bfsbackup"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
        return res.end(archive);
      }
      if (req.method==='POST' && url.pathname==='/api/admin/artwork/upload') {
        const body=await readBody(req,5*1024*1024),experienceId=String(body.experienceId||''),mime=String(body.mime||''),encoded=String(body.data||'').replace(/^data:[^,]*;base64,/,'');
        if(!experiences.some(x=>x.id===experienceId&&!x.archived))return json(res,400,{error:'Choose a valid experience before uploading artwork.'});
        if(!['image/png','image/jpeg','image/webp'].includes(mime)||!encoded||!/^[A-Za-z0-9+/]+=*$/.test(encoded))return json(res,400,{error:'Upload a PNG, JPEG or WebP image.'});
        const buffer=Buffer.from(encoded,'base64');
        if(!buffer.length||buffer.length>3*1024*1024)return json(res,400,{error:'Artwork must be smaller than 3 MB.'});
        const valid=(mime==='image/png'&&buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))||(mime==='image/jpeg'&&buffer[0]===255&&buffer[1]===216&&buffer[2]===255)||(mime==='image/webp'&&buffer.toString('ascii',0,4)==='RIFF'&&buffer.toString('ascii',8,12)==='WEBP');
        if(!valid)return json(res,400,{error:'The uploaded file does not match its image type.'});
        const ext=mime==='image/png'?'png':mime==='image/jpeg'?'jpg':'webp',filename='custom-'+crypto.randomUUID()+'.'+ext;
        const artworkDir=path.join(USER_ARTWORK_DIR,experienceId);fs.mkdirSync(artworkDir,{recursive:true});fs.writeFileSync(path.join(artworkDir,filename),buffer,{mode:0o644});
        return json(res,201,{ok:true,artwork:'/artwork/'+experienceId+'/'+filename});
      }
      if (req.method==='GET' && url.pathname==='/api/admin/experience/templates') return json(res,200,{templates:experienceTemplates.map(({id,name,category,description})=>({id,name,category,description}))});
      if (req.method==='GET' && url.pathname==='/api/admin/experiences') return json(res,200,{experiences:ownerExperienceList(),archived:experiences.filter(x=>x.archived).map(x=>({id:x.id,name:x.name,tagline:x.tagline}))});

      if (req.method==='GET' && url.pathname==='/api/admin/webhooks') {
        const names = [...new Set(experiences.flatMap(exp => (exp.shows || []).map(show => String(show.webhookEnv || '')).filter(validWebhookEnvName)))].sort();
        return json(res,200,{webhooks:names.map(name=>({name,configured:!!webhookCredential(name),source:webhookVault[name]?'vault':process.env[name]?'environment':'missing'}))});
      }
      if (req.method==='POST' && url.pathname==='/api/admin/webhooks/save') {
        const body=await readBody(req,16384), name=String(body.name||'').trim(), credential=String(body.credential||'').trim();
        if(!validWebhookEnvName(name))return json(res,400,{error:'Use a variable name beginning WEBHOOK_ with uppercase letters, numbers or underscores.'});
        if(!credential || credential.length>2048 || /[\\r\\n]/.test(credential))return json(res,400,{error:'Enter a valid webhook credential (maximum 2,048 characters, one line).'});
        const previousCredential = webhookVault[name];
        try {
          assertWebhookVaultHealthy();
          webhookVault[name]=credential;persistWebhookVault();
        } catch (err) {
          if (previousCredential === undefined) delete webhookVault[name]; else webhookVault[name] = previousCredential;
          return json(res,503,{error:err.message,code:err.code||'WEBHOOK_VAULT_WRITE_FAILED'});
        }
        return json(res,200,{ok:true,name,configured:true});
      }
      if (req.method==='POST' && url.pathname==='/api/admin/webhooks/delete') {
        const body=await readBody(req), name=String(body.name||'').trim();
        if(!validWebhookEnvName(name))return json(res,400,{error:'Invalid webhook variable name.'});
        try {
          assertWebhookVaultHealthy();
          delete webhookVault[name];persistWebhookVault();
        } catch (err) {
          return json(res,503,{error:err.message,code:err.code||'WEBHOOK_VAULT_WRITE_FAILED'});
        }
        return json(res,200,{ok:true,name,configured:!!String(process.env[name]||'').trim()});
      }
      if (req.method==='GET' && url.pathname==='/api/admin/controllers') return json(res,200,{controllers});
      if (req.method==='POST' && url.pathname==='/api/admin/controllers/save') {
        const body=await readBody(req), incoming=body.controllers;
        if(!Array.isArray(incoming)||incoming.length<1||incoming.length>20)return json(res,400,{error:'Configure between one and 20 controllers.'});
        const ids=new Set();
        try {
          controllers=incoming.map(c=>{
            const id=String(c.id||'').trim().toLowerCase(),name=String(c.name||'').trim(),host=String(c.host||'').trim(),port=Number(c.port);
            if(!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)||ids.has(id))throw new Error('Controller IDs must be unique lowercase letters, numbers and hyphens.');
            ids.add(id);
            if(!name||name.length>80||!host||host.length>253||/[\s/]/.test(host)||!Number.isInteger(port)||port<1||port>65535)throw new Error('Each controller needs a name, hostname or IP, and valid port.');
            return {id,name,host,port,type:'illumibot'};
          });
          for(const exp of experiences)if(!controllers.some(c=>c.id===exp.controllerId))exp.controllerId=controllers[0].id;
          persistControllers();persistExperienceRegistry();
          return json(res,200,{ok:true,controllers});
        }catch(err){return json(res,400,{error:err.message});}
      }
      if (req.method==='POST' && url.pathname==='/api/admin/experience/hosts') {
        const body=await readBody(req), experience=experiences.find(x=>x.id===String(body.experienceId||''));
        if(!experience||experience.archived)return json(res,404,{error:'Experience not found.'});
        if(!Array.isArray(body.hosts)||body.hosts.length<1||body.hosts.length>10)return json(res,400,{error:'Add between one and ten hostnames.'});
        const hosts=body.hosts.map(h=>String(h).trim().toLowerCase());
        const valid=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
        if(hosts.some(h=>!valid.test(h))||new Set(hosts).size!==hosts.length)return json(res,400,{error:'Enter unique, valid fully qualified hostnames.'});
        if(experiences.some(x=>x.id!==experience.id&&(x.hosts||[]).some(h=>hosts.includes(String(h).toLowerCase()))))return json(res,409,{error:'A hostname is already assigned to another experience.'});
        experience.hosts=hosts;persistExperienceRegistry();
        return json(res,200,{ok:true,experience:ownerExperienceList().find(x=>x.id===experience.id)});
      }
      if (req.method==='POST' && url.pathname==='/api/admin/experience/duplicate') {
        const body=await readBody(req), source=experiences.find(x=>x.id===String(body.experienceId||''));
        const id=String(body.id||'').trim().toLowerCase(),name=String(body.name||'').trim(),host=String(body.host||'').trim().toLowerCase();
        if(!source||source.archived)return json(res,404,{error:'Source experience not found.'});
        if(!/^[a-z0-9][a-z0-9-]{1,59}$/.test(id)||experiences.some(x=>x.id===id))return json(res,400,{error:'Choose a unique URL-friendly ID.'});
        if(!name||name.length>80)return json(res,400,{error:'Experience name must be 1–80 characters.'});
        const valid=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
        if(!valid.test(host)||experiences.some(x=>(x.hosts||[]).some(h=>String(h).toLowerCase()===host)))return json(res,400,{error:'Enter a valid, unused hostname.'});
        const copy={...source,id,name,tagline:source.tagline,hosts:[host],published:false,archived:false,manualOpen:source.manualOpen===true,shows:source.shows.map(x=>({...x})),theme:{...(source.theme||{})}};
        experiences.push(copy);experienceSettings[id]={name,tagline:copy.tagline,welcomeMessage:copy.welcomeMessage,sectionTitle:copy.sectionTitle,touchBanner:copy.touchBanner,footerMessage:copy.footerMessage,mascotLeft:copy.mascotLeft,mascotRight:copy.mascotRight,theme:copy.theme,shows:copy.shows};
        persistExperienceRegistry();persistExperienceSettings();
        return json(res,201,{ok:true,experience:ownerExperienceList().find(x=>x.id===id)});
      }
      if (req.method==='POST' && url.pathname==='/api/admin/experience/restore') {
        const body=await readBody(req), experience=experiences.find(x=>x.id===String(body.experienceId||''));
        if(!experience || !experience.archived)return json(res,404,{error:'Archived experience not found.'});
        experience.archived=false;experience.published=false;persistExperienceRegistry();
        return json(res,200,{ok:true,experience:ownerExperienceList().find(x=>x.id===experience.id)});
      }
      if (req.method==='POST' && url.pathname==='/api/admin/experience/availability') {
        const body=await readBody(req), experience=experiences.find(x=>x.id===String(body.experienceId||''));
        if(!experience || experience.archived)return json(res,404,{error:'Experience not found.'});
        const mode=String(body.availabilityMode||'');
        if(!['always','scheduled','manual','legacy'].includes(mode))return json(res,400,{error:'Choose always, scheduled, manual, or legacy availability.'});
        try {
          const availability=normalizeAvailability(body.availability);
          if(mode==='scheduled' && !Object.values(availability.weekly).some(w=>w.length))return json(res,400,{error:'Add at least one weekly schedule window.'});
          if(body.manualOpen!==undefined && typeof body.manualOpen!=='boolean')throw new Error('Manual open must be true or false.');
          experience.availabilityMode=mode;experience.availability=availability;
          if(typeof body.manualOpen==='boolean')experience.manualOpen=body.manualOpen;
          if(body.controllerId!==undefined){const controllerId=String(body.controllerId);if(!controllers.some(c=>c.id===controllerId))throw new Error('Select a configured playback controller.');experience.controllerId=controllerId;}
          persistExperienceRegistry();
          return json(res,200,{ok:true,experience:ownerExperienceList().find(x=>x.id===experience.id)});
        } catch(err){return json(res,400,{error:err.message});}
      }
      if (req.method==='POST' && url.pathname==='/api/admin/experience/archive') {
        const body=await readBody(req), experience=experiences.find(x=>x.id===String(body.experienceId||''));
        if(!experience || experience.archived)return json(res,404,{error:'Experience not found.'});
        if(experience.id===defaultExperience.id)return json(res,400,{error:'The default experience cannot be archived.'});
        if(state.queue.some(x=>(x.experienceId||defaultExperience.id)===experience.id))return json(res,409,{error:'This experience still has requests in the shared queue. Clear or complete those requests first.'});
        experience.archived=true;experience.published=false;persistExperienceRegistry();delete experienceSettings[experience.id];persistExperienceSettings();
        return json(res,200,{ok:true});
      }
      if (req.method==='GET' && url.pathname==='/api/admin/experience/readiness') {
        const experience = experiences.find(x => x.id === String(url.searchParams.get('experienceId') || ''));
        if (!experience || experience.archived) return json(res,404,{error:'Experience not found.'});
        return json(res,200,{ok:true,experienceId:experience.id,...experiencePublishReadiness(experience)});
      }
      if (req.method==='POST' && url.pathname==='/api/admin/experience/publish') {
        const body=await readBody(req), experience=experiences.find(x=>x.id===String(body.experienceId||''));
        if(!experience || experience.archived)return json(res,404,{error:'Experience not found.'});
        if(typeof body.published!=='boolean')return json(res,400,{error:'A published true/false value is required.'});
        if(body.published) {
          const readiness = experiencePublishReadiness(experience);
          if(!readiness.ready) return json(res,409,{error:'This experience is not ready to publish.',blockers:readiness.blockers,warnings:readiness.warnings});
        }
        experience.published=body.published;persistExperienceRegistry();
        return json(res,200,{ok:true,experience:ownerExperienceList().find(x=>x.id===experience.id)});
      }
      if (req.method==='POST' && url.pathname==='/api/admin/experience/create') {
        const body = await readBody(req);
        const name = String(body.name || '').trim(), id = String(body.id || '').trim().toLowerCase();
        const template = experienceTemplates.find(x=>x.id===String(body.templateId||'blank')) || experienceTemplates.find(x=>x.id==='blank');
        const category = String(body.category || template.category || 'custom'), host = String(body.host || '').trim().toLowerCase();
        if (!name || name.length > 80) return json(res,400,{error:'Experience name must be 1–80 characters.'});
        if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(id) || experiences.some(x=>x.id===id)) return json(res,400,{error:'Choose a unique URL-friendly ID (2–60 lowercase letters, numbers or hyphens).'});
        if (!['holiday','seasonal','special','custom'].includes(category)) return json(res,400,{error:'Choose a valid experience category.'});
        if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host) || experiences.some(x=>(x.hosts||[]).some(h=>h.toLowerCase()===host))) return json(res,400,{error:'Enter a valid, unused hostname.'});
        const defaults = template.defaults;
        const shows = template.shows.map(show=>({...show}));
        const experience = {id,category,hosts:[host],published:false,archived:false,availabilityMode:'always',availability:normalizeAvailability({timezone:TZ,weekly:{}}),manualOpen:true,controllerId:'default',name,tagline:defaults.tagline,welcomeMessage:defaults.welcomeMessage,sectionTitle:defaults.sectionTitle,touchBanner:defaults.touchBanner,footerMessage:defaults.footerMessage,mascotLeft:defaults.mascotLeft,mascotRight:defaults.mascotRight,theme:{...defaults.theme},shows};
        experiences.push(experience);
        experienceSettings[id] = {name,tagline:experience.tagline,welcomeMessage:experience.welcomeMessage,sectionTitle:experience.sectionTitle,touchBanner:experience.touchBanner,footerMessage:experience.footerMessage,mascotLeft:experience.mascotLeft,mascotRight:experience.mascotRight,theme:experience.theme,shows:experience.shows};
        persistExperienceRegistry(); persistExperienceSettings();
        return json(res,201,{ok:true,experience:ownerExperienceList().find(x=>x.id===id)});
      }
      if (req.method==='POST' && url.pathname==='/api/admin/experience/save') {
        const body = await readBody(req);
        const { experience, result } = validateExperienceUpdate(body);
        experienceSettings[experience.id] = result;
        persistExperienceSettings();
        persistExperienceRegistry();
        for (const key of ['name','tagline','welcomeMessage','sectionTitle','touchBanner','footerMessage','mascotLeft','mascotRight','theme','shows']) experience[key] = result[key];
        return json(res,200,{ok:true,experience:ownerExperienceList().find(x=>x.id===experience.id)});
      }
      if (req.method==='GET' && url.pathname==='/api/admin/state') return json(res,200,{...publicStatus(defaultExperience),controllers:controllers.map(({id,name,host,port,type})=>({id,name,host,port,type,mode:process.env.PLAYBACK_MODE||'live'})),queue:state.queue.map(({id,experienceId,showId,title,durationLabel,requestedAt,status,error,startedAt,estimatedEndAt})=>({id,experienceId,experienceName:experiences.find(x=>x.id===experienceId)?.name || 'Christmas',showId,title,durationLabel,requestedAt,status,error,startedAt,estimatedEndAt})),history:state.history.slice(-30).reverse()});
      if (req.method==='POST' && url.pathname==='/api/admin/geofence/set') { const body=await readBody(req); const latitude=Number(body.latitude), longitude=Number(body.longitude), accuracy=Number(body.accuracy); if(!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180) return json(res,400,{error:'A valid GPS location is required.'}); if(!Number.isFinite(accuracy)||accuracy > MAX_GPS_ACCURACY_METERS) return json(res,400,{error:'GPS accuracy must be 50 meters or better. Try again outdoors.'}); geofence={...(geofence||{}),latitude,longitude,radiusFeet:geofenceRadiusFeet(),updatedAt:new Date().toISOString()}; persistGeofence(); return json(res,200,{ok:true,geofenceEnabled:true,geofenceRadiusFeet:geofenceRadiusFeet()}); }
      if (req.method==='POST' && url.pathname==='/api/admin/geofence/radius') { const body=await readBody(req); const radiusFeet=Number(body.radiusFeet); if(!Number.isInteger(radiusFeet)||radiusFeet<MIN_GEOFENCE_RADIUS_FEET||radiusFeet>MAX_GEOFENCE_RADIUS_FEET) return json(res,400,{error:`Choose a whole-number radius from ${MIN_GEOFENCE_RADIUS_FEET} to ${MAX_GEOFENCE_RADIUS_FEET} feet.`}); geofence={...(geofence||{}),radiusFeet,updatedAt:new Date().toISOString()}; persistGeofence(); return json(res,200,{ok:true,geofenceRadiusFeet:radiusFeet,geofenceEnabled:Number.isFinite(geofence.latitude)&&Number.isFinite(geofence.longitude)}); }
      if (req.method==='POST' && url.pathname==='/api/admin/pause') { state.paused=true; persist(); return json(res,200,{ok:true,...publicStatus()}); }
      if (req.method==='POST' && url.pathname==='/api/admin/resume') { state.paused=false; persist(); return json(res,200,{ok:true,...publicStatus()}); }
      if (req.method==='POST' && url.pathname==='/api/admin/clear') { const protectedItem=state.queue.find(x=>x.id===state.activeRequestId || x.status==='starting'); const removed=state.queue.filter(x=>x.id!==protectedItem?.id); state.history.push(...removed.map(x=>({...x,status:'cleared'}))); state.queue=protectedItem?[protectedItem]:[]; persist(); return json(res,200,{ok:true,...publicStatus()}); }
      if (req.method==='POST' && url.pathname.startsWith('/api/admin/remove/')) { const id=url.pathname.split('/').pop(); const i=state.queue.findIndex(x=>x.id===id); if(i<0)return json(res,404,{error:'Request not found.'}); if(id===state.activeRequestId || state.queue[i].status==='starting')return json(res,409,{error:'That guest-requested show is starting or playing and cannot be interrupted.'}); const [removed]=state.queue.splice(i,1); state.history.push({...removed,status:'removed'}); persist(); processQueue(); return json(res,200,{ok:true,...publicStatus()}); }
      if (req.method==='POST' && url.pathname.startsWith('/api/admin/retry/')) { const id=url.pathname.split('/').pop(); const item=state.queue.find(x=>x.id===id); if(!item)return json(res,404,{error:'Request not found.'}); if(item.status!=='error')return json(res,409,{error:'Only a request with an error can be retried.'}); if(state.queue[0]?.id!==id)return json(res,409,{error:'Retry is available when this request reaches the front of the queue.'}); item.status='waiting'; item.error=null; persist(); processQueue(); return json(res,200,{ok:true,...publicStatus()}); }
      if (req.method==='POST' && url.pathname.startsWith('/api/admin/complete/')) { const id=url.pathname.split('/').pop(); const i=state.queue.findIndex(x=>x.id===id); if(i<0)return json(res,404,{error:'Request not found.'}); if(id===state.activeRequestId || state.queue[i].status==='starting')return json(res,409,{error:'The active show is tracked automatically and cannot be marked complete early.'}); const [done]=state.queue.splice(i,1); state.history.push({...done,status:'completed'}); persist(); processQueue(); return json(res,200,{ok:true,...publicStatus()}); }
      return json(res,404,{error:'Not found'});
    }
    if (req.method==='GET') return serveStatic(req,res);
    return json(res,404,{error:'Not found'});
  } catch(e) { return json(res,400,{error:e.message||'Request could not be processed.'}); }
});
server.listen(PORT,SERVER_HOST,()=>{ console.log('\nBeck Family Christmas Guest Request System v0.3'); console.log(`On this Mac: http://localhost:${PORT}`); if(!DESKTOP_MODE)for(const list of Object.values(os.networkInterfaces()))for(const item of list||[])if(item.family==='IPv4'&&!item.internal)console.log(`On your home network: http://${item.address}:${PORT}`); console.log('\nIllumiBot guest-request playback integration is enabled when webhook tokens are configured.'); if(!ADMIN_PIN||!SESSION_SECRET)console.log('Set ADMIN_PIN and SESSION_SECRET in .env to enable owner dashboard.'); processQueue(); });