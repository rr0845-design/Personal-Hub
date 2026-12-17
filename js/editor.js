// Borderless Block Editor — Notion-like editing on pure black with hairline dividers

import { createBlock, escapeHtml, sanitizeInlineHtml, stripHtml } from './store.js';
import { animatePopoverOpen, animateHairlineDraw } from './motion.js';

export const SLASH_COMMANDS = [
  { type: 'paragraph', label: 'ข้อความธรรมดา', hint: 'text', keywords: 'text paragraph ข้อความ' },
  { type: 'h1', label: 'หัวข้อใหญ่', hint: '#', keywords: 'h1 heading1 title หัวข้อ' },
  { type: 'h2', label: 'หัวข้อรอง', hint: '##', keywords: 'h2 heading2 หัวข้อ' },
  { type: 'h3', label: 'หัวข้อย่อย', hint: '###', keywords: 'h3 heading3 หัวข้อ' },
  { type: 'divider', label: 'เส้นคั่นหน้า', hint: '---', keywords: 'divider line hr page break เส้น คั่นหน้า' },
  { type: 'bullet', label: 'รายการแบบจุด', hint: '-', keywords: 'bullet list ul รายการ จุด' },
  { type: 'number', label: 'รายการแบบตัวเลข', hint: '1.', keywords: 'number ordered ol เลข ลำดับ' },
  { type: 'todo', label: 'รายการสิ่งที่ต้องทำ', hint: '[]', keywords: 'todo check task งาน เช็ค' },
  { type: 'quote', label: 'คำคม / อ้างอิง', hint: '>', keywords: 'quote blockquote อ้างอิง คำคม' },
  { type: 'code', label: 'บล็อกโค้ด', hint: '```', keywords: 'code snippet mono โค้ด' },
  { type: 'subpage', label: 'สร้างหน้าย่อย', hint: '→', keywords: 'page subpage หน้าย่อย' },
];

export class BlockEditor {
  constructor({ container, slashMenu, onChange, onNavigatePage, onCreateSubpage, onStylusDetected }) {
    this.container = container;
    this.slashMenu = slashMenu;
    this.onChange = onChange;
    this.onNavigatePage = onNavigatePage;
    this.onCreateSubpage = onCreateSubpage;
    this.onStylusDetected = onStylusDetected || (() => {});

    this.pageId = null;
    this.blocks = [];
    this.dragBlockId = null;
    this.isComposing = false;
    this.lastActiveBlockId = null;
    this.stylusDetected = false;

    // Slash menu state
    this.slashOpen = false;
    this.slashBlockId = null;
    this.slashQuery = '';
    this.slashFromStylus = false;
    this.slashSelectedIndex = 0;
    this.filteredCommands = SLASH_COMMANDS;

    this.bindGlobalEvents();
    this.attachStylusGestures();
  }

  bindGlobalEvents() {
    document.addEventListener('click', (e) => {
      if (this.slashOpen && !this.slashMenu.contains(e.target)) {
        this.closeSlashMenu();
      }
    });
  }

  loadPage(page) {
    this.closeSlashMenu();
    this.pageId = page.id;
    this.blocks = page.blocks.map((b) => ({ ...b }));
    if (this.blocks.length === 0) {
      this.blocks.push(createBlock('paragraph', ''));
    }
    this.render();
  }

  commit() {
    if (!this.pageId) return;
    this.onChange(this.pageId, this.blocks.map((b) => ({ ...b })));
  }

  insertBlockAtEnd(type = 'paragraph', text = '', extra = {}) {
    const blk = createBlock(type, text, extra);
    this.blocks.push(blk);
    if (type === 'divider') {
      const next = createBlock('paragraph', '');
      this.blocks.push(next);
      this.commit();
      this.render();
      this.focusBlock(next.id, 0);
      return blk;
    }
    this.commit();
    this.render();
    this.focusBlock(blk.id, 0);
    return blk;
  }

  insertDividerAfterActive() {
    const activeEl = document.activeElement?.closest?.('.block-wrapper');
    const activeId = activeEl?.dataset?.id;
    const idx = activeId ? this.blocks.findIndex((b) => b.id === activeId) : this.blocks.length - 1;
    const insertAt = idx >= 0 ? idx + 1 : this.blocks.length;

    const divBlock = createBlock('divider', '');
    const nextPara = createBlock('paragraph', '');
    this.blocks.splice(insertAt, 0, divBlock, nextPara);
    this.commit();
    this.render();
    animateHairlineDraw(this.getBlockWrapper(divBlock.id));
    this.focusBlock(nextPara.id, 0);
  }

