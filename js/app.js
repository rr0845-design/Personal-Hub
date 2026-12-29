// Main Application Controller — Personal Hub (Today, To-Do, Google Calendar, Google Docs & Notes)

import { WorkspaceStore, escapeHtml, sanitizeInlineHtml, stripHtml } from './store.js?v=7';
import { CloudDriveManager } from './cloudDrive.js?v=8';
import { BlockEditor } from './editor.js?v=7';
import { HubViews } from './hubViews.js?v=8';
import { SourceDrawer } from './sourceDrawer.js?v=7';
import {
  initMotion,
  animateAppBoot,
  animateViewEnter,
  animateOverlayOpen,
  animateOverlayClose,
  animatePopoverOpen,
  animateSidebarToggle,
  setSidebarOpen,
  animateToastShow,
} from './motion.js?v=7';

const $ = (id) => document.getElementById(id);
const mobileQuery = window.matchMedia('(max-width: 768px)');
const isMobileViewport = () => mobileQuery.matches;

function closeMobileSidebar(instant = false) {
  if (isMobileViewport() && !$('sidebar').classList.contains('collapsed')) {
    setSidebarOpen($('sidebar'), $('sidebar-backdrop'), false, instant);
  }
}

const store = new WorkspaceStore();
const cloud = new CloudDriveManager(store);

// activeView: 'hub' | 'todo' | 'calendar' | 'docs' | 'note' | 'stream'
let activeView = 'hub';

// Initialize Block Editor for personal notes
const editor = new BlockEditor({
  container: $('blocks-container'),
  slashMenu: $('slash-menu'),
  onChange: (pageId, blocks) => {
    store.updatePageBlocks(pageId, blocks);
  },
  onNavigatePage: (pageId) => {
    openNotePage(pageId);
  },
  onCreateSubpage: () => {
    const active = store.getActivePage();
    return store.createPage(active.id, '', false);
  },
  onStylusDetected: () => {
    document.body.classList.add('stylus-mode');
    if (activeView === 'note') {
      animatePopoverOpen($('stylus-fab'));
    }
  },
});

// Initialize Slide-Over / Popup Original News Source Reader
const sourceDrawer = new SourceDrawer({
  getWorkerUrl: () => cloud.getState().authWorkerUrl || '',
  onSaveAsNote: (title, markdown) => {
    const page = store.importMarkdownAsPage(title, markdown);
    openNotePage(page.id);
    showToast('บันทึกข่าวต้นฉบับเป็นหน้าโน้ตแล้ว');
  },
  onToast: (msg) => showToast(msg),
});

// Initialize Hub Views (Today, To-Do, Calendar, Docs)
const hubViews = new HubViews({
  store,
  cloud,
  onNavigateView: (view, preserveDoc = false) => {
    if (view === 'docs' && !preserveDoc) hubViews.activeDoc = null;
    setActiveView(view);
  },
  onOpenPage: (pageId, focusTitleAfter = false) => {
    openNotePage(pageId, focusTitleAfter);
  },
  onOpenCloud: async () => {
    const st = cloud.getState();
    if (st.hasPersistentSession) {
      try {
        await cloud.ensureFreshSession();
        showToast('ต่ออายุเซสชัน Google อัตโนมัติแล้ว');
        await Promise.allSettled([
          hubViews.refreshTasks(true),
          hubViews.refreshCalendar(true),
          hubViews.refreshDocs(true),
        ]);
        return;
      } catch (err) {
        if (!err || err.code !== 'SESSION_EXPIRED') {
          showToast(err?.message || 'เชื่อมต่อเครือข่ายไม่ได้ กรุณาลองใหม่อีกครั้ง');
          return;
        }
      }
    }
    if (st.gdriveClientId) {
      try {
        await cloud.connectGoogle(st.gdriveClientId, st.gdriveFilename, st.docsFolder, st.authWorkerUrl);
        showToast(
          cloud.getState().hasPersistentSession
            ? 'เชื่อมต่อ Google แบบถาวรสำเร็จ กำลังดึง Tasks, Calendar & Docs...'
            : 'เชื่อมต่อ Google สำเร็จ กำลังดึง Tasks, Calendar & Docs...'
        );
        await Promise.allSettled([
          hubViews.refreshTasks(true),
          hubViews.refreshCalendar(true),
          hubViews.refreshDocs(true),
        ]);
      } catch (err) {
        showToast(err.message || 'เชื่อมต่อ Google ไม่สำเร็จ');
        openCloudPanel();
      }
      return;
    }
    openCloudPanel();
  },
  onOpenFolderPicker: () => openFolderPicker(),
  onOpenSource: (url, meta) => sourceDrawer.open(url, meta),
  onToast: (msg) => showToast(msg),
  onRefreshChrome: () => {
    renderHubBadges();
    renderBreadcrumbs();
  },
});

// ===========================================================================
// View Navigation & Rendering
// ===========================================================================

function setActiveView(view) {
  activeView = view;
  closeMobileSidebar();

  $('hub-canvas').classList.toggle('hidden', view !== 'hub');
  $('todo-canvas').classList.toggle('hidden', view !== 'todo');
  $('calendar-canvas').classList.toggle('hidden', view !== 'calendar');
  $('docs-canvas').classList.toggle('hidden', view !== 'docs');
  $('page-canvas').classList.toggle('hidden', view !== 'note');
  $('stream-canvas').classList.toggle('hidden', view !== 'stream');

  $('btn-stream-mode').classList.toggle('active', view === 'stream');
  if ($('stylus-fab')) {
    if (view === 'note' && editor.stylusDetected) {
      $('stylus-fab').classList.remove('hidden');
    } else {
      $('stylus-fab').classList.add('hidden');
    }
  }

  // Highlight hub nav buttons
  document.querySelectorAll('.nav-row[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === view);
  });

  renderAll('navigate');
  $('editor-scroll').scrollTop = 0;

  const activeCanvasMap = {
    hub: $('hub-canvas'),
    todo: $('todo-canvas'),
    calendar: $('calendar-canvas'),
    docs: $('docs-canvas'),
    note: $('page-canvas'),
    stream: $('stream-canvas'),
  };
  animateViewEnter(activeCanvasMap[view]);

  // Auto-load Google data when entering Todo / Calendar / Docs / Hub if connected
  const st = cloud.getState();
  if (st.gdriveConnected) {
    if ((view === 'todo' || view === 'hub') && cloud.tasksCache.length === 0) {
      hubViews.refreshTasks();
    }
    if ((view === 'calendar' || view === 'hub') && cloud.eventsCache.length === 0) {
      hubViews.refreshCalendar();
    }
    if ((view === 'docs' || view === 'hub') && cloud.docsCache.length === 0) {
      hubViews.refreshDocs();
    }
  }
}

