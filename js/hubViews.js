// Personal Hub Views — Today Overview, To-Do Hub, Google Calendar, Google Docs Reader
// All strictly pure black (#000000), borderless typography, separated by crisp hairline rules.

import { escapeHtml, sanitizeHttpUrl, todayISO } from './store.js?v=7';
import { cleanGoogleDocHtml } from './cloudDrive.js?v=8';
import { animateViewEnter, animateListRefresh } from './motion.js?v=7';

export class HubViews {
  constructor({ store, cloud, onNavigateView, onOpenPage, onOpenCloud, onOpenFolderPicker, onOpenSource, onToast, onRefreshChrome }) {
    this.store = store;
    this.cloud = cloud;
    this.onNavigateView = onNavigateView;
    this.onOpenPage = onOpenPage;
    this.onOpenCloud = onOpenCloud;
    this.onOpenFolderPicker = onOpenFolderPicker || (() => {});
    this.onOpenSource = onOpenSource || null;
    this.onToast = onToast;
    this.onRefreshChrome = onRefreshChrome || (() => {});

    // View states
    this.todoFilter = 'all'; // all | today | priority | done
    this.tasksLoading = false;
    this.tasksError = '';
    this.showNewTaskListForm = false;

    this.calendarDays = 14;
    this.selectedCalendarId = 'primary';
    this.calendarLoading = false;
    this.calendarError = '';
    this.showAddEventForm = false;

    this.docsQuery = '';
    this.selectedFolderFilter = 'auto'; // 'auto' | 'all' | 'pinned' | <folderId>
    this.docsLoading = false;
    this.docsError = '';
    this.activeDoc = null; // { id, name, mimeType, modifiedTime, webViewLink }
    this.activeDocHtml = '';
    this.activeDocPlain = '';
    this.activeDocLoading = false;
    this.readerFontSize = 15.5;
  }

  // =========================================================================
  // Data Fetching Helpers (Google Calendar + Google Docs)
  // =========================================================================

  isUsingGoogleTasks() {
    const st = this.cloud.getState();
    return Boolean(st.gdriveConnected || st.demoMode);
  }

  getActiveTasksList() {
    return this.isUsingGoogleTasks() ? this.cloud.tasksCache : this.store.getTasks();
  }

  async refreshTasks(force = false) {
    if (!this.isUsingGoogleTasks()) return;
    if (this.tasksLoading && !force) return;

    this.tasksLoading = true;
    this.tasksError = '';
    this.renderTodo(document.getElementById('todo-canvas'));
    this.renderHub(document.getElementById('hub-canvas'));

    try {
      if (this.cloud.taskListsCache.length === 0) {
        await this.cloud.listTaskLists();
      }
      await this.cloud.listGoogleTasks(this.cloud.activeTaskListId);
    } catch (err) {
      this.tasksError = err.message || 'ไม่สามารถดึงข้อมูล Google Tasks ได้';
    } finally {
      this.tasksLoading = false;
      this.renderTodo(document.getElementById('todo-canvas'));
      this.renderHub(document.getElementById('hub-canvas'));
      this.onRefreshChrome();
    }
  }

  async refreshCalendar(force = false) {
    const state = this.cloud.getState();
    if (!state.gdriveConnected && !state.demoMode) return;
    if (this.calendarLoading && !force) return;

    this.calendarLoading = true;
    this.calendarError = '';
    this.renderCalendar(document.getElementById('calendar-canvas'));
    this.renderHub(document.getElementById('hub-canvas'));

    try {
      if (this.cloud.calendarListCache.length === 0) {
        await this.cloud.listCalendars().catch(() => {});
      }
      await this.cloud.listCalendarEvents({
        calendarId: this.selectedCalendarId,
        days: this.calendarDays,
      });
    } catch (err) {
      this.calendarError = err.message || 'ไม่สามารถดึงข้อมูลปฏิทินได้';
    } finally {
      this.calendarLoading = false;
      this.renderCalendar(document.getElementById('calendar-canvas'));
      this.renderHub(document.getElementById('hub-canvas'));
      this.onRefreshChrome();
    }
  }

  getEffectiveFolderSelection() {
    const pinned = this.store.getPinnedFolders();
    if (this.selectedFolderFilter === 'all') {
      return { mode: 'all', folderIds: [], label: 'ไฟล์ Google Docs ล่าสุด (ทั้งหมดใน Drive)' };
    }
    if (this.selectedFolderFilter === 'pinned' && pinned.length > 1) {
      return {
        mode: 'pinned',
        folderIds: pinned.map((f) => f.id),
        label: 'ไฟล์จากทุกโฟลเดอร์ที่ปักหมุด',
      };
    }
    const matched = pinned.find((f) => f.id === this.selectedFolderFilter);
    if (matched) {
      return {
        mode: matched.id,
        folderIds: [matched.id],
        label: `ไฟล์ในโฟลเดอร์: ${matched.name}`,
      };
    }
    if (pinned.length === 1) {
      return {
        mode: pinned[0].id,
        folderIds: [pinned[0].id],
        label: `ไฟล์ในโฟลเดอร์: ${pinned[0].name}`,
      };
    }
    if (pinned.length > 1) {
      return {
        mode: 'pinned',
        folderIds: pinned.map((f) => f.id),
        label: 'ไฟล์จากทุกโฟลเดอร์ที่ปักหมุด',
      };
    }
    return { mode: 'all', folderIds: [], label: 'ไฟล์ Google Docs ล่าสุด' };
  }

  async refreshDocs(force = false) {
    const state = this.cloud.getState();
    if (!state.gdriveConnected && !state.demoMode) return;
    if (this.docsLoading && !force) return;

    this.docsLoading = true;
    this.docsError = '';
    this.renderDocs(document.getElementById('docs-canvas'));
    this.renderHub(document.getElementById('hub-canvas'));

    try {
      const sel = this.getEffectiveFolderSelection();
      await this.cloud.listGoogleDocs({
        query: this.docsQuery,
        folderIds: sel.folderIds,
      });
    } catch (err) {
      this.docsError = err.message || 'ไม่สามารถดึงรายการ Google Docs ได้';
    } finally {
      this.docsLoading = false;
      this.renderDocs(document.getElementById('docs-canvas'));
      this.renderHub(document.getElementById('hub-canvas'));
      this.onRefreshChrome();
    }
  }

  async openDocInReader(doc) {
    this.activeDoc = doc;
    this.activeDocHtml = '';
    this.activeDocPlain = '';
    this.activeDocLoading = true;
    this.onNavigateView('docs', true);
    this.renderDocs(document.getElementById('docs-canvas'));

    try {
      const content = await this.cloud.readGoogleDocContent(doc);
      this.activeDocHtml = content.html || '<p>เอกสารว่างเปล่า</p>';
      this.activeDocPlain = content.plainText || '';
    } catch (err) {
      this.activeDocHtml = `<p class="error-text">${escapeHtml(err.message || 'เปิดอ่านเอกสารไม่สำเร็จ')}</p>`;
    } finally {
      this.activeDocLoading = false;
      this.renderDocs(document.getElementById('docs-canvas'));
    }
  }

