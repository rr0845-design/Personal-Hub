// Slide-Over / Popup Original News Source Reader
// Opens external news source links right inside Personal Hub with a calm, pure-black editorial view.
// Supports Clean Reader Mode (via Cloudflare Worker /article/fetch + client DOMParser Readability)
// and Live Web Mode (sandboxed iframe), plus Side Drawer / Centered Popup layout switching.

import { escapeHtml, sanitizeHttpUrl } from './store.js?v=7';
import { animateDrawerOpen, animateDrawerClose, animateDrawerContent } from './motion.js?v=7';

const LAYOUT_STORAGE_KEY = 'personal_hub_source_layout_v1';
const FONT_STORAGE_KEY = 'personal_hub_source_font_v1';
const CACHE_LIMIT = 25;

export class SourceDrawer {
  constructor({ getWorkerUrl, onSaveAsNote, onToast }) {
    this.getWorkerUrl = getWorkerUrl || (() => '');
    this.onSaveAsNote = onSaveAsNote || (() => {});
    this.onToast = onToast || (() => {});

    this.backdropEl = document.getElementById('source-drawer-backdrop');
    this.panelEl = document.getElementById('source-drawer');
    this.backBtn = document.getElementById('source-btn-back');
    this.domainEl = document.getElementById('source-domain');
    this.modeReaderBtn = document.getElementById('source-mode-reader');
    this.modeWebBtn = document.getElementById('source-mode-web');
    this.layoutBtn = document.getElementById('source-btn-layout');
    this.closeBtn = document.getElementById('source-btn-close');
    this.urlBarEl = document.getElementById('source-url-text');
    this.fontDecBtn = document.getElementById('source-font-dec');
    this.fontIncBtn = document.getElementById('source-font-inc');
    this.fontGroupEl = document.getElementById('source-font-controls');
    this.copyBtn = document.getElementById('source-btn-copy');
    this.saveNoteBtn = document.getElementById('source-btn-save-note');
    this.saveSepEl = document.getElementById('source-save-sep');
    this.externalLinkEl = document.getElementById('source-btn-external');
    this.bodyEl = document.getElementById('source-drawer-body');

    this.layout = this.loadLayout(); // 'slide' | 'popup'
    this.fontSize = this.loadFontSize();
    this.mode = 'reader'; // 'reader' | 'web'
    this.history = []; // [{ url, titleHint, docName }]
    this.current = null;
    this.currentArticle = null;
    this.currentEmbeddable = null; // true | false | null (unknown)
    this.lastError = null;
    this.loading = false;
    this.requestSeq = 0;
    this.articleCache = new Map();

    this.applyLayoutClass();
    this.bindEvents();
  }

  loadLayout() {
    try {
      const saved = localStorage.getItem(LAYOUT_STORAGE_KEY);
      if (saved === 'popup' || saved === 'slide') return saved;
    } catch (_) {}
    return 'slide';
  }

  loadFontSize() {
    try {
      const n = parseFloat(localStorage.getItem(FONT_STORAGE_KEY) || '');
      if (Number.isFinite(n) && n >= 13 && n <= 22) return n;
    } catch (_) {}
    return 15.5;
  }

  isOpen() {
    return Boolean(this.panelEl && !this.panelEl.classList.contains('hidden'));
  }

  applyLayoutClass() {
    if (!this.panelEl) return;
    const isPopup = this.layout === 'popup';
    this.panelEl.classList.toggle('is-popup', isPopup);
    if (this.layoutBtn) {
      this.layoutBtn.textContent = isPopup ? 'สไลด์' : 'ป๊อปอัป';
      this.layoutBtn.title = isPopup ? 'สลับเป็นหน้าต่างสไลด์ด้านข้าง' : 'สลับเป็นหน้าต่างป๊อปอัปกลางจอ';
    }
  }