function openNotePage(pageId, focusTitleAfter = false) {
  store.setActivePage(pageId);
  activeView = 'note';
  setActiveView('note');
  if (focusTitleAfter) focusTitle();
}

function renderAll(reason = 'init') {
  renderSidebar();
  renderHubBadges();
  renderBreadcrumbs();
  renderTrashBadge();

  if (activeView === 'hub') {
    hubViews.renderHub($('hub-canvas'));
    document.title = 'วันนี้ — Personal Hub';
    return;
  }
  if (activeView === 'todo') {
    hubViews.renderTodo($('todo-canvas'));
    document.title = 'งานที่ต้องทำ — Personal Hub';
    return;
  }
  if (activeView === 'calendar') {
    hubViews.renderCalendar($('calendar-canvas'));
    document.title = 'ปฏิทิน — Personal Hub';
    return;
  }
  if (activeView === 'docs') {
    hubViews.renderDocs($('docs-canvas'));
    document.title = hubViews.activeDoc ? `${hubViews.activeDoc.name} — Docs` : 'เอกสาร / ข่าว — Personal Hub';
    return;
  }
  if (activeView === 'stream') {
    renderStreamMode();
    document.title = 'โหมดเรียงหน้า — Personal Hub';
    return;
  }

  // Note editor view
  const page = store.getActivePage();
  renderPageHeader(page, reason);
  if (['init', 'navigate', 'page-create', 'cloud-load', 'cloud-merge', 'import', 'trash', 'restore', 'task-edit'].includes(reason)) {
    editor.loadPage(page);
  }
}

function renderHubBadges() {
  const st = cloud.getState();
  const activeTasks = st.gdriveConnected || st.demoMode ? cloud.tasksCache : store.getTasks();
  const openTasks =
    activeTasks.filter((t) => !t.done).length +
    store.getNoteTodos().filter((t) => !t.done).length;
  $('badge-todo').textContent = openTasks > 0 ? String(openTasks) : '';

  const evCount = cloud.eventsCache.length;
  $('badge-calendar').textContent = evCount > 0 ? String(evCount) : '';

  const docsCount = cloud.docsCache.length || store.getPinnedDocs().length;
  $('badge-docs').textContent = docsCount > 0 ? String(docsCount) : '';
}

function renderSidebar() {
  const tree = $('page-tree');
  tree.innerHTML = '';
  const activeId = store.getActivePage().id;
  const visited = new Set();

  const buildBranch = (parentId) => {
    const children = store.getChildren(parentId);
    const frag = document.createDocumentFragment();

    for (const page of children) {
      if (visited.has(page.id)) continue;
      visited.add(page.id);
      const subChildren = store.getChildren(page.id);
      const node = document.createElement('div');
      node.className = 'tree-node';

      const row = document.createElement('div');
      row.className = `tree-row${activeView === 'note' && page.id === activeId ? ' active' : ''}`;

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = `tree-toggle${subChildren.length === 0 ? ' empty' : ''}`;
      toggleBtn.textContent = page.collapsed ? '▸' : '▾';
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        store.toggleCollapse(page.id);
      });

      const titleSpan = document.createElement('span');
      titleSpan.className = 'tree-title';
      titleSpan.textContent = page.title || 'ไม่มีชื่อหน้า';

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'tree-add-btn';
      addBtn.textContent = '+';
      addBtn.title = 'สร้างหน้าย่อย';
      addBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const created = store.createPage(page.id, '', true);
        if (created) openNotePage(created.id, true);
      });

      row.addEventListener('click', () => openNotePage(page.id));

      row.appendChild(toggleBtn);
      row.appendChild(titleSpan);
      row.appendChild(addBtn);
      node.appendChild(row);

      if (subChildren.length > 0 && !page.collapsed) {
        const childWrap = document.createElement('div');
        childWrap.className = 'tree-children';
        childWrap.appendChild(buildBranch(page.id));
        node.appendChild(childWrap);
      }

      frag.appendChild(node);
    }
    return frag;
  };

  tree.appendChild(buildBranch(null));
}

function renderBreadcrumbs() {
  const container = $('breadcrumbs');
  container.innerHTML = '';

  const st = cloud.getState();
  const simpleTitles = {
    hub: 'วันนี้',
    todo: st.gdriveConnected || st.demoMode ? 'งานที่ต้องทำ · Google Tasks' : 'งานที่ต้องทำ',
    calendar: 'ปฏิทิน · Google Calendar',
    docs: hubViews.activeDoc ? `เอกสาร / ข่าว / ${hubViews.activeDoc.name}` : 'เอกสาร / ข่าว · Google Docs',
    stream: 'บันทึกทั้งหมด (โหมดเรียงหน้า)',
  };

  if (simpleTitles[activeView]) {
    const span = document.createElement('span');
    span.className = 'crumb current';
    span.textContent = simpleTitles[activeView];
    container.appendChild(span);
    return;
  }

  const page = store.getActivePage();
  const trail = store.getBreadcrumbs(page.id);

  trail.forEach((p, idx) => {
    if (idx > 0) {
      const sep = document.createElement('span');
      sep.className = 'sep';
      sep.textContent = '/';
      container.appendChild(sep);
    }
    const isLast = idx === trail.length - 1;
    const item = document.createElement('span');
    item.className = `crumb${isLast ? ' current' : ''}`;
    item.textContent = p.title || 'ไม่มีชื่อหน้า';
    if (!isLast) {
      item.addEventListener('click', () => openNotePage(p.id));
    }
    container.appendChild(item);
  });
}