  openLocalTextInReader(filename, text, isHtml = false) {
    this.activeDoc = {
      id: 'local_' + Date.now(),
      name: filename,
      mimeType: 'text/plain',
      modifiedTime: new Date().toISOString(),
      isLocal: true,
    };
    this.activeDocPlain = text;
    this.activeDocHtml = isHtml
      ? cleanGoogleDocHtml(text)
      : text
          .split(/\n{2,}/)
          .map((p) => `<p>${linkifyPlainText(p).replace(/\n/g, '<br>')}</p>`)
          .join('');
    this.activeDocLoading = false;
    this.onNavigateView('docs', true);
    this.renderDocs(document.getElementById('docs-canvas'));
  }

  // =========================================================================
  // 1. TODAY HUB OVERVIEW (หน้าภาพรวม)
  // =========================================================================

  renderHub(container) {
    if (!container) return;
    const state = this.cloud.getState();
    const usingGTasks = this.isUsingGoogleTasks();
    const today = todayISO();
    const tasks = this.getActiveTasksList();
    const pendingTasks = tasks.filter((t) => !t.done);
    const noteTodos = this.store.getNoteTodos().filter((t) => !t.done);
    const todayEvents = getTodayAndTomorrowEvents(this.cloud.eventsCache);
    const pinnedDocs = this.store.getPinnedDocs();
    const docsList = pinnedDocs.length > 0 ? pinnedDocs : this.cloud.docsCache.slice(0, 5);
    const recentPages = this.store
      .getActivePages()
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 5);

    container.innerHTML = '';

    // Header
    const header = document.createElement('header');
    header.className = 'view-header';
    header.innerHTML = `
      <div>
        <h1 class="view-title">${formatThaiFullDate(new Date())}</h1>
        <div class="view-subtitle">
          งานค้าง ${pendingTasks.length + noteTodos.length} รายการ · กิจกรรมใกล้ถึง ${todayEvents.length} รายการ
        </div>
      </div>
      <div class="view-header-actions">
        ${
          !state.gdriveConnected && !state.demoMode
            ? `<button id="hub-btn-connect" class="text-btn action-link">เชื่อมต่อ Google</button>
               <span class="sep">/</span>
               <button id="hub-btn-demo" class="text-btn muted">ดูตัวอย่าง</button>`
            : `<button id="hub-btn-refresh" class="text-btn muted">รีเฟรช</button>`
        }
      </div>
    `;
    container.appendChild(header);

    header.querySelector('#hub-btn-connect')?.addEventListener('click', () => this.onOpenCloud());
    header.querySelector('#hub-btn-demo')?.addEventListener('click', () => {
      this.cloud.enableDemoMode(true);
      this.renderHub(container);
      this.onToast('เปิดโหมดตัวอย่าง Calendar & Docs แล้ว');
    });
    header.querySelector('#hub-btn-refresh')?.addEventListener('click', () => {
      this.refreshTasks(true);
      this.refreshCalendar(true);
      this.refreshDocs(true);
      this.onToast('กำลังอัปเดตข้อมูล...');
    });

    // --- Section 1: Google Calendar ---
    container.appendChild(
      buildSectionRule('กิจกรรม · Google Calendar', 'ดูทั้งหมด →', () => this.onNavigateView('calendar'))
    );

    const calSection = document.createElement('div');
    calSection.className = 'hub-section';

    if (!state.gdriveConnected && !state.demoMode) {
      calSection.appendChild(this.buildDisconnectedNotice('เชื่อม Google เพื่อแสดงตารางกิจกรรมจาก Google Calendar'));
    } else if (this.calendarLoading && todayEvents.length === 0) {
      calSection.innerHTML = `<div class="muted-line">กำลังโหลดกิจกรรม...</div>`;
    } else if (todayEvents.length === 0) {
      calSection.innerHTML = `<div class="muted-line">ไม่มีกิจกรรมในช่วงวันนี้และพรุ่งนี้</div>`;
    } else {
      for (const ev of todayEvents.slice(0, 6)) {
        calSection.appendChild(this.buildEventRow(ev, true));
      }
    }
    container.appendChild(calSection);

    // --- Section 2: To-Do List ---
    container.appendChild(
      buildSectionRule(
        usingGTasks ? 'งานที่ต้องทำ · Google Tasks' : 'งานที่ต้องทำ · To-Do',
        'จัดการทั้งหมด →',
        () => this.onNavigateView('todo')
      )
    );

    const todoSection = document.createElement('div');
    todoSection.className = 'hub-section';

