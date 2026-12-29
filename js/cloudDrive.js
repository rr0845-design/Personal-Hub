// Google Workspace & Cloud Drive Sync Engine
// Supports:
// 1) Local Synced Cloud Drive Folder (File System Access API — Google Drive Desktop / iCloud / OneDrive / Dropbox)
// 2) Google Cloud APIs (OAuth 2.0 via GIS — works directly on GitHub Pages):
//    - Google Drive API (Sync workspace JSON + Browse/Read Google Docs, .md, .txt)
//    - Google Calendar API (Read calendars/events + Quick-add events)

import { sanitizeHttpUrl } from './store.js?v=7';

const CLOUD_SETTINGS_KEY = 'personal_notion_cloud_settings_v1';
const GOOGLE_TOKEN_CACHE_KEY = 'personal_hub_google_token_v1';
const GOOGLE_SESSION_KEY = 'personal_hub_google_session_v1';
const IDB_NAME = 'personal_notion_handles_db';
const IDB_STORE = 'handles';
const FS_HANDLE_KEY = 'cloud_workspace_file';

const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/tasks',
].join(' ');

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const TASKS_API = 'https://tasks.googleapis.com/tasks/v1';

export class CloudDriveManager {
  constructor(store) {
    this.store = store;
    this.listeners = new Set();

    // Modes: 'local' | 'fs' | 'gdrive'
    this.mode = 'local';
    this.status = 'offline'; // offline | syncing | synced | unsaved | error
    this.lastSyncAt = null;
    this.lastMessage = '';
    this.lastError = '';

    // File System Access API state
    this.fileHandle = null;
    this.fsFileName = '';

    // Google OAuth state
    this.settings = this.loadSettings();
    clearTimeout(this.tokenRefreshTimer);
    this.tokenRefreshTimer = null;
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.remoteModifiedTime = null;
    this.sessionToken = null;
    this._refreshPromise = null;
    this.tokenClient = null;
    this.driveFolderId = null;
    this.driveFileId = this.settings.driveFileId || null;
    this.remoteModifiedTime = null;

    // Cached Google Workspace data (Docs + Calendar + Tasks)
    this.docsCache = [];
    this.docsFoldersCache = [];
    this.calendarListCache = [];
    this.eventsCache = [];
    this.taskListsCache = [];
    this.tasksCache = [];
    this.activeTaskListId = '@default';
    this.demoTasksStore = [];
    this.demoMode = false;

    this.autoSyncTimer = null;
    this.tokenRefreshTimer = null;
    this.isSyncing = false;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    const state = this.getState();
    for (const fn of this.listeners) {
      try {
        fn(state);
      } catch (err) {
        console.error('Cloud listener error:', err);
      }
    }
  }

  getState() {
    const hasPersistentSession = Boolean(this.sessionToken && this.settings.workerUrl);
    const hasValidAccessToken = Boolean(this.accessToken && Date.now() < this.tokenExpiresAt);
    return {
      mode: this.mode,
      status: this.status,
      lastSyncAt: this.lastSyncAt,
      lastMessage: this.lastMessage,
      lastError: this.lastError,
      fsFileName: this.fsFileName,
      fsSupported: typeof window.showOpenFilePicker === 'function',
      hasStoredFsHandle: Boolean(this.fileHandle),
      gdriveConnected: hasValidAccessToken || hasPersistentSession,
      gdriveClientId: this.settings.clientId,
      gdriveFilename: this.settings.filename,
      gdriveFileId: this.driveFileId,
      authWorkerUrl: this.settings.workerUrl || '',
      hasPersistentSession,
      docsFolder: this.settings.docsFolder || '',
      demoMode: this.demoMode,
    };
  }