  bindEvents() {
    if (!this.panelEl) return;

    this.backdropEl?.addEventListener('click', () => this.close());
    this.closeBtn?.addEventListener('click', () => this.close());

    this.backBtn?.addEventListener('click', () => {
      if (this.history.length <= 1) return;
      this.history.pop();
      const prev = this.history[this.history.length - 1];
      if (prev) {
        this.loadEntry(prev);
      }
    });

    this.modeReaderBtn?.addEventListener('click', () => {
      if (this.mode === 'reader') return;
      this.mode = 'reader';
      this.updateChrome();
      if (this.current && !this.currentArticle && !this.loading) {
        this.fetchReaderArticle(this.current);
      } else {
        this.renderBody();
      }
    });

    this.modeWebBtn?.addEventListener('click', () => {
      if (this.mode === 'web') return;
      this.mode = 'web';
      this.updateChrome();
      this.renderBody();
    });

    this.layoutBtn?.addEventListener('click', () => {
      this.layout = this.layout === 'popup' ? 'slide' : 'popup';
      try {
        localStorage.setItem(LAYOUT_STORAGE_KEY, this.layout);
      } catch (_) {}
      this.applyLayoutClass();
    });

    this.fontDecBtn?.addEventListener('click', () => {
      this.fontSize = Math.max(13, this.fontSize - 1);
      this.saveFontSize();
      this.applyReaderFontSize();
    });

    this.fontIncBtn?.addEventListener('click', () => {
      this.fontSize = Math.min(22, this.fontSize + 1);
      this.saveFontSize();
      this.applyReaderFontSize();
    });

    this.copyBtn?.addEventListener('click', async () => {
      const targetUrl = this.currentArticle?.finalUrl || this.current?.url;
      if (!targetUrl) return;
      try {
        await navigator.clipboard.writeText(targetUrl);
        this.onToast('คัดลอกลิงก์ต้นฉบับแล้ว');
      } catch (_) {
        this.onToast('ไม่สามารถคัดลอกลิงก์ได้');
      }
    });

    this.saveNoteBtn?.addEventListener('click', () => {
      if (!this.currentArticle) return;
      const title = this.currentArticle.title || this.current?.titleHint || getHostname(this.current?.url);
      const md = this.currentArticle.plainMarkdown || '';
      if (!md.trim()) return;
      this.onSaveAsNote(title, md);
      this.close();
    });

    // Delegate clicks on links inside extracted article body to stay inside the drawer
    this.bodyEl?.addEventListener('click', (e) => {
      const link = e.target.closest('a[href]');
      if (!link) return;
      if (link.dataset.externalDirect === 'true') return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;

      const href = sanitizeHttpUrl(link.href);
      if (!href) return;
      e.preventDefault();
      this.open(href, {
        titleHint: (link.textContent || '').trim(),
        docName: this.current?.docName || '',
        pushHistory: true,
      });
    });

    // Alt+Left inside drawer goes back in history
    document.addEventListener('keydown', (e) => {
      if (!this.isOpen()) return;
      if (e.altKey && e.key === 'ArrowLeft' && this.history.length > 1) {
        e.preventDefault();
        this.backBtn?.click();
      }
    });
  }

  saveFontSize() {
    try {
      localStorage.setItem(FONT_STORAGE_KEY, String(this.fontSize));
    } catch (_) {}
  }

  applyReaderFontSize() {
    const articleBody = this.bodyEl?.querySelector('.source-article-body');
    if (articleBody) {
      articleBody.style.fontSize = `${this.fontSize}px`;
    }
  }

  open(rawUrl, { titleHint = '', docName = '', pushHistory = true } = {}) {
    const safeUrl = sanitizeHttpUrl(rawUrl);
    if (!safeUrl || !this.panelEl) return;

    const entry = { url: safeUrl, titleHint: titleHint || '', docName: docName || '' };
    const wasOpen = this.isOpen();

    if (!wasOpen) {
      this.history = [entry];
      this.applyLayoutClass();
      animateDrawerOpen(this.backdropEl, this.panelEl, this.layout === 'popup');
    } else if (pushHistory) {
      const top = this.history[this.history.length - 1];
      if (!top || top.url !== safeUrl) {
        this.history.push(entry);
      }
    }

    // Default to Reader mode if Worker URL is configured, otherwise Web (iframe) mode
    const workerUrl = this.getWorkerUrl();
    this.mode = workerUrl ? 'reader' : 'web';
    this.loadEntry(entry);
  }

  close(instant = false) {
    if (!this.isOpen()) return;
    this.requestSeq += 1;
    animateDrawerClose(this.backdropEl, this.panelEl, this.layout === 'popup', instant);
    // Clear iframe to stop media/audio playback after closing
    const clearIframe = () => {
      const frame = this.bodyEl?.querySelector('iframe');
      if (frame) frame.src = 'about:blank';
    };
    if (instant) clearIframe();
    else setTimeout(clearIframe, 420);
  }

  loadEntry(entry) {
    this.current = entry;
    this.currentArticle = null;
    this.currentEmbeddable = null;
    this.lastError = null;

    const cached = this.articleCache.get(entry.url);
    if (cached) {
      this.currentArticle = cached.article;
      this.currentEmbeddable = cached.embeddable;
      this.loading = false;
      this.updateChrome();
      this.renderBody(true);
      return;
    }

    if (this.mode === 'reader') {
      this.fetchReaderArticle(entry);
    } else {
      this.loading = false;
      this.updateChrome();
      this.renderBody(true);
    }
  }