    // Quick inline add task right in Hub
    const quickForm = document.createElement('form');
    quickForm.className = 'inline-add-row';
    quickForm.innerHTML = `
      <span class="inline-prefix">+</span>
      <input type="text" class="bare-input inline-add-input" placeholder="เพิ่มงานใหม่วันนี้แล้วกด Enter..." autocomplete="off" />
    `;
    quickForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = quickForm.querySelector('input');
      const val = input.value.trim();
      if (!val) return;
      if (usingGTasks) {
        try {
          await this.cloud.createGoogleTask({ title: val, dueDate: today });
          input.value = '';
        } catch (err) {
          this.onToast(err.message || 'เพิ่มงานไม่สำเร็จ');
        }
      } else {
        this.store.addTask(val, { dueDate: today });
        input.value = '';
      }
    });
    todoSection.appendChild(quickForm);

    if (usingGTasks && this.tasksError) {
      const errDiv = document.createElement('div');
      errDiv.className = 'error-text';
      errDiv.textContent = this.tasksError;
      todoSection.appendChild(errDiv);
    }

    const topTasks = pendingTasks
      .slice()
      .sort((a, b) => (b.priority ? 1 : 0) - (a.priority ? 1 : 0) || (a.dueDate || '9').localeCompare(b.dueDate || '9'))
      .slice(0, 7);

    if (usingGTasks && this.tasksLoading && pendingTasks.length === 0) {
      const loadingDiv = document.createElement('div');
      loadingDiv.className = 'muted-line';
      loadingDiv.textContent = 'กำลังโหลด Google Tasks...';
      todoSection.appendChild(loadingDiv);
    } else if (topTasks.length === 0 && noteTodos.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted-line';
      empty.textContent = 'ไม่มีงานค้าง ยอดเยี่ยมมาก';
      todoSection.appendChild(empty);
    } else {
      for (const task of topTasks) {
        todoSection.appendChild(this.buildTaskRow(task, true));
      }
      for (const nt of noteTodos.slice(0, 3)) {
        todoSection.appendChild(this.buildNoteTodoRow(nt));
      }
    }
    container.appendChild(todoSection);

    // --- Section 3: Google Docs / News ---
    container.appendChild(
      buildSectionRule('เอกสาร / ข่าว · Google Docs', 'เปิดคลังเอกสาร →', () => this.onNavigateView('docs'))
    );

    const docsSection = document.createElement('div');
    docsSection.className = 'hub-section';

    if (!state.gdriveConnected && !state.demoMode && pinnedDocs.length === 0) {
      docsSection.appendChild(this.buildDisconnectedNotice('เชื่อม Google เพื่อเปิดอ่านไฟล์ข่าวและเอกสาร Google Docs ตรงนี้'));
    } else if (this.docsLoading && docsList.length === 0) {
      docsSection.innerHTML = `<div class="muted-line">กำลังโหลดรายการเอกสาร...</div>`;
    } else if (docsList.length === 0) {
      docsSection.innerHTML = `<div class="muted-line">ยังไม่มีเอกสารล่าสุด</div>`;
    } else {
      for (const doc of docsList.slice(0, 5)) {
        docsSection.appendChild(this.buildDocRow(doc, true));
      }
    }
    container.appendChild(docsSection);

    // --- Section 4: Recent Personal Notes ---
    container.appendChild(
      buildSectionRule('บันทึกส่วนตัวล่าสุด', '+ สร้างหน้าใหม่', () => {
        const created = this.store.createPage(null, '', true);
        this.onOpenPage(created.id, true);
      })
    );

    const notesSection = document.createElement('div');
    notesSection.className = 'hub-section';
    for (const p of recentPages) {
      const row = document.createElement('div');
      row.className = 'hub-row clickable';
      row.innerHTML = `
        <span class="hub-row-title">${escapeHtml(p.title || 'ไม่มีชื่อหน้า')}</span>
        <span class="hub-row-meta">${formatShortDate(p.updatedAt)}</span>
      `;
      row.addEventListener('click', () => this.onOpenPage(p.id));
      notesSection.appendChild(row);
    }
    container.appendChild(notesSection);
  }

  // =========================================================================
  // 2. TO-DO HUB VIEW (งานที่ต้องทำ)
  // =========================================================================

  renderTodo(container) {
    if (!container) return;
    container.innerHTML = '';

    const state = this.cloud.getState();
    const usingGTasks = this.isUsingGoogleTasks();
    const today = todayISO();
    const allTasks = this.getActiveTasksList();
    const noteTodos = this.store.getNoteTodos();
    const pendingCount = allTasks.filter((t) => !t.done).length + noteTodos.filter((t) => !t.done).length;
    const doneCount = allTasks.filter((t) => t.done).length;

    const activeListObj = this.cloud.taskListsCache.find((l) => l.id === this.cloud.activeTaskListId);
    const subtitleText = usingGTasks
      ? `${state.gdriveConnected ? 'Google Tasks' : 'โหมดตัวอย่าง Google Tasks'}${activeListObj ? ' · ' + activeListObj.title : ''} · ค้างอยู่ ${pendingCount} รายการ · เสร็จแล้ว ${doneCount} รายการ`
      : `รายการในเครื่อง · ค้างอยู่ ${pendingCount} รายการ · เสร็จแล้ว ${doneCount} รายการ`;

    const actionButtons = [];
    if (doneCount > 0) {
      actionButtons.push(`<button id="todo-clear-done" class="text-btn muted">ล้างที่เสร็จแล้ว</button>`);
    }
    if (usingGTasks) {
      actionButtons.push(`<button id="todo-new-list" class="text-btn muted">+ รายการใหม่</button>`);
      actionButtons.push(`<button id="todo-refresh" class="text-btn muted">รีเฟรช</button>`);
    } else {
      actionButtons.push(`<button id="todo-connect" class="text-btn action-link">เชื่อมต่อ Google Tasks</button>`);
      actionButtons.push(`<button id="todo-demo" class="text-btn muted">ดูตัวอย่าง</button>`);
    }

    // Header
    const header = document.createElement('header');
    header.className = 'view-header';
    header.innerHTML = `
      <div>
        <h1 class="view-title">งานที่ต้องทำ</h1>
        <div class="view-subtitle">${escapeHtml(subtitleText)}</div>
      </div>
      <div class="view-header-actions">${actionButtons.join('<span class="sep">/</span>')}</div>
    `;
    container.appendChild(header);

    header.querySelector('#todo-clear-done')?.addEventListener('click', async () => {
      if (usingGTasks) {
        try {
          await this.cloud.clearCompletedGoogleTasks();
          this.onToast('ล้างรายการที่เสร็จแล้ว');
        } catch (err) {
          this.onToast(err.message || 'ล้างรายการไม่สำเร็จ');
        }
      } else {
        this.store.clearDoneTasks();
        this.onToast('ล้างรายการที่เสร็จแล้ว');
      }
    });
    header.querySelector('#todo-new-list')?.addEventListener('click', () => {
      this.showNewTaskListForm = !this.showNewTaskListForm;
      this.renderTodo(container);
    });
    header.querySelector('#todo-refresh')?.addEventListener('click', () => this.refreshTasks(true));
    header.querySelector('#todo-connect')?.addEventListener('click', () => this.onOpenCloud());
    header.querySelector('#todo-demo')?.addEventListener('click', () => {
      this.cloud.enableDemoMode(true);
      this.renderTodo(container);
      this.onToast('เปิดโหมดตัวอย่างแล้ว');
    });

    // Inline Filter Tabs + Google Tasks List selector
    const filterBar = document.createElement('div');
    filterBar.className = 'filter-bar';
    const filters = [
      { id: 'all', label: 'ทั้งหมด' },
      { id: 'today', label: 'วันนี้' },
      { id: 'priority', label: 'สำคัญ (!)' },
      { id: 'done', label: 'เสร็จแล้ว' },
    ];
    filters.forEach((f, i) => {
      if (i > 0) {
        const s = document.createElement('span');
        s.className = 'sep';
        s.textContent = '/';
        filterBar.appendChild(s);
      }
      const btn = document.createElement('button');
      btn.className = `text-btn${this.todoFilter === f.id ? ' active' : ' muted'}`;
      btn.textContent = f.label;
      btn.addEventListener('click', () => {
        this.todoFilter = f.id;
        this.renderTodo(container);
        animateListRefresh(container);
      });
      filterBar.appendChild(btn);
    });

    if (usingGTasks && this.cloud.taskListsCache.length > 0) {
      const sep = document.createElement('span');
      sep.className = 'sep';
      sep.textContent = '·';
      filterBar.appendChild(sep);

      const sel = document.createElement('select');
      sel.id = 'todo-list-select';
      sel.className = 'bare-select';
      for (const l of this.cloud.taskListsCache) {
        const opt = document.createElement('option');
        opt.value = l.id;
        opt.textContent = l.title || l.id;
        if (l.id === this.cloud.activeTaskListId) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', () => {
        this.cloud.activeTaskListId = sel.value;
        this.refreshTasks(true);
      });
      filterBar.appendChild(sel);
    }

    container.appendChild(filterBar);

    const topRule = document.createElement('div');
    topRule.className = 'page-title-rule';
    container.appendChild(topRule);

    // Optional inline New Google Task List Form
    if (this.showNewTaskListForm && usingGTasks) {
      const listForm = document.createElement('form');
      listForm.className = 'inline-add-row';
      listForm.innerHTML = `
        <span class="inline-prefix">+</span>
        <input id="new-tasklist-title" type="text" class="bare-input inline-add-input" placeholder="ชื่อรายการ Google Tasks ใหม่ (เช่น งาน, ส่วนตัว)..." required autocomplete="off" />
        <button type="submit" class="text-btn action-link">สร้าง</button>
        <span class="sep">/</span>
        <button id="cancel-tasklist-btn" type="button" class="text-btn muted">ยกเลิก</button>
      `;
      listForm.querySelector('#cancel-tasklist-btn').addEventListener('click', () => {
        this.showNewTaskListForm = false;
        this.renderTodo(container);
      });
      listForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = listForm.querySelector('#new-tasklist-title').value.trim();
        if (!title) return;
        try {
          await this.cloud.createTaskList(title);
          this.showNewTaskListForm = false;
          this.onToast('สร้างรายการ Google Tasks ใหม่แล้ว');
          await this.refreshTasks(true);
        } catch (err) {
          this.onToast(err.message || 'สร้างรายการไม่สำเร็จ');
        }
      });
      container.appendChild(listForm);
    }

    // Add Task Form (borderless)
    const form = document.createElement('form');
    form.className = 'task-create-form';
    form.innerHTML = `
      <div class="inline-add-row">
        <span class="inline-prefix">+</span>
        <input id="new-task-text" type="text" class="bare-input inline-add-input" placeholder="พิมพ์งานที่ต้องทำแล้วกด Enter..." autocomplete="off" />
      </div>
      <div class="task-create-meta">
        <input id="new-task-date" type="date" class="bare-meta-input" value="${this.todoFilter === 'today' ? today : ''}" title="วันครบกำหนด" />
        <span class="sep">/</span>
        <input id="new-task-group" type="text" class="bare-meta-input" placeholder="${usingGTasks ? 'รายละเอียดเพิ่มเติม (Notes)' : 'หมวดหมู่ (เช่น งาน, อ่าน)'}" autocomplete="off" />
        <span class="sep">/</span>
        <button id="new-task-prio" type="button" class="text-btn muted" data-prio="false">! สำคัญ</button>
        <span class="sep">/</span>
        <button type="submit" class="text-btn action-link">เพิ่ม</button>
      </div>
    `;
    const prioBtn = form.querySelector('#new-task-prio');
    prioBtn.addEventListener('click', () => {
      const next = prioBtn.dataset.prio !== 'true';
      prioBtn.dataset.prio = String(next);
      prioBtn.className = `text-btn${next ? ' active' : ' muted'}`;
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const textInput = form.querySelector('#new-task-text');
      const dateInput = form.querySelector('#new-task-date');
      const groupInput = form.querySelector('#new-task-group');
      const text = textInput.value.trim();
      if (!text) return;

      if (usingGTasks) {
        try {
          await this.cloud.createGoogleTask({
            title: text,
            dueDate: dateInput.value || '',
            notes: groupInput.value.trim(),
            priority: prioBtn.dataset.prio === 'true',
          });
          textInput.value = '';
          groupInput.value = '';
          prioBtn.dataset.prio = 'false';
          prioBtn.className = 'text-btn muted';
          textInput.focus();
        } catch (err) {
          this.onToast(err.message || 'เพิ่มงานใน Google Tasks ไม่สำเร็จ');
        }
      } else {
        this.store.addTask(text, {
          dueDate: dateInput.value || '',
          group: groupInput.value.trim(),
          priority: prioBtn.dataset.prio === 'true',
        });
        textInput.value = '';
        groupInput.value = '';
        prioBtn.dataset.prio = 'false';
        prioBtn.className = 'text-btn muted';
        textInput.focus();
      }
    });
    container.appendChild(form);

    if (usingGTasks && this.tasksError) {
      const errEl = document.createElement('div');
      errEl.className = 'error-text';
      errEl.textContent = this.tasksError;
      container.appendChild(errEl);
    }

    if (usingGTasks && this.tasksLoading && allTasks.length === 0) {
      const loadingEl = document.createElement('div');
      loadingEl.className = 'muted-line';
      loadingEl.textContent = 'กำลังดึงรายการจาก Google Tasks...';
      container.appendChild(loadingEl);
      return;
    }

    // Filter tasks
    let filtered = allTasks;
    if (this.todoFilter === 'today') {
      filtered = allTasks.filter((t) => !t.done && (t.dueDate === today || (t.dueDate && t.dueDate < today)));
    } else if (this.todoFilter === 'priority') {
      filtered = allTasks.filter((t) => !t.done && t.priority);
    } else if (this.todoFilter === 'done') {
      filtered = allTasks.filter((t) => t.done);
    }

    if (this.todoFilter === 'done') {
      container.appendChild(buildSectionRule('รายการที่เสร็จแล้ว'));
      const list = document.createElement('div');
      list.className = 'hub-section';
      if (filtered.length === 0) {
        list.innerHTML = `<div class="muted-line">ยังไม่มีรายการที่เสร็จแล้ว</div>`;
      } else {
        for (const t of filtered) list.appendChild(this.buildTaskRow(t, false));
      }
      container.appendChild(list);
      return;
    }

    const pending = filtered.filter((t) => !t.done);
    const urgentOrToday = pending.filter((t) => t.priority || (t.dueDate && t.dueDate <= today));
    const upcomingOrGeneral = pending.filter((t) => !urgentOrToday.includes(t));
    const completed = this.todoFilter === 'all' ? filtered.filter((t) => t.done) : [];

    // Urgent / Today
    if (urgentOrToday.length > 0) {
      container.appendChild(buildSectionRule('วันนี้ / สำคัญ'));
      const sec = document.createElement('div');
      sec.className = 'hub-section';
      for (const t of urgentOrToday) sec.appendChild(this.buildTaskRow(t, false));
      container.appendChild(sec);
    }

    // Upcoming / General
    if (upcomingOrGeneral.length > 0 || urgentOrToday.length === 0) {
      container.appendChild(buildSectionRule('รายการถัดไป'));
      const sec = document.createElement('div');
      sec.className = 'hub-section';
      if (upcomingOrGeneral.length === 0) {
        sec.innerHTML = `<div class="muted-line">ไม่มีรายการเพิ่มเติม</div>`;
      } else {
        for (const t of upcomingOrGeneral) sec.appendChild(this.buildTaskRow(t, false));
      }
      container.appendChild(sec);
    }

    // Tasks pulled automatically from Notes
    const openNoteTodos = noteTodos.filter((nt) => !nt.done);
    if (this.todoFilter === 'all' && openNoteTodos.length > 0) {
      container.appendChild(buildSectionRule('ดึงมาจากหน้าบันทึก'));
      const sec = document.createElement('div');
      sec.className = 'hub-section';
      for (const nt of openNoteTodos) sec.appendChild(this.buildNoteTodoRow(nt));
      container.appendChild(sec);
    }

    // Completed
    if (completed.length > 0) {
      container.appendChild(buildSectionRule(`เสร็จแล้ว (${completed.length})`));
      const sec = document.createElement('div');
      sec.className = 'hub-section';
      for (const t of completed) sec.appendChild(this.buildTaskRow(t, false));
      container.appendChild(sec);
    }
  }

  buildTaskRow(task, compact = false) {
    const isGTask = task.source === 'gtasks';
    const row = document.createElement('div');
    row.className = `task-row${task.done ? ' is-done' : ''}`;

    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'todo-toggle';
    checkBtn.textContent = task.done ? '[x]' : '[ ]';
    checkBtn.addEventListener('click', () => {
      if (isGTask) {
        this.cloud.toggleGoogleTask(task.id).catch((err) => this.onToast(err.message));
      } else {
        this.store.toggleTask(task.id);
      }
    });

    const textWrap = document.createElement('div');
    textWrap.className = 'task-text-wrap';

    const textSpan = document.createElement('span');
    textSpan.className = 'task-text';
    textSpan.textContent = task.text;
    textWrap.appendChild(textSpan);

    if (!compact && task.notes) {
      const notesDiv = document.createElement('div');
      notesDiv.className = 'task-notes';
      notesDiv.textContent = task.notes;
      textWrap.appendChild(notesDiv);
    }

    const metaParts = [];
    if (task.priority) metaParts.push('!');
    if (task.group) metaParts.push(`#${task.group}`);
    if (task.dueDate) metaParts.push(formatShortISODate(task.dueDate));

    const right = document.createElement('div');
    right.className = 'task-row-right';

    if (metaParts.length > 0) {
      const meta = document.createElement('span');
      meta.className = `hub-row-meta${task.dueDate && task.dueDate < todayISO() && !task.done ? ' overdue' : ''}`;
      meta.textContent = metaParts.join(' · ');
      right.appendChild(meta);
    }

    if (!compact) {
      const prio = document.createElement('button');
      prio.type = 'button';
      prio.className = `row-hover-btn${task.priority ? ' is-active' : ''}`;
      prio.textContent = '!';
      prio.title = 'สลับความสำคัญ';
      prio.addEventListener('click', () => {
        if (isGTask) {
          this.cloud.toggleGoogleTaskPriority(task.id).catch((err) => this.onToast(err.message));
        } else {
          this.store.toggleTaskPriority(task.id);
        }
      });

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'row-hover-btn danger';
      del.textContent = '×';
      del.title = 'ลบรายการ';
      del.addEventListener('click', () => {
        if (isGTask) {
          this.cloud.deleteGoogleTask(task.id).catch((err) => this.onToast(err.message));
        } else {
          this.store.deleteTask(task.id);
        }
      });

      right.appendChild(prio);
      right.appendChild(del);
    }

    row.appendChild(checkBtn);
    row.appendChild(textWrap);
    row.appendChild(right);
    return row;
  }

  buildNoteTodoRow(nt) {
    const row = document.createElement('div');
    row.className = `task-row${nt.done ? ' is-done' : ''}`;

    const checkBtn = document.createElement('button');
    checkBtn.type = 'button';
    checkBtn.className = 'todo-toggle';
    checkBtn.textContent = nt.done ? '[x]' : '[ ]';
    checkBtn.addEventListener('click', () => this.store.toggleNoteTodo(nt.pageId, nt.blockId));

    const textWrap = document.createElement('div');
    textWrap.className = 'task-text-wrap';
    textWrap.innerHTML = `<span class="task-text">${escapeHtml(nt.text)}</span>`;

    const pageLink = document.createElement('button');
    pageLink.type = 'button';
    pageLink.className = 'text-btn muted hub-row-meta';
    pageLink.textContent = `↗ ${nt.pageTitle}`;
    pageLink.addEventListener('click', () => this.onOpenPage(nt.pageId));

    row.appendChild(checkBtn);
    row.appendChild(textWrap);
    row.appendChild(pageLink);
    return row;
  }

  // =========================================================================
  // 3. GOOGLE CALENDAR VIEW (ปฏิทิน)
  // =========================================================================

  renderCalendar(container) {
    if (!container) return;
    container.innerHTML = '';
    const state = this.cloud.getState();

    const header = document.createElement('header');
    header.className = 'view-header';
    header.innerHTML = `
      <div>
        <h1 class="view-title">ปฏิทิน</h1>
        <div class="view-subtitle">
          ${state.gdriveConnected ? 'Google Calendar (เชื่อมต่อแล้ว)' : state.demoMode ? 'โหมดตัวอย่าง Google Calendar' : 'ยังไม่ได้เชื่อมต่อ Google'}
        </div>
      </div>
      <div class="view-header-actions">
        ${
          state.gdriveConnected || state.demoMode
            ? `<button id="cal-toggle-add" class="text-btn action-link">+ เพิ่มกิจกรรม</button>
               <span class="sep">/</span>
               <button id="cal-refresh" class="text-btn muted">รีเฟรช</button>`
            : `<button id="cal-connect" class="text-btn action-link">เชื่อมต่อ Google</button>
               <span class="sep">/</span>
               <button id="cal-demo" class="text-btn muted">ดูตัวอย่าง</button>`
        }
      </div>
    `;
    container.appendChild(header);

    header.querySelector('#cal-connect')?.addEventListener('click', () => this.onOpenCloud());
    header.querySelector('#cal-demo')?.addEventListener('click', () => {
      this.cloud.enableDemoMode(true);
      this.renderCalendar(container);
    });
    header.querySelector('#cal-refresh')?.addEventListener('click', () => this.refreshCalendar(true));
    header.querySelector('#cal-toggle-add')?.addEventListener('click', () => {
      this.showAddEventForm = !this.showAddEventForm;
      this.renderCalendar(container);
    });

    // Range & Calendar selector bar
    if (state.gdriveConnected || state.demoMode) {
      const bar = document.createElement('div');
      bar.className = 'filter-bar';
      const ranges = [
        { days: 1, label: 'วันนี้' },
        { days: 7, label: '7 วัน' },
        { days: 14, label: '14 วัน' },
        { days: 30, label: '30 วัน' },
      ];
      ranges.forEach((r, idx) => {
        if (idx > 0) {
          const s = document.createElement('span');
          s.className = 'sep';
          s.textContent = '/';
          bar.appendChild(s);
        }
        const btn = document.createElement('button');
        btn.className = `text-btn${this.calendarDays === r.days ? ' active' : ' muted'}`;
        btn.textContent = r.label;
        btn.addEventListener('click', () => {
          this.calendarDays = r.days;
          this.refreshCalendar(true);
        });
        bar.appendChild(btn);
      });

      if (this.cloud.calendarListCache.length > 1) {
        const sep = document.createElement('span');
        sep.className = 'sep';
        sep.textContent = '·';
        bar.appendChild(sep);

        const sel = document.createElement('select');
        sel.className = 'bare-select';
        for (const c of this.cloud.calendarListCache) {
          const opt = document.createElement('option');
          opt.value = c.id;
          opt.textContent = c.summary || c.id;
          if (c.id === this.selectedCalendarId) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener('change', () => {
          this.selectedCalendarId = sel.value;
          this.refreshCalendar(true);
        });
        bar.appendChild(sel);
      }

      container.appendChild(bar);
    }

    const rule = document.createElement('div');
    rule.className = 'page-title-rule';
    container.appendChild(rule);

    // Quick Add Calendar Event Form
    if (this.showAddEventForm && (state.gdriveConnected || state.demoMode)) {
      const form = document.createElement('form');
      form.className = 'task-create-form';
      form.innerHTML = `
        <div class="inline-add-row">
          <span class="inline-prefix">+</span>
          <input id="ev-summary" type="text" class="bare-input inline-add-input" placeholder="ชื่อกิจกรรมใหม่..." required autocomplete="off" />
        </div>
        <div class="task-create-meta">
          <input id="ev-date" type="date" class="bare-meta-input" value="${todayISO()}" required />
          <span class="sep">/</span>
          <input id="ev-start" type="time" class="bare-meta-input" placeholder="เริ่ม" />
          <span class="sep">–</span>
          <input id="ev-end" type="time" class="bare-meta-input" placeholder="จบ" />
          <span class="sep">/</span>
          <button type="submit" class="text-btn action-link">บันทึกกิจกรรม</button>
          <span class="sep">/</span>
          <button id="ev-cancel" type="button" class="text-btn muted">ยกเลิก</button>
        </div>
      `;
      form.querySelector('#ev-cancel').addEventListener('click', () => {
        this.showAddEventForm = false;
        this.renderCalendar(container);
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const summary = form.querySelector('#ev-summary').value.trim();
        const date = form.querySelector('#ev-date').value;
        const startTime = form.querySelector('#ev-start').value;
        const endTime = form.querySelector('#ev-end').value;
        if (!summary || !date) return;
        if (startTime && endTime && endTime <= startTime) {
          this.onToast('เวลาสิ้นสุดต้องมากกว่าเวลาเริ่มต้น');
          return;
        }

        try {
          await this.cloud.createCalendarEvent({
            calendarId: this.selectedCalendarId,
            summary,
            date,
            startTime,
            endTime,
          });
          this.showAddEventForm = false;
          this.onToast('เพิ่มกิจกรรมลงปฏิทินแล้ว');
          await this.refreshCalendar(true);
        } catch (err) {
          this.onToast(err.message || 'เพิ่มกิจกรรมไม่สำเร็จ');
        }
      });
      container.appendChild(form);
    }

    if (!state.gdriveConnected && !state.demoMode) {
      container.appendChild(
        this.buildDisconnectedNotice(
          'เชื่อมต่อ Google (OAuth 2.0) เพื่อดูกิจกรรมและเพิ่มนัดหมายจาก Google Calendar ได้โดยตรงจากหน้านี้'
        )
      );
      return;
    }

    if (this.calendarError) {
      const errEl = document.createElement('div');
      errEl.className = 'error-text';
      errEl.textContent = this.calendarError;
      container.appendChild(errEl);
      return;
    }

    if (this.calendarLoading) {
      container.innerHTML += `<div class="muted-line">กำลังดึงกิจกรรมจาก Google Calendar...</div>`;
      return;
    }

    const rangeStart = new Date();
    rangeStart.setHours(0, 0, 0, 0);
    const rangeEnd = rangeStart.getTime() + this.calendarDays * 86400000;
    const events = (this.cloud.eventsCache || []).filter((ev) => {
      const raw = ev.start?.dateTime || ev.start?.date || '';
      const t = raw.length === 10 ? Date.parse(`${raw}T00:00:00`) : Date.parse(raw);
      return !Number.isNaN(t) && t >= rangeStart.getTime() && t < rangeEnd;
    });
    if (events.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'muted-line';
      empty.textContent = `ไม่มีกิจกรรมในช่วง ${this.calendarDays} วันข้างหน้า`;
      container.appendChild(empty);
      return;
    }

    // Group events by day, separated by thin horizontal lines
    const groups = groupEventsByDate(events);
    for (const [dateKey, dayEvents] of groups) {
      container.appendChild(buildSectionRule(formatEventDayHeading(dateKey)));
      const sec = document.createElement('div');
      sec.className = 'hub-section';
      for (const ev of dayEvents) {
        sec.appendChild(this.buildEventRow(ev, false));
      }
      container.appendChild(sec);
    }
  }

  buildEventRow(ev, showDayBadge = false) {
    const row = document.createElement('div');
    row.className = 'event-row';

    const timeStr = formatEventTimeRange(ev);
    const dayPrefix = showDayBadge ? `${formatShortEventDay(ev)} · ` : '';

    const timeEl = document.createElement('div');
    timeEl.className = 'event-time';
    timeEl.textContent = `${dayPrefix}${timeStr}`;

    const bodyEl = document.createElement('div');
    bodyEl.className = 'event-body';
    bodyEl.innerHTML = `
      <div class="event-title">${escapeHtml(ev.summary || '(ไม่มีชื่อกิจกรรม)')}</div>
      ${ev.location ? `<div class="event-meta">${escapeHtml(ev.location)}</div>` : ''}
      ${!showDayBadge && ev.description ? `<div class="event-desc">${escapeHtml(stripSimpleHtml(ev.description).slice(0, 180))}</div>` : ''}
    `;

    row.appendChild(timeEl);
    row.appendChild(bodyEl);

    const safeLink = sanitizeHttpUrl(ev.htmlLink);
    if (safeLink) {
      const link = document.createElement('a');
      link.href = safeLink;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'text-btn muted event-link';
      link.textContent = '↗';
      link.title = 'เปิดใน Google Calendar';
      row.appendChild(link);
    }

    return row;
  }

  // =========================================================================
  // 4. GOOGLE DOCS & NEWS READER VIEW (เอกสาร / ข่าว)
  // =========================================================================

  renderDocs(container) {
    if (!container) return;
    container.innerHTML = '';

    // If a document is open -> Distraction-free Pure Black Reader Mode!
    if (this.activeDoc) {
      this.renderDocReader(container);
      return;
    }

    const state = this.cloud.getState();

    const header = document.createElement('header');
    header.className = 'view-header';
    header.innerHTML = `
      <div>
        <h1 class="view-title">เอกสาร / ข่าว</h1>
        <div class="view-subtitle">
          ${state.gdriveConnected ? 'อ่านไฟล์จาก Google Docs / Drive แบบเรียบง่าย' : state.demoMode ? 'โหมดตัวอย่าง Google Docs' : 'เปิดอ่านไฟล์ข่าวหรือเอกสาร Google Docs'}
        </div>
      </div>
      <div class="view-header-actions">
        <button id="docs-open-local" class="text-btn muted">เปิดไฟล์ในเครื่อง</button>
        <span class="sep">/</span>
        ${
          state.gdriveConnected || state.demoMode
            ? `<button id="docs-refresh" class="text-btn muted">รีเฟรช</button>`
            : `<button id="docs-connect" class="text-btn action-link">เชื่อมต่อ Google</button>
               <span class="sep">/</span>
               <button id="docs-demo" class="text-btn muted">ดูตัวอย่าง</button>`
        }
      </div>
    `;
    container.appendChild(header);

    header.querySelector('#docs-open-local')?.addEventListener('click', () => {
      document.getElementById('doc-local-input')?.click();
    });
    header.querySelector('#docs-connect')?.addEventListener('click', () => this.onOpenCloud());
    header.querySelector('#docs-demo')?.addEventListener('click', () => {
      this.cloud.enableDemoMode(true);
      this.renderDocs(container);
    });
    header.querySelector('#docs-refresh')?.addEventListener('click', () => this.refreshDocs(true));

    const sel = this.getEffectiveFolderSelection();
    const pinnedFolders = this.store.getPinnedFolders();

    // Search bar + Pin Folder trigger (has its own bottom hairline; otherwise add a single rule)
    if (state.gdriveConnected || state.demoMode) {
      const searchForm = document.createElement('form');
      searchForm.className = 'docs-filter-row';
      searchForm.innerHTML = `
        <input id="docs-search-q" type="text" class="bare-input" placeholder="ค้นหาชื่อไฟล์ข่าว / เอกสาร..." value="${escapeHtml(this.docsQuery)}" autocomplete="off" />
        ${this.docsQuery ? `<button id="docs-clear-q" type="button" class="text-btn muted">ล้าง</button>` : ''}
        <button type="submit" class="text-btn muted">ค้นหา</button>
        <span class="sep">/</span>
        <button id="docs-pin-folder" type="button" class="text-btn action-link">+ ปักหมุดโฟลเดอร์</button>
      `;
      searchForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.docsQuery = searchForm.querySelector('#docs-search-q').value.trim();
        this.refreshDocs(true);
      });
      searchForm.querySelector('#docs-clear-q')?.addEventListener('click', () => {
        this.docsQuery = '';
        this.refreshDocs(true);
      });
      searchForm.querySelector('#docs-pin-folder').addEventListener('click', () => {
        this.onOpenFolderPicker();
      });
      container.appendChild(searchForm);

      if (pinnedFolders.length > 0) {
        const bar = document.createElement('div');
        bar.className = 'pinned-folders-bar';

        const addSlash = () => {
          const s = document.createElement('span');
          s.className = 'sep';
          s.textContent = '/';
          bar.appendChild(s);
        };

        let hasItem = false;
        if (pinnedFolders.length > 1) {
          const allPinnedBtn = document.createElement('button');
          allPinnedBtn.type = 'button';
          allPinnedBtn.className = `text-btn ${sel.mode === 'pinned' ? 'active' : 'muted'}`;
          allPinnedBtn.textContent = 'ที่ปักหมุดทั้งหมด';
          allPinnedBtn.addEventListener('click', () => {
            this.selectedFolderFilter = 'pinned';
            this.refreshDocs(true);
          });
          bar.appendChild(allPinnedBtn);
          hasItem = true;
        }

        for (const folder of pinnedFolders) {
          if (hasItem) addSlash();
          hasItem = true;

          const chip = document.createElement('span');
          chip.className = 'pinned-folder-chip';

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `text-btn ${sel.mode === folder.id ? 'active' : 'muted'}`;
          btn.textContent = `★ ${folder.name}`;
          btn.addEventListener('click', () => {
            this.selectedFolderFilter = folder.id;
            this.refreshDocs(true);
          });

          const unpin = document.createElement('button');
          unpin.type = 'button';
          unpin.className = 'folder-unpin-btn';
          unpin.textContent = '×';
          unpin.title = 'เลิกปักหมุดโฟลเดอร์';
          unpin.addEventListener('click', (e) => {
            e.stopPropagation();
            this.store.unpinFolder(folder.id);
            if (this.selectedFolderFilter === folder.id) {
              this.selectedFolderFilter = 'auto';
            }
            this.onToast('เลิกปักหมุดโฟลเดอร์แล้ว');
            this.refreshDocs(true);
          });

          chip.appendChild(btn);
          chip.appendChild(unpin);
          bar.appendChild(chip);
        }

        if (hasItem) addSlash();
        const allDriveBtn = document.createElement('button');
        allDriveBtn.type = 'button';
        allDriveBtn.className = `text-btn ${sel.mode === 'all' ? 'active' : 'muted'}`;
        allDriveBtn.textContent = 'ทั้งหมดใน Drive';
        allDriveBtn.addEventListener('click', () => {
          this.selectedFolderFilter = 'all';
          this.refreshDocs(true);
        });
        bar.appendChild(allDriveBtn);

        container.appendChild(bar);
      }
    } else {
      const rule = document.createElement('div');
      rule.className = 'page-title-rule';
      container.appendChild(rule);
    }

    // Pinned Docs Section
    const pinned = this.store.getPinnedDocs();
    if (pinned.length > 0) {
      container.appendChild(buildSectionRule('ปักหมุดไว้อ่าน'));
      const pinSec = document.createElement('div');
      pinSec.className = 'hub-section';
      for (const doc of pinned) {
        pinSec.appendChild(this.buildDocRow(doc, false));
      }
      container.appendChild(pinSec);
    }

    if (!state.gdriveConnected && !state.demoMode) {
      container.appendChild(
        this.buildDisconnectedNotice(
          'เชื่อมต่อ Google เพื่อดึงรายการไฟล์ Google Docs (เช่น ไฟล์สรุปข่าว บทความ เอกสารงาน) มาเปิดอ่านในหน้าสีดำนี้ได้ทันที'
        )
      );
      return;
    }

    if (this.docsError) {
      const errEl = document.createElement('div');
      errEl.className = 'error-text';
      errEl.textContent = this.docsError;
      container.appendChild(errEl);
      return;
    }

    container.appendChild(buildSectionRule(sel.label));

    const listSec = document.createElement('div');
    listSec.className = 'hub-section';

    if (this.docsLoading) {
      listSec.innerHTML = `<div class="muted-line">กำลังโหลดรายการเอกสารจาก Google Drive...</div>`;
    } else if (this.cloud.docsCache.length === 0) {
      listSec.innerHTML = `<div class="muted-line">ไม่พบไฟล์เอกสารที่ตรงกับเงื่อนไข</div>`;
    } else {
      for (const doc of this.cloud.docsCache) {
        listSec.appendChild(this.buildDocRow(doc, false));
      }
    }
    container.appendChild(listSec);
  }

  buildDocRow(doc, compact = false) {
    const row = document.createElement('div');
    row.className = 'hub-row clickable';

    const title = document.createElement('span');
    title.className = 'hub-row-title';
    title.textContent = doc.name;
    title.addEventListener('click', () => this.openDocInReader(doc));

    const right = document.createElement('div');
    right.className = 'task-row-right';

    if (doc.modifiedTime) {
      const date = document.createElement('span');
      date.className = 'hub-row-meta';
      date.textContent = formatShortDate(Date.parse(doc.modifiedTime));
      right.appendChild(date);
    }

    if (!compact) {
      const pinned = this.store.isDocPinned(doc.id);
      const pinBtn = document.createElement('button');
      pinBtn.type = 'button';
      pinBtn.className = `row-hover-btn${pinned ? ' is-active' : ''}`;
      pinBtn.textContent = pinned ? '★' : '☆';
      pinBtn.title = pinned ? 'เลิกปักหมุด' : 'ปักหมุดไว้อ่าน';
      pinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.store.togglePinDoc(doc);
      });
      right.appendChild(pinBtn);
    }

    row.appendChild(title);
    row.appendChild(right);
    row.addEventListener('click', (e) => {
      if (e.target.tagName !== 'BUTTON') this.openDocInReader(doc);
    });
    return row;
  }

  renderDocReader(container) {
    if (!container) return;
    container.innerHTML = '';
    const doc = this.activeDoc;
    const pinned = !doc.isLocal && this.store.isDocPinned(doc.id);

    const navBar = document.createElement('div');
    navBar.className = 'reader-toolbar';
    const safeWebLink = sanitizeHttpUrl(doc.webViewLink);
    navBar.innerHTML = `
      <button id="reader-back" class="text-btn muted">← กลับรายการเอกสาร</button>
      <div class="reader-toolbar-right">
        <button id="reader-font-dec" class="text-btn muted" title="ลดขนาดตัวอักษร">A-</button>
        <button id="reader-font-inc" class="text-btn muted" title="เพิ่มขนาดตัวอักษร">A+</button>
        <span class="sep">/</span>
        ${!doc.isLocal ? `<button id="reader-pin" class="text-btn muted">${pinned ? 'เลิกปักหมุด' : 'ปักหมุด'}</button><span class="sep">/</span>` : ''}
        <button id="reader-save-note" class="text-btn muted">คัดลอกเป็นโน้ต</button>
        ${
          safeWebLink
            ? `<span class="sep">/</span>
               <a href="${escapeHtml(safeWebLink)}" target="_blank" rel="noopener noreferrer" class="text-btn muted">Google Docs ↗</a>`
            : ''
        }
      </div>
    `;
    container.appendChild(navBar);

    navBar.querySelector('#reader-back').addEventListener('click', () => {
      this.activeDoc = null;
      this.onNavigateView('docs', false);
    });
    navBar.querySelector('#reader-font-dec').addEventListener('click', () => {
      this.readerFontSize = Math.max(13, this.readerFontSize - 1);
      this.renderDocReader(container);
    });
    navBar.querySelector('#reader-font-inc').addEventListener('click', () => {
      this.readerFontSize = Math.min(22, this.readerFontSize + 1);
      this.renderDocReader(container);
    });
    navBar.querySelector('#reader-pin')?.addEventListener('click', () => {
      const nowPinned = this.store.togglePinDoc(doc);
      this.onToast(nowPinned ? 'ปักหมุดเอกสารแล้ว' : 'เลิกปักหมุดแล้ว');
      this.renderDocReader(container);
    });
    navBar.querySelector('#reader-save-note').addEventListener('click', () => {
      const page = this.store.importMarkdownAsPage(doc.name, this.activeDocPlain || doc.name);
      this.activeDoc = null;
      this.onOpenPage(page.id);
      this.onToast('คัดลอกเข้าหน้าบันทึกส่วนตัวแล้ว');
    });

    const title = document.createElement('h1');
    title.className = 'view-title reader-title';
    title.textContent = doc.name;
    container.appendChild(title);

    if (doc.modifiedTime) {
      const meta = document.createElement('div');
      meta.className = 'view-subtitle';
      meta.textContent = `แก้ไขล่าสุด ${formatShortDate(Date.parse(doc.modifiedTime))}`;
      container.appendChild(meta);
    }

    const rule = document.createElement('div');
    rule.className = 'page-title-rule';
    container.appendChild(rule);

    const body = document.createElement('article');
    body.className = 'doc-reader-body';
    body.style.fontSize = `${this.readerFontSize}px`;
    if (this.activeDocLoading) {
      body.innerHTML = `<div class="muted-line">กำลังดึงเนื้อหาเอกสาร...</div>`;
    } else {
      body.innerHTML = this.activeDocHtml || '<div class="muted-line">ไม่มีเนื้อหา</div>';
      if (this.onOpenSource) {
        body.addEventListener('click', (e) => {
          const link = e.target.closest('a[href]');
          if (!link) return;
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          const href = sanitizeHttpUrl(link.href);
          if (!href) return;
          e.preventDefault();
          this.onOpenSource(href, {
            titleHint: (link.textContent || '').trim(),
            docName: doc.name,
          });
        });
      }
    }
    container.appendChild(body);
    animateViewEnter(container);
  }

  buildDisconnectedNotice(text) {
    const wrap = document.createElement('div');
    wrap.className = 'disconnected-notice';
    wrap.innerHTML = `
      <span class="muted-line">${escapeHtml(text)}</span>
      <div class="cloud-actions-row">
        <button class="text-btn action-link js-connect">เชื่อมต่อ Google</button>
        <span class="sep">/</span>
        <button class="text-btn muted js-demo">ดูตัวอย่างก่อน</button>
      </div>
    `;
    wrap.querySelector('.js-connect').addEventListener('click', () => this.onOpenCloud());
    wrap.querySelector('.js-demo').addEventListener('click', () => {
      this.cloud.enableDemoMode(true);
      this.renderHub(document.getElementById('hub-canvas'));
      this.renderTodo(document.getElementById('todo-canvas'));
      this.renderCalendar(document.getElementById('calendar-canvas'));
      this.renderDocs(document.getElementById('docs-canvas'));
      this.onToast('เปิดโหมดตัวอย่างแล้ว');
    });
    return wrap;
  }
}

