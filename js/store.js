// Workspace Data Store — Tasks + Pinned Docs + Nested Pages + Markdown/JSON Conversion

const STORAGE_KEY = 'personal_notion_workspace_v1';
const VALID_BLOCK_TYPES = new Set([
  'paragraph',
  'h1',
  'h2',
  'h3',
  'bullet',
  'number',
  'todo',
  'quote',
  'code',
  'divider',
  'subpage',
]);

export function uid(prefix = 'id') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function todayISO() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function createBlock(type = 'paragraph', text = '', extra = {}) {
  return {
    id: uid('blk'),
    type, // paragraph | h1 | h2 | h3 | bullet | number | todo | quote | code | divider | subpage
    text,
    checked: false,
    indent: 0,
    ...extra,
  };
}

export function createTask(text, extra = {}) {
  return {
    id: uid('tsk'),
    text: (text || '').trim(),
    done: false,
    dueDate: '', // YYYY-MM-DD or ''
    priority: false, // true = urgent (!)
    group: '', // optional short tag e.g. งาน, ส่วนตัว, อ่าน
    createdAt: Date.now(),
    ...extra,
  };
}

export function createDefaultWorkspace() {
  const now = Date.now();
  const today = todayISO();
  const rootId = uid('pg');
  const guideId = uid('pg');

  return {
    version: 2,
    updatedAt: now,
    activePageId: rootId,
    tasks: [
      createTask('เชื่อมต่อ Google เพื่อดึงไฟล์ Docs และ Google Calendar', { dueDate: today, priority: true, group: 'ระบบ' }),
      createTask('เช็กกำหนดการและนัดหมายประจำวันในแท็บปฏิทิน', { dueDate: today, priority: false, group: 'ประจำวัน' }),
      createTask('อ่านสรุปข่าวและเอกสารสำคัญในแท็บเอกสาร / ข่าว', { dueDate: '', priority: false, group: 'อ่าน' }),
    ],
    pinnedDocs: [],
    pinnedFolders: [],
    pages: [
      {
        id: rootId,
        parentId: null,
        title: 'บันทึกทั่วไป',
        createdAt: now,
        updatedAt: now,
        deleted: false,
        collapsed: false,
        blocks: [
          createBlock('paragraph', 'ใช้หน้านี้จดบันทึกทั่วไป พิมพ์ / เพื่อเปิดเมนูบล็อก หรือพิมพ์ --- เพื่อแทรกเส้นคั่นหน้า'),
          createBlock('divider', 'งานที่เชื่อมกับหน้า To-Do'),
          createBlock('todo', 'รายการ [ ] ในโน้ตจะไปโผล่รวมในหน้า "งานที่ต้องทำ" ให้อัตโนมัติ', { checked: false }),
          createBlock('divider', 'หน้าย่อย'),
          createBlock('subpage', 'สรุปไอเดียและคลังความรู้', { pageId: guideId }),
        ],
      },
      {
        id: guideId,
        parentId: rootId,
        title: 'สรุปไอเดียและคลังความรู้',
        createdAt: now - 1000,
        updatedAt: now - 1000,
        deleted: false,
        collapsed: false,
        blocks: [
          createBlock('paragraph', 'เก็บข้อความสำคัญหรือคัดลอกบทความจาก Google Docs มาวางและสรุปที่นี่'),
          createBlock('quote', 'รวมทุกอย่างไว้ที่เดียว — ปฏิทิน, งานที่ต้องทำ, เอกสารข่าว และบันทึกส่วนตัว'),
          createBlock('paragraph', ''),
        ],
      },
    ],
  };
}