function renderPageHeader(page, reason) {
  const titleEl = $('page-title');
  if (document.activeElement !== titleEl || reason !== 'title-edit') {
    titleEl.textContent = page.title || '';
  }
  $('page-updated').textContent = `อัปเดต ${formatTime(page.updatedAt)}`;
  document.title = page.title ? `${page.title} — Personal Hub` : 'บันทึก — Personal Hub';
}

function renderTrashBadge() {
  const count = store.getTrashedPages().length;
  $('trash-count').textContent = count > 0 ? `(${count})` : '';
}

function renderStreamMode() {
  const container = $('stream-canvas');
  container.innerHTML = '';

  const pages = [];
  const visited = new Set();
  const walk = (parentId) => {
    for (const p of store.getChildren(parentId)) {
      if (visited.has(p.id)) continue;
      visited.add(p.id);
      pages.push(p);
      walk(p.id);
    }
  };
  walk(null);

  pages.forEach((page, idx) => {
    const section = document.createElement('article');
    section.className = 'stream-page';

    const header = document.createElement('div');
    header.className = 'stream-page-header';

    const title = document.createElement('h2');
    title.className = 'stream-page-title';
    title.textContent = page.title || 'ไม่มีชื่อหน้า';
    title.addEventListener('click', () => openNotePage(page.id));

    const date = document.createElement('span');
    date.className = 'stream-page-date';
    date.textContent = formatTime(page.updatedAt);

    header.appendChild(title);
    header.appendChild(date);
    section.appendChild(header);

    const body = document.createElement('div');
    body.className = 'stream-page-body';

    const nonEmptyBlocks = page.blocks.filter((b) => b.type === 'divider' || stripHtml(b.text).trim() !== '');
    if (nonEmptyBlocks.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'stream-empty';
      empty.textContent = '— หน้าว่าง —';
      body.appendChild(empty);
    } else {
      let num = 0;
      for (const b of nonEmptyBlocks) {
        if (b.type !== 'number') num = 0;
        const el = document.createElement('div');
        if (b.type === 'divider') {
          el.className = 'stream-divider';
        } else if (b.type === 'h1') {
          el.className = 'stream-h1';
          el.innerHTML = sanitizeInlineHtml(b.text);
        } else if (b.type === 'h2') {
          el.className = 'stream-h2';
          el.innerHTML = sanitizeInlineHtml(b.text);
        } else if (b.type === 'h3') {
          el.className = 'stream-h3';
          el.innerHTML = sanitizeInlineHtml(b.text);
        } else if (b.type === 'quote') {
          el.className = 'stream-quote';
          el.innerHTML = sanitizeInlineHtml(b.text);
        } else if (b.type === 'code') {
          el.className = 'stream-code';
          el.textContent = b.text;
        } else if (b.type === 'bullet') {
          el.innerHTML = `– ${sanitizeInlineHtml(b.text)}`;
        } else if (b.type === 'number') {
          num += 1;
          el.innerHTML = `${num}. ${sanitizeInlineHtml(b.text)}`;
        } else if (b.type === 'todo') {
          el.innerHTML = `${b.checked ? '[x]' : '[ ]'} ${sanitizeInlineHtml(b.text)}`;
        } else if (b.type === 'subpage') {
          el.innerHTML = `→ ${escapeHtml(b.text)}`;
        } else {
          el.innerHTML = sanitizeInlineHtml(b.text);
        }
        body.appendChild(el);
      }
    }

    section.appendChild(body);
    container.appendChild(section);

    if (idx < pages.length - 1) {
      const sep = document.createElement('div');
      sep.className = 'stream-page-separator';
      sep.innerHTML = `<div class="rule"></div><span class="page-num">${String(idx + 1).padStart(2, '0')}</span><div class="rule"></div>`;
      container.appendChild(sep);
    }
  });
}

// ===========================================================================
// Cloud & Google Workspace State UI
// ===========================================================================