// ===========================================================================
// Formatting & Grouping Helpers
// ===========================================================================

function buildSectionRule(label, actionLabel = '', onAction = null) {
  const wrap = document.createElement('div');
  wrap.className = 'section-rule';

  const left = document.createElement('div');
  left.className = 'rule-line';

  const title = document.createElement('span');
  title.className = 'section-rule-label';
  title.textContent = label;

  const right = document.createElement('div');
  right.className = 'rule-line';

  wrap.appendChild(left);
  wrap.appendChild(title);
  wrap.appendChild(right);

  if (actionLabel && onAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'text-btn muted section-rule-action';
    btn.textContent = actionLabel;
    btn.addEventListener('click', onAction);
    wrap.appendChild(btn);
  }
  return wrap;
}

function getEventDateKey(ev) {
  const raw = ev.start?.dateTime || ev.start?.date || '';
  if (!raw) return 'unknown';
  return raw.slice(0, 10);
}

function getTodayAndTomorrowEvents(events = []) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const d0 = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const tmr = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const d1 = `${tmr.getFullYear()}-${pad(tmr.getMonth() + 1)}-${pad(tmr.getDate())}`;
  return events.filter((ev) => {
    const k = getEventDateKey(ev);
    return k === d0 || k === d1;
  });
}

function groupEventsByDate(events) {
  const map = new Map();
  for (const ev of events) {
    const key = getEventDateKey(ev);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(ev);
  }
  return Array.from(map.entries());
}