export class WorkspaceStore {
  constructor() {
    this.data = this.loadLocal();
    this.listeners = new Set();
    this.dirty = false;
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(reason = 'update') {
    for (const fn of this.listeners) {
      try {
        fn(this.data, reason);
      } catch (err) {
        console.error('Store listener error:', err);
      }
    }
  }

  loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0) {
          return this.normalizeWorkspace(parsed);
        }
      }
    } catch (err) {
      console.warn('Failed to parse local workspace, using default:', err);
    }
    return createDefaultWorkspace();
  }

  normalizeWorkspace(raw) {
    const seenPageIds = new Set();
    const seenBlockIds = new Set();

    const pages = (raw.pages || []).map((p) => {
      let pageId = typeof p.id === 'string' && p.id.trim() ? p.id.trim() : uid('pg');
      if (seenPageIds.has(pageId)) pageId = uid('pg');
      seenPageIds.add(pageId);

      const blocks =
        Array.isArray(p.blocks) && p.blocks.length > 0
          ? p.blocks.map((b) => {
              let blkId = typeof b.id === 'string' && b.id.trim() ? b.id.trim() : uid('blk');
              if (seenBlockIds.has(blkId)) blkId = uid('blk');
              seenBlockIds.add(blkId);

              const type = VALID_BLOCK_TYPES.has(b.type) ? b.type : 'paragraph';
              const rawText = typeof b.text === 'string' ? b.text : '';
              let safeText = rawText;
              if (type === 'divider' || type === 'subpage') {
                safeText = stripHtml(rawText);
              } else if (type !== 'code') {
                safeText = sanitizeInlineHtml(rawText);
              }

              const rawIndent = Number.isFinite(b.indent) ? Math.trunc(b.indent) : 0;
              const indent = Math.max(0, Math.min(4, rawIndent));

              return {
                id: blkId,
                type,
                text: safeText,
                checked: Boolean(b.checked),
                indent,
                ...(typeof b.pageId === 'string' && b.pageId ? { pageId: b.pageId } : {}),
              };
            })
          : [createBlock('paragraph', '')];

      return {
        id: pageId,
        parentId: typeof p.parentId === 'string' && p.parentId && p.parentId !== pageId ? p.parentId : null,
        title: typeof p.title === 'string' ? p.title : '',
        createdAt: p.createdAt || Date.now(),
        updatedAt: p.updatedAt || Date.now(),
        deleted: Boolean(p.deleted),
        collapsed: Boolean(p.collapsed),
        blocks,
      };
    });

    const tasks = Array.isArray(raw.tasks)
      ? raw.tasks.map((t) => ({
          id: typeof t.id === 'string' && t.id.trim() ? t.id.trim() : uid('tsk'),
          text: typeof t.text === 'string' ? t.text : '',
          done: Boolean(t.done),
          dueDate: typeof t.dueDate === 'string' ? t.dueDate : '',
          priority: Boolean(t.priority),
          group: typeof t.group === 'string' ? t.group : '',
          createdAt: t.createdAt || Date.now(),
          ...(Number.isFinite(t.updatedAt) ? { updatedAt: t.updatedAt } : {}),
        }))
      : createDefaultWorkspace().tasks;

    const pinnedDocs = Array.isArray(raw.pinnedDocs)
      ? raw.pinnedDocs
          .filter((d) => d && typeof d.id === 'string' && d.id && typeof d.name === 'string' && d.name)
          .map((d) => ({
            id: d.id,
            name: d.name,
            mimeType: typeof d.mimeType === 'string' ? d.mimeType : 'application/vnd.google-apps.document',
            modifiedTime: typeof d.modifiedTime === 'string' ? d.modifiedTime : '',
            webViewLink: sanitizeHttpUrl(d.webViewLink || ''),
          }))
      : [];

    const pinnedFolders = Array.isArray(raw.pinnedFolders)
      ? raw.pinnedFolders
          .filter((f) => f && typeof f.id === 'string' && f.id && typeof f.name === 'string' && f.name)
          .map((f) => ({ id: f.id, name: f.name }))
      : [];

    const activeExists = pages.some((p) => p.id === raw.activePageId && !p.deleted);
    const firstActive = pages.find((p) => !p.deleted);

    return {
      version: 2,
      updatedAt: raw.updatedAt || Date.now(),
      activePageId: activeExists ? raw.activePageId : firstActive ? firstActive.id : null,
      tasks,
      pinnedDocs,
      pinnedFolders,
      pages,
    };
  }

  saveLocal(reason = 'edit') {
    this.data.updatedAt = Date.now();
    this.dirty = true;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (err) {
      console.error('Failed to persist locally:', err);
    }
    this.emit(reason);
  }

  replaceWorkspace(rawData, reason = 'cloud-load') {
    this.data = this.normalizeWorkspace(rawData);
    this.dirty = false;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (err) {
      console.error('Failed to cache loaded workspace:', err);
    }
    this.emit(reason);
  }

  mergeWorkspace(remoteRaw, reason = 'cloud-load') {
    const remote = this.normalizeWorkspace(remoteRaw);
    const local = this.normalizeWorkspace(this.data);
    const wasDirty = Boolean(this.dirty);

    const pageMap = new Map();
    for (const p of remote.pages) pageMap.set(p.id, p);
    for (const p of local.pages) {
      const existing = pageMap.get(p.id);
      if (!existing || (p.updatedAt || 0) >= (existing.updatedAt || 0)) {
        pageMap.set(p.id, p);
      }
    }

    const taskMap = new Map();
    for (const t of remote.tasks) taskMap.set(t.id, t);
    for (const t of local.tasks) {
      const existing = taskMap.get(t.id);
      const localTs = t.updatedAt ?? t.createdAt ?? 0;
      const remoteTs = existing ? existing.updatedAt ?? existing.createdAt ?? 0 : -1;
      if (!existing || localTs >= remoteTs) {
        taskMap.set(t.id, t);
      }
    }

    const dedupeById = (first, second) => {
      const map = new Map();
      for (const item of first) map.set(item.id, item);
      for (const item of second) {
        if (!map.has(item.id)) map.set(item.id, item);
      }
      return Array.from(map.values());
    };

    const pages = Array.from(pageMap.values());
    const tasks = Array.from(taskMap.values());
    const pinnedDocs = dedupeById(local.pinnedDocs, remote.pinnedDocs);
    const pinnedFolders = dedupeById(local.pinnedFolders, remote.pinnedFolders);

    const isValidActive = (id) => Boolean(id && pages.some((p) => p.id === id && !p.deleted));
    const activePageId = isValidActive(local.activePageId)
      ? local.activePageId
      : isValidActive(remote.activePageId)
        ? remote.activePageId
        : pages.find((p) => !p.deleted)?.id || null;

    this.data = {
      version: 2,
      updatedAt: Math.max(remote.updatedAt || 0, local.updatedAt || 0, Date.now()),
      activePageId,
      tasks,
      pinnedDocs,
      pinnedFolders,
      pages,
    };

    if (reason === 'cloud-load' && !wasDirty) {
      this.dirty = false;
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (err) {
      console.error('Failed to cache merged workspace:', err);
    }
    this.emit(reason);
  }

  exportJSON() {
    return JSON.stringify(this.data, null, 2);
  }

  resetLocalWorkspace() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
    this.data = createDefaultWorkspace();
    this.dirty = false;
    this.emit('cloud-load');
  }

  // =========================================================================
  // Tasks (To-Do Hub)
  // =========================================================================

  getTasks() {
    return this.data.tasks || [];
  }

  addTask(text, extra = {}) {
    const clean = (text || '').trim();
    if (!clean) return null;
    const task = createTask(clean, extra);
    this.data.tasks.unshift(task);
    this.saveLocal('task-edit');
    return task;
  }

  toggleTask(taskId) {
    const t = this.data.tasks.find((x) => x.id === taskId);
    if (!t) return;
    t.done = !t.done;
    t.updatedAt = Date.now();
    this.saveLocal('task-edit');
  }

  toggleTaskPriority(taskId) {
    const t = this.data.tasks.find((x) => x.id === taskId);
    if (!t) return;
    t.priority = !t.priority;
    t.updatedAt = Date.now();
    this.saveLocal('task-edit');
  }

  updateTask(taskId, patch) {
    const t = this.data.tasks.find((x) => x.id === taskId);
    if (!t) return;
    Object.assign(t, patch, { updatedAt: Date.now() });
    this.saveLocal('task-edit');
  }

  deleteTask(taskId) {
    this.data.tasks = this.data.tasks.filter((x) => x.id !== taskId);
    this.saveLocal('task-edit');
  }

  clearDoneTasks() {
    this.data.tasks = this.data.tasks.filter((x) => !x.done);
    this.saveLocal('task-edit');
  }

  getNoteTodos() {
    const list = [];
    for (const page of this.getActivePages()) {
      for (const blk of page.blocks) {
        if (blk.type === 'todo' && stripHtml(blk.text).trim()) {
          list.push({
            pageId: page.id,
            pageTitle: page.title || 'ไม่มีชื่อหน้า',
            blockId: blk.id,
            text: stripHtml(blk.text).trim(),
            done: Boolean(blk.checked),
          });
        }
      }
    }
    return list;
  }

  toggleNoteTodo(pageId, blockId) {
    const page = this.getPage(pageId);
    if (!page) return;
    const blk = page.blocks.find((b) => b.id === blockId);
    if (!blk) return;
    blk.checked = !blk.checked;
    page.updatedAt = Date.now();
    this.saveLocal('task-edit');
  }

  // =========================================================================
  // Pinned Google Docs
  // =========================================================================

  getPinnedDocs() {
    return this.data.pinnedDocs || [];
  }

  isDocPinned(docId) {
    return (this.data.pinnedDocs || []).some((d) => d.id === docId);
  }

  togglePinDoc(doc) {
    if (!doc || !doc.id) return false;
    const exists = this.isDocPinned(doc.id);
    if (exists) {
      this.data.pinnedDocs = this.data.pinnedDocs.filter((d) => d.id !== doc.id);
    } else {
      this.data.pinnedDocs.unshift({
        id: doc.id,
        name: doc.name,
        mimeType: doc.mimeType || 'application/vnd.google-apps.document',
        modifiedTime: doc.modifiedTime || '',
        webViewLink: sanitizeHttpUrl(doc.webViewLink || ''),
      });
    }
    this.saveLocal('pin-edit');
    return !exists;
  }

  // =========================================================================
  // Pinned Google Drive Folders
  // =========================================================================

  getPinnedFolders() {
    return this.data.pinnedFolders || [];
  }

  isFolderPinned(folderId) {
    return (this.data.pinnedFolders || []).some((f) => f.id === folderId);
  }

  togglePinFolder(folder) {
    if (!folder || !folder.id || !folder.name) return false;
    if (!Array.isArray(this.data.pinnedFolders)) {
      this.data.pinnedFolders = [];
    }
    const exists = this.isFolderPinned(folder.id);
    if (exists) {
      this.data.pinnedFolders = this.data.pinnedFolders.filter((f) => f.id !== folder.id);
    } else {
      this.data.pinnedFolders.unshift({
        id: folder.id,
        name: folder.name,
      });
    }
    this.saveLocal('pin-edit');
    return !exists;
  }

  unpinFolder(folderId) {
    if (!folderId || !Array.isArray(this.data.pinnedFolders)) return;
    this.data.pinnedFolders = this.data.pinnedFolders.filter((f) => f.id !== folderId);
    this.saveLocal('pin-edit');
  }

  // =========================================================================
  // Pages (Notes)
  // =========================================================================

  getActivePages() {
    return this.data.pages.filter((p) => !p.deleted);
  }

  getTrashedPages() {
    return this.data.pages.filter((p) => p.deleted);
  }

  getPage(pageId) {
    return this.data.pages.find((p) => p.id === pageId) || null;
  }

  getActivePage() {
    let page = this.getPage(this.data.activePageId);
    if (!page || page.deleted) {
      page = this.getActivePages()[0] || null;
      if (!page) {
        page = this.createPage(null, 'หน้าใหม่', false);
      }
      this.data.activePageId = page.id;
    }
    return page;
  }

  setActivePage(pageId) {
    const page = this.getPage(pageId);
    if (!page || page.deleted) return;
    this.data.activePageId = pageId;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (_) {}
    this.emit('navigate');
  }

  getChildren(parentId) {
    return this.data.pages.filter((p) => !p.deleted && p.parentId === parentId);
  }

  getBreadcrumbs(pageId) {
    const trail = [];
    const visited = new Set();
    let curr = this.getPage(pageId);
    while (curr && !visited.has(curr.id)) {
      visited.add(curr.id);
      trail.unshift(curr);
      curr = curr.parentId ? this.getPage(curr.parentId) : null;
    }
    return trail;
  }

  createPage(parentId = null, title = '', switchTo = true) {
    const now = Date.now();
    const page = {
      id: uid('pg'),
      parentId,
      title,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      collapsed: false,
      blocks: [createBlock('paragraph', '')],
    };
    this.data.pages.push(page);
    if (parentId) {
      const parent = this.getPage(parentId);
      if (parent) parent.collapsed = false;
    }
    if (switchTo) {
      this.data.activePageId = page.id;
    }
    this.saveLocal('page-create');
    return page;
  }

  duplicatePage(pageId) {
    const src = this.getPage(pageId);
    if (!src) return null;
    const now = Date.now();
    const copy = {
      id: uid('pg'),
      parentId: src.parentId,
      title: src.title ? `${src.title} (สำเนา)` : 'ไม่มีชื่อหน้า (สำเนา)',
      createdAt: now,
      updatedAt: now,
      deleted: false,
      collapsed: false,
      blocks: src.blocks.map((b) => ({ ...b, id: uid('blk') })),
    };
    this.data.pages.push(copy);
    this.data.activePageId = copy.id;
    this.saveLocal('page-create');
    return copy;
  }

  updatePageTitle(pageId, title) {
    const page = this.getPage(pageId);
    if (!page) return;
    page.title = title;
    page.updatedAt = Date.now();
    for (const p of this.data.pages) {
      for (const b of p.blocks) {
        if (b.type === 'subpage' && b.pageId === pageId) {
          b.text = title || 'ไม่มีชื่อหน้า';
        }
      }
    }
    this.saveLocal('title-edit');
  }

  updatePageBlocks(pageId, blocks) {
    const page = this.getPage(pageId);
    if (!page) return;
    page.blocks = blocks.length > 0 ? blocks : [createBlock('paragraph', '')];
    page.updatedAt = Date.now();
    this.saveLocal('content-edit');
  }

  toggleCollapse(pageId) {
    const page = this.getPage(pageId);
    if (!page) return;
    page.collapsed = !page.collapsed;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
    } catch (_) {}
    this.emit('tree');
  }

  trashPage(pageId) {
    const toDelete = new Set();
    const collect = (id) => {
      toDelete.add(id);
      for (const child of this.data.pages) {
        if (child.parentId === id && !toDelete.has(child.id)) {
          collect(child.id);
        }
      }
    };
    collect(pageId);

    for (const p of this.data.pages) {
      if (toDelete.has(p.id)) {
        p.deleted = true;
        p.updatedAt = Date.now();
      }
    }

    if (toDelete.has(this.data.activePageId)) {
      const next = this.getActivePages()[0];
      if (next) {
        this.data.activePageId = next.id;
      } else {
        const fresh = this.createPage(null, '', true);
        this.data.activePageId = fresh.id;
      }
    }
    this.saveLocal('trash');
  }

  restorePage(pageId) {
    const page = this.getPage(pageId);
    if (!page) return;
    page.deleted = false;
    if (page.parentId) {
      const parent = this.getPage(page.parentId);
      if (!parent || parent.deleted) {
        page.parentId = null;
      }
    }
    page.updatedAt = Date.now();
    this.saveLocal('restore');
  }

  permanentlyDeletePage(pageId) {
    this.data.pages = this.data.pages.filter((p) => p.id !== pageId);
    this.saveLocal('trash');
  }

  emptyTrash() {
    this.data.pages = this.data.pages.filter((p) => !p.deleted);
    this.saveLocal('trash');
  }

  searchAll(query) {
    const q = (query || '').trim().toLowerCase();
    const results = [];

    // Search standalone tasks
    for (const task of this.getTasks()) {
      if (!q || task.text.toLowerCase().includes(q) || (task.group || '').toLowerCase().includes(q)) {
        results.push({
          kind: 'task',
          id: task.id,
          title: `${task.done ? '[x]' : '[ ]'} ${task.text}`,
          snippet: task.dueDate ? `กำหนด ${task.dueDate}` : (task.group || 'งานที่ต้องทำ'),
          updatedAt: task.createdAt,
          score: q && task.text.toLowerCase().includes(q) ? 2 : 1,
        });
      }
    }

    // Search pages
    for (const page of this.getActivePages()) {
      const titleMatch = (page.title || '').toLowerCase().includes(q);
      let matchedBlock = null;
      for (const b of page.blocks) {
        const plain = stripHtml(b.text);
        if (q && plain.toLowerCase().includes(q)) {
          matchedBlock = plain;
          break;
        }
      }
      if (!q || titleMatch || matchedBlock) {
        results.push({
          kind: 'page',
          id: page.id,
          page,
          title: page.title || 'ไม่มีชื่อหน้า',
          snippet: matchedBlock || this.getPageSnippet(page),
          updatedAt: page.updatedAt,
          score: titleMatch ? 3 : 1,
        });
      }
    }

    return results.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
  }

  getPageSnippet(page) {
    for (const b of page.blocks) {
      if (b.type === 'divider') continue;
      const plain = stripHtml(b.text).trim();
      if (plain) return plain.slice(0, 100);
    }
    return 'หน้าว่าง';
  }

  exportPageAsMarkdown(pageId) {
    const page = this.getPage(pageId);
    if (!page) return '';
    const lines = [`# ${page.title || 'ไม่มีชื่อหน้า'}`, ''];
    let numCounter = 0;

    for (const b of page.blocks) {
      const indent = '  '.repeat(b.indent || 0);
      const text = htmlToMarkdown(b.text || '');

      if (b.type !== 'number') numCounter = 0;

      switch (b.type) {
        case 'h1': lines.push(`# ${text}`, ''); break;
        case 'h2': lines.push(`## ${text}`, ''); break;
        case 'h3': lines.push(`### ${text}`, ''); break;
        case 'bullet': lines.push(`${indent}- ${text}`); break;
        case 'number': numCounter += 1; lines.push(`${indent}${numCounter}. ${text}`); break;
        case 'todo': lines.push(`${indent}- [${b.checked ? 'x' : ' '}] ${text}`); break;
        case 'quote': lines.push(`> ${text}`, ''); break;
        case 'code': lines.push('```', stripHtml(b.text || ''), '```', ''); break;
        case 'divider': lines.push(b.text ? `\n---\n<!-- ${stripHtml(b.text)} -->\n` : '\n---\n'); break;
        case 'subpage': lines.push(`- [[${stripHtml(b.text || 'หน้าย่อย')}]]`); break;
        default: lines.push(text, ''); break;
      }
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  importMarkdownAsPage(filename, content) {
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    let title = filename.replace(/\.(md|txt)$/i, '');
    const blocks = [];
    let inCode = false;
    let codeBuf = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (line.trim().startsWith('```')) {
        if (inCode) {
          blocks.push(createBlock('code', escapeHtml(codeBuf.join('\n'))));
          codeBuf = [];
          inCode = false;
        } else {
          inCode = true;
        }
        continue;
      }

      if (inCode) {
        codeBuf.push(line);
        continue;
      }

      if (i === 0 && line.startsWith('# ')) {
        title = line.slice(2).trim();
        continue;
      }

      if (/^---+$/.test(line.trim())) {
        blocks.push(createBlock('divider', ''));
      } else if (line.startsWith('### ')) {
        blocks.push(createBlock('h3', escapeHtml(line.slice(4))));
      } else if (line.startsWith('## ')) {
        blocks.push(createBlock('h2', escapeHtml(line.slice(3))));
      } else if (line.startsWith('# ')) {
        blocks.push(createBlock('h1', escapeHtml(line.slice(2))));
      } else if (/^\s*-\s*\[(x|X| )\]\s*/.test(line)) {
        const checked = /\[(x|X)\]/.test(line);
        const text = line.replace(/^\s*-\s*\[(x|X| )\]\s*/, '');
        blocks.push(createBlock('todo', escapeHtml(text), { checked }));
      } else if (/^\s*[-*]\s+/.test(line)) {
        const text = line.replace(/^\s*[-*]\s+/, '');
        blocks.push(createBlock('bullet', escapeHtml(text)));
      } else if (/^\s*\d+\.\s+/.test(line)) {
        const text = line.replace(/^\s*\d+\.\s+/, '');
        blocks.push(createBlock('number', escapeHtml(text)));
      } else if (line.startsWith('> ')) {
        blocks.push(createBlock('quote', escapeHtml(line.slice(2))));
      } else if (line.trim() !== '') {
        blocks.push(createBlock('paragraph', escapeHtml(line)));
      }
    }

    if (inCode && codeBuf.length > 0) {
      blocks.push(createBlock('code', escapeHtml(codeBuf.join('\n'))));
    }

    const page = this.createPage(null, title, true);
    page.blocks = blocks.length > 0 ? blocks : [createBlock('paragraph', '')];
    this.saveLocal('import');
    return page;
  }
}