  insertSubpageBlock(subpage) {
    const blk = createBlock('subpage', subpage.title || 'ไม่มีชื่อหน้า', { pageId: subpage.id });
    const activeEl = document.activeElement?.closest?.('.block-wrapper');
    const activeId = activeEl?.dataset?.id;
    const idx = activeId ? this.blocks.findIndex((b) => b.id === activeId) : this.blocks.length - 1;
    const insertAt = idx >= 0 ? idx + 1 : this.blocks.length;
    this.blocks.splice(insertAt, 0, blk);
    this.commit();
    this.render();
  }

  focusEnd() {
    const last = this.blocks[this.blocks.length - 1];
    if (!last || last.type === 'divider' || last.type === 'subpage') {
      const p = createBlock('paragraph', '');
      this.blocks.push(p);
      this.commit();
      this.render();
      this.focusBlock(p.id, 0);
      return;
    }
    this.focusBlock(last.id, 'end');
  }

  focusFirst() {
    const first = this.blocks.find((b) => b.type !== 'divider' && b.type !== 'subpage');
    if (first) {
      this.focusBlock(first.id, 0);
    }
  }

  render() {
    this.container.innerHTML = '';
    const numberCounters = {};

    this.blocks.forEach((block, index) => {
      if (block.type !== 'number') {
        for (const k of Object.keys(numberCounters)) delete numberCounters[k];
      }

      const wrapper = document.createElement('div');
      wrapper.className = 'block-wrapper';
      wrapper.dataset.id = block.id;
      wrapper.dataset.type = block.type;
      wrapper.dataset.indent = String(block.indent || 0);
      if (block.type === 'todo') {
        wrapper.dataset.checked = String(Boolean(block.checked));
      }

      // Drag handle
      const handle = document.createElement('span');
      handle.className = 'block-handle';
      handle.textContent = '⋮⋮';
      handle.title = 'ลากเพื่อสลับลำดับ';
      handle.draggable = true;
      this.attachDragHandlers(wrapper, handle, block.id);
      wrapper.appendChild(handle);

      if (block.type === 'divider') {
        this.renderDividerBlock(wrapper, block, index);
      } else if (block.type === 'subpage') {
        this.renderSubpageBlock(wrapper, block, index);
      } else {
        this.renderTextBlock(wrapper, block, index, numberCounters);
      }

      this.container.appendChild(wrapper);
    });
  }