function renderCloudState(state) {
  const badge = $('sync-status');
  badge.className = 'sync-status';

  if (state.mode === 'local') {
    badge.textContent = state.demoMode ? 'โหมดตัวอย่าง' : 'ในเครื่อง';
  } else if (state.status === 'syncing') {
    badge.textContent = 'กำลังซิงค์...';
    badge.classList.add('syncing');
  } else if (state.status === 'synced') {
    badge.textContent = state.mode === 'gdrive' ? 'Google ✓' : 'Cloud File ✓';
    badge.classList.add('synced');
  } else if (state.status === 'unsaved') {
    badge.textContent = 'รอบันทึก...';
  } else if (state.status === 'error') {
    badge.textContent = 'ซิงค์ขัดข้อง';
    badge.classList.add('error');
  } else {
    badge.textContent = 'ออฟไลน์';
  }

  if (state.mode === 'gdrive') {
    $('cloud-active-mode').textContent = `Google Drive + Tasks + Docs + Calendar (${state.gdriveFilename})`;
  } else if (state.mode === 'fs') {
    $('cloud-active-mode').textContent = `ไฟล์ในเครื่อง (${state.fsFileName})`;
  } else {
    $('cloud-active-mode').textContent = state.demoMode ? 'โหมดตัวอย่าง (Local)' : 'บันทึกในเบราว์เซอร์ (Local)';
  }

  $('cloud-last-sync').textContent = state.lastSyncAt ? formatTime(state.lastSyncAt) : '—';

  const msgEl = $('cloud-message');
  if (state.lastError) {
    msgEl.textContent = state.lastError;
    msgEl.className = 'cloud-message error';
    msgEl.classList.remove('hidden');
  } else if (state.lastMessage) {
    msgEl.textContent = state.lastMessage;
    msgEl.className = 'cloud-message';
    msgEl.classList.remove('hidden');
  } else {
    msgEl.classList.add('hidden');
  }

  // Local Cloud Drive File
  const fsInfo = $('fs-file-info');
  if (state.fsFileName) {
    fsInfo.textContent =
      state.mode === 'fs'
        ? `กำลังเชื่อมต่อไฟล์: ${state.fsFileName}`
        : `ไฟล์ที่เคยเชื่อมต่อ: ${state.fsFileName} (คลิก "โหลดใหม่" เพื่อเชื่อมต่อต่อ)`;
    $('fs-actions-sep').classList.remove('hidden');
    $('btn-fs-pull').classList.remove('hidden');
    $('btn-fs-disconnect').classList.remove('hidden');
  } else {
    fsInfo.textContent = state.fsSupported
      ? 'ยังไม่ได้เลือกไฟล์'
      : 'เบราว์เซอร์นี้ไม่รองรับ File System Access API (ใช้เชื่อมต่อ Google ด้านบนแทนได้)';
    $('fs-actions-sep').classList.add('hidden');
    $('btn-fs-pull').classList.add('hidden');
    $('btn-fs-disconnect').classList.add('hidden');
  }

  // Google OAuth inputs & actions
  const clientInput = $('gdrive-client-id');
  if (document.activeElement !== clientInput) clientInput.value = state.gdriveClientId || '';

  const workerInput = $('gdrive-worker-url');
  if (workerInput && document.activeElement !== workerInput) workerInput.value = state.authWorkerUrl || '';

  const fileInput = $('gdrive-filename');
  if (document.activeElement !== fileInput) fileInput.value = state.gdriveFilename || 'my-workspace.json';

  const gdConnected = state.gdriveConnected;
  $('btn-gdrive-connect').textContent = gdConnected ? 'เชื่อมต่อใหม่' : 'เชื่อมต่อ Google';
  $('btn-gdrive-pull').classList.toggle('hidden', !gdConnected);
  $('btn-gdrive-push').classList.toggle('hidden', !gdConnected);
  $('btn-gdrive-files').classList.toggle('hidden', !gdConnected);
  $('btn-gdrive-disconnect').classList.toggle('hidden', !gdConnected);
  $('btn-demo-toggle').textContent = state.demoMode ? 'ปิดโหมดตัวอย่าง' : 'เปิดข้อมูลตัวอย่าง';
  $('btn-demo-toggle').classList.toggle('hidden', gdConnected);

  if (gdConnected && state.hasPersistentSession) {
    $('gdrive-status-info').textContent = `เชื่อมต่อ Google แล้ว (ล็อกอินถาวรผ่าน Worker) · ไฟล์ข้อมูล: ${state.gdriveFilename}`;
  } else if (gdConnected) {
    $('gdrive-status-info').textContent = `เชื่อมต่อ Google แล้ว (จำเซสชัน ~1 ชม.) · ไฟล์ข้อมูล: ${state.gdriveFilename}`;
  } else {
    $('gdrive-status-info').textContent = 'ยังไม่ได้เชื่อมต่อบัญชี Google';
  }

  renderHubBadges();
}

// ===========================================================================
// Search, Trash & Cloud Overlays
// ===========================================================================

function openSearch() {
  closeMobileSidebar(true);
  const el = $('search-overlay');
  closeAllOverlays(true, el);
  animateOverlayOpen(el);
  const input = $('search-input');
  input.value = '';
  renderSearchResults('');
  input.focus();
}

function renderSearchResults(query) {
  const list = $('search-results');
  list.innerHTML = '';
  const st = cloud.getState();
  const baseResults = store.searchAll(query);
  const gResults = [];

  if (st.gdriveConnected || st.demoMode) {
    const q = (query || '').trim().toLowerCase();
    for (const task of cloud.tasksCache) {
      if (
        !q ||
        task.text.toLowerCase().includes(q) ||
        (task.notes || '').toLowerCase().includes(q)
      ) {
        gResults.push({
          kind: 'gtask',
          id: task.id,
          title: `${task.done ? '[x]' : '[ ]'} ${task.text}`,
          snippet: task.dueDate ? `กำหนด ${task.dueDate}` : task.notes || 'Google Tasks',
          updatedAt: task.updatedAt || Date.now(),
          score: q && task.text.toLowerCase().includes(q) ? 2.5 : 1,
        });
      }
    }
  }

  const results = [...gResults, ...baseResults].sort(
    (a, b) => b.score - a.score || b.updatedAt - a.updatedAt
  );

  if (results.length === 0) {
    list.innerHTML = '<div class="empty-state">ไม่พบข้อมูลที่ตรงกับคำค้นหา</div>';
    return;
  }

  for (const item of results) {
    const row = document.createElement('div');
    row.className = 'list-item';
    const tag = item.kind === 'gtask' ? 'Google Tasks' : item.kind === 'task' ? 'To-Do' : 'บันทึก';
    row.innerHTML = `
      <div class="list-item-main">
        <div class="list-item-title">${escapeHtml(item.title)}</div>
        <div class="list-item-snippet">${escapeHtml(item.snippet)}</div>
      </div>
      <span class="sync-status">${tag}</span>
    `;
    row.addEventListener('click', () => {
      closeAllOverlays();
      if (item.kind === 'task' || item.kind === 'gtask') {
        setActiveView('todo');
      } else {
        openNotePage(item.id);
      }
    });
    list.appendChild(row);
  }
}

function openTrash() {
  closeMobileSidebar(true);
  const el = $('trash-overlay');
  closeAllOverlays(true, el);
  animateOverlayOpen(el);
  renderTrashList();
}