function formatEventTimeRange(ev) {
  if (ev.start?.date && !ev.start?.dateTime) return 'ทั้งวัน';
  const start = new Date(ev.start?.dateTime);
  const end = ev.end?.dateTime ? new Date(ev.end.dateTime) : null;
  const fmt = (d) =>
    d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (Number.isNaN(start.getTime())) return '—';
  return end && !Number.isNaN(end.getTime()) ? `${fmt(start)} – ${fmt(end)}` : fmt(start);
}

function formatEventDayHeading(dateKey) {
  const today = todayISO();
  const d = new Date(`${dateKey}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateKey;
  const tmr = new Date();
  tmr.setDate(tmr.getDate() + 1);
  const pad = (n) => String(n).padStart(2, '0');
  const tmrKey = `${tmr.getFullYear()}-${pad(tmr.getMonth() + 1)}-${pad(tmr.getDate())}`;

  const label = d.toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' });
  if (dateKey === today) return `วันนี้ · ${label}`;
  if (dateKey === tmrKey) return `พรุ่งนี้ · ${label}`;
  return label;
}

function formatShortEventDay(ev) {
  const key = getEventDateKey(ev);
  if (key === todayISO()) return 'วันนี้';
  return 'พรุ่งนี้';
}

function formatThaiFullDate(d) {
  return d.toLocaleDateString('th-TH', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatShortDate(ts) {
  if (!ts || Number.isNaN(ts)) return '';
  return new Date(ts).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
}

function formatShortISODate(iso) {
  if (!iso) return '';
  if (iso === todayISO()) return 'วันนี้';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'short' });
}

function stripSimpleHtml(str) {
  return String(str || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function linkifyPlainText(str) {
  return escapeHtml(str).replace(/(https?:\/\/[^\s<>"')]+)/g, (rawUrl) => {
    const clean = rawUrl.replace(/[.,;:!?]+$/, '');
    const trailing = rawUrl.slice(clean.length);
    const safe = sanitizeHttpUrl(clean);
    if (!safe) return rawUrl;
    return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${clean}</a>${trailing}`;
  });
}