  renderDividerBlock(wrapper, block, index) {
    const wrap = document.createElement('div');
    wrap.className = 'divider-line-wrap';

    const leftRule = document.createElement('div');
    leftRule.className = 'divider-rule';

    const label = document.createElement('span');
    label.className = 'divider-label';
    label.contentEditable = 'true';
    label.spellcheck = false;
    label.dataset.placeholder = 'คั่นหน้า';
    label.textContent = block.text || '';

    label.addEventListener('input', () => {
      block.text = label.textContent || '';
      this.commit();
    });

    label.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const next = this.blocks[index + 1];
        if (next && next.type !== 'divider' && next.type !== 'subpage') {
          this.focusBlock(next.id, 0);
        } else {
          const p = createBlock('paragraph', '');
          this.blocks.splice(index + 1, 0, p);
          this.commit();
          this.render();
          this.focusBlock(p.id, 0);
        }
      } else if (e.key === 'Backspace' && !label.textContent) {
        e.preventDefault();
        this.removeBlockAt(index);
      }
    });

    const rightRule = document.createElement('div');
    rightRule.className = 'divider-rule';

    const delBtn = document.createElement('button');
    delBtn.className = 'divider-delete';
    delBtn.textContent = '×';
    delBtn.title = 'ลบเส้นคั่นหน้า';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.removeBlockAt(index);
    });

    wrap.addEventListener('click', (e) => {
      if (e.target !== label) {
        label.focus();
      }
    });

    wrap.appendChild(leftRule);
    wrap.appendChild(label);
    wrap.appendChild(rightRule);
    wrapper.appendChild(wrap);
    wrapper.appendChild(delBtn);
  }

  renderSubpageBlock(wrapper, block, index) {
    const btn = document.createElement('button');
    btn.className = 'subpage-link';
    btn.innerHTML = `<span class="subpage-arrow">→</span><span>${escapeHtml(block.text || 'ไม่มีชื่อหน้า')}</span>`;
    btn.addEventListener('click', () => {
      if (block.pageId) this.onNavigatePage(block.pageId);
    });

    const delBtn = document.createElement('button');
    delBtn.className = 'divider-delete';
    delBtn.textContent = '×';
    delBtn.title = 'ลบลิงก์หน้าย่อย';
    delBtn.addEventListener('click', () => this.removeBlockAt(index));

    wrapper.appendChild(btn);
    wrapper.appendChild(delBtn);
  }

  renderTextBlock(wrapper, block, index, numberCounters) {
    if (block.type === 'bullet') {
      const prefix = document.createElement('span');
      prefix.className = 'block-prefix';
      prefix.textContent = '–';
      wrapper.appendChild(prefix);
    } else if (block.type === 'number') {
      const level = block.indent || 0;
      numberCounters[level] = (numberCounters[level] || 0) + 1;
      // Reset deeper levels
      for (const k of Object.keys(numberCounters)) {
        if (Number(k) > level) delete numberCounters[k];
      }
      const prefix = document.createElement('span');
      prefix.className = 'block-prefix';
      prefix.textContent = `${numberCounters[level]}.`;
      wrapper.appendChild(prefix);
    } else if (block.type === 'todo') {
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'todo-toggle';
      toggle.textContent = block.checked ? '[x]' : '[ ]';
      toggle.title = 'สลับสถานะ';
      toggle.addEventListener('click', () => {
        block.checked = !block.checked;
        wrapper.dataset.checked = String(block.checked);
        toggle.textContent = block.checked ? '[x]' : '[ ]';
        this.commit();
      });
      wrapper.appendChild(toggle);
    }

    const content = document.createElement('div');
    content.className = 'block-content';
    content.contentEditable = 'true';
    content.spellcheck = block.type !== 'code';
    content.setAttribute('autocorrect', block.type === 'code' ? 'off' : 'on');
    content.setAttribute('inputmode', 'text');
    content.setAttribute('enterkeyhint', 'enter');
    if (block.type === 'code') {
      content.setAttribute('autocapitalize', 'off');
    }
    content.dataset.placeholder = this.getPlaceholder(block.type);

    if (block.type === 'code') {
      content.textContent = block.text || '';
    } else {
      content.innerHTML = block.text || '';
    }

    content.addEventListener('focus', () => {
      this.lastActiveBlockId = block.id;
    });
    content.addEventListener('compositionstart', () => {
      this.isComposing = true;
    });
    content.addEventListener('compositionend', () => {
      this.isComposing = false;
      this.handleInput(block, content, index);
    });
    content.addEventListener('input', () => this.handleInput(block, content, index));
    content.addEventListener('keydown', (e) => this.handleKeyDown(e, block, content, index));
    content.addEventListener('paste', (e) => this.handlePaste(e, block, content, index));

    wrapper.appendChild(content);
  }

  getPlaceholder(type) {
    switch (type) {
      case 'h1': return 'หัวข้อใหญ่';
      case 'h2': return 'หัวข้อรอง';
      case 'h3': return 'หัวข้อย่อย';
      case 'bullet': return 'รายการ...';
      case 'number': return 'รายการ...';
      case 'todo': return 'สิ่งที่ต้องทำ...';
      case 'quote': return 'คำคมหรือข้อความอ้างอิง...';
      case 'code': return 'พิมพ์โค้ดที่นี่...';
      default: return "พิมพ์ข้อความ หรือกด '/' เพื่อเปิดคำสั่ง";
    }
  }

  handleInput(block, contentEl, index) {
    if (this.isComposing) return;
    const rawText = contentEl.textContent || '';

    // Check Markdown shortcuts (except inside code blocks)
    if (block.type !== 'code') {
      const shortcutMatch = this.checkMarkdownShortcut(block, rawText, index);
      if (shortcutMatch) return;
    }

    block.text = block.type === 'code' ? contentEl.textContent || '' : sanitizeInlineHtml(contentEl.innerHTML);

    // Check Slash Command trigger ("/" at start or after whitespace)
    if (block.type !== 'code') {
      const slashText = this.getSlashQueryAtCaret(contentEl);
      if (slashText !== null) {
        this.openSlashMenu(block.id, slashText, contentEl);
      } else if (this.slashOpen && this.slashBlockId === block.id) {
        this.closeSlashMenu();
      }
    }

    this.commit();
  }

  checkMarkdownShortcut(block, rawText, index) {
    // Instant divider on "---" + space OR just "---" followed by space
    if (rawText === '--- ' || rawText === '---\u00A0') {
      block.type = 'divider';
      block.text = '';
      const next = createBlock('paragraph', '');
      this.blocks.splice(index + 1, 0, next);
      this.commit();
      this.render();
      animateHairlineDraw(this.getBlockWrapper(block.id));
      this.focusBlock(next.id, 0);
      return true;
    }

    if (block.type !== 'paragraph') return false;

    const rules = [
      { pattern: /^###(?:\s|\u00A0)$/, type: 'h3' },
      { pattern: /^##(?:\s|\u00A0)$/, type: 'h2' },
      { pattern: /^#(?:\s|\u00A0)$/, type: 'h1' },
      { pattern: /^[-*](?:\s|\u00A0)$/, type: 'bullet' },
      { pattern: /^1\.(?:\s|\u00A0)$/, type: 'number' },
      { pattern: /^\[\s?\](?:\s|\u00A0)$/, type: 'todo' },
      { pattern: /^>(?:\s|\u00A0)$/, type: 'quote' },
      { pattern: /^```(?:\s|\u00A0)?$/, type: 'code' },
    ];

    for (const rule of rules) {
      if (rule.pattern.test(rawText)) {
        block.type = rule.type;
        block.text = '';
        this.closeSlashMenu();
        this.commit();
        this.render();
        this.focusBlock(block.id, 0);
        return true;
      }
    }
    return false;
  }

  handleKeyDown(e, block, contentEl, index) {
    // Allow OS handwriting-to-text (Scribble / S Pen IME) to finish committing words
    if (this.isComposing || e.isComposing || e.keyCode === 229) {
      return;
    }

    // Slash menu navigation
    if (this.slashOpen && this.slashBlockId === block.id) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.slashSelectedIndex = (this.slashSelectedIndex + 1) % Math.max(1, this.filteredCommands.length);
        this.renderSlashMenu();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const len = Math.max(1, this.filteredCommands.length);
        this.slashSelectedIndex = (this.slashSelectedIndex - 1 + len) % len;
        this.renderSlashMenu();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const cmd = this.filteredCommands[this.slashSelectedIndex];
        if (cmd) this.applySlashCommand(cmd);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        this.closeSlashMenu();
        return;
      }
    }

    const isMod = e.metaKey || e.ctrlKey;

    // Inline formatting shortcuts
    if (isMod && block.type !== 'code') {
      const k = e.key.toLowerCase();
      if (k === 'b') {
        e.preventDefault();
        document.execCommand('bold');
        return;
      }
      if (k === 'i') {
        e.preventDefault();
        document.execCommand('italic');
        return;
      }
      if (k === 'u') {
        e.preventDefault();
        document.execCommand('underline');
        return;
      }
      if (k === 'e') {
        e.preventDefault();
        this.toggleInlineCode();
        block.text = sanitizeInlineHtml(contentEl.innerHTML);
        this.commit();
        return;
      }
      if (k === 's' && e.shiftKey) {
        e.preventDefault();
        document.execCommand('strikeThrough');
        return;
      }
    }

    // Code block Enter / Tab handling
    if (block.type === 'code') {
      if (e.key === 'Tab') {
        e.preventDefault();
        document.execCommand('insertText', false, '  ');
        return;
      }
      if (e.key === 'Enter' && !isMod) {
        e.preventDefault();
        document.execCommand('insertText', false, '\n');
        return;
      }
      if (e.key === 'Enter' && isMod) {
        e.preventDefault();
        const next = createBlock('paragraph', '');
        this.blocks.splice(index + 1, 0, next);
        this.commit();
        this.render();
        this.focusBlock(next.id, 0);
        return;
      }
    }

    // Enter -> Split or create new block (or "---" divider!)
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const plain = (contentEl.textContent || '').trim();

      // Typing "---" and pressing Enter inserts a page divider!
      if (plain === '---') {
        block.type = 'divider';
        block.text = '';
        const next = createBlock('paragraph', '');
        this.blocks.splice(index + 1, 0, next);
        this.commit();
        this.render();
        animateHairlineDraw(this.getBlockWrapper(block.id));
        this.focusBlock(next.id, 0);
        return;
      }

      // Empty list/todo/quote exits back to paragraph
      if (plain === '' && ['bullet', 'number', 'todo', 'quote'].includes(block.type)) {
        if (block.indent > 0) {
          block.indent -= 1;
        } else {
          block.type = 'paragraph';
        }
        this.commit();
        this.render();
        this.focusBlock(block.id, 0);
        return;
      }

      const { beforeHtml, afterHtml } = splitContentEditableAtCaret(contentEl);
      block.text = sanitizeInlineHtml(beforeHtml);

      const continueType = ['bullet', 'number', 'todo'].includes(block.type) ? block.type : 'paragraph';
      const newBlock = createBlock(continueType, sanitizeInlineHtml(afterHtml), {
        indent: continueType === block.type ? block.indent || 0 : 0,
      });

      this.blocks.splice(index + 1, 0, newBlock);
      this.commit();
      this.render();
      this.focusBlock(newBlock.id, 0);
      return;
    }

    // Tab / Shift+Tab indentation
    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.shiftKey) {
        block.indent = Math.max(0, (block.indent || 0) - 1);
      } else {
        block.indent = Math.min(4, (block.indent || 0) + 1);
      }
      this.commit();
      this.render();
      this.focusBlock(block.id, 0);
      return;
    }

    // Backspace at start of block
    if (e.key === 'Backspace' && isCaretAtStart(contentEl)) {
      if ((block.indent || 0) > 0) {
        e.preventDefault();
        block.indent -= 1;
        this.commit();
        this.render();
        this.focusBlock(block.id, 0);
        return;
      }

      if (block.type !== 'paragraph') {
        e.preventDefault();
        block.type = 'paragraph';
        this.commit();
        this.render();
        this.focusBlock(block.id, 0);
        return;
      }

      if (index > 0) {
        e.preventDefault();
        const prev = this.blocks[index - 1];
        if (prev.type === 'divider' || prev.type === 'subpage') {
          this.blocks.splice(index - 1, 1);
          this.commit();
          this.render();
          this.focusBlock(block.id, 0);
          return;
        }

        const prevPlainLen = getPlainLength(prev.text, prev.type === 'code');
        const currContent = block.type === 'code' ? block.text : sanitizeInlineHtml(contentEl.innerHTML);
        prev.text = prev.type === 'code'
          ? `${prev.text || ''}${contentEl.textContent || ''}`
          : `${prev.text || ''}${currContent || ''}`;

        this.blocks.splice(index, 1);
        this.commit();
        this.render();
        this.focusBlock(prev.id, prevPlainLen);
        return;
      }
    }

    // ArrowUp / ArrowDown across blocks
    if (e.key === 'ArrowUp' && isCaretAtFirstLine(contentEl)) {
      const prevIdx = this.findAdjacentEditableIndex(index, -1);
      if (prevIdx !== -1) {
        e.preventDefault();
        this.focusBlock(this.blocks[prevIdx].id, 'end');
      }
    } else if (e.key === 'ArrowDown' && isCaretAtLastLine(contentEl)) {
      const nextIdx = this.findAdjacentEditableIndex(index, 1);
      if (nextIdx !== -1) {
        e.preventDefault();
        this.focusBlock(this.blocks[nextIdx].id, 0);
      }
    }
  }

  handlePaste(e, block, contentEl, index) {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData('text/plain');
    if (!text) return;

    if (block.type === 'code') {
      document.execCommand('insertText', false, text);
      block.text = contentEl.textContent || '';
      this.commit();
      return;
    }

    const lines = text.replace(/\r\n/g, '\n').split('\n');
    if (lines.length === 1) {
      document.execCommand('insertText', false, lines[0]);
      block.text = sanitizeInlineHtml(contentEl.innerHTML);
      this.commit();
      return;
    }

    // Multi-line paste -> clean separate blocks
    const { beforeHtml, afterHtml } = splitContentEditableAtCaret(contentEl);
    block.text = sanitizeInlineHtml(beforeHtml) + escapeHtml(lines[0]);

    const newBlocks = [];
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (/^---+$/.test(line.trim())) {
        newBlocks.push(createBlock('divider', ''));
      } else {
        const suffix = i === lines.length - 1 ? sanitizeInlineHtml(afterHtml) : '';
        newBlocks.push(createBlock('paragraph', escapeHtml(line) + suffix));
      }
    }

    this.blocks.splice(index + 1, 0, ...newBlocks);
    this.commit();
    this.render();
    const lastInserted = newBlocks[newBlocks.length - 1];
    if (lastInserted && lastInserted.type !== 'divider') {
      this.focusBlock(lastInserted.id, 'end');
    }
  }

  removeBlockAt(index) {
    this.blocks.splice(index, 1);
    if (this.blocks.length === 0) {
      this.blocks.push(createBlock('paragraph', ''));
    }
    this.commit();
    this.render();
    const target = this.blocks[Math.max(0, index - 1)];
    if (target && target.type !== 'divider' && target.type !== 'subpage') {
      this.focusBlock(target.id, 'end');
    }
  }

  findAdjacentEditableIndex(fromIndex, delta) {
    let i = fromIndex + delta;
    while (i >= 0 && i < this.blocks.length) {
      const t = this.blocks[i].type;
      if (t !== 'divider' && t !== 'subpage') return i;
      i += delta;
    }
    return -1;
  }

  getBlockWrapper(blockId) {
    const safeId =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(blockId)
        : String(blockId).replace(/["\\]/g, '\\$&');
    return this.container.querySelector(`.block-wrapper[data-id="${safeId}"]`);
  }

  focusBlock(blockId, position = 'end') {
    const wrapper = this.getBlockWrapper(blockId);
    if (!wrapper) return;
    const el = wrapper.querySelector('.block-content') || wrapper.querySelector('.divider-label');
    if (!el) return;

    el.focus();
    const sel = window.getSelection();
    if (!sel) return;

    const range = document.createRange();
    if (position === 0) {
      range.setStart(el, 0);
      range.collapse(true);
    } else if (position === 'end') {
      range.selectNodeContents(el);
      range.collapse(false);
    } else if (typeof position === 'number') {
      setRangeToCharOffset(el, position, range);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  }

  toggleInlineCode() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const parentCode = range.commonAncestorContainer.parentElement?.closest?.('code');
    if (parentCode) {
      const textNode = document.createTextNode(parentCode.textContent || '');
      parentCode.replaceWith(textNode);
    } else {
      const code = document.createElement('code');
      code.textContent = range.toString();
      range.deleteContents();
      range.insertNode(code);
    }
  }

  // =========================================================================
  // Slash Command Menu
  // =========================================================================

  getSlashQueryAtCaret(contentEl) {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!contentEl.contains(range.startContainer)) return null;

    const preRange = document.createRange();
    preRange.selectNodeContents(contentEl);
    preRange.setEnd(range.startContainer, range.startOffset);
    const textBefore = preRange.toString();

    const match = textBefore.match(/(?:^|\s)\/([^\s/]*)$/);
    return match ? match[1] : null;
  }

  openSlashMenu(blockId, query, anchorEl) {
    this.slashOpen = true;
    this.slashBlockId = blockId;
    this.slashQuery = query.toLowerCase();
    this.slashFromStylus = false;

    this.filteredCommands = SLASH_COMMANDS.filter((cmd) => {
      if (!this.slashQuery) return true;
      return (
        cmd.label.toLowerCase().includes(this.slashQuery) ||
        cmd.keywords.toLowerCase().includes(this.slashQuery) ||
        cmd.type.toLowerCase().includes(this.slashQuery)
      );
    });

    if (this.filteredCommands.length === 0) {
      this.closeSlashMenu();
      return;
    }

    this.slashSelectedIndex = Math.min(this.slashSelectedIndex, this.filteredCommands.length - 1);
    this.renderSlashMenu();

    // Position menu below caret or block
    const rect = getCaretRect() || anchorEl.getBoundingClientRect();
    this.positionSlashMenu(rect.left, rect.bottom + 8, rect.top);
  }

  openSlashMenuAt(blockId, clientX, clientY) {
    let targetId = blockId || this.lastActiveBlockId || this.blocks[this.blocks.length - 1]?.id;
    let targetBlock = this.blocks.find((b) => b.id === targetId);
    if (!targetBlock || targetBlock.type === 'divider' || targetBlock.type === 'subpage') {
      const fallback = this.blocks.find((b) => b.type !== 'divider' && b.type !== 'subpage');
      if (fallback) {
        targetBlock = fallback;
      } else {
        targetBlock = createBlock('paragraph', '');
        this.blocks.push(targetBlock);
        this.commit();
        this.render();
      }
      targetId = targetBlock.id;
    }

    this.slashOpen = true;
    this.slashBlockId = targetId;
    this.slashQuery = '';
    this.slashFromStylus = true;
    this.slashSelectedIndex = 0;
    this.filteredCommands = SLASH_COMMANDS;
    this.renderSlashMenu();

    const wrapper = this.getBlockWrapper(targetId);
    const rect = wrapper ? wrapper.getBoundingClientRect() : { left: 48, top: 160, bottom: 190 };
    const x = Number.isFinite(clientX) ? clientX : rect.left;
    const y = Number.isFinite(clientY) ? clientY : rect.bottom + 8;
    this.positionSlashMenu(x, y, y);
  }

  positionSlashMenu(targetLeft, targetBottom, targetTop) {
    const menuWidth = 240;
    const left = Math.min(window.innerWidth - menuWidth - 16, Math.max(16, targetLeft));
    const estimatedHeight = this.filteredCommands.length * 34 + 16;
    const fitsBelow = targetBottom + estimatedHeight + 16 < window.innerHeight;
    const top = fitsBelow ? targetBottom : Math.max(16, targetTop - estimatedHeight - 8);

    this.slashMenu.style.left = `${left}px`;
    this.slashMenu.style.top = `${top}px`;
    const wasHidden = this.slashMenu.classList.contains('hidden');
    if (wasHidden) {
      animatePopoverOpen(this.slashMenu);
    } else {
      this.slashMenu.classList.remove('hidden');
    }
  }

  renderSlashMenu() {
    this.slashMenu.innerHTML = '';
    this.filteredCommands.forEach((cmd, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `menu-item${idx === this.slashSelectedIndex ? ' selected' : ''}`;
      btn.innerHTML = `<span>${escapeHtml(cmd.label)}</span><span class="menu-item-hint">${escapeHtml(cmd.hint)}</span>`;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.applySlashCommand(cmd);
      });
      this.slashMenu.appendChild(btn);
    });
  }

  applySlashCommand(cmd) {
    const idx = this.blocks.findIndex((b) => b.id === this.slashBlockId);
    const fromStylus = this.slashFromStylus;
    this.closeSlashMenu();
    if (idx === -1) return;

    const block = this.blocks[idx];
    // Strip the "/query" trigger only when opened via typing "/"
    const stripped = fromStylus
      ? (block.text || '').trim()
      : (block.text || '').replace(/(?:^|\s)\/[^\s/<]*$/, '').trim();

    if (cmd.type === 'divider') {
      if (stripped) {
        block.text = stripped;
        const div = createBlock('divider', '');
        const next = createBlock('paragraph', '');
        this.blocks.splice(idx + 1, 0, div, next);
        this.commit();
        this.render();
        animateHairlineDraw(this.getBlockWrapper(div.id));
        this.focusBlock(next.id, 0);
      } else {
        block.type = 'divider';
        block.text = '';
        const next = createBlock('paragraph', '');
        this.blocks.splice(idx + 1, 0, next);
        this.commit();
        this.render();
        animateHairlineDraw(this.getBlockWrapper(block.id));
        this.focusBlock(next.id, 0);
      }
      return;
    }

    if (cmd.type === 'subpage') {
      const sub = this.onCreateSubpage();
      if (!sub) return;
      if (stripped) {
        block.text = stripped;
        this.blocks.splice(idx + 1, 0, createBlock('subpage', sub.title || 'ไม่มีชื่อหน้า', { pageId: sub.id }));
      } else {
        block.type = 'subpage';
        block.text = sub.title || 'ไม่มีชื่อหน้า';
        block.pageId = sub.id;
      }
      this.commit();
      this.render();
      this.onNavigatePage(sub.id);
      return;
    }

    block.type = cmd.type;
    block.text = stripped;
    this.commit();
    this.render();
    this.focusBlock(block.id, 'end');
  }

  closeSlashMenu() {
    this.slashOpen = false;
    this.slashBlockId = null;
    this.slashQuery = '';
    this.slashFromStylus = false;
    this.slashSelectedIndex = 0;
    this.slashMenu.classList.add('hidden');
  }

  // =========================================================================
  // Apple Pencil (Pro) & S Pen Gesture Triggers for '/' Command Menu
  // =========================================================================

  attachStylusGestures() {
    let longPressTimer = null;
    let pressStart = null;
    let lastPenTime = 0;
    let lastButtonTrigger = 0;

    // Apple Pencil Pro Barrel Roll flick tracking
    let lastTwist = null;
    let twistAccum = 0;
    let twistWindowStart = 0;
    let lastRollTrigger = 0;

    const notifyStylus = () => {
      lastPenTime = Date.now();
      if (!this.stylusDetected) {
        this.stylusDetected = true;
        this.onStylusDetected();
      }
    };

    document.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'pen') notifyStylus();
    });
    document.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'pen') notifyStylus();
    });

    const clearLongPress = () => {
      clearTimeout(longPressTimer);
      longPressTimer = null;
      pressStart = null;
    };

    this.container.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'pen') return;
      notifyStylus();

      const targetWrapper = e.target.closest?.('.block-wrapper');
      const blockId = targetWrapper?.dataset?.id || this.lastActiveBlockId;

      // S Pen side button held on pointerdown -> instant '/' command menu
      if ((e.buttons & 2) !== 0 || (e.buttons & 32) !== 0 || e.button === 5) {
        e.preventDefault();
        clearLongPress();
        lastButtonTrigger = Date.now();
        this.openSlashMenuAt(blockId, e.clientX, e.clientY);
        return;
      }

      // Apple Pencil / S Pen long-press (~420ms without dragging) -> '/' command menu
      clearLongPress();
      pressStart = { x: e.clientX, y: e.clientY, blockId };
      longPressTimer = setTimeout(() => {
        if (!pressStart) return;
        const { x, y, blockId: bId } = pressStart;
        pressStart = null;
        this.openSlashMenuAt(bId, x, y);
      }, 420);
    });

    this.container.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'pen') return;
      notifyStylus();

      if (pressStart && Math.hypot(e.clientX - pressStart.x, e.clientY - pressStart.y) >= 10) {
        clearLongPress();
      }

      const targetWrapper = e.target.closest?.('.block-wrapper');
      const blockId = targetWrapper?.dataset?.id || this.lastActiveBlockId;

      // S Pen side button pressed while hovering/moving
      if (((e.buttons & 2) !== 0 || (e.buttons & 32) !== 0) && Date.now() - lastButtonTrigger > 500) {
        e.preventDefault();
        clearLongPress();
        lastButtonTrigger = Date.now();
        this.openSlashMenuAt(blockId, e.clientX, e.clientY);
        return;
      }

      // Apple Pencil Pro Barrel Roll flick while hovering over editor
      if (e.buttons === 0 && Number.isFinite(e.twist) && e.twist > 0) {
        const now = Date.now();
        if (now - lastRollTrigger < 1200) {
          lastTwist = e.twist;
          return;
        }
        if (lastTwist === null || now - twistWindowStart > 380) {
          lastTwist = e.twist;
          twistAccum = 0;
          twistWindowStart = now;
          return;
        }
        let delta = e.twist - lastTwist;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        lastTwist = e.twist;
        twistAccum += delta;

        if (Math.abs(twistAccum) >= 75) {
          twistAccum = 0;
          lastRollTrigger = now;
          this.openSlashMenuAt(blockId, e.clientX, e.clientY);
        }
      }
    });

    this.container.addEventListener('pointerup', clearLongPress);
    this.container.addEventListener('pointercancel', clearLongPress);

    // Suppress native context menu when S Pen button triggers '/' palette
    this.container.addEventListener('contextmenu', (e) => {
      if (Date.now() - lastPenTime < 500) {
        e.preventDefault();
        const blockId = e.target.closest?.('.block-wrapper')?.dataset?.id || this.lastActiveBlockId;
        if (Date.now() - lastButtonTrigger > 300) {
          lastButtonTrigger = Date.now();
          this.openSlashMenuAt(blockId, e.clientX, e.clientY);
        }
      }
    });
  }

  // =========================================================================
  // Drag & Drop Block Reordering
  // =========================================================================

  attachDragHandlers(wrapper, handle, blockId) {
    handle.addEventListener('dragstart', (e) => {
      this.dragBlockId = blockId;
      wrapper.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', blockId);
    });

    handle.addEventListener('dragend', () => {
      this.dragBlockId = null;
      wrapper.classList.remove('dragging');
      this.clearDragIndicators();
    });

    wrapper.addEventListener('dragover', (e) => {
      if (!this.dragBlockId || this.dragBlockId === blockId) return;
      e.preventDefault();
      this.clearDragIndicators();
      const rect = wrapper.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;
      wrapper.classList.add(after ? 'drag-over-bottom' : 'drag-over-top');
    });

    wrapper.addEventListener('dragleave', () => {
      wrapper.classList.remove('drag-over-top', 'drag-over-bottom');
    });

    wrapper.addEventListener('drop', (e) => {
      if (!this.dragBlockId || this.dragBlockId === blockId) return;
      e.preventDefault();
      const rect = wrapper.getBoundingClientRect();
      const after = e.clientY > rect.top + rect.height / 2;

      const fromIdx = this.blocks.findIndex((b) => b.id === this.dragBlockId);
      let toIdx = this.blocks.findIndex((b) => b.id === blockId);
      if (fromIdx === -1 || toIdx === -1) return;

      const [moved] = this.blocks.splice(fromIdx, 1);
      if (fromIdx < toIdx) toIdx -= 1;
      this.blocks.splice(after ? toIdx + 1 : toIdx, 0, moved);

      this.clearDragIndicators();
      this.commit();
      this.render();
    });
  }

  clearDragIndicators() {
    this.container.querySelectorAll('.drag-over-top, .drag-over-bottom').forEach((el) => {
      el.classList.remove('drag-over-top', 'drag-over-bottom');
    });
  }
}

// ===========================================================================
// Caret & Selection Utilities
// ===========================================================================

function isCaretAtStart(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
  const range = sel.getRangeAt(0);
  const pre = document.createRange();
  pre.selectNodeContents(el);
  pre.setEnd(range.startContainer, range.startOffset);
  return pre.toString().length === 0;
}

function isCaretAtFirstLine(el) {
  if (isCaretAtStart(el)) return true;
  const caretRect = getCaretRect();
  if (!caretRect) return true;
  const elRect = el.getBoundingClientRect();
  return caretRect.top - elRect.top < 12;
}

function isCaretAtLastLine(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return true;
  const caretRect = getCaretRect();
  if (!caretRect) return true;
  const elRect = el.getBoundingClientRect();
  return elRect.bottom - caretRect.bottom < 12;
}

function getCaretRect() {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0).cloneRange();
  range.collapse(true);
  const rects = range.getClientRects();
  if (rects.length > 0) return rects[0];
  return null;
}

function splitContentEditableAtCaret(el) {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) {
    return { beforeHtml: el.innerHTML, afterHtml: '' };
  }
  const range = sel.getRangeAt(0);

  const beforeRange = document.createRange();
  beforeRange.selectNodeContents(el);
  beforeRange.setEnd(range.startContainer, range.startOffset);

  const afterRange = document.createRange();
  afterRange.selectNodeContents(el);
  afterRange.setStart(range.endContainer, range.endOffset);

  const beforeDiv = document.createElement('div');
  beforeDiv.appendChild(beforeRange.cloneContents());

  const afterDiv = document.createElement('div');
  afterDiv.appendChild(afterRange.cloneContents());

  return { beforeHtml: beforeDiv.innerHTML, afterHtml: afterDiv.innerHTML };
}

function setRangeToCharOffset(root, targetOffset, range) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let remaining = targetOffset;
  let lastText = null;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    lastText = node;
    const len = node.textContent.length;
    if (remaining <= len) {
      range.setStart(node, remaining);
      range.collapse(true);
      return;
    }
    remaining -= len;
  }
  if (lastText) {
    range.setStart(lastText, lastText.textContent.length);
  } else {
    range.selectNodeContents(root);
  }
  range.collapse(false);
}

function getPlainLength(html, isPlain = false) {
  if (!html) return 0;
  if (isPlain) return html.length;
  return stripHtml(html).length;
}