function renderTrashList() {
  const list = $('trash-list');
  list.innerHTML = '';
  const trashed = store.getTrashedPages();

  if (trashed.length === 0) {
    list.innerHTML = '<div class="empty-state">ถังขยะว่างเปล่า</div>';
    return;
  }

  for (const page of trashed) {
    const row = document.createElement('div');
    row.className = 'list-item';

    const main = document.createElement('div');
    main.className = 'list-item-main';
    main.innerHTML = `<div class="list-item-title">${escapeHtml(page.title || 'ไม่มีชื่อหน้า')}</div>`;

    const actions = document.createElement('div');
    actions.className = 'list-item-actions';

    const restoreBtn = document.createElement('button');
    restoreBtn.className = 'text-btn action-link';
    restoreBtn.textContent = 'กู้คืน';
    restoreBtn.addEventListener('click', () => {
      store.restorePage(page.id);
      renderTrashList();
      showToast('กู้คืนหน้าแล้ว');
    });

    const delBtn = document.createElement('button');
    delBtn.className = 'text-btn danger';
    delBtn.textContent = 'ลบถาวร';
    delBtn.addEventListener('click', () => {
      store.permanentlyDeletePage(page.id);
      renderTrashList();
      showToast('ลบหน้าถาวรแล้ว');
    });

    actions.appendChild(restoreBtn);
    actions.appendChild(delBtn);
    row.appendChild(main);
    row.appendChild(actions);
    list.appendChild(row);
  }
}

function openCloudPanel() {
  closeMobileSidebar(true);
  const el = $('cloud-overlay');
  closeAllOverlays(true, el);
  animateOverlayOpen(el);
  $('gdrive-file-list').classList.add('hidden');
  const clientInput = $('gdrive-client-id');
  clientInput.type = 'password';
  $('btn-toggle-client-id').textContent = 'แสดง';
  $('gdrive-client-details').open = !cloud.getState().gdriveClientId;
  renderCloudState(cloud.getState());
}

let folderReqSeq = 0;
let folderSearchTimer = null;

function openFolderPicker() {
  closeMobileSidebar(true);
  const st = cloud.getState();
  if (!st.gdriveConnected && !st.demoMode) {
    showToast('กรุณาเชื่อมต่อ Google ก่อนปักหมุดโฟลเดอร์');
    openCloudPanel();
    return;
  }
  const el = $('folder-overlay');
  closeAllOverlays(true, el);
  animateOverlayOpen(el);
  const input = $('folder-search-input');
  input.value = '';
  input.focus();
  loadAndRenderFolderPicker('');
}

async function loadAndRenderFolderPicker(query = '') {
  const list = $('folder-results');
  const seq = ++folderReqSeq;
  const qLower = query.trim().toLowerCase();

  const renderFolderItems = (folders, loading = false) => {
    list.innerHTML = '';
    if (folders.length === 0 && !loading) {
      list.innerHTML = '<div class="empty-state">ไม่พบโฟลเดอร์ใน Google Drive ที่ตรงกับคำค้นหา</div>';
      return;
    }
    for (const folder of folders) {
      const isPinned = store.isFolderPinned(folder.id);
      const row = document.createElement('div');
      row.className = 'list-item';
      row.innerHTML = `
        <div class="list-item-main">
          <div class="list-item-title">${escapeHtml(folder.name)}</div>
        </div>
        <span class="text-btn ${isPinned ? 'active' : 'action-link'}">${isPinned ? '★ ปักหมุดแล้ว' : '+ ปักหมุด'}</span>
      `;
      row.addEventListener('click', () => {
        const nowPinned = store.togglePinFolder(folder);
        hubViews.selectedFolderFilter = nowPinned ? folder.id : 'auto';
        showToast(nowPinned ? `ปักหมุดโฟลเดอร์ "${folder.name}" แล้ว` : `เลิกปักหมุด "${folder.name}" แล้ว`);
        renderFolderItems(folders, false);
        hubViews.refreshDocs(true);
      });
      list.appendChild(row);
    }
    if (loading) {
      const hint = document.createElement('div');
      hint.className = 'empty-state';
      hint.textContent = 'กำลังค้นหาโฟลเดอร์ใน Google Drive...';
      list.appendChild(hint);
    }
  };

  // Show matching pinned folders immediately while Drive query runs
  const pinnedMatches = store
    .getPinnedFolders()
    .filter((f) => !qLower || f.name.toLowerCase().includes(qLower));
  renderFolderItems(pinnedMatches, true);

  try {
    const fetched = await cloud.listDriveFolders(query);
    if (seq !== folderReqSeq) return;

    // Merge pinned matches at top, deduplicated by id
    const seen = new Set();
    const merged = [];
    for (const f of [...pinnedMatches, ...fetched]) {
      if (f && f.id && !seen.has(f.id)) {
        seen.add(f.id);
        merged.push(f);
      }
    }
    renderFolderItems(merged, false);
  } catch (err) {
    if (seq !== folderReqSeq) return;
    list.innerHTML = `<div class="empty-state">${escapeHtml(err.message || 'ไม่สามารถโหลดรายชื่อโฟลเดอร์ได้')}</div>`;
  }
}

function closeAllOverlays(instant = false, exceptEl = null) {
  [$('search-overlay'), $('trash-overlay'), $('folder-overlay'), $('cloud-overlay')].forEach((el) => {
    if (el && el !== exceptEl) {
      animateOverlayClose(el, instant);
    }
  });
  if (sourceDrawer && exceptEl !== $('source-drawer')) {
    sourceDrawer.close(instant);
  }
  $('page-menu').classList.add('hidden');
}

// ===========================================================================
// Event Listeners
// ===========================================================================