  async fetchReaderArticle(entry) {
    const workerUrl = this.getWorkerUrl();
    if (!workerUrl) {
      this.mode = 'web';
      this.loading = false;
      this.updateChrome();
      this.renderBody(true);
      return;
    }

    const seq = ++this.requestSeq;
    this.loading = true;
    this.lastError = null;
    this.updateChrome();
    this.renderBody();

    try {
      const res = await fetch(`${workerUrl.replace(/\/+$/, '')}/article/fetch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'PersonalHub',
        },
        body: JSON.stringify({ url: entry.url }),
      });

      const data = await res.json().catch(() => ({}));
      if (seq !== this.requestSeq) return;

      if (!res.ok || !data.ok) {
        const isNotDeployed = res.status === 404 && data.error === 'not_found';
        this.currentEmbeddable = typeof data.embeddable === 'boolean' ? data.embeddable : null;
        this.lastError = {
          code: isNotDeployed ? 'worker_needs_update' : data.error || 'fetch_failed',
          message: isNotDeployed
            ? 'Auth Worker ของคุณยังไม่ได้อัปเดตเวอร์ชันที่มีโหมดอ่านบทความ (POST /article/fetch)'
            : data.message || `ไม่สามารถดึงเนื้อหาจาก ${getHostname(entry.url)} ได้`,
          finalUrl: sanitizeHttpUrl(data.finalUrl) || entry.url,
          embeddable: this.currentEmbeddable,
        };
        this.loading = false;
        this.updateChrome();
        this.renderBody();
        return;
      }

      const finalUrl = sanitizeHttpUrl(data.finalUrl) || entry.url;
      const article = extractReadableArticle(data.html || '', finalUrl, entry.titleHint, data.contentType || '');
      this.currentArticle = article;
      this.currentEmbeddable = typeof data.embeddable === 'boolean' ? data.embeddable : true;
      this.loading = false;

      // Save to bounded cache
      if (this.articleCache.size >= CACHE_LIMIT) {
        const oldestKey = this.articleCache.keys().next().value;
        if (oldestKey) this.articleCache.delete(oldestKey);
      }
      this.articleCache.set(entry.url, { article, embeddable: this.currentEmbeddable });

      this.updateChrome();
      this.renderBody(true);
    } catch (err) {
      if (seq !== this.requestSeq) return;
      this.loading = false;
      this.lastError = {
        code: 'network_error',
        message: 'เชื่อมต่อเซิร์ฟเวอร์อ่านข่าวไม่สำเร็จ ลองเปิดแบบหน้าเว็บหรือเปิดในแท็บใหม่',
        finalUrl: entry.url,
        embeddable: null,
      };
      this.updateChrome();
      this.renderBody();
    }
  }

  updateChrome() {
    if (!this.current) return;
    const activeUrl = this.currentArticle?.finalUrl || this.lastError?.finalUrl || this.current.url;
    const host = getHostname(activeUrl);

    if (this.backBtn) {
      this.backBtn.classList.toggle('hidden', this.history.length <= 1);
    }
    if (this.domainEl) {
      this.domainEl.textContent = host || 'แหล่งข่าวต้นฉบับ';
      this.domainEl.title = activeUrl;
    }
    if (this.urlBarEl) {
      const displayPath = formatDisplayUrl(activeUrl);
      this.urlBarEl.textContent = this.loading ? `กำลังโหลด ${host}...` : displayPath;
      this.urlBarEl.title = activeUrl;
    }
    if (this.externalLinkEl) {
      this.externalLinkEl.href = activeUrl;
    }
    if (this.modeReaderBtn && this.modeWebBtn) {
      this.modeReaderBtn.classList.toggle('active', this.mode === 'reader');
      this.modeReaderBtn.classList.toggle('muted', this.mode !== 'reader');
      this.modeWebBtn.classList.toggle('active', this.mode === 'web');
      this.modeWebBtn.classList.toggle('muted', this.mode !== 'web');
    }
    if (this.fontGroupEl) {
      this.fontGroupEl.classList.toggle('hidden', this.mode !== 'reader' || !this.currentArticle);
    }
    if (this.saveNoteBtn) {
      const hideSave = !this.currentArticle || !this.currentArticle.plainMarkdown;
      this.saveNoteBtn.classList.toggle('hidden', hideSave);
      this.saveSepEl?.classList.toggle('hidden', hideSave);
    }
  }

  renderBody(animate = false) {
    if (!this.bodyEl || !this.current) return;
    this.bodyEl.innerHTML = '';
    this.bodyEl.scrollTop = 0;

    const activeUrl = this.currentArticle?.finalUrl || this.lastError?.finalUrl || this.current.url;

    // 1. Web / Iframe Mode
    if (this.mode === 'web') {
      const wrap = document.createElement('div');
      wrap.className = 'source-web-wrap';

      const notice = document.createElement('div');
      notice.className = 'source-web-notice';
      const blockedText =
        this.currentEmbeddable === false
          ? 'เว็บไซต์นี้ตั้งค่าบล็อกการฝังในกรอบ (X-Frame-Options) — แนะนำใช้โหมดอ่านหรือเปิดแท็บใหม่'
          : 'หากหน้าเว็บว่างเปล่า แสดงว่าเว็บต้นฉบับไม่อนุญาตให้ฝังในกรอบ — สลับไปโหมดอ่านหรือเปิดแท็บใหม่ได้ทันที';
      notice.innerHTML = `
        <span>${escapeHtml(blockedText)}</span>
        <div class="source-web-notice-actions">
          ${this.getWorkerUrl() ? `<button type="button" class="text-btn action-link js-switch-reader">โหมดอ่าน</button><span class="sep">/</span>` : ''}
          <a href="${escapeHtml(activeUrl)}" target="_blank" rel="noopener noreferrer" data-external-direct="true" class="text-btn action-link">เปิดแท็บใหม่ ↗</a>
        </div>
      `;
      notice.querySelector('.js-switch-reader')?.addEventListener('click', () => {
        this.mode = 'reader';
        this.updateChrome();
        if (!this.currentArticle && !this.loading) {
          this.fetchReaderArticle(this.current);
        } else {
          this.renderBody();
        }
      });
      wrap.appendChild(notice);

      const frameShell = document.createElement('div');
      frameShell.className = 'source-iframe-shell';
      const iframe = document.createElement('iframe');
      iframe.className = 'source-iframe';
      iframe.title = this.current.titleHint || getHostname(activeUrl);
      iframe.setAttribute(
        'sandbox',
        'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox'
      );
      iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      iframe.src = activeUrl;
      frameShell.appendChild(iframe);
      wrap.appendChild(frameShell);

      this.bodyEl.appendChild(wrap);
      return;
    }

    // 2. Reader Mode — Loading Skeleton
    if (this.loading) {
      const skel = document.createElement('div');
      skel.className = 'source-loading';
      skel.innerHTML = `
        <div class="source-loading-label">กำลังดึงเนื้อหาต้นฉบับจาก ${escapeHtml(getHostname(activeUrl))}...</div>
        <div class="source-skel-line w-40"></div>
        <div class="source-skel-line title w-90"></div>
        <div class="source-skel-line title w-65"></div>
        <div class="source-skel-rule"></div>
        <div class="source-skel-line w-100"></div>
        <div class="source-skel-line w-95"></div>
        <div class="source-skel-line w-85"></div>
        <div class="source-skel-line w-100"></div>
        <div class="source-skel-line w-70"></div>
      `;
      this.bodyEl.appendChild(skel);
      return;
    }

    // 3. Reader Mode — Graceful Error / Fallback View
    if (this.lastError || !this.currentArticle) {
      const err = this.lastError || {
        code: 'empty',
        message: 'ไม่พบเนื้อหาบทความที่สามารถแสดงในโหมดอ่านได้',
        finalUrl: activeUrl,
      };
      const box = document.createElement('div');
      box.className = 'source-fallback';
      box.innerHTML = `
        <div class="source-fallback-kicker">${escapeHtml(getHostname(err.finalUrl || activeUrl))}</div>
        <h2 class="source-fallback-title">${escapeHtml(this.current.titleHint || 'ไม่สามารถดึงโหมดอ่านได้โดยตรง')}</h2>
        <p class="source-fallback-msg">${escapeHtml(err.message)}</p>
        ${
          err.code === 'worker_needs_update'
            ? `<p class="source-fallback-hint">อัปเดตโค้ดใน <code>cloudflare-worker/worker.js</code> แล้วรัน <code>npx wrangler deploy</code> (หรือวางโค้ดใหม่ใน Cloudflare Dashboard) เพื่อเปิดใช้โหมดอ่านต้นฉบับสำหรับทุกเว็บข่าว</p>`
            : ''
        }
        <div class="source-fallback-actions">
          <button type="button" class="text-btn action-link js-try-web">ลองเปิดแบบหน้าเว็บ (Iframe)</button>
          <span class="sep">/</span>
          <a href="${escapeHtml(err.finalUrl || activeUrl)}" target="_blank" rel="noopener noreferrer" data-external-direct="true" class="text-btn action-link">เปิดในแท็บใหม่ ↗</a>
          <span class="sep">/</span>
          <button type="button" class="text-btn muted js-retry">ลองใหม่</button>
        </div>
      `;
      box.querySelector('.js-try-web')?.addEventListener('click', () => {
        this.mode = 'web';
        this.updateChrome();
        this.renderBody();
      });
      box.querySelector('.js-retry')?.addEventListener('click', () => {
        this.fetchReaderArticle(this.current);
      });
      this.bodyEl.appendChild(box);
      return;
    }

    // 4. Reader Mode — Clean Editorial Article View
    const art = this.currentArticle;
    const container = document.createElement('article');
    container.className = 'source-article';

    const metaParts = [];
    if (art.siteName) metaParts.push(art.siteName);
    else metaParts.push(getHostname(art.finalUrl));
    if (art.author) metaParts.push(art.author);
    if (art.publishedLabel) metaParts.push(art.publishedLabel);

    const metaEl = document.createElement('div');
    metaEl.className = 'source-article-meta';
    metaEl.textContent = metaParts.join(' · ');
    container.appendChild(metaEl);

    if (art.title) {
      const h1 = document.createElement('h1');
      h1.className = 'source-article-title';
      h1.textContent = art.title;
      container.appendChild(h1);
    }

    if (art.description && !art.bodyStartsWithDesc) {
      const desc = document.createElement('p');
      desc.className = 'source-article-desc';
      desc.textContent = art.description;
      container.appendChild(desc);
    }

    if (art.heroImage && !art.bodyContainsHero) {
      const fig = document.createElement('figure');
      fig.className = 'source-article-hero';
      const img = document.createElement('img');
      img.src = art.heroImage;
      img.alt = art.title || '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => fig.remove());
      fig.appendChild(img);
      container.appendChild(fig);
    }

    const rule = document.createElement('div');
    rule.className = 'page-title-rule';
    container.appendChild(rule);

    const body = document.createElement('div');
    body.className = 'doc-reader-body source-article-body';
    body.style.fontSize = `${this.fontSize}px`;
    if (art.contentHtml) {
      body.innerHTML = art.contentHtml;
      body.querySelectorAll('img').forEach((img) => {
        img.addEventListener('error', () => {
          const parentFig = img.closest('figure');
          if (parentFig && parentFig.textContent.trim() === '') parentFig.remove();
          else img.remove();
        });
      });
    } else {
      body.innerHTML = `<p class="muted-line">เว็บต้นฉบับแสดงเนื้อหาผ่าน JavaScript แบบไดนามิก ลองสลับไปดูแบบหน้าเว็บหรือเปิดในแท็บใหม่</p>`;
    }
    container.appendChild(body);

    const footer = document.createElement('footer');
    footer.className = 'source-article-footer';
    footer.innerHTML = `
      <div class="hairline-h"></div>
      <div class="source-article-footer-row">
        <span class="muted-line">แหล่งข่าว: ${escapeHtml(getHostname(art.finalUrl))}</span>
        <div class="source-article-footer-actions">
          <button type="button" class="text-btn muted js-open-web">ดูหน้าเว็บเต็ม</button>
          <span class="sep">/</span>
          <a href="${escapeHtml(art.finalUrl)}" target="_blank" rel="noopener noreferrer" data-external-direct="true" class="text-btn action-link">เปิดต้นฉบับ ↗</a>
        </div>
      </div>
    `;
    footer.querySelector('.js-open-web')?.addEventListener('click', () => {
      this.mode = 'web';
      this.updateChrome();
      this.renderBody();
    });
    container.appendChild(footer);

    this.bodyEl.appendChild(container);
    if (animate) animateDrawerContent(container);
  }
}

// ===========================================================================
// Client-Side Readability Article Extractor & Strict HTML Sanitizer
// ===========================================================================

const NOISE_SELECTOR = [
  'script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed',
  'svg', 'canvas', 'form', 'input', 'button', 'select', 'textarea',
  'nav', 'footer', 'aside', 'header', 'dialog', 'menu',
  '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]', '[role="complementary"]',
  '[aria-hidden="true"]',
].join(',');

const NOISE_CLASS_RE =
  /\b(nav|navbar|header|footer|sidebar|side-bar|aside|comment|comments|disqus|related|recommend|trending|popular|most-read|share|social|newsletter|subscribe|subscription|paywall|cookie|consent|popup|modal|banner|promo|sponsor|advert|ads|ad-slot|ad-container|breadcrumb|breadcrumbs|pagination|pager|tag-list|tags|author-bio|byline-card|read-more|also-read|outbrain|taboola)\b/i;

function resolveSafeUrl(raw, baseUrl) {
  if (!raw) return '';
  try {
    const resolved = new URL(String(raw).trim(), baseUrl).toString();
    return sanitizeHttpUrl(resolved);
  } catch (_) {
    return '';
  }
}

function getBestImgSrc(imgEl, baseUrl) {
  const candidates = [
    imgEl.getAttribute('data-src'),
    imgEl.getAttribute('data-original'),
    imgEl.getAttribute('data-lazy-src'),
    imgEl.getAttribute('data-url'),
    imgEl.getAttribute('src'),
  ];
  const srcset = imgEl.getAttribute('data-srcset') || imgEl.getAttribute('srcset') || '';
  if (srcset) {
    const parts = srcset
      .split(',')
      .map((s) => s.trim().split(/\s+/)[0])
      .filter(Boolean);
    if (parts.length > 0) candidates.push(parts[parts.length - 1]);
  }
  for (const c of candidates) {
    if (!c || c.startsWith('data:')) continue;
    const url = resolveSafeUrl(c, baseUrl);
    if (url) return url;
  }
  return '';
}

function parseJsonLd(doc) {
  const result = { title: '', author: '', datePublished: '', siteName: '', image: '' };
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (Array.isArray(node['@graph'])) {
      node['@graph'].forEach(visit);
    }
    const type = Array.isArray(node['@type']) ? node['@type'].join(' ') : String(node['@type'] || '');
    if (/Article|NewsArticle|BlogPosting|ReportageNewsArticle|WebPage/i.test(type)) {
      if (!result.title && typeof node.headline === 'string') result.title = node.headline.trim();
      if (!result.datePublished && typeof node.datePublished === 'string') result.datePublished = node.datePublished.trim();
      if (!result.siteName && node.publisher?.name) result.siteName = String(node.publisher.name).trim();
      if (!result.author && node.author) {
        if (typeof node.author === 'string') result.author = node.author.trim();
        else if (Array.isArray(node.author)) {
          result.author = node.author.map((a) => (typeof a === 'string' ? a : a?.name || '')).filter(Boolean).join(', ');
        } else if (typeof node.author.name === 'string') {
          result.author = node.author.name.trim();
        }
      }
      if (!result.image && node.image) {
        if (typeof node.image === 'string') result.image = node.image;
        else if (Array.isArray(node.image) && node.image[0]) {
          result.image = typeof node.image[0] === 'string' ? node.image[0] : node.image[0]?.url || '';
        } else if (typeof node.image.url === 'string') {
          result.image = node.image.url;
        }
      }
    }
  };

  for (const s of scripts) {
    try {
      const parsed = JSON.parse(s.textContent || '');
      visit(parsed);
    } catch (_) {}
  }
  return result;
}

function getMeta(doc, selectors) {
  for (const sel of selectors) {
    const el = doc.querySelector(sel);
    const val = el?.getAttribute('content')?.trim();
    if (val) return val;
  }
  return '';
}

function formatPublishedDate(raw) {
  if (!raw) return '';
  const ts = Date.parse(raw);
  if (Number.isNaN(ts)) return '';
  return new Date(ts).toLocaleDateString('th-TH', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function scoreCandidate(el) {
  const paragraphs = Array.from(el.querySelectorAll('p'));
  let textLen = 0;
  let linkTextLen = 0;
  let goodParagraphs = 0;

  for (const p of paragraphs) {
    const t = (p.textContent || '').trim();
    if (t.length < 25) continue;
    textLen += t.length;
    if (t.length >= 60) goodParagraphs += 1;
    p.querySelectorAll('a').forEach((a) => {
      linkTextLen += (a.textContent || '').trim().length;
    });
  }

  // Fallback for sites using div/br instead of <p>
  if (textLen < 120) {
    const ownText = (el.textContent || '').trim();
    const ownLinks = Array.from(el.querySelectorAll('a')).reduce(
      (sum, a) => sum + (a.textContent || '').trim().length,
      0
    );
    textLen = Math.min(ownText.length, 6000);
    linkTextLen = ownLinks;
  }

  if (textLen < 80) return 0;

  const linkDensity = linkTextLen / Math.max(textLen, 1);
  if (linkDensity > 0.55) return 0;

  let score = textLen * (1 - linkDensity) + goodParagraphs * 80;
  const tag = el.tagName;
  const ident = `${el.className || ''} ${el.id || ''}`;

  if (tag === 'ARTICLE') score *= 1.35;
  else if (tag === 'MAIN' || el.getAttribute('role') === 'main') score *= 1.2;

  if (/\b(article|post|entry|story|content|news|detail|body)\b/i.test(ident)) score *= 1.2;
  if (NOISE_CLASS_RE.test(ident)) score *= 0.25;

  return score;
}

function sanitizeArticleFragment(rootEl, baseUrl, articleTitle) {
  const allowed = new Set([
    'H1', 'H2', 'H3', 'H4', 'P', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'FIGURE', 'FIGCAPTION',
    'IMG', 'PRE', 'CODE', 'HR', 'BR', 'STRONG', 'B', 'EM', 'I', 'A',
    'TABLE', 'TR', 'TD', 'TH', 'TBODY', 'THEAD',
  ]);

  const clone = rootEl.cloneNode(true);
  clone.querySelectorAll(NOISE_SELECTOR).forEach((el) => el.remove());

  // Remove noisy sub-blocks (share boxes, related links, inline ads)
  Array.from(clone.querySelectorAll('div, section, ul, ol')).forEach((el) => {
    const ident = `${el.className || ''} ${el.id || ''}`;
    if (ident && NOISE_CLASS_RE.test(ident)) {
      const tLen = (el.textContent || '').trim().length;
      if (tLen < 800) el.remove();
    }
  });

  // Remove duplicate top H1 if it matches the extracted title
  const firstH1 = clone.querySelector('h1');
  if (firstH1 && articleTitle) {
    const normH1 = (firstH1.textContent || '').trim().toLowerCase();
    const normTitle = articleTitle.trim().toLowerCase();
    if (normH1 === normTitle || normTitle.includes(normH1)) {
      firstH1.remove();
    }
  }

  const walk = (parent) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === Node.COMMENT_NODE) {
        node.remove();
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;

      if (node.tagName === 'IMG') {
        const src = getBestImgSrc(node, baseUrl);
        const w = parseInt(node.getAttribute('width') || '0', 10);
        const h = parseInt(node.getAttribute('height') || '0', 10);
        // Skip tiny tracking pixels / icons
        if (!src || (w > 0 && w < 48) || (h > 0 && h < 48)) {
          node.remove();
          continue;
        }
        const alt = (node.getAttribute('alt') || '').trim();
        for (const attr of Array.from(node.attributes)) node.removeAttribute(attr.name);
        node.setAttribute('src', src);
        if (alt) node.setAttribute('alt', alt);
        node.setAttribute('loading', 'lazy');
        node.setAttribute('referrerpolicy', 'no-referrer');
        continue;
      }

      walk(node);

      if (!allowed.has(node.tagName)) {
        const frag = document.createDocumentFragment();
        while (node.firstChild) frag.appendChild(node.firstChild);
        node.replaceWith(frag);
        continue;
      }

      let validHref = '';
      if (node.tagName === 'A') {
        validHref = resolveSafeUrl(node.getAttribute('href'), baseUrl);
      }

      for (const attr of Array.from(node.attributes)) {
        node.removeAttribute(attr.name);
      }

      if (node.tagName === 'A') {
        if (validHref) {
          node.setAttribute('href', validHref);
          node.setAttribute('rel', 'noopener noreferrer');
        } else {
          const frag = document.createDocumentFragment();
          while (node.firstChild) frag.appendChild(node.firstChild);
          node.replaceWith(frag);
          continue;
        }
      }

      if (
        (node.tagName === 'P' || node.tagName === 'FIGURE' || node.tagName === 'BLOCKQUOTE') &&
        !(node.textContent || '').trim() &&
        !node.querySelector('img, hr')
      ) {
        node.remove();
      }
    }
  };

  walk(clone);
  return clone.innerHTML.trim();
}

function htmlToMarkdown(title, finalUrl, siteName, publishedLabel, contentHtml) {
  const lines = [];
  const meta = [siteName || getHostname(finalUrl), publishedLabel].filter(Boolean).join(' · ');
  if (meta) lines.push(`> ${meta}`);
  if (finalUrl) lines.push(`> แหล่งข่าวต้นฉบับ: ${finalUrl}`);
  lines.push('');

  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${contentHtml}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (root) {
    for (const el of Array.from(root.children)) {
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt) continue;
      if (el.tagName === 'H1' || el.tagName === 'H2') lines.push(`## ${txt}`, '');
      else if (el.tagName === 'H3' || el.tagName === 'H4') lines.push(`### ${txt}`, '');
      else if (el.tagName === 'BLOCKQUOTE') lines.push(`> ${txt}`, '');
      else if (el.tagName === 'UL' || el.tagName === 'OL') {
        Array.from(el.querySelectorAll('li')).forEach((li) => {
          const t = (li.textContent || '').replace(/\s+/g, ' ').trim();
          if (t) lines.push(`- ${t}`);
        });
        lines.push('');
      } else {
        lines.push(txt, '');
      }
    }
  }
  return lines.join('\n').trim();
}

export function extractReadableArticle(rawHtml, finalUrl, titleHint = '', contentType = '') {
  if (/text\/plain/i.test(contentType)) {
    const safe = escapeHtml(rawHtml || '').replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>');
    return {
      title: titleHint || getHostname(finalUrl),
      description: '',
      siteName: getHostname(finalUrl),
      author: '',
      publishedLabel: '',
      heroImage: '',
      finalUrl,
      contentHtml: safe ? `<p>${safe}</p>` : '',
      bodyStartsWithDesc: false,
      bodyContainsHero: false,
      plainMarkdown: `> แหล่งข่าวต้นฉบับ: ${finalUrl}\n\n${rawHtml || ''}`.trim(),
    };
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(String(rawHtml || ''), 'text/html');
  const ld = parseJsonLd(doc);

  const ogTitle = getMeta(doc, ['meta[property="og:title"]', 'meta[name="twitter:title"]']);
  const docH1 = (doc.querySelector('article h1, main h1, h1')?.textContent || '').trim();
  const docTitle = (doc.querySelector('title')?.textContent || '').trim();
  const title = ld.title || ogTitle || docH1 || docTitle || titleHint || getHostname(finalUrl);

  const description = getMeta(doc, [
    'meta[property="og:description"]',
    'meta[name="description"]',
    'meta[name="twitter:description"]',
  ]);

  const siteName =
    ld.siteName ||
    getMeta(doc, ['meta[property="og:site_name"]', 'meta[name="application-name"]']) ||
    getHostname(finalUrl);

  const author =
    ld.author ||
    getMeta(doc, ['meta[name="author"]', 'meta[property="article:author"]']);

  const publishedRaw =
    ld.datePublished ||
    getMeta(doc, [
      'meta[property="article:published_time"]',
      'meta[name="pubdate"]',
      'meta[name="publish-date"]',
      'meta[name="date"]',
    ]) ||
    doc.querySelector('time[datetime]')?.getAttribute('datetime') ||
    '';
  const publishedLabel = formatPublishedDate(publishedRaw);

  const rawHero =
    ld.image ||
    getMeta(doc, ['meta[property="og:image"]', 'meta[name="twitter:image"]', 'meta[property="og:image:secure_url"]']);
  const heroImage = resolveSafeUrl(rawHero, finalUrl);

  // Choose best main article container
  const body = doc.body;
  let contentHtml = '';
  if (body) {
    // Prefer explicit semantic containers first, plus scored div/section candidates
    const candidates = new Set([
      ...body.querySelectorAll('article, [itemprop="articleBody"], [role="main"], main'),
      ...Array.from(body.querySelectorAll('section, div')).filter((el) => el.querySelectorAll('p').length >= 2),
    ]);

    let bestEl = null;
    let bestScore = 0;

    for (const el of candidates) {
      const s = scoreCandidate(el);
      if (s > bestScore) {
        bestScore = s;
        bestEl = el;
      }
    }

    if (bestEl && bestScore >= 120) {
      contentHtml = sanitizeArticleFragment(bestEl, finalUrl, title);
    } else if (body.textContent && body.textContent.trim().length > 120) {
      contentHtml = sanitizeArticleFragment(body, finalUrl, title);
    }
  }

  const plainPreview = contentHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const bodyStartsWithDesc =
    Boolean(description) &&
    plainPreview.toLowerCase().startsWith(description.slice(0, 60).trim().toLowerCase());
  const bodyContainsHero = Boolean(heroImage) && contentHtml.includes(heroImage);

  const plainMarkdown = htmlToMarkdown(title, finalUrl, siteName, publishedLabel, contentHtml);

  return {
    title,
    description,
    siteName,
    author,
    publishedLabel,
    heroImage,
    finalUrl,
    contentHtml,
    bodyStartsWithDesc,
    bodyContainsHero,
    plainMarkdown,
  };
}

function getHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, '');
  } catch (_) {
    return '';
  }
}

function formatDisplayUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const path = u.pathname === '/' ? '' : u.pathname;
    const str = `${u.hostname.replace(/^www\./i, '')}${path}`;
    return str.length > 72 ? `${str.slice(0, 69)}...` : str;
  } catch (_) {
    return rawUrl || '';
  }
}