export function stripHtml(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  return doc.body?.textContent || '';
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed, window.location.origin);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.href;
    }
  } catch (_) {}
  return '';
}

export function sanitizeInlineHtml(html) {
  if (!html || html === '<br>') return '';
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  const body = doc.body;
  if (!body) return '';

  const removeCompletely = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH']);
  const allowed = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'DEL', 'STRIKE', 'CODE', 'A', 'BR']);

  const walk = (node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        if (removeCompletely.has(child.tagName)) {
          child.remove();
          continue;
        }
        walk(child);
        if (!allowed.has(child.tagName)) {
          const frag = doc.createDocumentFragment();
          while (child.firstChild) frag.appendChild(child.firstChild);
          child.replaceWith(frag);
          continue;
        }

        let validHref = '';
        if (child.tagName === 'A') {
          validHref = sanitizeHttpUrl(child.getAttribute('href') || '');
        }
        for (const attr of Array.from(child.attributes)) {
          child.removeAttribute(attr.name);
        }
        if (child.tagName === 'A') {
          if (validHref) {
            child.setAttribute('href', validHref);
            child.setAttribute('target', '_blank');
            child.setAttribute('rel', 'noopener noreferrer');
          } else {
            const frag = doc.createDocumentFragment();
            while (child.firstChild) frag.appendChild(child.firstChild);
            child.replaceWith(frag);
          }
        }
      }
    }
  };

  walk(body);
  return body.innerHTML === '<br>' ? '' : body.innerHTML;
}

function htmlToMarkdown(html) {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<(strong|b)>(.*?)<\/\1>/gi, '**$2**')
    .replace(/<(em|i)>(.*?)<\/\1>/gi, '*$2*')
    .replace(/<(del|s|strike)>(.*?)<\/\1>/gi, '~~$2~~')
    .replace(/<code>(.*?)<\/code>/gi, '`$1`')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}