function bindEvents() {
  store.subscribe((_, reason) => {
    renderAll(reason);
    if (
      ['content-edit', 'title-edit', 'page-create', 'trash', 'restore', 'import', 'task-edit', 'pin-edit'].includes(
        reason
      )
    ) {
      cloud.scheduleAutoSync();
    }
    if (reason === 'cloud-load' && cloud.getState().gdriveConnected) {
      hubViews.refreshDocs(true);
    }
  });

  cloud.subscribe((state) => {
    renderCloudState(state);
    if (['hub', 'todo', 'calendar', 'docs'].includes(activeView)) {
      renderAll('cloud');
    }
  });

  // Hub sidebar navigation
  document.querySelectorAll('.nav-row[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.view;
      if (target === 'docs') hubViews.activeDoc = null;
      setActiveView(target);
    });
  });

  // Page title editing (with IME / Scribble composition guard)
  const titleEl = $('page-title');
  let titleComposing = false;
  titleEl.addEventListener('compositionstart', () => {
    titleComposing = true;
  });
  titleEl.addEventListener('compositionend', () => {
    titleComposing = false;
    const page = store.getActivePage();
    store.updatePageTitle(page.id, titleEl.textContent || '');
  });
  titleEl.addEventListener('input', () => {
    if (titleComposing) return;
    const page = store.getActivePage();
    store.updatePageTitle(page.id, titleEl.textContent || '');
  });
  titleEl.addEventListener('keydown', (e) => {
    if (titleComposing || e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      editor.focusFirst();
    }
  });

  const tailEl = $('editor-tail');
  tailEl.addEventListener('click', () => editor.focusEnd());
  tailEl.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') {
      e.preventDefault();
      editor.focusEnd();
    }
  });

  // Stylus & Quick Command controls
  const openSlashFromButton = (btnEl) => {
    const rect = btnEl.getBoundingClientRect();
    editor.openSlashMenuAt(null, rect.left, rect.bottom + 8);
  };
  $('btn-open-slash').addEventListener('click', (e) => {
    e.stopPropagation();
    openSlashFromButton(e.currentTarget);
  });
  $('btn-fab-slash').addEventListener('click', (e) => {
    e.stopPropagation();
    openSlashFromButton(e.currentTarget);
  });

  $('btn-insert-page-break').addEventListener('click', () => editor.insertDividerAfterActive());
  $('btn-add-subpage').addEventListener('click', () => {
    const active = store.getActivePage();
    const sub = store.createPage(active.id, '', false);
    editor.insertSubpageBlock(sub);
    openNotePage(sub.id, true);
  });

  // Sidebar top & footer controls
  $('workspace-title-btn').addEventListener('click', () => setActiveView('hub'));

  const createNewNote = () => {
    const created = store.createPage(null, '', true);
    openNotePage(created.id, true);
  };
  $('btn-new-page').addEventListener('click', createNewNote);
  $('btn-new-page-inline').addEventListener('click', createNewNote);

  $('btn-search-sidebar').addEventListener('click', openSearch);
  $('btn-stream-mode').addEventListener('click', () => {
    setActiveView(activeView === 'stream' ? 'note' : 'stream');
  });
  $('btn-trash-toggle').addEventListener('click', openTrash);
  $('btn-toggle-sidebar').addEventListener('click', () =>
    animateSidebarToggle($('sidebar'), $('sidebar-backdrop'))
  );
  if ($('btn-close-sidebar')) {
    $('btn-close-sidebar').addEventListener('click', () =>
      setSidebarOpen($('sidebar'), $('sidebar-backdrop'), false)
    );
  }
  if ($('sidebar-backdrop')) {
    $('sidebar-backdrop').addEventListener('click', () =>
      setSidebarOpen($('sidebar'), $('sidebar-backdrop'), false)
    );
  }
  mobileQuery.addEventListener('change', (e) => {
    setSidebarOpen($('sidebar'), $('sidebar-backdrop'), !e.matches, true);
  });

  // Topbar Cloud & Sync
  $('btn-cloud-panel').addEventListener('click', openCloudPanel);
  $('btn-sync-now').addEventListener('click', async () => {
    const st = cloud.getState();
    if (st.mode === 'local' && !st.demoMode) {
      openCloudPanel();
      return;
    }
    try {
      if (st.mode !== 'local') await cloud.pushNow();
      if (st.gdriveConnected) {
        await Promise.allSettled([
          hubViews.refreshTasks(true),
          hubViews.refreshCalendar(true),
          hubViews.refreshDocs(true),
        ]);
      }
      showToast('ซิงค์ข้อมูลล่าสุดแล้ว');
    } catch (err) {
      showToast(err.message || 'ซิงค์ไม่สำเร็จ');
    }
  });

  // Page Actions popover
  const pageMenu = $('page-menu');
  $('btn-page-actions').addEventListener('click', (e) => {
    e.stopPropagation();
    const isHidden = pageMenu.classList.contains('hidden');
    closeAllOverlays();
    if (isHidden) {
      const rect = e.currentTarget.getBoundingClientRect();
      pageMenu.style.top = `${rect.bottom + 8}px`;
      pageMenu.style.right = `${window.innerWidth - rect.right}px`;
      pageMenu.style.left = 'auto';
      animatePopoverOpen(pageMenu);
    }
  });

  document.addEventListener('click', (e) => {
    if (!pageMenu.classList.contains('hidden') && !pageMenu.contains(e.target)) {
      pageMenu.classList.add('hidden');
    }
  });

  pageMenu.addEventListener('click', (e) => {
    const item = e.target.closest('[data-action]');
    if (!item) return;
    const action = item.dataset.action;
    pageMenu.classList.add('hidden');

    const active = store.getActivePage();
    if (action === 'export-md') {
      const md = store.exportPageAsMarkdown(active.id);
      downloadFile(`${sanitizeFilename(active.title || 'note')}.md`, md, 'text/markdown');
      showToast('ส่งออกไฟล์ Markdown แล้ว');
    } else if (action === 'export-json') {
      downloadFile('my-workspace.json', store.exportJSON(), 'application/json');
      showToast('ดาวน์โหลดไฟล์สำรอง JSON แล้ว');
    } else if (action === 'import-file') {
      $('file-import-input').click();
    } else if (action === 'duplicate-page') {
      const copy = store.duplicatePage(active.id);
      if (copy) openNotePage(copy.id);
      showToast('ทำสำเนาหน้าบันทึกแล้ว');
    } else if (action === 'delete-page') {
      store.trashPage(active.id);
      showToast('ย้ายหน้าบันทึกไปถังขยะแล้ว');
    }
  });

  // Search Overlay
  $('search-input').addEventListener('input', (e) => renderSearchResults(e.target.value));
  $('btn-close-search').addEventListener('click', closeAllOverlays);
  $('search-overlay').addEventListener('click', (e) => {
    if (e.target === $('search-overlay')) closeAllOverlays();
  });

  // Trash Overlay
  $('btn-close-trash').addEventListener('click', closeAllOverlays);
  $('trash-overlay').addEventListener('click', (e) => {
    if (e.target === $('trash-overlay')) closeAllOverlays();
  });
  $('btn-empty-trash').addEventListener('click', () => {
    if (store.getTrashedPages().length === 0) return;
    store.emptyTrash();
    renderTrashList();
    showToast('ล้างถังขยะแล้ว');
  });

  // Folder Picker Overlay
  $('folder-search-input').addEventListener('input', (e) => {
    const val = e.target.value;
    clearTimeout(folderSearchTimer);
    folderSearchTimer = setTimeout(() => {
      loadAndRenderFolderPicker(val);
    }, 250);
  });
  $('btn-close-folder').addEventListener('click', closeAllOverlays);
  $('folder-overlay').addEventListener('click', (e) => {
    if (e.target === $('folder-overlay')) closeAllOverlays();
  });

  // Cloud Overlay
  $('btn-close-cloud').addEventListener('click', closeAllOverlays);
  $('cloud-overlay').addEventListener('click', (e) => {
    if (e.target === $('cloud-overlay')) closeAllOverlays();
  });

  $('btn-toggle-client-id').addEventListener('click', () => {
    const input = $('gdrive-client-id');
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    $('btn-toggle-client-id').textContent = isHidden ? 'ซ่อน' : 'แสดง';
  });

  // Google OAuth Connect (Drive + Tasks + Docs + Calendar)
  $('btn-gdrive-connect').addEventListener('click', async () => {
    try {
      const workerVal = $('gdrive-worker-url') ? $('gdrive-worker-url').value : undefined;
      await cloud.connectGoogle(
        $('gdrive-client-id').value,
        $('gdrive-filename').value,
        cloud.getState().docsFolder,
        workerVal
      );
      const afterState = cloud.getState();
      if (afterState.lastMessage && afterState.lastMessage.includes('Refresh Token')) {
        showToast(afterState.lastMessage);
      } else {
        showToast(
          afterState.hasPersistentSession
            ? 'เชื่อมต่อ Google แบบถาวรสำเร็จ กำลังดึง Tasks, Calendar & Docs...'
            : 'เชื่อมต่อ Google สำเร็จ กำลังดึง Tasks, Calendar & Docs...'
        );
      }
      await Promise.allSettled([
        hubViews.refreshTasks(true),
        hubViews.refreshCalendar(true),
        hubViews.refreshDocs(true),
      ]);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('btn-gdrive-pull').addEventListener('click', async () => {
    try {
      await cloud.pullFromGoogleDrive();
      await Promise.allSettled([
        hubViews.refreshTasks(true),
        hubViews.refreshCalendar(true),
        hubViews.refreshDocs(true),
      ]);
      showToast('ดึงข้อมูลล่าสุดจาก Google แล้ว');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('btn-gdrive-push').addEventListener('click', async () => {
    try {
      await cloud.pushToGoogleDrive();
      showToast('บันทึกขึ้น Google Drive แล้ว');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('btn-gdrive-files').addEventListener('click', async () => {
    const listEl = $('gdrive-file-list');
    listEl.innerHTML = '<div class="empty-state">กำลังโหลดรายการไฟล์...</div>';
    listEl.classList.remove('hidden');
    try {
      const files = await cloud.listDriveWorkspaceFiles();
      listEl.innerHTML = '';
      if (files.length === 0) {
        listEl.innerHTML = '<div class="empty-state">ยังไม่มีไฟล์ .json ที่สร้างโดยแอปนี้บน Google Drive</div>';
        return;
      }
      for (const f of files) {
        const row = document.createElement('div');
        row.className = 'list-item';
        row.innerHTML = `
          <div class="list-item-main"><div class="list-item-title">${escapeHtml(f.name)}</div></div>
          <span class="sync-status">${formatShortDate(Date.parse(f.modifiedTime || ''))}</span>
        `;
        row.addEventListener('click', async () => {
          try {
            await cloud.selectDriveFile(f.id, f.name);
            listEl.classList.add('hidden');
            showToast(`โหลดไฟล์ ${f.name} แล้ว`);
          } catch (err) {
            showToast(err.message);
          }
        });
        listEl.appendChild(row);
      }
    } catch (err) {
      listEl.innerHTML = `<div class="empty-state">${escapeHtml(err.message)}</div>`;
    }
  });

  $('btn-gdrive-disconnect').addEventListener('click', () => {
    cloud.disconnectGoogle();
    $('gdrive-file-list').classList.add('hidden');
    showToast('ออกจากระบบ Google แล้ว');
  });

  $('btn-demo-toggle').addEventListener('click', () => {
    const next = !cloud.demoMode;
    cloud.enableDemoMode(next);
    if (next) closeAllOverlays();
    showToast(next ? 'เปิดโหมดตัวอย่างแล้ว' : 'ปิดโหมดตัวอย่างแล้ว');
  });

  // File System Access API
  $('btn-fs-open').addEventListener('click', async () => {
    try {
      const name = await cloud.openFileSystemFile();
      if (name) showToast(`โหลดจาก ${name} แล้ว`);
    } catch (err) {
      if (err.name !== 'AbortError') showToast(err.message);
    }
  });

  $('btn-fs-create').addEventListener('click', async () => {
    try {
      const name = await cloud.createFileSystemFile();
      if (name) showToast(`สร้างและเชื่อมไฟล์ ${name} แล้ว`);
    } catch (err) {
      if (err.name !== 'AbortError') showToast(err.message);
    }
  });

  $('btn-fs-pull').addEventListener('click', async () => {
    try {
      await cloud.pullFromFileSystem();
      showToast('โหลดข้อมูลล่าสุดจากไฟล์แล้ว');
    } catch (err) {
      showToast(err.message);
    }
  });

  $('btn-fs-disconnect').addEventListener('click', async () => {
    await cloud.disconnectFileSystem();
    showToast('ยกเลิกการเชื่อมต่อไฟล์แล้ว');
  });

  // Manual backup / import
  $('btn-manual-export').addEventListener('click', () => {
    downloadFile('my-workspace.json', store.exportJSON(), 'application/json');
    showToast('ดาวน์โหลดไฟล์สำรองแล้ว');
  });

  $('btn-manual-import').addEventListener('click', () => $('file-import-input').click());

  $('btn-wipe-local').addEventListener('click', async () => {
    const ok = window.confirm(
      'ต้องการล้างข้อมูลที่แคชไว้ในเบราว์เซอร์นี้ทั้งหมดหรือไม่? (ข้อมูลบน Google Drive จะไม่ถูกลบ)'
    );
    if (!ok) return;
    cloud.disconnectGoogle();
    await cloud.disconnectFileSystem();
    try {
      localStorage.removeItem('personal_notion_cloud_settings_v1');
    } catch (_) {}
    store.resetLocalWorkspace();
    closeAllOverlays();
    showToast('ล้างข้อมูลในเบราว์เซอร์เรียบร้อยแล้ว');
  });

  $('file-import-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(text);
        if (!parsed || !Array.isArray(parsed.pages)) throw new Error('ไฟล์ JSON ไม่ถูกต้อง');
        store.replaceWorkspace(parsed, 'import');
        showToast(`นำเข้าข้อมูลจาก ${file.name} แล้ว`);
      } else {
        const page = store.importMarkdownAsPage(file.name, text);
        openNotePage(page.id);
        showToast(`นำเข้าหน้า ${file.name} แล้ว`);
      }
      closeAllOverlays();
    } catch (err) {
      showToast(err.message || 'นำเข้าไฟล์ไม่สำเร็จ');
    }
  });

  // Open local text/md/html directly into pure-black Docs Reader
  $('doc-local-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const isHtml = file.name.toLowerCase().endsWith('.html');
      hubViews.openLocalTextInReader(file.name, text, isHtml);
    } catch (err) {
      showToast('เปิดไฟล์ไม่สำเร็จ');
    }
  });

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const isMod = e.metaKey || e.ctrlKey;
    if (isMod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if ($('search-overlay').classList.contains('hidden')) openSearch();
      else closeAllOverlays();
    } else if (isMod && e.key === '\\') {
      e.preventDefault();
      animateSidebarToggle($('sidebar'), $('sidebar-backdrop'));
    } else if (isMod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (cloud.mode === 'local') {
        showToast('บันทึกในเครื่องแล้ว');
      } else {
        cloud.pushNow().then(() => showToast('ซิงค์ขึ้น Cloud Drive แล้ว')).catch((err) => showToast(err.message));
      }
    } else if (e.key === 'Escape') {
      if (sourceDrawer.isOpen()) {
        sourceDrawer.close();
        return;
      }
      editor.closeSlashMenu();
      closeAllOverlays();
      closeMobileSidebar();
    }
  });
}

// ===========================================================================
// Helpers
// ===========================================================================

function focusTitle() {
  requestAnimationFrame(() => $('page-title').focus());
}

function showToast(message) {
  animateToastShow($('toast'), message);
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFilename(name) {
  return name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'note';
}

function formatTime(ts) {
  if (!ts || Number.isNaN(ts)) return '—';
  return new Date(ts).toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatShortDate(ts) {
  if (!ts || Number.isNaN(ts)) return '';
  return new Date(ts).toLocaleDateString('th-TH', { day: '2-digit', month: 'short' });
}

// Boot into Today Hub
initMotion();
bindEvents();
if (isMobileViewport()) {
  setSidebarOpen($('sidebar'), $('sidebar-backdrop'), false, true);
}
setActiveView('hub');
animateAppBoot();
renderCloudState(cloud.getState());
cloud.init().then(() => {
  if (cloud.getState().gdriveConnected) {
    Promise.allSettled([
      hubViews.refreshTasks(true),
      hubViews.refreshCalendar(true),
      hubViews.refreshDocs(true),
    ]);
  }
});

// Pull latest updates from Google Drive (e.g., edits made via Gemini MCP) when returning to tab or waking from sleep
let lastVisibilitySyncAt = 0;
let lastGoogleRefreshAt = 0;
async function resumeGoogleSessionAndSync() {
  const now = Date.now();
  if (now - lastVisibilitySyncAt < 10_000) return;

  const st = cloud.getState();
  if ((!st.gdriveConnected && !st.hasPersistentSession) || cloud.isSyncing) return;
  lastVisibilitySyncAt = now;

  try {
    const ok = await cloud.ensureFreshSession();
    if (!ok || cloud.mode !== 'gdrive') return;
    const updated = await cloud.pullFromGoogleDrive({ mergeIfDirty: true, silent: true });
    if (updated) {
      showToast('ซิงค์ข้อมูลล่าสุดจาก Google Drive แล้ว');
    }
  } catch (_) {
    return;
  }

  if (now - lastGoogleRefreshAt >= 30_000) {
    lastGoogleRefreshAt = now;
    Promise.allSettled([
      hubViews.refreshTasks(true),
      hubViews.refreshCalendar(true),
    ]);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    resumeGoogleSessionAndSync();
  }
});

window.addEventListener('online', () => {
  lastVisibilitySyncAt = 0;
  resumeGoogleSessionAndSync();
});