  loadSettings() {
    const cfg = window.APP_CONFIG || {};
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(CLOUD_SETTINGS_KEY) || '{}');
    } catch (_) {}
    const savedFilename =
      saved.filename === 'my-notion-workspace.json' ? 'my-workspace.json' : saved.filename;
    return {
      clientId: saved.clientId || cfg.GOOGLE_CLIENT_ID || '',
      filename: savedFilename || cfg.DEFAULT_DRIVE_FILENAME || 'my-workspace.json',
      folderName: saved.folderName || cfg.DEFAULT_DRIVE_FOLDER || 'Personal Notion',
      docsFolder: saved.docsFolder ?? cfg.DEFAULT_DOCS_FOLDER ?? '',
      driveFileId: saved.driveFileId || null,
      workerUrl: normalizeWorkerUrl(saved.workerUrl || cfg.AUTH_WORKER_URL || ''),
      hasConsented: Boolean(saved.hasConsented),
    };
  }

  saveSettings(partial) {
    this.settings = { ...this.settings, ...partial };
    try {
      localStorage.setItem(CLOUD_SETTINGS_KEY, JSON.stringify(this.settings));
    } catch (_) {}
    this.emit();
  }

  saveTokenCache(accessToken, expiresAt) {
    try {
      localStorage.setItem(
        GOOGLE_TOKEN_CACHE_KEY,
        JSON.stringify({
          accessToken,
          expiresAt,
          clientId: this.settings.clientId,
        })
      );
    } catch (_) {}
  }

  loadTokenCache() {
    try {
      const raw = JSON.parse(localStorage.getItem(GOOGLE_TOKEN_CACHE_KEY) || 'null');
      if (
        raw &&
        typeof raw.accessToken === 'string' &&
        raw.accessToken &&
        typeof raw.expiresAt === 'number' &&
        raw.expiresAt > Date.now() + 30_000 &&
        raw.clientId === this.settings.clientId
      ) {
        return raw;
      }
    } catch (_) {}
    return null;
  }

  clearTokenCache() {
    try {
      localStorage.removeItem(GOOGLE_TOKEN_CACHE_KEY);
    } catch (_) {}
  }

  saveWorkerSession(sessionToken, workerUrl) {
    this.sessionToken = sessionToken || null;
    try {
      if (sessionToken) {
        localStorage.setItem(
          GOOGLE_SESSION_KEY,
          JSON.stringify({
            sessionToken,
            workerUrl,
            clientId: this.settings.clientId,
            savedAt: Date.now(),
          })
        );
      } else {
        localStorage.removeItem(GOOGLE_SESSION_KEY);
      }
    } catch (_) {}
  }

  loadWorkerSession() {
    try {
      const raw = JSON.parse(localStorage.getItem(GOOGLE_SESSION_KEY) || 'null');
      if (!raw || typeof raw.sessionToken !== 'string' || !raw.sessionToken) return null;
      if (raw.clientId !== this.settings.clientId) return null;
      const savedUrl = normalizeWorkerUrl(raw.workerUrl || '');
      if (this.settings.workerUrl && savedUrl !== this.settings.workerUrl) return null;
      if (!this.settings.workerUrl && savedUrl) {
        this.saveSettings({ workerUrl: savedUrl });
      }
      return raw;
    } catch (_) {
      return null;
    }
  }

  clearWorkerSession() {
    this.sessionToken = null;
    try {
      localStorage.removeItem(GOOGLE_SESSION_KEY);
    } catch (_) {}
  }

  async init() {
    try {
      const handle = await idbGet(FS_HANDLE_KEY);
      if (handle) {
        this.fileHandle = handle;
        this.fsFileName = handle.name || '';
        const perm = await handle.queryPermission({ mode: 'readwrite' });
        if (perm === 'granted') {
          this.mode = 'fs';
          await this.pullFromFileSystem(true);
        }
      }
    } catch (err) {
      console.warn('Could not restore file handle:', err);
    }

    // Restore cached Google token or silently refresh via Cloudflare Worker
    try {
      const savedSession = this.loadWorkerSession();
      if (savedSession && this.settings.workerUrl) {
        this.sessionToken = savedSession.sessionToken;
      }

      const cachedToken = this.loadTokenCache();
      if (cachedToken) {
        this.accessToken = cachedToken.accessToken;
        this.tokenExpiresAt = cachedToken.expiresAt;
        this.mode = 'gdrive';
        this.status = 'synced';
        this.lastMessage = this.sessionToken
          ? 'เชื่อมต่อ Google อัตโนมัติแล้ว (ล็อกอินถาวร)'
          : 'กู้คืนเซสชัน Google อัตโนมัติแล้ว';
        if (this.sessionToken && this.settings.workerUrl) {
          this.scheduleTokenRefresh();
        }
      } else if (this.sessionToken && this.settings.workerUrl) {
        this.mode = 'gdrive';
        try {
          await this.refreshViaWorker();
          this.status = 'synced';
          this.lastMessage = 'ต่ออายุเซสชัน Google อัตโนมัติแล้ว';
        } catch (err) {
          if (err && err.code === 'SESSION_EXPIRED') {
            this.lastMessage = err.message;
          } else {
            // Network/temporary error (e.g. Mac waking from sleep): keep gdrive mode & sessionToken for next retry
            this.status = 'offline';
            this.lastError = (err && err.message) || '';
          }
        }
      }

      if (this.mode === 'gdrive' && this.accessToken) {
        this.pullFromGoogleDrive().catch(() => {});
      }
    } catch (err) {
      console.warn('Could not restore Google session:', err);
    }

    this.emit();
  }

  scheduleAutoSync() {
    if (this.mode === 'local') {
      this.status = 'offline';
      this.emit();
      return;
    }
    this.status = 'unsaved';
    this.emit();

    clearTimeout(this.autoSyncTimer);
    const delay = (window.APP_CONFIG && window.APP_CONFIG.AUTO_SYNC_DELAY_MS) || 2500;
    this.autoSyncTimer = setTimeout(() => {
      this.pushNow().catch(() => {});
    }, delay);
  }

  async pushNow() {
    clearTimeout(this.autoSyncTimer);
    if (this.mode === 'fs') return this.pushToFileSystem();
    if (this.mode === 'gdrive') return this.pushToGoogleDrive();
    return false;
  }

  async pullNow() {
    if (this.mode === 'fs') return this.pullFromFileSystem();
    if (this.mode === 'gdrive') return this.pullFromGoogleDrive();
    return false;
  }

  enableDemoMode(enable = true) {
    this.demoMode = enable;
    if (enable) {
      this.eventsCache = getDemoEvents();
      this.docsCache = getDemoDocs();
      this.calendarListCache = [{ id: 'primary', summary: 'ปฏิทินหลัก (ตัวอย่าง)', primary: true }];
      this.taskListsCache = getDemoTaskLists();
      this.demoTasksStore = getDemoGoogleTasks();
      this.activeTaskListId = 'demo_list_main';
      this.tasksCache = this.demoTasksStore
        .filter((t) => t.listId === this.activeTaskListId)
        .map(normalizeGoogleTask);
    } else if (!this.getState().gdriveConnected) {
      this.eventsCache = [];
      this.docsCache = [];
      this.calendarListCache = [];
      this.taskListsCache = [];
      this.tasksCache = [];
      this.demoTasksStore = [];
      this.activeTaskListId = '@default';
    }
    this.emit();
  }

  // =========================================================================
  // Method 1: Local Synced Cloud Drive Folder (File System Access API)
  // =========================================================================

  async openFileSystemFile() {
    if (typeof window.showOpenFilePicker !== 'function') {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับการเปิดไฟล์ตรง (ใช้ Chrome / Edge / Arc หรือใช้ Google ออนไลน์)');
    }
    const [handle] = await window.showOpenFilePicker({
      multiple: false,
      types: [{ description: 'Personal Hub Workspace (.json)', accept: { 'application/json': ['.json'] } }],
    });
    if (!handle) return;

    this.fileHandle = handle;
    this.fsFileName = handle.name;
    this.mode = 'fs';
    await idbSet(FS_HANDLE_KEY, handle);
    await this.pullFromFileSystem();
    return handle.name;
  }

  async createFileSystemFile() {
    if (typeof window.showSaveFilePicker !== 'function') {
      throw new Error('เบราว์เซอร์นี้ไม่รองรับการสร้างไฟล์ตรง (ใช้ Chrome / Edge / Arc หรือใช้ Google ออนไลน์)');
    }
    const handle = await window.showSaveFilePicker({
      suggestedName: this.settings.filename || 'my-workspace.json',
      types: [{ description: 'Personal Hub Workspace (.json)', accept: { 'application/json': ['.json'] } }],
    });
    if (!handle) return;

    this.fileHandle = handle;
    this.fsFileName = handle.name;
    this.mode = 'fs';
    await idbSet(FS_HANDLE_KEY, handle);
    await this.pushToFileSystem();
    return handle.name;
  }

  async ensureFsPermission(handle) {
    const opts = { mode: 'readwrite' };
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    if ((await handle.requestPermission(opts)) === 'granted') return true;
    throw new Error('ไม่ได้รับสิทธิ์อ่าน/เขียนไฟล์');
  }

  async pullFromFileSystem(silent = false) {
    if (!this.fileHandle) throw new Error('ยังไม่ได้เลือกไฟล์');
    this.isSyncing = true;
    this.status = 'syncing';
    this.lastError = '';
    this.emit();

    try {
      await this.ensureFsPermission(this.fileHandle);
      const file = await this.fileHandle.getFile();
      const text = await file.text();

      if (text.trim()) {
        const parsed = JSON.parse(text);
        if (!parsed || !Array.isArray(parsed.pages)) {
          throw new Error('รูปแบบไฟล์ JSON ไม่ถูกต้อง');
        }
        this.store.replaceWorkspace(parsed, 'cloud-load');
      } else {
        await this.pushToFileSystem();
        return;
      }

      this.mode = 'fs';
      this.status = 'synced';
      this.lastSyncAt = Date.now();
      this.lastMessage = `โหลดจากไฟล์ ${this.fsFileName} แล้ว`;
      this.emit();
    } catch (err) {
      this.status = 'error';
      this.lastError = err.message || 'ไม่สามารถอ่านไฟล์ได้';
      this.emit();
      if (!silent) throw err;
    } finally {
      this.isSyncing = false;
    }
  }

  async pushToFileSystem() {
    if (!this.fileHandle) throw new Error('ยังไม่ได้เลือกไฟล์');
    this.isSyncing = true;
    this.status = 'syncing';
    this.lastError = '';
    this.emit();

    try {
      await this.ensureFsPermission(this.fileHandle);
      const writable = await this.fileHandle.createWritable();
      await writable.write(this.store.exportJSON());
      await writable.close();

      this.store.dirty = false;
      this.status = 'synced';
      this.lastSyncAt = Date.now();
      this.lastMessage = `บันทึกไปยัง ${this.fsFileName} แล้ว`;
      this.emit();
      return true;
    } catch (err) {
      this.status = 'error';
      this.lastError = err.message || 'บันทึกไฟล์ไม่สำเร็จ';
      this.emit();
      throw err;
    } finally {
      this.isSyncing = false;
    }
  }

  async disconnectFileSystem() {
    this.fileHandle = null;
    this.fsFileName = '';
    await idbDelete(FS_HANDLE_KEY).catch(() => {});
    if (this.mode === 'fs') {
      this.mode = this.accessToken ? 'gdrive' : 'local';
      this.status = this.mode === 'local' ? 'offline' : 'synced';
    }
    this.lastMessage = 'ยกเลิกการเชื่อมต่อไฟล์ในเครื่องแล้ว';
    this.emit();
  }

  // =========================================================================
  // Method 2: Google OAuth 2.0 (Drive + Docs + Calendar)
  // =========================================================================

  async connectGoogle(clientId, filename, docsFolder = '', workerUrl = undefined) {
    const cfg = window.APP_CONFIG || {};
    const cleanId = (clientId || '').trim();
    const cleanFile = (filename || 'my-workspace.json').trim();
    const rawWorkerUrl = workerUrl !== undefined ? workerUrl : this.settings.workerUrl;
    const cleanWorkerUrl = normalizeWorkerUrl(rawWorkerUrl || cfg.AUTH_WORKER_URL || '');

    if (!cleanId) {
      throw new Error('กรุณาใส่ Google OAuth Client ID ก่อนเชื่อมต่อ');
    }
    if (
      cleanWorkerUrl &&
      !/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$))/i.test(cleanWorkerUrl)
    ) {
      throw new Error('Auth Worker URL ต้องขึ้นต้นด้วย https:// (หรือ http://localhost สำหรับทดสอบ)');
    }

    this.saveSettings({
      clientId: cleanId,
      filename: cleanFile,
      docsFolder: (docsFolder || '').trim(),
      workerUrl: cleanWorkerUrl,
    });

    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      throw new Error('กำลังโหลด Google Identity Services หรือไม่มีอินเทอร์เน็ต กรุณาลองใหม่อีกครั้ง');
    }

    let refreshTokenWarning = '';
    if (cleanWorkerUrl) {
      const code = await this.requestGoogleAuthCode(cleanId);
      const exchanged = await this.exchangeCodeWithWorker(code, cleanWorkerUrl);
      this.saveSettings({ hasConsented: true });
      if (!exchanged.has_refresh_token) {
        refreshTokenWarning =
          'เชื่อมต่อแล้ว แต่ Google ไม่ได้ส่ง Refresh Token (ลองถอนสิทธิ์เดิมที่ myaccount.google.com/permissions แล้วเชื่อมต่อใหม่ 1 ครั้ง)';
      }
    } else {
      await this.requestGoogleToken(cleanId, this.settings.hasConsented ? '' : 'consent');
      this.saveSettings({ hasConsented: true });
    }

    this.demoMode = false;
    this.mode = 'gdrive';
    this.status = 'syncing';
    this.lastError = '';
    this.emit();

    try {
      const existing = await this.findDriveWorkspaceFile(cleanFile);
      if (existing) {
        this.driveFileId = existing.id;
        this.saveSettings({ driveFileId: existing.id });
        await this.pullFromGoogleDrive();
      } else {
        await this.pushToGoogleDrive();
      }
      if (refreshTokenWarning) {
        this.lastMessage = refreshTokenWarning;
        this.emit();
      }
      return true;
    } catch (err) {
      this.status = 'error';
      this.lastError = err.message || 'เชื่อมต่อ Google ไม่สำเร็จ';
      this.emit();
      throw err;
    }
  }

  requestGoogleAuthCode(clientId) {
    return new Promise((resolve, reject) => {
      try {
        const codeClient = window.google.accounts.oauth2.initCodeClient({
          client_id: clientId,
          scope: GOOGLE_SCOPES,
          ux_mode: 'popup',
          select_account: true,
          callback: (resp) => {
            if (resp.error) {
              reject(new Error(`Google Auth ผิดพลาด: ${resp.error_description || resp.error}`));
              return;
            }
            if (!resp.code) {
              reject(new Error('ไม่ได้รับ Authorization Code จาก Google'));
              return;
            }
            resolve(resp.code);
          },
          error_callback: (err) => {
            reject(new Error(err?.message || 'ผู้ใช้ยกเลิกการเข้าสู่ระบบ Google'));
          },
        });
        codeClient.requestCode();
      } catch (err) {
        reject(err);
      }
    });
  }

  async exchangeCodeWithWorker(code, workerUrl) {
    const res = await fetch(`${workerUrl}/auth/exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'PersonalHub',
      },
      body: JSON.stringify({ code }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(data.message || `ไม่สามารถแลก Token กับ Auth Worker ได้ (${res.status})`);
    }
    const expiresInSec = Number(data.expires_in) || 3500;
    this.accessToken = data.access_token;
    this.tokenExpiresAt = Date.now() + (expiresInSec - 60) * 1000;
    this.saveTokenCache(this.accessToken, this.tokenExpiresAt);
    if (data.session_token) {
      this.saveWorkerSession(data.session_token, workerUrl);
      this.scheduleTokenRefresh();
    }
    return data;
  }

  scheduleTokenRefresh() {
    clearTimeout(this.tokenRefreshTimer);
    this.tokenRefreshTimer = null;
    if (!this.sessionToken || !this.settings.workerUrl || !this.tokenExpiresAt) return;

    // Refresh ~4 minutes before tokenExpiresAt (~5 minutes before actual Google 1h expiry)
    const msUntilRefresh = Math.max(15_000, this.tokenExpiresAt - Date.now() - 4 * 60 * 1000);
    this.tokenRefreshTimer = setTimeout(() => {
      if (!this.sessionToken || !this.settings.workerUrl) return;
      this.refreshViaWorker().catch(() => {});
    }, msUntilRefresh);
  }

  async ensureFreshSession() {
    if (this.sessionToken && this.settings.workerUrl) {
      if (!this.accessToken || Date.now() >= this.tokenExpiresAt - 5 * 60 * 1000) {
        await this.refreshViaWorker();
        this.mode = 'gdrive';
        if (this.status === 'offline' || this.status === 'error') {
          this.status = 'synced';
        }
        this.lastError = '';
        this.emit();
      }
      return true;
    }
    return Boolean(this.accessToken && Date.now() < this.tokenExpiresAt);
  }

  async refreshViaWorker() {
    if (this._refreshPromise) return this._refreshPromise;
    this._refreshPromise = (async () => {
      const workerUrl = this.settings.workerUrl;
      if (!workerUrl || !this.sessionToken) {
        const err = new Error('ยังไม่ได้เชื่อมต่อ Google');
        err.code = 'SESSION_EXPIRED';
        throw err;
      }

      const res = await fetch(`${workerUrl}/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'PersonalHub',
        },
        body: JSON.stringify({ session_token: this.sessionToken }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 401) {
        clearTimeout(this.tokenRefreshTimer);
        this.tokenRefreshTimer = null;
        this.accessToken = null;
        this.tokenExpiresAt = 0;
        this.clearTokenCache();
        this.clearWorkerSession();
        if (this.mode === 'gdrive') {
          this.mode = this.fileHandle ? 'fs' : 'local';
          this.status = this.mode === 'local' ? 'offline' : 'synced';
        }
        const err = new Error(data.message || 'เซสชัน Google หมดอายุ กรุณาเชื่อมต่อใหม่อีกครั้ง');
        err.code = 'SESSION_EXPIRED';
        this.lastMessage = err.message;
        this.emit();
        throw err;
      }

      if (!res.ok || !data.access_token) {
        throw new Error(data.message || `ต่ออายุเซสชัน Google ไม่สำเร็จ (${res.status})`);
      }

      const expiresInSec = Number(data.expires_in) || 3500;
      this.accessToken = data.access_token;
      this.tokenExpiresAt = Date.now() + (expiresInSec - 60) * 1000;
      this.saveTokenCache(this.accessToken, this.tokenExpiresAt);
      if (data.session_token) {
        this.saveWorkerSession(data.session_token, workerUrl);
      }
      this.scheduleTokenRefresh();
      return this.accessToken;
    })().finally(() => {
      this._refreshPromise = null;
    });
    return this._refreshPromise;
  }

  requestGoogleToken(clientId, prompt = '') {
    return new Promise((resolve, reject) => {
      try {
        this.tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: GOOGLE_SCOPES,
          callback: (resp) => {
            if (resp.error) {
              reject(new Error(`Google Auth ผิดพลาด: ${resp.error_description || resp.error}`));
              return;
            }
            this.accessToken = resp.access_token;
            const expiresInSec = Number(resp.expires_in) || 3500;
            this.tokenExpiresAt = Date.now() + (expiresInSec - 60) * 1000;
            this.saveTokenCache(this.accessToken, this.tokenExpiresAt);
            resolve(resp.access_token);
          },
          error_callback: (err) => {
            reject(new Error(err?.message || 'ผู้ใช้ยกเลิกการเข้าสู่ระบบ Google'));
          },
        });
        this.tokenClient.requestAccessToken({ prompt });
      } catch (err) {
        reject(err);
      }
    });
  }

  async ensureGoogleToken() {
    if (this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }
    if (this.sessionToken && this.settings.workerUrl) {
      return this.refreshViaWorker();
    }
    if (!this.settings.clientId) {
      throw new Error('ยังไม่ได้เชื่อมต่อ Google');
    }
    return this.requestGoogleToken(this.settings.clientId, '');
  }

  async googleFetch(url, options = {}, _retried = false) {
    const token = await this.ensureGoogleToken();
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    });
    if (res.status === 401) {
      this.accessToken = null;
      this.tokenExpiresAt = 0;
      this.clearTokenCache();
      if (!_retried && this.sessionToken && this.settings.workerUrl) {
        await this.refreshViaWorker();
        return this.googleFetch(url, options, true);
      }
      throw new Error('เซสชัน Google หมดอายุ กรุณาเชื่อมต่อใหม่อีกครั้ง');
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      if (res.status === 403) {
        if (/accessNotConfigured|has not been used in project|it is disabled/i.test(txt) && url.includes('tasks.googleapis.com')) {
          throw new Error(
            'กรุณาเปิดใช้งาน Google Tasks API ใน Google Cloud Console (APIs & Services → Library → ค้นหา Google Tasks API → กด Enable) แล้วกดรีเฟรชอีกครั้ง'
          );
        }
        if (/insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(txt)) {
          throw new Error('ยังไม่ได้อนุญาตสิทธิ์ Google Tasks กรุณาเปิด "Google / Cloud" แล้วกด "เชื่อมต่อใหม่" อีกครั้ง');
        }
      }
      throw new Error(`Google API Error (${res.status}): ${txt.slice(0, 160)}`);
    }
    return res;
  }

  async ensureDriveFolder() {
    if (this.driveFolderId) return this.driveFolderId;
    const folderName = (this.settings.folderName || 'Personal Notion').replace(/'/g, "\\'");
    const q = encodeURIComponent(
      `mimeType='application/vnd.google-apps.folder' and name='${folderName}' and trashed=false`
    );
    const res = await this.googleFetch(`${DRIVE_FILES_API}?q=${q}&fields=files(id,name)&spaces=drive`);
    const json = await res.json();
    if (json.files && json.files.length > 0) {
      this.driveFolderId = json.files[0].id;
      return this.driveFolderId;
    }

    const createRes = await this.googleFetch(`${DRIVE_FILES_API}?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: this.settings.folderName || 'Personal Notion',
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    const created = await createRes.json();
    this.driveFolderId = created.id;
    return this.driveFolderId;
  }

  async findDriveWorkspaceFile(filename) {
    const safeName = filename.replace(/'/g, "\\'");
    const q = encodeURIComponent(`name='${safeName}' and trashed=false`);
    const res = await this.googleFetch(
      `${DRIVE_FILES_API}?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&spaces=drive`
    );
    const json = await res.json();
    return json.files && json.files.length > 0 ? json.files[0] : null;
  }

  async listDriveWorkspaceFiles() {
    const q = encodeURIComponent(`mimeType='application/json' and trashed=false`);
    const res = await this.googleFetch(
      `${DRIVE_FILES_API}?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=20`
    );
    const json = await res.json();
    return json.files || [];
  }

  async selectDriveFile(fileId, fileName) {
    this.driveFileId = fileId;
    this.remoteModifiedTime = null;
    this.saveSettings({ driveFileId: fileId, filename: fileName });
    this.mode = 'gdrive';
    await this.pullFromGoogleDrive();
  }

  async fetchDriveFileMeta(fileId) {
    const res = await this.googleFetch(
      `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?fields=id,name,modifiedTime`
    );
    return res.json();
  }

  async pullFromGoogleDrive({ mergeIfDirty = false, silent = false } = {}) {
    this.isSyncing = true;
    if (!silent) {
      this.status = 'syncing';
      this.lastError = '';
      this.emit();
    }

    try {
      let meta = null;
      if (!this.driveFileId) {
        const found = await this.findDriveWorkspaceFile(this.settings.filename);
        if (!found) {
          throw new Error(`ไม่พบไฟล์ ${this.settings.filename} บน Google Drive`);
        }
        this.driveFileId = found.id;
        this.saveSettings({ driveFileId: found.id });
        meta = found;
      } else {
        meta = await this.fetchDriveFileMeta(this.driveFileId);
        if (silent && this.remoteModifiedTime && meta.modifiedTime === this.remoteModifiedTime) {
          return false;
        }
      }

      const res = await this.googleFetch(`${DRIVE_FILES_API}/${this.driveFileId}?alt=media`);
      const text = await res.text();
      const parsed = JSON.parse(text);
      if (!parsed || !Array.isArray(parsed.pages)) {
        throw new Error('ไฟล์บน Google Drive ไม่ใช่รูปแบบของ Personal Hub');
      }

      if (mergeIfDirty && this.store.dirty) {
        this.store.mergeWorkspace(parsed, 'cloud-load');
      } else {
        this.store.replaceWorkspace(parsed, 'cloud-load');
      }
      this.remoteModifiedTime = meta?.modifiedTime || null;
      this.status = this.store.dirty ? 'unsaved' : 'synced';
      this.lastSyncAt = Date.now();
      this.lastMessage = `ดึงข้อมูลจาก Google Drive (${this.settings.filename}) แล้ว`;
      this.emit();
      return true;
    } catch (err) {
      if (!silent) {
        this.status = 'error';
        this.lastError = err.message || 'ดึงข้อมูลจาก Google Drive ไม่สำเร็จ';
        this.emit();
      }
      throw err;
    } finally {
      this.isSyncing = false;
    }
  }

  async pushToGoogleDrive() {
    this.isSyncing = true;
    this.status = 'syncing';
    this.lastError = '';
    this.emit();

    try {
      if (this.driveFileId) {
        // Check if Drive was modified externally (e.g., by Gemini MCP) before overwriting
        if (this.remoteModifiedTime) {
          const meta = await this.fetchDriveFileMeta(this.driveFileId);
          if (meta.modifiedTime && meta.modifiedTime !== this.remoteModifiedTime) {
            const remoteRes = await this.googleFetch(`${DRIVE_FILES_API}/${this.driveFileId}?alt=media`);
            const remoteParsed = JSON.parse(await remoteRes.text());
            if (remoteParsed && Array.isArray(remoteParsed.pages)) {
              this.store.mergeWorkspace(remoteParsed, 'cloud-merge');
            }
          }
        }

        const payload = this.store.exportJSON();
        const patchRes = await this.googleFetch(
          `${DRIVE_UPLOAD_API}/${this.driveFileId}?uploadType=media&fields=id,modifiedTime`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json; charset=UTF-8' },
            body: payload,
          }
        );
        const patched = await patchRes.json().catch(() => ({}));
        if (patched.modifiedTime) {
          this.remoteModifiedTime = patched.modifiedTime;
        }
      } else {
        const payload = this.store.exportJSON();
        const folderId = await this.ensureDriveFolder();
        const metadata = {
          name: this.settings.filename || 'my-workspace.json',
          mimeType: 'application/json',
          parents: [folderId],
        };
        const boundary = '-------personal_notion_boundary_' + Date.now();
        const body =
          `--${boundary}\r\n` +
          `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
          `${JSON.stringify(metadata)}\r\n` +
          `--${boundary}\r\n` +
          `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
          `${payload}\r\n` +
          `--${boundary}--`;

        const res = await this.googleFetch(
          `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,modifiedTime`,
          {
            method: 'POST',
            headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
            body,
          }
        );
        const created = await res.json();
        this.driveFileId = created.id;
        this.remoteModifiedTime = created.modifiedTime || null;
        this.saveSettings({ driveFileId: created.id });
      }

      this.store.dirty = false;
      this.status = 'synced';
      this.lastSyncAt = Date.now();
      this.lastMessage = `บันทึกขึ้น Google Drive (${this.settings.filename}) แล้ว`;
      this.emit();
      return true;
    } catch (err) {
      this.status = 'error';
      this.lastError = err.message || 'บันทึกขึ้น Google Drive ไม่สำเร็จ';
      this.emit();
      throw err;
    } finally {
      this.isSyncing = false;
    }
  }

  disconnectGoogle() {
    const oldSession = this.sessionToken;
    const oldWorkerUrl = this.settings.workerUrl;
    if (oldSession && oldWorkerUrl) {
      fetch(`${oldWorkerUrl}/auth/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'PersonalHub',
        },
        body: JSON.stringify({ session_token: oldSession }),
      }).catch(() => {});
    }

    if (this.accessToken && window.google?.accounts?.oauth2?.revoke) {
      try {
        window.google.accounts.oauth2.revoke(this.accessToken, () => {});
      } catch (_) {}
    }
    clearTimeout(this.tokenRefreshTimer);
    this.tokenRefreshTimer = null;
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.remoteModifiedTime = null;
    this.clearTokenCache();
    this.clearWorkerSession();
    this.docsCache = [];
    this.eventsCache = [];
    this.calendarListCache = [];
    this.taskListsCache = [];
    this.tasksCache = [];
    this.activeTaskListId = '@default';
    this.demoMode = false;
    if (this.mode === 'gdrive') {
      this.mode = this.fileHandle ? 'fs' : 'local';
      this.status = this.mode === 'local' ? 'offline' : 'synced';
    }
    this.lastMessage = 'ออกจากระบบ Google แล้ว';
    this.emit();
  }

  // =========================================================================
  // Google Docs & Reading Files (via Google Drive API v3)
  // =========================================================================

  async listDriveFolders(query = '') {
    const trimmed = (query || '').trim();
    if (this.demoMode && !this.getState().gdriveConnected) {
      const q = trimmed.toLowerCase();
      return getDemoFolders().filter((f) => !q || f.name.toLowerCase().includes(q));
    }

    // Support pasting a Google Drive folder URL directly
    const linkMatch = trimmed.match(/folders\/([a-zA-Z0-9_-]{10,})/);
    if (linkMatch) {
      const folderId = linkMatch[1];
      const res = await this.googleFetch(
        `${DRIVE_FILES_API}/${encodeURIComponent(folderId)}?fields=id,name,mimeType&supportsAllDrives=true`
      );
      const file = await res.json();
      if (file && file.mimeType === 'application/vnd.google-apps.folder') {
        return [{ id: file.id, name: file.name }];
      }
      return [];
    }

    const clauses = ["mimeType='application/vnd.google-apps.folder'", 'trashed=false'];
    if (trimmed) {
      const safe = trimmed.replace(/'/g, "\\'");
      clauses.push(`name contains '${safe}'`);
    }

    const q = encodeURIComponent(clauses.join(' and '));
    const url = `${DRIVE_FILES_API}?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=35&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const res = await this.googleFetch(url);
    const json = await res.json();
    return json.files || [];
  }

  async listGoogleDocs({ query = '', folderIds = [] } = {}) {
    if (this.demoMode && !this.getState().gdriveConnected) {
      const q = query.trim().toLowerCase();
      const ids = Array.isArray(folderIds) ? folderIds : [];
      this.docsCache = getDemoDocs().filter((d) => {
        const matchQuery = !q || d.name.toLowerCase().includes(q);
        const matchFolder =
          ids.length === 0 || (Array.isArray(d.parents) && d.parents.some((p) => ids.includes(p)));
        return matchQuery && matchFolder;
      });
      return this.docsCache;
    }

    const clauses = [
      'trashed=false',
      "(mimeType='application/vnd.google-apps.document' or mimeType='text/markdown' or mimeType='text/plain')",
    ];

    if (query.trim()) {
      const safe = query.trim().replace(/'/g, "\\'");
      clauses.push(`name contains '${safe}'`);
    }

    if (Array.isArray(folderIds) && folderIds.length > 0) {
      const parentExpr = folderIds
        .map((id) => `'${String(id).replace(/'/g, "\\'")}' in parents`)
        .join(' or ');
      clauses.push(folderIds.length === 1 ? parentExpr : `(${parentExpr})`);
    }

    const q = encodeURIComponent(clauses.join(' and '));
    const url = `${DRIVE_FILES_API}?q=${q}&fields=files(id,name,mimeType,modifiedTime,webViewLink)&orderBy=modifiedTime desc&pageSize=40&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const res = await this.googleFetch(url);
    const json = await res.json();
    this.docsCache = json.files || [];
    return this.docsCache;
  }

  async readGoogleDocContent(doc) {
    if (this.demoMode && doc.demoContent) {
      return {
        html: doc.demoContent,
        plainText: doc.demoPlain || '',
      };
    }

    if (doc.mimeType === 'application/vnd.google-apps.document') {
      const res = await this.googleFetch(
        `${DRIVE_FILES_API}/${doc.id}/export?mimeType=${encodeURIComponent('text/html')}`
      );
      const rawHtml = await res.text();
      return {
        html: cleanGoogleDocHtml(rawHtml),
        plainText: extractPlainFromHtml(rawHtml),
      };
    }

    // Plain text or markdown file
    const res = await this.googleFetch(`${DRIVE_FILES_API}/${doc.id}?alt=media`);
    const text = await res.text();
    const escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/(https?:\/\/[^\s<>"')]+)/g, (rawUrl) => {
        const clean = rawUrl.replace(/[.,;:!?]+$/, '');
        const trailing = rawUrl.slice(clean.length);
        const safe = sanitizeHttpUrl(clean);
        if (!safe) return rawUrl;
        return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${clean}</a>${trailing}`;
      })
      .replace(/\n/g, '<br>');
    return {
      html: `<p>${escaped}</p>`,
      plainText: text,
    };
  }

  // =========================================================================
  // Google Calendar API v3
  // =========================================================================

  async listCalendars() {
    if (this.demoMode && !this.getState().gdriveConnected) {
      return this.calendarListCache;
    }
    const res = await this.googleFetch(`${CALENDAR_API}/users/me/calendarList?minAccessRole=reader`);
    const json = await res.json();
    this.calendarListCache = (json.items || []).sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0));
    return this.calendarListCache;
  }

  async listCalendarEvents({ calendarId = 'primary', days = 14 } = {}) {
    if (this.demoMode && !this.getState().gdriveConnected) {
      const cutoff = Date.now() + days * 86400000;
      return this.eventsCache.filter((ev) => {
        const t = Date.parse(ev.start?.dateTime || ev.start?.date || '');
        return !Number.isNaN(t) && t <= cutoff;
      });
    }

    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + days * 86400000);

    const params = new URLSearchParams({
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '80',
    });

    const encodedCal = encodeURIComponent(calendarId || 'primary');
    const res = await this.googleFetch(`${CALENDAR_API}/calendars/${encodedCal}/events?${params.toString()}`);
    const json = await res.json();
    this.eventsCache = (json.items || []).filter((e) => e.status !== 'cancelled');
    return this.eventsCache;
  }

  async createCalendarEvent({ calendarId = 'primary', summary, date, startTime, endTime, description = '' }) {
    if (this.demoMode && !this.getState().gdriveConnected) {
      const ev = {
        id: 'demo_' + Date.now(),
        summary,
        description,
        start: startTime ? { dateTime: `${date}T${startTime}:00` } : { date },
        end: endTime ? { dateTime: `${date}T${endTime}:00` } : { date },
      };
      this.eventsCache.push(ev);
      this.eventsCache.sort((a, b) => {
        const ta = Date.parse(a.start?.dateTime || a.start?.date || '');
        const tb = Date.parse(b.start?.dateTime || b.start?.date || '');
        return ta - tb;
      });
      return ev;
    }

    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Bangkok';
    let body;
    if (startTime) {
      const startIso = `${date}T${startTime}:00`;
      const endIso = endTime ? `${date}T${endTime}:00` : addOneHour(date, startTime);
      body = {
        summary,
        description,
        start: { dateTime: toLocalOffsetISO(startIso), timeZone: tz },
        end: { dateTime: toLocalOffsetISO(endIso), timeZone: tz },
      };
    } else {
      body = {
        summary,
        description,
        start: { date },
        end: { date: nextDateStr(date) },
      };
    }

    const encodedCal = encodeURIComponent(calendarId || 'primary');
    const res = await this.googleFetch(`${CALENDAR_API}/calendars/${encodedCal}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const created = await res.json();
    return created;
  }

  // =========================================================================
  // Google Tasks API v1
  // =========================================================================

  async listTaskLists() {
    if (this.demoMode && !this.getState().gdriveConnected) {
      return this.taskListsCache;
    }
    const res = await this.googleFetch(`${TASKS_API}/users/@me/lists?maxResults=30`);
    const json = await res.json();
    this.taskListsCache = json.items || [];
    if (
      this.taskListsCache.length > 0 &&
      (this.activeTaskListId === '@default' || !this.taskListsCache.some((l) => l.id === this.activeTaskListId))
    ) {
      this.activeTaskListId = this.taskListsCache[0].id;
    }
    return this.taskListsCache;
  }

  async createTaskList(title) {
    const clean = (title || '').trim();
    if (!clean) throw new Error('กรุณาระบุชื่อรายการ');

    if (this.demoMode && !this.getState().gdriveConnected) {
      const created = { id: 'demo_list_' + Date.now(), title: clean };
      this.taskListsCache.push(created);
      this.activeTaskListId = created.id;
      this.tasksCache = [];
      this.emit();
      return created;
    }

    const res = await this.googleFetch(`${TASKS_API}/users/@me/lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: clean }),
    });
    const created = await res.json();
    this.taskListsCache.push(created);
    this.activeTaskListId = created.id;
    this.tasksCache = [];
    this.emit();
    return created;
  }

  async listGoogleTasks(taskListId = this.activeTaskListId) {
    this.activeTaskListId = taskListId || '@default';
    if (this.demoMode && !this.getState().gdriveConnected) {
      this.tasksCache = this.demoTasksStore
        .filter((t) => t.listId === this.activeTaskListId)
        .map(normalizeGoogleTask);
      return this.tasksCache;
    }

    const url = `${TASKS_API}/lists/${encodeURIComponent(this.activeTaskListId)}/tasks?showCompleted=true&showHidden=true&maxResults=100`;
    const res = await this.googleFetch(url);
    const json = await res.json();
    this.tasksCache = (json.items || [])
      .filter((item) => !item.deleted && (item.title || '').trim() !== '')
      .map(normalizeGoogleTask);
    return this.tasksCache;
  }

  async createGoogleTask({ taskListId = this.activeTaskListId, title, notes = '', dueDate = '', priority = false }) {
    const cleanTitle = (title || '').trim();
    if (!cleanTitle) return null;
    const cleanNotes = (notes || '').trim();
    const encodedNotes = priority ? (cleanNotes ? `[!] ${cleanNotes}` : '[!]') : cleanNotes;

    if (this.demoMode && !this.getState().gdriveConnected) {
      const targetList = taskListId || this.activeTaskListId;
      const raw = {
        id: 'demo_gtask_' + Date.now(),
        listId: targetList,
        title: cleanTitle,
        notes: encodedNotes,
        status: 'needsAction',
        due: dueDate ? `${dueDate}T00:00:00.000Z` : '',
        updated: new Date().toISOString(),
      };
      this.demoTasksStore.unshift(raw);
      this.tasksCache = this.demoTasksStore
        .filter((t) => t.listId === this.activeTaskListId)
        .map(normalizeGoogleTask);
      this.emit();
      return normalizeGoogleTask(raw);
    }

    const body = { title: cleanTitle };
    if (encodedNotes) body.notes = encodedNotes;
    if (dueDate) body.due = `${dueDate}T00:00:00.000Z`;

    const res = await this.googleFetch(
      `${TASKS_API}/lists/${encodeURIComponent(taskListId || '@default')}/tasks`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    );
    const created = await res.json();
    const norm = normalizeGoogleTask(created);
    this.tasksCache.unshift(norm);
    this.emit();
    return norm;
  }

  async toggleGoogleTask(taskId, taskListId = this.activeTaskListId) {
    const t = this.tasksCache.find((x) => x.id === taskId);
    if (!t) return;

    t.done = !t.done;
    this.emit();

    if (this.demoMode && !this.getState().gdriveConnected) {
      const raw = this.demoTasksStore.find((x) => x.id === taskId);
      if (raw) raw.status = t.done ? 'completed' : 'needsAction';
      return;
    }

    try {
      await this.googleFetch(
        `${TASKS_API}/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: t.done ? 'completed' : 'needsAction',
            completed: t.done ? new Date().toISOString() : null,
          }),
        }
      );
    } catch (err) {
      t.done = !t.done;
      this.emit();
      throw err;
    }
  }

  async toggleGoogleTaskPriority(taskId, taskListId = this.activeTaskListId) {
    const t = this.tasksCache.find((x) => x.id === taskId);
    if (!t) return;

    t.priority = !t.priority;
    const encodedNotes = t.priority ? (t.notes ? `[!] ${t.notes}` : '[!]') : (t.notes || '');
    this.emit();

    if (this.demoMode && !this.getState().gdriveConnected) {
      const raw = this.demoTasksStore.find((x) => x.id === taskId);
      if (raw) raw.notes = encodedNotes;
      return;
    }

    try {
      await this.googleFetch(
        `${TASKS_API}/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notes: encodedNotes }),
        }
      );
    } catch (err) {
      t.priority = !t.priority;
      this.emit();
      throw err;
    }
  }

  async deleteGoogleTask(taskId, taskListId = this.activeTaskListId) {
    const idx = this.tasksCache.findIndex((x) => x.id === taskId);
    if (idx === -1) return;

    const [removed] = this.tasksCache.splice(idx, 1);
    this.emit();

    if (this.demoMode && !this.getState().gdriveConnected) {
      this.demoTasksStore = this.demoTasksStore.filter((x) => x.id !== taskId);
      return;
    }

    try {
      await this.googleFetch(
        `${TASKS_API}/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
        { method: 'DELETE' }
      );
    } catch (err) {
      this.tasksCache.splice(idx, 0, removed);
      this.emit();
      throw err;
    }
  }

  async clearCompletedGoogleTasks(taskListId = this.activeTaskListId) {
    const prev = [...this.tasksCache];
    this.tasksCache = this.tasksCache.filter((t) => !t.done);
    this.emit();

    if (this.demoMode && !this.getState().gdriveConnected) {
      this.demoTasksStore = this.demoTasksStore.filter(
        (t) => !(t.listId === taskListId && t.status === 'completed')
      );
      return;
    }

    try {
      await this.googleFetch(`${TASKS_API}/lists/${encodeURIComponent(taskListId)}/clear`, {
        method: 'POST',
      });
    } catch (err) {
      this.tasksCache = prev;
      this.emit();
      throw err;
    }
  }
}

function normalizeGoogleTask(item) {
  const rawNotes = typeof item.notes === 'string' ? item.notes : '';
  const hasPrio = /^\[\!\]\s*/.test(rawNotes);
  const cleanNotes = rawNotes.replace(/^\[\!\]\s*/, '').trim();
  return {
    id: item.id,
    source: 'gtasks',
    text: (item.title || '').trim(),
    notes: cleanNotes,
    done: item.status === 'completed',
    dueDate: typeof item.due === 'string' && item.due.length >= 10 ? item.due.slice(0, 10) : '',
    priority: hasPrio,
    group: '',
    updatedAt: item.updated ? Date.parse(item.updated) || Date.now() : Date.now(),
    webViewLink: sanitizeHttpUrl(item.webViewLink || ''),
  };
}

// ===========================================================================
// Google Docs HTML Sanitizer — Strips all colors/backgrounds for Pure Black Mode
// ===========================================================================

export function cleanGoogleDocHtml(rawHtml) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(String(rawHtml || ''), 'text/html');
  const body = doc.body;
  if (!body) return '';

  // Remove dangerous or non-content tags completely
  body
    .querySelectorAll('style, script, meta, link, iframe, object, embed, svg, math, form, input, button, textarea, select')
    .forEach((el) => el.remove());

  const allowed = new Set([
    'H1', 'H2', 'H3', 'H4', 'P', 'UL', 'OL', 'LI', 'BLOCKQUOTE',
    'PRE', 'CODE', 'HR', 'BR', 'STRONG', 'B', 'EM', 'I', 'A', 'TABLE', 'TR', 'TD', 'TH', 'TBODY', 'THEAD',
  ]);

  const walk = (root) => {
    for (const node of Array.from(root.childNodes)) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        // Detect bold/italic via inline style before stripping attributes
        const style = (node.getAttribute('style') || '').toLowerCase();
        const isBold = /font-weight\s*:\s*(700|600|bold)/.test(style);
        const isItalic = /font-style\s*:\s*italic/.test(style);

        walk(node);

        if (node.tagName === 'SPAN') {
          let replacement;
          if (isBold) {
            replacement = doc.createElement('strong');
            while (node.firstChild) replacement.appendChild(node.firstChild);
          } else if (isItalic) {
            replacement = doc.createElement('em');
            while (node.firstChild) replacement.appendChild(node.firstChild);
          } else {
            replacement = doc.createDocumentFragment();
            while (node.firstChild) replacement.appendChild(node.firstChild);
          }
          node.replaceWith(replacement);
          continue;
        }

        if (!allowed.has(node.tagName)) {
          const frag = doc.createDocumentFragment();
          while (node.firstChild) frag.appendChild(node.firstChild);
          node.replaceWith(frag);
          continue;
        }

        // Strip all inline styles & classes so pure black monochrome theme applies cleanly
        let validHref = '';
        if (node.tagName === 'A') {
          let candidate = node.getAttribute('href') || '';
          try {
            const u = new URL(candidate);
            if (u.hostname === 'www.google.com' && u.pathname === '/url' && u.searchParams.get('q')) {
              candidate = u.searchParams.get('q');
            }
          } catch (_) {}
          validHref = sanitizeHttpUrl(candidate);
        }

        for (const attr of Array.from(node.attributes)) {
          node.removeAttribute(attr.name);
        }

        if (node.tagName === 'A' && validHref) {
          node.setAttribute('href', validHref);
          node.setAttribute('target', '_blank');
          node.setAttribute('rel', 'noopener noreferrer');
        }

        // Remove empty paragraphs
        if (node.tagName === 'P' && !(node.textContent || '').trim() && !node.querySelector('br, hr')) {
          node.remove();
        }
      }
    }
  };

  walk(body);
  return body.innerHTML;
}

function extractPlainFromHtml(rawHtml) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml, 'text/html');
  doc.body?.querySelectorAll('style, script').forEach((el) => el.remove());
  return (doc.body?.innerText || doc.body?.textContent || '').trim();
}

// ===========================================================================
// Demo Data (Preview before connecting Google OAuth)
// ===========================================================================

function getDemoEvents() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const dayStr = (offset) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };

  return [
    {
      id: 'demo_ev_1',
      summary: 'สรุปแผนงานประจำสัปดาห์',
      location: 'Google Meet',
      description: 'ทบทวนเป้าหมายหลักและจัดลำดับความสำคัญของงานสัปดาห์นี้',
      start: { dateTime: `${dayStr(0)}T10:00:00` },
      end: { dateTime: `${dayStr(0)}T10:45:00` },
    },
    {
      id: 'demo_ev_2',
      summary: 'อ่านสรุปข่าวเทคโนโลยีและตลาด (Google Docs)',
      description: 'เปิดอ่านไฟล์สรุปข่าวประจำวันจากโฟลเดอร์ Docs',
      start: { dateTime: `${dayStr(0)}T14:00:00` },
      end: { dateTime: `${dayStr(0)}T14:30:00` },
    },
    {
      id: 'demo_ev_3',
      summary: 'นัดคุยอัปเดตโปรเจกต์ส่วนตัว',
      location: 'Online',
      start: { dateTime: `${dayStr(1)}T11:00:00` },
      end: { dateTime: `${dayStr(1)}T12:00:00` },
    },
    {
      id: 'demo_ev_4',
      summary: 'วันหยุด / เคลียร์งานค้างทั้งหมด',
      start: { date: dayStr(3) },
      end: { date: dayStr(4) },
    },
  ];
}

function getDemoTaskLists() {
  return [
    { id: 'demo_list_main', title: 'งานของฉัน (ตัวอย่าง)' },
    { id: 'demo_list_side', title: 'โปรเจกต์ส่วนตัว (ตัวอย่าง)' },
  ];
}

function getDemoGoogleTasks() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const dayStr = (offset) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  const nowIso = now.toISOString();

  return [
    {
      id: 'demo_gtask_1',
      listId: 'demo_list_main',
      title: 'ตรวจเช็กแผนงานและกิจกรรมใน Google Calendar',
      notes: '[!] เปิดดูตารางนัดหมายช่วงเช้าและเตรียมสรุปหัวข้อประชุม',
      status: 'needsAction',
      due: `${dayStr(0)}T00:00:00.000Z`,
      updated: nowIso,
    },
    {
      id: 'demo_gtask_2',
      listId: 'demo_list_main',
      title: 'อ่านไฟล์สรุปข่าวประจำวันในโฟลเดอร์ Google Docs',
      notes: 'เปิดอ่านจากแท็บเอกสาร / ข่าว แล้วคัดลอกประเด็นสำคัญเก็บไว้',
      status: 'needsAction',
      due: `${dayStr(1)}T00:00:00.000Z`,
      updated: nowIso,
    },
    {
      id: 'demo_gtask_3',
      listId: 'demo_list_main',
      title: 'อัปเดตโปรเจกต์ขึ้น GitHub Pages',
      notes: '',
      status: 'completed',
      due: `${dayStr(0)}T00:00:00.000Z`,
      updated: nowIso,
    },
    {
      id: 'demo_gtask_4',
      listId: 'demo_list_side',
      title: 'จัดระเบียบโฟลเดอร์เอกสารบน Google Drive',
      notes: 'ปักหมุดโฟลเดอร์ข่าวและเอกสารสำคัญให้เรียบร้อย',
      status: 'needsAction',
      due: '',
      updated: nowIso,
    },
  ];
}

function getDemoFolders() {
  return [
    { id: 'demo_folder_news', name: 'ข่าวประจำวัน (ตัวอย่าง)' },
    { id: 'demo_folder_work', name: 'เอกสารงาน & ประชุม (ตัวอย่าง)' },
  ];
}

function getDemoDocs() {
  const nowIso = new Date().toISOString();
  const yestIso = new Date(Date.now() - 86400000).toISOString();
  return [
    {
      id: 'demo_doc_1',
      name: 'สรุปข่าวประจำวัน — AI & เทคโนโลยี (ตัวอย่าง)',
      mimeType: 'application/vnd.google-apps.document',
      modifiedTime: nowIso,
      parents: ['demo_folder_news'],
      demoContent: `
        <h2>ประเด็นสำคัญวันนี้</h2>
        <p>ตัวอย่างการเปิดอ่านไฟล์ข่าวจาก Google Docs ในโหมดพื้นหลังสีดำ ไร้ขอบ โฟกัสเฉพาะเนื้อหาอย่างสบายตา</p>
        <hr>
        <h3>1. แนวโน้มเครื่องมือจัดการงานส่วนตัว</h3>
        <p>ผู้ใช้จำนวนมากเริ่มรวมศูนย์ To-Do, ปฏิทิน และเอกสารข่าวไว้ในหน้าเดียวเพื่อลดการสลับแท็บไปมา</p>
        <h3>2. การเชื่อมต่อ Google Drive &amp; Calendar</h3>
        <ul>
          <li>เมื่อเชื่อมต่อ Google OAuth 2.0 แล้ว ไฟล์ Google Docs จริงของคุณจะขึ้นมาให้คลิกอ่านตรงนี้ทันที</li>
          <li>สามารถปักหมุดไฟล์ที่อ่านบ่อย หรือคัดลอกเนื้อหาเข้ามาเก็บเป็นหน้าโน้ตส่วนตัวได้ในคลิกเดียว</li>
          <li>ทดลองกดลิงก์แหล่งข่าวต้นฉบับเพื่อเปิดหน้าต่างสไลด์อ่านในแอป: <a href="https://blog.cloudflare.com/" target="_blank" rel="noopener noreferrer">Cloudflare Blog</a> · <a href="https://example.com/" target="_blank" rel="noopener noreferrer">Example Reference</a></li>
        </ul>
      `,
      demoPlain: [
        '## ประเด็นสำคัญวันนี้',
        'ตัวอย่างการเปิดอ่านไฟล์ข่าวจาก Google Docs ในโหมดพื้นหลังสีดำ ไร้ขอบ โฟกัสเฉพาะเนื้อหาอย่างสบายตา',
        '---',
        '### 1. แนวโน้มเครื่องมือจัดการงานส่วนตัว',
        'ผู้ใช้จำนวนมากเริ่มรวมศูนย์ To-Do, ปฏิทิน และเอกสารข่าวไว้ในหน้าเดียวเพื่อลดการสลับแท็บไปมา',
        '### 2. การเชื่อมต่อ Google Drive & Calendar',
        '- เมื่อเชื่อมต่อ Google OAuth 2.0 แล้ว ไฟล์ Google Docs จริงของคุณจะขึ้นมาให้คลิกอ่านตรงนี้ทันที',
        '- สามารถปักหมุดไฟล์ที่อ่านบ่อย หรือคัดลอกเนื้อหาเข้ามาเก็บเป็นหน้าโน้ตส่วนตัวได้ในคลิกเดียว',
      ].join('\n'),
    },
    {
      id: 'demo_doc_2',
      name: 'บันทึกการประชุมและรายการติดตามงาน (ตัวอย่าง)',
      mimeType: 'application/vnd.google-apps.document',
      modifiedTime: yestIso,
      parents: ['demo_folder_work'],
      demoContent: `
        <h2>รายการติดตามผล</h2>
        <p>เอกสารตัวอย่างจาก Google Docs ที่ถูกดึงมาแสดงแบบเรียบง่ายไม่มีสไตล์รบกวนสายตา</p>
        <ul>
          <li>ตรวจสอบกำหนดส่งงานใน Google Calendar</li>
          <li>อัปเดตรายการ To-Do ประจำสัปดาห์</li>
          <li>สำรองข้อมูลขึ้น Google Drive อัตโนมัติ</li>
        </ul>
      `,
      demoPlain: [
        '## รายการติดตามผล',
        'เอกสารตัวอย่างจาก Google Docs ที่ถูกดึงมาแสดงแบบเรียบง่ายไม่มีสไตล์รบกวนสายตา',
        '- ตรวจสอบกำหนดส่งงานใน Google Calendar',
        '- อัปเดตรายการ To-Do ประจำสัปดาห์',
        '- สำรองข้อมูลขึ้น Google Drive อัตโนมัติ',
      ].join('\n'),
    },
  ];
}

// Date Helpers
function toLocalOffsetISO(localDateTime) {
  const d = new Date(localDateTime);
  const offsetMin = -d.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const hh = String(Math.floor(Math.abs(offsetMin) / 60)).padStart(2, '0');
  const mm = String(Math.abs(offsetMin) % 60).padStart(2, '0');
  return `${localDateTime}${sign}${hh}:${mm}`;
}

function addOneHour(dateStr, startTime) {
  const [h, m] = startTime.split(':').map(Number);
  const d = new Date(`${dateStr}T${startTime}:00`);
  d.setHours(h + 1, m || 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
}

function nextDateStr(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + 1);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function normalizeWorkerUrl(raw) {
  return String(raw || '').trim().replace(/\/+$/, '');
}

// ===========================================================================
// IndexedDB helper for FileSystemFileHandle
// ===========================================================================

function openHandlesDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, val) {
  const db = await openHandlesDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGet(key) {
  const db = await openHandlesDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(key) {
  const db = await openHandlesDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
