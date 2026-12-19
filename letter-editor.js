/* ============================================================================
   PILARK Composites — Word-Style A4 Letter Editor & Multi-Page PDF Engine
   ============================================================================ */
(function () {
  const A4_W = 794;
  const A4_H = 1123;
  const A4_MM_W = 210;
  const A4_MM_H = 297;
  const PX_PER_MM_X = A4_W / A4_MM_W;
  const PX_PER_MM_Y = A4_H / A4_MM_H;
  const META_PREFIX = '<!--pilark-letter-meta:';
  const META_SUFFIX = '-->';

  const DEFAULT_OPTS = {
    salutation: true,
    closing: true,
    repeatHeader: true,
    pageNumbers: true,
    showLetterheadInEditor: true,
    showRuler: true,
    marginLeft: 18,
    marginRight: 18,
    marginTop: 12,
    marginBottom: 20,
    font: 'Arial, Helvetica, sans-serif',
    size: '10.5pt',
    lineHeight: '1.5',
  };

  function clampMargins(opts) {
    let left = Math.round(Number(opts?.marginLeft ?? DEFAULT_OPTS.marginLeft));
    let right = Math.round(Number(opts?.marginRight ?? DEFAULT_OPTS.marginRight));
    let top = Math.round(Number(opts?.marginTop ?? DEFAULT_OPTS.marginTop));
    let bottom = Math.round(Number(opts?.marginBottom ?? DEFAULT_OPTS.marginBottom));
    if (!Number.isFinite(left)) left = DEFAULT_OPTS.marginLeft;
    if (!Number.isFinite(right)) right = DEFAULT_OPTS.marginRight;
    if (!Number.isFinite(top)) top = DEFAULT_OPTS.marginTop;
    if (!Number.isFinite(bottom)) bottom = DEFAULT_OPTS.marginBottom;
    left = Math.max(8, Math.min(65, left));
    right = Math.max(8, Math.min(65, right));
    if (A4_MM_W - left - right < 80) {
      right = Math.max(8, A4_MM_W - 80 - left);
    }
    top = Math.max(6, Math.min(60, top));
    bottom = Math.max(14, Math.min(75, bottom));
    return {
      left,
      right,
      top,
      bottom,
      leftPx: Math.round(left * PX_PER_MM_X),
      rightPx: Math.round(right * PX_PER_MM_X),
      topPx: Math.round(top * PX_PER_MM_Y),
      bottomPx: Math.round(bottom * PX_PER_MM_Y),
    };
  }

  const state = {
    initialized: false,
    opts: { ...DEFAULT_OPTS },
    savedRange: null,
    logoDataUrl: null,
    logoLoaded: false,
    waveDataUrl: null,
    activeTableCell: null,
    previewLetter: null,
    previewSheets: [],
    previewBusy: false,
    cdnPromises: {},
    undoStack: [],
    redoStack: [],
  };

  const $ = (id) => document.getElementById(id);
  const esc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));

  /* --------------------------------------------------------------------------
     External Script Lazy Loader (html2canvas, jsPDF, mammoth)
     -------------------------------------------------------------------------- */
  function loadScript(key, urls, checkFn) {
    if (checkFn()) return Promise.resolve();
    if (state.cdnPromises[key]) return state.cdnPromises[key];
    state.cdnPromises[key] = new Promise((resolve, reject) => {
      let idx = 0;
      function tryNext() {
        if (checkFn()) return resolve();
        if (idx >= urls.length) {
          delete state.cdnPromises[key];
          return reject(new Error('Gagal memuat library ' + key + '. Periksa koneksi internet.'));
        }
        const s = document.createElement('script');
        s.src = urls[idx++];
        s.async = true;
        s.onload = () => (checkFn() ? resolve() : tryNext());
        s.onerror = () => tryNext();
        document.head.appendChild(s);
      }
      tryNext();
    });
    return state.cdnPromises[key];
  }

  function ensurePdfLibs() {
    return Promise.all([
      loadScript(
        'html2canvas',
        [
          'https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js',
          'https://unpkg.com/html2canvas@1.4.1/dist/html2canvas.min.js',
        ],
        () => typeof window.html2canvas === 'function'
      ),
      loadScript(
        'jspdf',
        [
          'https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js',
          'https://unpkg.com/jspdf@2.5.1/dist/jspdf.umd.min.js',
        ],
        () => Boolean(window.jspdf && window.jspdf.jsPDF)
      ),
    ]);
  }

  function ensureMammoth() {
    return loadScript(
      'mammoth',
      [
        'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js',
        'https://unpkg.com/mammoth@1.8.0/mammoth.browser.min.js',
      ],
      () => Boolean(window.mammoth && typeof window.mammoth.convertToHtml === 'function')
    );
  }

  /* --------------------------------------------------------------------------
     PILARK Wave Footer (Rasterized Hi-DPI PNG for 100% Safari/PDF Fidelity)
     -------------------------------------------------------------------------- */
  function getWaveFooterDataUrl() {
    if (state.waveDataUrl) return state.waveDataUrl;
    const c = document.createElement('canvas');
    const W = 1588;
    const H = 80;
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');
    const sx = W / 595;
    const sy = H / 40;
    const drawWave = (points, color, lw) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw * sy * 0.95;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(points[0] * sx, points[1] * sy);
      ctx.bezierCurveTo(
        points[2] * sx, points[3] * sy,
        points[4] * sx, points[5] * sy,
        points[6] * sx, points[7] * sy
      );
      const r1x = 2 * points[6] - points[4];
      const r1y = 2 * points[7] - points[5];
      ctx.bezierCurveTo(
        r1x * sx, r1y * sy,
        points[8] * sx, points[9] * sy,
        points[10] * sx, points[11] * sy
      );
      ctx.stroke();
      ctx.restore();
    };
    drawWave([0, 15, 90, 3, 150, 30, 245, 17, 420, 2, 595, 18], '#05335f', 1.15);
    drawWave([0, 21, 100, 8, 170, 34, 270, 20, 450, 6, 595, 22], '#0870b8', 1.25);
    drawWave([0, 27, 95, 14, 180, 38, 290, 26, 460, 12, 595, 27], '#078fc5', 1.05);
    drawWave([0, 10, 110, 0, 190, 22, 300, 11, 475, 1, 595, 12], '#07558d', 0.85);
    drawWave([0, 31, 120, 20, 200, 40, 320, 30, 485, 19, 595, 31], '#06345f', 0.85);
    drawWave([0, 18, 120, 6, 210, 28, 330, 17, 480, 6, 595, 19], '#0875b4', 0.75);
    state.waveDataUrl = c.toDataURL('image/png');
    return state.waveDataUrl;
  }

  /* --------------------------------------------------------------------------
     PILARK Logo Loader (Inline Data URL so html2canvas NEVER drops or taints)
     -------------------------------------------------------------------------- */
  function rasterizeImageUrlToPng(url, maxW, maxH) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const natW = img.naturalWidth || maxW;
          const natH = img.naturalHeight || maxH;
          const scale = Math.min((maxW * 3) / natW, (maxH * 3) / natH, 4);
          const cw = Math.max(1, Math.round(natW * scale));
          const ch = Math.max(1, Math.round(natH * scale));
          const c = document.createElement('canvas');
          c.width = cw;
          c.height = ch;
          const ctx = c.getContext('2d');
          ctx.drawImage(img, 0, 0, cw, ch);
          resolve(c.toDataURL('image/png'));
        } catch (_) {
          resolve('');
        }
      };
      img.onerror = () => resolve('');
      img.src = url;
    });
  }

  async function fetchUrlAsDataUrl(url) {
    try {
      const res = await fetch(url, { mode: 'cors' });
      if (!res.ok) return '';
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      try {
        if (blob.type.includes('svg')) {
          return await rasterizeImageUrlToPng(objUrl, 180, 56);
        }
        return await new Promise((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(typeof r.result === 'string' ? r.result : '');
          r.onerror = () => resolve('');
          r.readAsDataURL(blob);
        });
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    } catch (_) {
      return '';
    }
  }

  async function ensureLogoDataUrl() {
    if (state.logoLoaded && state.logoDataUrl) return state.logoDataUrl;
    let url = '';
    try {
      const db = window.PILARK_CMS?.client;
      if (db) {
        const { data } = await db
          .from('quotation_logo_settings')
          .select('storage_path')
          .eq('id', 1)
          .maybeSingle();
        if (data?.storage_path) {
          url = db.storage.from('quotation-assets').getPublicUrl(data.storage_path).data.publicUrl;
        }
      }
    } catch (_) {}

    let dataUrl = '';
    if (url) dataUrl = await fetchUrlAsDataUrl(url);
    if (!dataUrl) dataUrl = await fetchUrlAsDataUrl('assets/pilark-logo.svg');
    if (dataUrl) {
      state.logoDataUrl = dataUrl;
      state.logoLoaded = true;
    }
    return state.logoDataUrl || '';
  }

  /* --------------------------------------------------------------------------
     Metadata Parse / Serialize + Plain-Text-to-HTML + Safe Sanitizer
     -------------------------------------------------------------------------- */
  function parseStoredBody(raw) {
    const str = String(raw ?? '');
    let meta = null;
    let content = str;
    if (str.startsWith(META_PREFIX)) {
      const endIdx = str.indexOf(META_SUFFIX);
      if (endIdx > META_PREFIX.length) {
        try {
          meta = JSON.parse(str.slice(META_PREFIX.length, endIdx));
          content = str.slice(endIdx + META_SUFFIX.length);
        } catch (_) {}
      }
    }
    const isHtml =
      Boolean(meta) ||
      /<\/?(p|div|br|ul|ol|li|table|thead|tbody|tr|td|th|h[1-6]|strong|b|em|i|u|s|span|blockquote|hr|img)\b/i.test(
        content
      );
    let html = isHtml ? sanitizeRichHtml(content) : plainTextToHtml(content);

    // Smart duplicate detection for legacy plain-text letters without explicit meta
    const plain = stripHtmlToText(html).trim();
    const detectedSalutation = /^(kepada\s+yth\.?|yth\.?|dengan\s+hormat|dear\s+(sir|madam|mr|ms|mrs|team|all))/i.test(
      plain
    );
    const trailingClosingRe = /(hormat\s+kami|hormat\s+saya|sincerely|best\s+regards|kind\s+regards|warm\s+regards|regards|wassalamu['’]?alaikum)[,.\s]*$/i;
    const detectedClosing = trailingClosingRe.test(plain);

    const opts = {
      ...DEFAULT_OPTS,
      ...(meta || {}),
    };
    if (!meta) {
      if (detectedSalutation) opts.salutation = false;
      if (detectedClosing) {
        // Keep closing phrase glued to atomic signatory block instead of orphaned on previous page
        const tmp = document.createElement('div');
        tmp.innerHTML = html;
        const lastEl = tmp.lastElementChild;
        if (lastEl && /^(P|DIV)$/.test(lastEl.tagName) && /^(hormat\s+kami|hormat\s+saya|sincerely|best\s+regards|kind\s+regards|warm\s+regards|regards)[,.\s]*$/i.test((lastEl.textContent || '').trim())) {
          lastEl.remove();
          html = tmp.innerHTML;
          opts.closing = true;
        } else {
          opts.closing = false;
        }
      }
    }
    return { html, opts, hasMeta: Boolean(meta), isHtml };
  }

  function serializeStoredBody(html, opts) {
    const cleanHtml = sanitizeRichHtml(html);
    const plain = stripHtmlToText(cleanHtml).trim();
    if (!plain && !/<img\b|<table\b|<hr\b/i.test(cleanHtml)) return '';
    const m = clampMargins(opts);
    const meta = {
      salutation: opts.salutation !== false,
      closing: opts.closing !== false,
      repeatHeader: opts.repeatHeader !== false,
      pageNumbers: opts.pageNumbers !== false,
      marginLeft: m.left,
      marginRight: m.right,
      marginTop: m.top,
      marginBottom: m.bottom,
      font: opts.font || DEFAULT_OPTS.font,
      size: opts.size || DEFAULT_OPTS.size,
      lineHeight: opts.lineHeight || DEFAULT_OPTS.lineHeight,
    };
    return META_PREFIX + JSON.stringify(meta) + META_SUFFIX + cleanHtml;
  }

  function stripHtmlToText(html) {
    const tmp = document.createElement('div');
    tmp.innerHTML = String(html || '');
    return (tmp.textContent || tmp.innerText || '').replace(/\u00a0/g, ' ');
  }

  function plainTextToHtml(text) {
    const norm = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!norm) return '';
    const lines = norm.split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      out.push('<p>' + esc(line) + '</p>');
    }
    return out.join('');
  }

  const ALLOWED_TAGS = new Set([
    'P', 'DIV', 'BR', 'SPAN', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'STRIKE',
    'SUB', 'SUP', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TFOOT',
    'TR', 'TH', 'TD', 'COLGROUP', 'COL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'BLOCKQUOTE', 'HR', 'IMG', 'A',
  ]);

  const ALLOWED_STYLES = new Set([
    'font-family', 'font-size', 'font-weight', 'font-style', 'text-decoration',
    'color', 'background-color', 'text-align', 'line-height',
    'margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right',
    'padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
    'text-indent', 'list-style-type', 'width', 'max-width', 'min-width',
    'border', 'border-top', 'border-bottom', 'border-left', 'border-right',
    'border-collapse', 'vertical-align', 'white-space',
  ]);

  function sanitizeStyle(styleStr) {
    if (!styleStr) return '';
    const parts = String(styleStr).split(';');
    const kept = [];
    for (const part of parts) {
      const idx = part.indexOf(':');
      if (idx <= 0) continue;
      const prop = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim();
      if (!ALLOWED_STYLES.has(prop)) continue;
      if (/expression|javascript:|url\s*\(|@import|behavior/i.test(val)) continue;
      if (prop.startsWith('mso-')) continue;
      kept.push(prop + ':' + val);
    }
    return kept.join(';');
  }

  function sanitizeRichHtml(dirtyHtml) {
    if (!dirtyHtml) return '';
    // Strip MS Word conditional comments, style blocks, xml blocks
    const cleaned = String(dirtyHtml)
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(style|script|xml|meta|link|title|head|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<\/?(o|w|m|v):[^>]*>/gi, '');

    const tpl = document.createElement('template');
    tpl.innerHTML = cleaned;

    function walk(parent) {
      const children = Array.from(parent.childNodes);
      for (const node of children) {
        if (node.nodeType === Node.COMMENT_NODE) {
          node.remove();
          continue;
        }
        if (node.nodeType === Node.TEXT_NODE) continue;
        if (node.nodeType !== Node.ELEMENT_NODE) {
          node.remove();
          continue;
        }
        const tag = node.tagName.toUpperCase();
        // Convert deprecated <font> to <span>
        if (tag === 'FONT') {
          const span = document.createElement('span');
          const face = node.getAttribute('face');
          const color = node.getAttribute('color');
          const size = node.getAttribute('size');
          const styles = [];
          if (face) styles.push('font-family:' + face);
          if (color) styles.push('color:' + color);
          const sizeMap = { 1: '8pt', 2: '9.5pt', 3: '10.5pt', 4: '12pt', 5: '14pt', 6: '18pt', 7: '24pt' };
          if (size && sizeMap[size]) styles.push('font-size:' + sizeMap[size]);
          const existingStyle = sanitizeStyle(node.getAttribute('style'));
          if (existingStyle) styles.push(existingStyle);
          if (styles.length) span.setAttribute('style', styles.join(';'));
          while (node.firstChild) span.appendChild(node.firstChild);
          parent.replaceChild(span, node);
          walk(span);
          continue;
        }

        if (!ALLOWED_TAGS.has(tag)) {
          // Unwrap unknown inline/container elements safely
          while (node.firstChild) parent.insertBefore(node.firstChild, node);
          node.remove();
          continue;
        }

        // Preserve specific safe classes
        const cls = node.getAttribute('class') || '';
        const safeClasses = [];
        if (/\blw-table-borderless\b/.test(cls)) safeClasses.push('lw-table-borderless');
        if (/\blw-page-break\b/.test(cls)) safeClasses.push('lw-page-break');

        const safeAttrs = {};
        if (safeClasses.length) safeAttrs.class = safeClasses.join(' ');
        const style = sanitizeStyle(node.getAttribute('style'));
        if (style) safeAttrs.style = style;

        if (tag === 'TD' || tag === 'TH') {
          const cs = parseInt(node.getAttribute('colspan') || '', 10);
          const rs = parseInt(node.getAttribute('rowspan') || '', 10);
          if (cs > 1 && cs <= 20) safeAttrs.colspan = String(cs);
          if (rs > 1 && rs <= 50) safeAttrs.rowspan = String(rs);
        }
        if (tag === 'OL') {
          const st = parseInt(node.getAttribute('start') || '', 10);
          if (st > 1) safeAttrs.start = String(st);
          const tp = node.getAttribute('type');
          if (tp && /^[1aAiI]$/.test(tp)) safeAttrs.type = tp;
        }
        if (tag === 'IMG') {
          const src = node.getAttribute('src') || '';
          if (/^(data:image\/(png|jpeg|jpg|gif|webp);base64,|https?:\/\/)/i.test(src)) {
            safeAttrs.src = src;
          } else {
            node.remove();
            continue;
          }
          const alt = node.getAttribute('alt');
          if (alt) safeAttrs.alt = alt.slice(0, 200);
        }
        if (tag === 'A') {
          const href = node.getAttribute('href') || '';
          if (/^(https?:\/\/|mailto:|tel:)/i.test(href)) {
            safeAttrs.href = href;
            safeAttrs.target = '_blank';
            safeAttrs.rel = 'noopener noreferrer';
          }
        }
        if (safeClasses.includes('lw-page-break')) {
          safeAttrs.contenteditable = 'false';
        }

        // Remove all existing attributes and set only allowlisted ones
        for (const attr of Array.from(node.attributes)) {
          node.removeAttribute(attr.name);
        }
        for (const [k, v] of Object.entries(safeAttrs)) {
          node.setAttribute(k, v);
        }

        walk(node);
      }
    }

    walk(tpl.content);
    return tpl.innerHTML;
  }

  /* --------------------------------------------------------------------------
     Selection Save / Restore & Inline Formatting Helpers
     -------------------------------------------------------------------------- */
  function getEditor() {
    return $('lwEditor');
  }

  function saveSelection() {
    const ed = getEditor();
    if (!ed) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (ed.contains(range.commonAncestorContainer)) {
      state.savedRange = range.cloneRange();
    }
  }

  function restoreSelection() {
    const ed = getEditor();
    if (!ed) return false;
    ed.focus();
    if (!state.savedRange) return false;
    try {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(state.savedRange);
      return true;
    } catch (_) {
      return false;
    }
  }

  function getClosestBlock(node, root) {
    let cur = node && node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    while (cur && cur !== root) {
      if (/^(P|DIV|H1|H2|H3|H4|H5|H6|LI|BLOCKQUOTE|TD|TH)$/.test(cur.tagName)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  function getMarginSnapshot() {
    const m = clampMargins(state.opts);
    return { left: m.left, right: m.right, top: m.top, bottom: m.bottom };
  }

  function sameMargin(a, b) {
    return a && b && a.left === b.left && a.right === b.right && a.top === b.top && a.bottom === b.bottom;
  }

  function applyMarginSnapshot(snap) {
    if (!snap) return;
    state.opts.marginLeft = snap.left;
    state.opts.marginRight = snap.right;
    state.opts.marginTop = snap.top;
    state.opts.marginBottom = snap.bottom;
    applyMarginsToUi();
    syncHiddenBody();
  }

  function recordMarginHistory(before, after) {
    if (sameMargin(before, after)) return;
    state.undoStack.push({ type: 'margin', before, after });
    if (state.undoStack.length > 60) state.undoStack.shift();
    state.redoStack.length = 0;
  }

  function recordTextHistory() {
    const top = state.undoStack[state.undoStack.length - 1];
    if (!top || top.type !== 'text') {
      state.undoStack.push({ type: 'text' });
      if (state.undoStack.length > 60) state.undoStack.shift();
    }
    state.redoStack.length = 0;
  }

  function performUndo() {
    const top = state.undoStack[state.undoStack.length - 1];
    if (top && top.type === 'margin') {
      state.undoStack.pop();
      state.redoStack.push(top);
      applyMarginSnapshot(top.before);
      return true;
    }
    if (top && top.type === 'text') {
      state.undoStack.pop();
      state.redoStack.push(top);
    }
    restoreSelection();
    try {
      document.execCommand('styleWithCSS', false, true);
    } catch (_) {}
    document.execCommand('undo', false, null);
    syncHiddenBody();
    updateToolbarState();
    return true;
  }

  function performRedo() {
    const top = state.redoStack[state.redoStack.length - 1];
    if (top && top.type === 'margin') {
      state.redoStack.pop();
      state.undoStack.push(top);
      applyMarginSnapshot(top.after);
      return true;
    }
    if (top && top.type === 'text') {
      state.redoStack.pop();
      state.undoStack.push(top);
    }
    restoreSelection();
    try {
      document.execCommand('styleWithCSS', false, true);
    } catch (_) {}
    document.execCommand('redo', false, null);
    syncHiddenBody();
    updateToolbarState();
    return true;
  }

  function execCmd(cmd, value) {
    if (cmd === 'undo') {
      performUndo();
      return;
    }
    if (cmd === 'redo') {
      performRedo();
      return;
    }
    restoreSelection();
    try {
      document.execCommand('styleWithCSS', false, true);
    } catch (_) {}
    document.execCommand(cmd, false, value ?? null);
    recordTextHistory();
    syncHiddenBody();
    updateToolbarState();
  }

  function applyInlineStyle(prop, val) {
    const ed = getEditor();
    if (!ed) return;
    restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!ed.contains(range.commonAncestorContainer)) return;

    if (range.collapsed) {
      // Apply to current block if empty/collapsed
      const blk = getClosestBlock(range.startContainer, ed);
      if (blk) {
        blk.style[prop] = val;
      } else {
        ed.style[prop] = val;
      }
      syncHiddenBody();
      updateToolbarState();
      return;
    }

    // Use fontSize dummy marker trick so multi-block selections also work smoothly
    try {
      document.execCommand('styleWithCSS', false, false);
      document.execCommand('fontName', false, '__PILARK_MARKER__');
      const fonts = ed.querySelectorAll('font[face="__PILARK_MARKER__"]');
      if (fonts.length) {
        fonts.forEach((f) => {
          const span = document.createElement('span');
          span.style[prop] = val;
          while (f.firstChild) span.appendChild(f.firstChild);
          f.parentNode.replaceChild(span, f);
        });
      } else {
        const span = document.createElement('span');
        span.style[prop] = val;
        span.appendChild(range.extractContents());
        range.insertNode(span);
      }
    } catch (_) {
      const span = document.createElement('span');
      span.style[prop] = val;
      try {
        span.appendChild(range.extractContents());
        range.insertNode(span);
      } catch (__) {}
    }
    saveSelection();
    syncHiddenBody();
    updateToolbarState();
  }

  function applyLineSpacing(lh) {
    const ed = getEditor();
    if (!ed) return;
    state.opts.lineHeight = lh;
    ed.style.lineHeight = lh;
    restoreSelection();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      if (ed.contains(range.commonAncestorContainer)) {
        const blocks = ed.querySelectorAll('p, div, li, blockquote, td, th, h1, h2, h3');
        let hit = false;
        blocks.forEach((b) => {
          if (sel.containsNode(b, true)) {
            b.style.lineHeight = lh;
            hit = true;
          }
        });
        if (!hit) {
          const blk = getClosestBlock(range.startContainer, ed);
          if (blk) blk.style.lineHeight = lh;
        }
      }
    }
    syncHiddenBody();
  }

  function applyLetteredList() {
    execCmd('insertOrderedList');
    const ed = getEditor();
    const sel = window.getSelection();
    if (!ed || !sel || !sel.rangeCount) return;
    let cur = sel.anchorNode;
    while (cur && cur !== ed) {
      if (cur.nodeType === 1 && cur.tagName === 'OL') {
        cur.style.listStyleType = 'lower-alpha';
        cur.setAttribute('type', 'a');
        break;
      }
      cur = cur.parentNode;
    }
    syncHiddenBody();
  }

  function insertHtmlAtCursor(html) {
    const ed = getEditor();
    if (!ed) return;
    restoreSelection();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !ed.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      ed.focus();
      const range = document.createRange();
      range.selectNodeContents(ed);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    document.execCommand('insertHTML', false, html);
    saveSelection();
    syncHiddenBody();
    updateToolbarState();
  }

  function insertTable(rows, cols, borderless) {
    const r = Math.max(1, Math.min(20, rows || 3));
    const c = Math.max(1, Math.min(10, cols || 3));
    const cls = borderless ? ' class="lw-table-borderless"' : '';
    let html = '<table' + cls + '>';
    if (!borderless) {
      html += '<thead><tr>';
      for (let j = 0; j < c; j++) html += '<th>Kolom ' + (j + 1) + '</th>';
      html += '</tr></thead>';
    }
    html += '<tbody>';
    const bodyRows = borderless ? r : Math.max(1, r - 1);
    for (let i = 0; i < bodyRows; i++) {
      html += '<tr>';
      for (let j = 0; j < c; j++) html += '<td>&nbsp;</td>';
      html += '</tr>';
    }
    html += '</tbody></table><p><br></p>';
    insertHtmlAtCursor(html);
  }

  function insertKeyValueBlock() {
    const isId = ($('letterLanguage')?.value || 'en') === 'id';
    const rows = isId
      ? [
          ['Hari / Tanggal', ':', 'Senin, ...'],
          ['Waktu', ':', '09.00 WIB – selesai'],
          ['Tempat', ':', 'Jakarta'],
          ['Agenda', ':', '...'],
        ]
      : [
          ['Day / Date', ':', 'Monday, ...'],
          ['Time', ':', '09:00 WIB – finish'],
          ['Venue', ':', 'Jakarta'],
          ['Agenda', ':', '...'],
        ];
    let html = '<table class="lw-table-borderless"><tbody>';
    for (const [k, col, v] of rows) {
      html +=
        '<tr>' +
        '<td style="width:150px">' + esc(k) + '</td>' +
        '<td style="width:14px">' + esc(col) + '</td>' +
        '<td>' + esc(v) + '</td>' +
        '</tr>';
    }
    html += '</tbody></table><p><br></p>';
    insertHtmlAtCursor(html);
  }

  function insertPageBreak() {
    insertHtmlAtCursor(
      '<div class="lw-page-break" contenteditable="false">— Page Break (Halaman Baru) —</div><p><br></p>'
    );
  }

  /* --------------------------------------------------------------------------
     Table Contextual Actions
     -------------------------------------------------------------------------- */
  function getActiveTableContext() {
    const ed = getEditor();
    const sel = window.getSelection();
    if (!ed || !sel || !sel.rangeCount) return null;
    let cur = sel.anchorNode;
    if (cur && cur.nodeType === 3) cur = cur.parentElement;
    const cell = cur?.closest ? cur.closest('td, th') : null;
    if (!cell || !ed.contains(cell)) return null;
    const row = cell.closest('tr');
    const table = cell.closest('table');
    if (!row || !table) return null;
    return { cell, row, table };
  }

  function handleTableAction(action) {
    const ctx = getActiveTableContext();
    if (!ctx) return;
    const { cell, row, table } = ctx;
    const cellIdx = Array.from(row.cells).indexOf(cell);

    if (action === 'row-above' || action === 'row-below') {
      const newRow = document.createElement('tr');
      const count = row.cells.length || 1;
      for (let i = 0; i < count; i++) {
        const td = document.createElement('td');
        td.innerHTML = '&nbsp;';
        const refStyle = row.cells[i]?.getAttribute('style');
        if (refStyle) td.setAttribute('style', refStyle);
        newRow.appendChild(td);
      }
      if (action === 'row-above') row.parentNode.insertBefore(newRow, row);
      else row.parentNode.insertBefore(newRow, row.nextSibling);
    } else if (action === 'col-left' || action === 'col-right') {
      table.querySelectorAll('tr').forEach((tr) => {
        const isHead = tr.parentNode?.tagName === 'THEAD';
        const nc = document.createElement(isHead ? 'th' : 'td');
        nc.innerHTML = '&nbsp;';
        const ref = tr.cells[cellIdx] || null;
        if (action === 'col-left') tr.insertBefore(nc, ref);
        else tr.insertBefore(nc, ref ? ref.nextSibling : null);
      });
    } else if (action === 'del-row') {
      if (table.rows.length <= 1) table.remove();
      else row.remove();
    } else if (action === 'del-col') {
      const colCount = row.cells.length;
      if (colCount <= 1) table.remove();
      else {
        table.querySelectorAll('tr').forEach((tr) => {
          if (tr.cells[cellIdx]) tr.cells[cellIdx].remove();
        });
      }
    } else if (action === 'toggle-border') {
      table.classList.toggle('lw-table-borderless');
    } else if (action === 'del-table') {
      table.remove();
    }
    syncHiddenBody();
    updateToolbarState();
  }

  /* --------------------------------------------------------------------------
     Toolbar Active State + Word Counter + Hidden Field Sync
     -------------------------------------------------------------------------- */
  function updateToolbarState() {
    const ed = getEditor();
    if (!ed) return;
    const cmds = [
      'bold', 'italic', 'underline', 'strikeThrough',
      'superscript', 'subscript',
      'justifyLeft', 'justifyCenter', 'justifyRight', 'justifyFull',
      'insertUnorderedList', 'insertOrderedList',
    ];
    cmds.forEach((cmd) => {
      const btn = document.querySelector('.lw-btn[data-lw-cmd="' + cmd + '"]');
      if (!btn) return;
      let active = false;
      try {
        active = document.queryCommandState(cmd);
      } catch (_) {}
      btn.classList.toggle('active', active);
    });

    const tblCtx = getActiveTableContext();
    const tblBar = $('lwTableBar');
    if (tblBar) tblBar.hidden = !tblCtx;

    // Word & character counts
    const text = (ed.textContent || '').replace(/\u00a0/g, ' ').trim();
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    const estPages = Math.max(1, Math.ceil((ed.scrollHeight + 240) / 890));
    if ($('lwWordCount')) $('lwWordCount').textContent = words + ' kata · ' + text.length + ' karakter';
    if ($('lwPageEstimate')) $('lwPageEstimate').textContent = 'Estimasi ~' + estPages + ' halaman A4';
  }

  function syncHiddenBody() {
    const ed = getEditor();
    const ta = $('letterBody');
    if (!ed || !ta) return;
    ta.value = serializeStoredBody(ed.innerHTML, state.opts);
    updateToolbarState();
  }

  /* --------------------------------------------------------------------------
     Live Sync of Form Fields into the A4 Editor Preview Canvas
     -------------------------------------------------------------------------- */
  function formatLetterDate(dateStr, lang) {
    if (!dateStr) return '—';
    try {
      const locale = lang === 'id' ? 'id-ID' : 'en-GB';
      return new Date(dateStr + 'T00:00:00').toLocaleDateString(locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    } catch (_) {
      return dateStr;
    }
  }

  function buildHeaderMarkup(logoUrl) {
    const logoMarkup = logoUrl
      ? '<img class="lw-head-logo" src="' + esc(logoUrl) + '" alt="PILARK Composites">'
      : '<div class="lw-head-fallback">PILARK<small>COMPOSITES</small></div>';
    return (
      '<div class="lw-head-bar">' +
      logoMarkup +
      '<div class="lw-head-company">' +
      '<b>PT. PANCA INTEGRA LAGUNA REKSA</b><br>' +
      'Jl. Arteri Kedoya nomor 88C, Desa/Kel Sukabumi Utara<br>' +
      'Kec. Kebon Jeruk, Jakarta Barat 11550<br>' +
      'Email : sales@pilarkomposit.com' +
      '</div></div><div class="lw-head-rule" aria-hidden="true"></div>'
    );
  }

  function getFormDraftLetter() {
    syncHiddenBody();
    return {
      letter_no: $('letterNo')?.value || 'DRAFT',
      letter_date: $('letterDate')?.value || new Date().toISOString().slice(0, 10),
      category: $('letterCategory')?.value || 'REF',
      direction: $('letterDirection')?.value || 'E',
      language: $('letterLanguage')?.value || 'en',
      appendix: $('letterAppendix')?.value?.trim() || '',
      recipient_name: $('letterRecipient')?.value?.trim() || '',
      recipient_department: $('letterDepartment')?.value?.trim() || '',
      recipient_company: $('letterCompany')?.value?.trim() || '',
      recipient_location: $('letterLocation')?.value?.trim() || '',
      subject: $('letterSubject')?.value?.trim() || '(Tanpa Subjek)',
      body: $('letterBody')?.value || '',
      signatory_name: $('letterSignatory')?.value?.trim() || 'Authorized Signatory',
      signatory_position: $('letterPosition')?.value?.trim() || '',
    };
  }

  function syncLivePaperHeaderFooter() {
    const showLH = state.opts.showLetterheadInEditor !== false;
    const paper = $('lwPaper');
    if (paper) paper.classList.toggle('no-letterhead', !showLH);

    const headEl = $('lwLiveHead');
    const metaEl = $('lwLiveMetaBlock');
    const closeEl = $('lwLiveClosing');
    const footEl = $('lwLiveFooter');
    if (!headEl || !metaEl || !closeEl || !footEl) return;

    headEl.hidden = !showLH;
    metaEl.hidden = !showLH;
    closeEl.hidden = !showLH;
    footEl.hidden = !showLH;
    if (!showLH) return;

    const lang = $('letterLanguage')?.value || 'en';
    const idn = lang === 'id';
    const dateStr = formatLetterDate($('letterDate')?.value || new Date().toISOString().slice(0, 10), lang);
    const no = $('letterNo')?.value || '001/REF/XII/2026';
    const appendix = $('letterAppendix')?.value?.trim() || '';
    const subject = $('letterSubject')?.value?.trim() || '(Subject / Hal surat)';
    const rName = $('letterRecipient')?.value?.trim() || '';
    const rDept = $('letterDepartment')?.value?.trim() || '';
    const rComp = $('letterCompany')?.value?.trim() || '';
    const rLoc = $('letterLocation')?.value?.trim() || '';
    const sigName = $('letterSignatory')?.value?.trim() || 'Authorized Signatory';
    const sigPos = $('letterPosition')?.value?.trim() || '';

    headEl.innerHTML = buildHeaderMarkup(state.logoDataUrl);

    const numberLabel = idn ? 'Nomor' : 'Number';
    const appendixLabel = idn ? 'Lampiran' : 'Appendix';
    const subjectLabel = idn ? 'Hal' : 'Subject';

    let recipientHtml = '';
    if (rName) recipientHtml += '<div>' + (idn ? 'Yth. ' : 'To: ') + '<b>' + esc(rName) + '</b></div>';
    if (rDept) recipientHtml += '<div>' + esc(rDept) + '</div>';
    if (rComp) recipientHtml += '<div>' + esc(rComp) + '</div>';
    if (rLoc) recipientHtml += '<div>' + esc(rLoc) + '</div>';

    const salutation = state.opts.salutation
      ? '<div class="lw-live-salutation">' + (idn ? 'Dengan hormat,' : 'Dear Sir / Madam,') + '</div>'
      : '';

    metaEl.innerHTML =
      '<div class="lw-live-date">Jakarta, ' + esc(dateStr) + '</div>' +
      '<div class="lw-live-meta">' +
      '<div class="lw-live-meta-row"><span class="lw-live-meta-label">' + numberLabel + '</span><span class="lw-live-meta-colon">:</span><span>' + esc(no) + '</span></div>' +
      (appendix ? '<div class="lw-live-meta-row"><span class="lw-live-meta-label">' + appendixLabel + '</span><span class="lw-live-meta-colon">:</span><span>' + esc(appendix) + '</span></div>' : '') +
      '<div class="lw-live-meta-row"><span class="lw-live-meta-label">' + subjectLabel + '</span><span class="lw-live-meta-colon">:</span><b>' + esc(subject) + '</b></div>' +
      '</div>' +
      (recipientHtml ? '<div class="lw-live-recipient">' + recipientHtml + '</div>' : '') +
      salutation;

    const closingLabel = state.opts.closing ? '<div>' + (idn ? 'Hormat kami,' : 'Sincerely,') + '</div>' : '';
    closeEl.innerHTML =
      closingLabel +
      '<div class="lw-live-sign-company">PT. Panca Integra Laguna Reksa</div>' +
      '<div class="lw-live-sign-name">' + esc(sigName) + '</div>' +
      (sigPos ? '<div class="lw-live-sign-pos">' + esc(sigPos) + '</div>' : '');

    footEl.innerHTML =
      '<img src="' + getWaveFooterDataUrl() + '" alt="">' +
      '<div class="lw-live-footer-site">www.pilarkomposit.com</div>';
  }

  /* --------------------------------------------------------------------------
     EXACT MULTI-PAGE A4 PAGINATOR (Header & Footer on EVERY Page!)
     -------------------------------------------------------------------------- */
  function createEmptyA4Sheet(logoUrl, waveUrl, opts, pageIndex) {
    const m = clampMargins(opts);
    const sheet = document.createElement('div');
    sheet.className = 'lw-preview-sheet';
    sheet.style.setProperty('--lw-ml', m.leftPx + 'px');
    sheet.style.setProperty('--lw-mr', m.rightPx + 'px');
    sheet.style.setProperty('--lw-mt', m.topPx + 'px');
    sheet.style.setProperty('--lw-mb', m.bottomPx + 'px');

    const showHeader = pageIndex === 0 || opts.repeatHeader !== false;
    const header = document.createElement('div');
    header.className = 'lw-sheet-header';
    if (showHeader) {
      header.innerHTML = buildHeaderMarkup(logoUrl);
    } else {
      header.style.height = m.topPx + 'px';
    }

    const body = document.createElement('div');
    body.className = 'lw-sheet-body lw-doc-content';
    body.style.fontFamily = opts.font || DEFAULT_OPTS.font;
    body.style.fontSize = opts.size || DEFAULT_OPTS.size;
    body.style.lineHeight = opts.lineHeight || DEFAULT_OPTS.lineHeight;

    const flow = document.createElement('div');
    flow.className = 'lw-sheet-flow';
    body.appendChild(flow);

    const footer = document.createElement('div');
    footer.className = 'lw-sheet-footer';
    footer.innerHTML =
      '<img class="lw-sheet-footer-wave" src="' + waveUrl + '" alt="">' +
      '<div class="lw-sheet-footer-bar">' +
      '<span>www.pilarkomposit.com</span>' +
      '<span class="lw-sheet-footer-page"></span>' +
      '</div>';

    sheet.appendChild(header);
    sheet.appendChild(body);
    sheet.appendChild(footer);
    return { sheet, body, flow, footer, maxFlowH: 0 };
  }

  function createFirstPagePreamble(letter, opts) {
    const idn = letter.language === 'id';
    const dateStr = formatLetterDate(letter.letter_date, letter.language);
    const numberLabel = idn ? 'Nomor' : 'Number';
    const appendixLabel = idn ? 'Lampiran' : 'Appendix';
    const subjectLabel = idn ? 'Hal' : 'Subject';

    const wrap = document.createElement('div');
    wrap.className = 'lw-sheet-preamble';

    let recipientHtml = '';
    if (letter.recipient_name) {
      recipientHtml += '<div>' + (idn ? 'Yth. ' : 'To: ') + '<b>' + esc(letter.recipient_name) + '</b></div>';
    }
    if (letter.recipient_department) recipientHtml += '<div>' + esc(letter.recipient_department) + '</div>';
    if (letter.recipient_company) recipientHtml += '<div>' + esc(letter.recipient_company) + '</div>';
    if (letter.recipient_location) recipientHtml += '<div>' + esc(letter.recipient_location) + '</div>';

    wrap.innerHTML =
      '<div class="lw-sheet-date">Jakarta, ' + esc(dateStr) + '</div>' +
      '<div class="lw-sheet-meta">' +
      '<div class="lw-sheet-meta-row"><span class="lw-sheet-meta-label">' + numberLabel + '</span><span class="lw-sheet-meta-colon">:</span><span>' + esc(letter.letter_no || '') + '</span></div>' +
      (letter.appendix
        ? '<div class="lw-sheet-meta-row"><span class="lw-sheet-meta-label">' + appendixLabel + '</span><span class="lw-sheet-meta-colon">:</span><span>' + esc(letter.appendix) + '</span></div>'
        : '') +
      '<div class="lw-sheet-meta-row"><span class="lw-sheet-meta-label">' + subjectLabel + '</span><span class="lw-sheet-meta-colon">:</span><b>' + esc(letter.subject || '') + '</b></div>' +
      '</div>' +
      (recipientHtml ? '<div class="lw-sheet-recipient">' + recipientHtml + '</div>' : '') +
      (opts.salutation
        ? '<div class="lw-sheet-salutation">' + (idn ? 'Dengan hormat,' : 'Dear Sir / Madam,') + '</div>'
        : '');
    return wrap;
  }

  function createClosingBlock(letter, opts) {
    const idn = letter.language === 'id';
    const el = document.createElement('div');
    el.className = 'lw-sheet-closing';
    el.innerHTML =
      (opts.closing ? '<div>' + (idn ? 'Hormat kami,' : 'Sincerely,') + '</div>' : '') +
      '<div class="lw-sheet-closing-company">PT. Panca Integra Laguna Reksa</div>' +
      '<div class="lw-sheet-closing-sign">' + esc(letter.signatory_name || 'Authorized Signatory') + '</div>' +
      (letter.signatory_position ? '<div class="lw-sheet-closing-pos">' + esc(letter.signatory_position) + '</div>' : '');
    return el;
  }

  function normalizeBodyNodes(html) {
    const box = document.createElement('div');
    box.innerHTML = html || '';
    const nodes = [];
    for (const child of Array.from(box.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const t = child.textContent.trim();
        if (!t) continue;
        const p = document.createElement('p');
        p.textContent = t;
        nodes.push(p);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        // Unwrap bare wrapper DIVs that contain multiple block children (except page breaks)
        if (
          child.tagName === 'DIV' &&
          !child.classList.contains('lw-page-break') &&
          child.querySelector('p, ul, ol, table, div, h1, h2, h3, blockquote')
        ) {
          const inner = normalizeBodyNodes(child.innerHTML);
          nodes.push(...inner);
        } else {
          nodes.push(child.cloneNode(true));
        }
      }
    }
    return nodes;
  }

  async function buildPaginatedA4Sheets(letter) {
    const logoUrl = await ensureLogoDataUrl();
    const waveUrl = getWaveFooterDataUrl();
    const parsed = parseStoredBody(letter.body);
    const opts = parsed.opts;
    const nodes = normalizeBodyNodes(parsed.html);

    // Offscreen measurement stage with EXACT A4 pixel geometry
    const stage = document.createElement('div');
    stage.style.cssText =
      'position:fixed;left:-20000px;top:0;width:' + A4_W + 'px;visibility:hidden;pointer-events:none;z-index:-1;';
    document.body.appendChild(stage);

    const pages = [];
    function newPage() {
      const p = createEmptyA4Sheet(logoUrl, waveUrl, opts, pages.length);
      stage.appendChild(p.sheet);
      const cs = window.getComputedStyle(p.body);
      const padV = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      p.maxFlowH = Math.max(200, p.body.clientHeight - padV - 8);
      pages.push(p);
      return p;
    }

    function overflows(pageObj) {
      return pageObj.flow.scrollHeight > pageObj.maxFlowH;
    }

    let cur = newPage();
    cur.flow.appendChild(createFirstPagePreamble(letter, opts));

    // Wait for any inline images inside body to decode before measuring
    const tmpImgCheck = document.createElement('div');
    tmpImgCheck.innerHTML = parsed.html;
    const imgs = Array.from(tmpImgCheck.querySelectorAll('img'));
    if (imgs.length) {
      await Promise.all(
        imgs.map(
          (im) =>
            new Promise((res) => {
              const probe = new Image();
              probe.onload = res;
              probe.onerror = res;
              probe.src = im.src;
            })
        )
      );
    }

    function appendWithSplit(node) {
      if (node.nodeType === 1 && node.classList.contains('lw-page-break')) {
        cur = newPage();
        return;
      }

      const clone = node.cloneNode(true);
      cur.flow.appendChild(clone);
      if (!overflows(cur)) return;

      // Overflowed! Remove and handle smartly
      clone.remove();

      // 1) Split OL / UL cleanly per <li> while preserving numbering!
      if (node.nodeType === 1 && (node.tagName === 'OL' || node.tagName === 'UL')) {
        const items = Array.from(node.children).filter((x) => x.tagName === 'LI');
        if (items.length > 1) {
          let startNum = parseInt(node.getAttribute('start') || '1', 10) || 1;
          let listEl = null;
          let countInThisList = 0;

          const startNewList = () => {
            listEl = document.createElement(node.tagName);
            if (node.getAttribute('style')) listEl.setAttribute('style', node.getAttribute('style'));
            if (node.getAttribute('type')) listEl.setAttribute('type', node.getAttribute('type'));
            if (node.tagName === 'OL' && startNum > 1) listEl.setAttribute('start', String(startNum));
            cur.flow.appendChild(listEl);
            countInThisList = 0;
          };

          startNewList();
          for (const li of items) {
            const liClone = li.cloneNode(true);
            listEl.appendChild(liClone);
            if (overflows(cur)) {
              liClone.remove();
              if (countInThisList === 0) listEl.remove();
              cur = newPage();
              startNewList();
              listEl.appendChild(liClone);
              countInThisList++;
              startNum++;
            } else {
              countInThisList++;
              startNum++;
            }
          }
          return;
        }
      }

      // 2) Split TABLE cleanly per <tr> while repeating <thead>!
      if (node.nodeType === 1 && node.tagName === 'TABLE') {
        const thead = node.querySelector('thead');
        const tbody = node.querySelector('tbody') || node;
        const rows = Array.from(tbody.children).filter((x) => x.tagName === 'TR');
        if (rows.length > 1) {
          let tbl = null;
          let tb = null;
          let rowsOnPage = 0;

          const startNewTable = () => {
            tbl = document.createElement('table');
            if (node.className) tbl.className = node.className;
            if (node.getAttribute('style')) tbl.setAttribute('style', node.getAttribute('style'));
            if (thead) tbl.appendChild(thead.cloneNode(true));
            tb = document.createElement('tbody');
            tbl.appendChild(tb);
            cur.flow.appendChild(tbl);
            rowsOnPage = 0;
          };

          startNewTable();
          for (const tr of rows) {
            const trClone = tr.cloneNode(true);
            tb.appendChild(trClone);
            if (overflows(cur)) {
              trClone.remove();
              if (rowsOnPage === 0) tbl.remove();
              cur = newPage();
              startNewTable();
              tb.appendChild(trClone);
              rowsOnPage++;
            } else {
              rowsOnPage++;
            }
          }
          return;
        }
      }

      // 3) If current page already has content, move block cleanly to a fresh page
      if (cur.flow.children.length > 0) {
        cur = newPage();
        const freshClone = node.cloneNode(true);
        cur.flow.appendChild(freshClone);
        if (!overflows(cur)) return;
        freshClone.remove();
      }

      // 4) Edge case: single huge paragraph taller than an entire A4 page -> split by words
      if (node.nodeType === 1 && node.tagName === 'P' && !node.querySelector('img, table')) {
        const words = (node.textContent || '').split(/\s+/).filter(Boolean);
        let p = document.createElement('p');
        if (node.getAttribute('style')) p.setAttribute('style', node.getAttribute('style'));
        cur.flow.appendChild(p);
        for (const w of words) {
          const prev = p.textContent;
          p.textContent = prev ? prev + ' ' + w : w;
          if (overflows(cur) && prev) {
            p.textContent = prev;
            cur = newPage();
            p = document.createElement('p');
            if (node.getAttribute('style')) p.setAttribute('style', node.getAttribute('style'));
            p.textContent = w;
            cur.flow.appendChild(p);
          }
        }
        return;
      }

      // Fallback: place on current page as-is
      cur.flow.appendChild(node.cloneNode(true));
    }

    for (const node of nodes) {
      appendWithSplit(node);
    }

    // Append Closing & Signatory atomically so it's never sliced in half
    const closingEl = createClosingBlock(letter, opts);
    cur.flow.appendChild(closingEl);
    if (overflows(cur)) {
      closingEl.remove();
      cur = newPage();
      cur.flow.appendChild(closingEl);
    }

    // Stamp crisp page numbers on multi-page letters
    const total = pages.length;
    const idn = letter.language === 'id';
    pages.forEach((p, idx) => {
      const pn = p.footer.querySelector('.lw-sheet-footer-page');
      if (pn) {
        if (total > 1 && opts.pageNumbers !== false) {
          pn.textContent = idn
            ? 'Halaman ' + (idx + 1) + ' dari ' + total
            : 'Page ' + (idx + 1) + ' of ' + total;
        } else {
          pn.textContent = '';
        }
      }
    });

    const sheets = pages.map((p) => p.sheet.cloneNode(true));
    stage.remove();
    return sheets;
  }

  /* --------------------------------------------------------------------------
     Preview Modal + Download Real Multi-Page A4 PDF + Direct Print
     -------------------------------------------------------------------------- */
  function layoutPreviewModalScale() {
    const vp = $('letterPreviewViewport');
    if (!vp) return;
    const availW = Math.max(260, vp.clientWidth - 28);
    const scale = Math.min(1, availW / A4_W);
    vp.querySelectorAll('.lw-preview-scale-box').forEach((box) => {
      box.style.width = Math.round(A4_W * scale) + 'px';
      box.style.height = Math.round(A4_H * scale) + 'px';
      const sh = box.firstElementChild;
      if (sh) {
        sh.style.transform = 'scale(' + scale + ')';
        sh.style.transformOrigin = 'top left';
      }
    });
  }

  async function openPreview(letter) {
    const modal = $('letterPreviewModal');
    const vp = $('letterPreviewViewport');
    if (!modal || !vp) return alert('Preview modal not available.');

    state.previewLetter = letter;
    $('letterPreviewTitle').textContent = (letter.letter_no || 'Draft Letter') + ' — Preview A4';
    $('letterPreviewSubtitle').textContent = 'Menyusun halaman A4 dengan kop surat & footer resmi PILARK…';
    vp.innerHTML = '<div style="padding:48px;color:#4a6373;font-weight:700">Menyiapkan halaman A4…</div>';
    modal.hidden = false;

    try {
      const sheets = await buildPaginatedA4Sheets(letter);
      state.previewSheets = sheets;
      vp.innerHTML = '';
      sheets.forEach((sheet, idx) => {
        const wrap = document.createElement('div');
        wrap.className = 'lw-preview-page-wrap';
        const badge = document.createElement('div');
        badge.className = 'lw-preview-page-badge';
        badge.textContent = 'Halaman ' + (idx + 1) + ' / ' + sheets.length + ' · A4 (210 × 297 mm)';
        const scaleBox = document.createElement('div');
        scaleBox.className = 'lw-preview-scale-box';
        scaleBox.appendChild(sheet);
        wrap.appendChild(badge);
        wrap.appendChild(scaleBox);
        vp.appendChild(wrap);
      });
      $('letterPreviewSubtitle').textContent =
        sheets.length +
        ' halaman A4 · Header & Footer resmi di setiap halaman · Siap download PDF atau cetak.';
      layoutPreviewModalScale();
      // Prefetch PDF libraries silently so Download PDF is instant
      ensurePdfLibs().catch(() => {});
    } catch (err) {
      console.error('Letter preview failed:', err);
      vp.innerHTML = '<div style="padding:36px;color:#b42318">Gagal menyusun preview surat: ' + esc(err?.message || err) + '</div>';
    }
  }

  const A4_SHEET_INLINE_CSS = `
    *{box-sizing:border-box}
    .lw-preview-sheet{width:794px;height:1123px;background:#ffffff;color:#171b20;font-family:Arial,Helvetica,sans-serif;display:flex;flex-direction:column;position:relative;overflow:hidden;box-sizing:border-box}
    .lw-sheet-header{flex:0 0 auto;padding:var(--lw-mt,45px) var(--lw-mr,68px) 0 var(--lw-ml,68px)}
    .lw-head-bar{display:flex;justify-content:space-between;align-items:center;gap:16px}
    .lw-head-rule{margin-top:11px;height:7px;border-top:2.5px solid #111820;border-bottom:1.5px solid #1668c4;box-sizing:border-box}
    .lw-head-logo{max-width:170px;max-height:46px;object-fit:contain;display:block;flex:none}
    .lw-head-fallback{font-size:23px;font-weight:800;letter-spacing:3px;color:#12416b;line-height:1.05}
    .lw-head-fallback small{display:block;font-size:8px;letter-spacing:4px;margin-top:2px}
    .lw-head-company{text-align:right;font-size:10px;line-height:1.52;color:#171b20}
    .lw-head-company b{font-size:12px;font-weight:700;color:#0d131a}
    .lw-sheet-body{flex:1 1 auto;padding:18px var(--lw-mr,68px) 10px var(--lw-ml,68px);overflow:hidden;font-size:10.5pt;line-height:1.5;color:#171b20}
    .lw-sheet-flow{display:block}
    .lw-sheet-date{text-align:right;margin-bottom:14px;font-size:10.5pt}
    .lw-sheet-meta{font-size:10.5pt;line-height:1.58;margin-bottom:18px}
    .lw-sheet-meta-row{display:flex;align-items:flex-start}
    .lw-sheet-meta-label{width:78px;flex:none}
    .lw-sheet-meta-colon{width:14px;flex:none}
    .lw-sheet-recipient{font-size:10.5pt;line-height:1.5;margin-bottom:16px}
    .lw-sheet-salutation{font-size:10.5pt;margin-bottom:10px}
    .lw-doc-content{font-family:Arial,Helvetica,sans-serif;font-size:10.5pt;line-height:1.5;color:#171b20}
    .lw-doc-content p{margin:0 0 8px;text-align:justify}
    .lw-doc-content p:last-child{margin-bottom:0}
    .lw-doc-content h1{font-size:15pt;font-weight:700;margin:12px 0 8px;line-height:1.3}
    .lw-doc-content h2{font-size:13pt;font-weight:700;margin:10px 0 6px;line-height:1.35}
    .lw-doc-content h3{font-size:11.5pt;font-weight:700;margin:8px 0 5px;line-height:1.4}
    .lw-doc-content ul,.lw-doc-content ol{margin:4px 0 9px;padding-left:24px}
    .lw-doc-content li{margin:0 0 3px;text-align:justify}
    .lw-doc-content blockquote{margin:8px 0 10px;padding:6px 14px;border-left:3px solid #09639f;background:#f5f9fc;color:#263847}
    .lw-doc-content hr{border:0;border-top:1px solid #8ea4b5;margin:12px 0}
    .lw-doc-content table{width:100%;border-collapse:collapse;margin:8px 0 12px;font-size:inherit;line-height:inherit;table-layout:auto}
    .lw-doc-content table td,.lw-doc-content table th{border:1px solid #9aaab8;padding:5px 8px;vertical-align:top;text-align:left}
    .lw-doc-content table th{background:#edf4f9;font-weight:700}
    .lw-doc-content table.lw-table-borderless td,.lw-doc-content table.lw-table-borderless th{border:0!important;padding:2.5px 6px 2.5px 0;background:transparent}
    .lw-doc-content img{max-width:100%;height:auto;display:inline-block;margin:6px 0}
    .lw-doc-content a{color:#171b20;text-decoration:none}
    .lw-sheet-closing{margin-top:18px;font-size:10.5pt;line-height:1.5}
    .lw-sheet-closing-company{font-weight:700;margin-top:2px}
    .lw-sheet-closing-sign{margin-top:58px;font-weight:700;text-decoration:underline}
    .lw-sheet-closing-pos{margin-top:2px}
    .lw-sheet-footer{flex:0 0 auto;min-height:var(--lw-mb,76px);padding:0 0 14px;display:flex;flex-direction:column;justify-content:flex-end;position:relative}
    .lw-sheet-footer-wave{display:block;width:100%;height:38px}
    .lw-sheet-footer-bar{display:flex;align-items:center;justify-content:center;position:relative;padding:4px var(--lw-mr,68px) 0 var(--lw-ml,68px);font-size:8.5px;color:#5b6772}
    .lw-sheet-footer-page{position:absolute;right:var(--lw-mr,68px);font-size:8.5px;color:#6b7884;font-weight:600}
  `;

  async function downloadLetterPdf(letterOverride) {
    const letter = letterOverride || state.previewLetter;
    if (!letter) return;
    if (state.previewBusy) return;
    state.previewBusy = true;

    const btn = $('letterPreviewDownloadPdf');
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Generating PDF…';
    }

    try {
      await ensurePdfLibs();
      const sheets = letterOverride ? await buildPaginatedA4Sheets(letter) : state.previewSheets.length ? state.previewSheets : await buildPaginatedA4Sheets(letter);
      if (!sheets.length) throw new Error('Tidak ada halaman untuk diekspor.');

      // Render each sheet unscaled at 2.5x inside an offscreen container
      const stage = document.createElement('div');
      stage.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + A4_W + 'px;background:#fff;z-index:-1;';
      document.body.appendChild(stage);

      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });

      try {
        for (let i = 0; i < sheets.length; i++) {
          if (btn) btn.textContent = 'Rendering hal. ' + (i + 1) + '/' + sheets.length + '…';
          stage.innerHTML = '';
          const clone = sheets[i].cloneNode(true);
          clone.style.transform = 'none';
          stage.appendChild(clone);

          const canvas = await window.html2canvas(clone, {
            scale: 2.5,
            width: A4_W,
            height: A4_H,
            windowWidth: A4_W,
            windowHeight: A4_H,
            backgroundColor: '#ffffff',
            useCORS: true,
            allowTaint: false,
            logging: false,
            onclone: (clonedDoc) => {
              clonedDoc.querySelectorAll('link[rel="stylesheet"]').forEach((lk) => lk.remove());
              const st = clonedDoc.createElement('style');
              st.textContent = A4_SHEET_INLINE_CSS;
              clonedDoc.head.appendChild(st);
            },
          });
          const imgData = canvas.toDataURL('image/jpeg', 0.96);
          if (i > 0) pdf.addPage('a4', 'portrait');
          pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
        }
      } finally {
        stage.remove();
      }

      const safeName =
        String(letter.letter_no || 'PILARK-Letter')
          .replace(/[\/\\:*?"<>|]+/g, '-')
          .replace(/\s+/g, '_') + '.pdf';

      const blob = pdf.output('blob');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      console.error('PDF generation failed:', err);
      alert('Gagal membuat PDF: ' + (err?.message || err));
    } finally {
      state.previewBusy = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText || '⬇ Download PDF (A4)';
      }
    }
  }

  function printPaginatedSheets() {
    const letter = state.previewLetter;
    const sheets = state.previewSheets;
    if (!letter || !sheets.length) return;

    const w = window.open('about:blank', '_blank', 'width=900,height=920');
    if (!w) {
      return alert('Browser memblokir pop-up cetak. Silakan klik tombol "Download PDF (A4)" saja — lebih rapi dan tidak terpotong!');
    }

    const sheetsHtml = sheets
      .map((sh) => {
        const c = sh.cloneNode(true);
        c.style.transform = 'none';
        return c.outerHTML;
      })
      .join('');

    w.document.open();
    w.document.write(
      '<!doctype html><html><head><meta charset="utf-8">' +
      '<meta name="format-detection" content="telephone=no">' +
      '<title>' + esc(letter.letter_no || 'PILARK Letter') + '</title>' +
      '<style>' +
      '@page{size:A4 portrait;margin:0}' +
      'html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      A4_SHEET_INLINE_CSS +
      '.lw-preview-sheet{width:210mm!important;height:297mm!important;margin:0 auto;page-break-after:always;break-after:page;box-shadow:none!important}' +
      '.lw-preview-sheet:last-child{page-break-after:auto;break-after:auto}' +
      '</style></head><body>' +
      sheetsHtml +
      '<script>window.onload=()=>setTimeout(()=>window.print(),350);<\/script></body></html>'
    );
    w.document.close();
  }

  /* --------------------------------------------------------------------------
     Build Word-Style Ribbon + A4 Canvas UI
     -------------------------------------------------------------------------- */
  function buildEditorMarkup() {
    return `
      <div class="letter-editor-field-head">
        <span class="letter-editor-field-title">Letter Body — Microsoft Word Style A4 Editor</span>
        <div class="letter-editor-field-toggles">
          <label class="letter-toggle-chip" title="Tampilkan penggaris kanan-kiri dan atas-bawah ala Microsoft Word (bisa digeser untuk atur margin)">
            <input type="checkbox" id="lwOptRuler" checked>
            <span>Ruler (cm)</span>
          </label>
          <label class="letter-toggle-chip" title="Tampilkan Kop Surat, Penerima, dan Tanda Tangan langsung di kertas editor">
            <input type="checkbox" id="lwOptLetterhead" checked>
            <span>Live Kop Surat A4</span>
          </label>
          <label class="letter-toggle-chip" title="Otomatis tambahkan 'Dengan hormat,' / 'Dear Sir / Madam,' di atas isi surat">
            <input type="checkbox" id="lwOptSalutation" checked>
            <span>Auto Salam Pembuka</span>
          </label>
          <label class="letter-toggle-chip" title="Otomatis tambahkan 'Hormat kami,' / 'Sincerely,' di atas tanda tangan">
            <input type="checkbox" id="lwOptClosing" checked>
            <span>Auto Penutup</span>
          </label>
          <label class="letter-toggle-chip" title="Tampilkan Kop Surat PILARK di halaman 2, 3, dst.">
            <input type="checkbox" id="lwOptRepeatHeader" checked>
            <span>Kop di Tiap Halaman</span>
          </label>
          <label class="letter-toggle-chip" title="Tampilkan nomor halaman jika surat lebih dari 1 halaman">
            <input type="checkbox" id="lwOptPageNumbers" checked>
            <span>Nomor Halaman</span>
          </label>
        </div>
      </div>

      <div id="lwShell" class="lw-shell">
        <div class="lw-ribbon" role="toolbar" aria-label="Word Formatting Toolbar">
          <div class="lw-group">
            <button type="button" class="lw-btn" data-lw-cmd="undo" title="Undo (Ctrl+Z)">↶</button>
            <button type="button" class="lw-btn" data-lw-cmd="redo" title="Redo (Ctrl+Y)">↷</button>
          </div>

          <div class="lw-group">
            <select id="lwFontFamily" class="lw-select" title="Font Family">
              <option value="Arial, Helvetica, sans-serif">Arial (PILARK)</option>
              <option value="Calibri, 'Segoe UI', Arial, sans-serif">Calibri</option>
              <option value="'Times New Roman', Times, serif">Times New Roman</option>
              <option value="Georgia, serif">Georgia</option>
              <option value="Inter, Arial, sans-serif">Inter</option>
              <option value="'Courier New', monospace">Courier New</option>
            </select>
            <select id="lwFontSize" class="lw-select" style="width:74px" title="Font Size">
              <option value="8pt">8 pt</option>
              <option value="9pt">9 pt</option>
              <option value="10pt">10 pt</option>
              <option value="10.5pt" selected>10.5 pt</option>
              <option value="11pt">11 pt</option>
              <option value="12pt">12 pt</option>
              <option value="13pt">13 pt</option>
              <option value="14pt">14 pt</option>
              <option value="16pt">16 pt</option>
              <option value="18pt">18 pt</option>
              <option value="20pt">20 pt</option>
              <option value="24pt">24 pt</option>
            </select>
          </div>

          <div class="lw-group">
            <button type="button" class="lw-btn" data-lw-cmd="bold" title="Bold (Ctrl+B)"><b>B</b></button>
            <button type="button" class="lw-btn" data-lw-cmd="italic" title="Italic (Ctrl+I)"><i>I</i></button>
            <button type="button" class="lw-btn" data-lw-cmd="underline" title="Underline (Ctrl+U)"><u>U</u></button>
            <button type="button" class="lw-btn" data-lw-cmd="strikeThrough" title="Strikethrough"><s>S</s></button>
            <button type="button" class="lw-btn" data-lw-cmd="superscript" title="Superscript">x²</button>
            <button type="button" class="lw-btn" data-lw-cmd="subscript" title="Subscript">x₂</button>
            <label class="lw-btn lw-color-wrap" title="Warna Teks">
              <span style="display:flex;flex-direction:column;align-items:center;line-height:1"><b>A</b><span id="lwForeSwatch" class="lw-color-swatch" style="background:#171b20"></span></span>
              <input type="color" id="lwForeColor" value="#171b20">
            </label>
            <label class="lw-btn lw-color-wrap" title="Stabilo / Highlight">
              <span style="display:flex;flex-direction:column;align-items:center;line-height:1"><span style="font-size:11px">ab</span><span id="lwHiliteSwatch" class="lw-color-swatch" style="background:#fff2a8"></span></span>
              <input type="color" id="lwHiliteColor" value="#fff2a8">
            </label>
            <button type="button" class="lw-btn" id="lwClearFormat" title="Hapus Format (Clear Formatting)">Tₓ</button>
          </div>

          <div class="lw-group">
            <button type="button" class="lw-btn" data-lw-cmd="justifyLeft" title="Rata Kiri">≡L</button>
            <button type="button" class="lw-btn" data-lw-cmd="justifyCenter" title="Rata Tengah">≡C</button>
            <button type="button" class="lw-btn" data-lw-cmd="justifyRight" title="Rata Kanan">≡R</button>
            <button type="button" class="lw-btn" data-lw-cmd="justifyFull" title="Rata Kanan-Kiri (Justify)">≡J</button>
            <select id="lwLineSpacing" class="lw-select" style="width:76px" title="Spasi Baris (Line Spacing)">
              <option value="1.15">1.15×</option>
              <option value="1.35">1.35×</option>
              <option value="1.5" selected>1.5×</option>
              <option value="1.75">1.75×</option>
              <option value="2.0">2.0×</option>
            </select>
          </div>

          <div class="lw-group">
            <button type="button" class="lw-btn" data-lw-cmd="insertUnorderedList" title="Bullet List">• List</button>
            <button type="button" class="lw-btn" data-lw-cmd="insertOrderedList" title="Numbered List (1. 2. 3.)">1. List</button>
            <button type="button" class="lw-btn" id="lwAlphaList" title="Huruf List (a. b. c.)">a. List</button>
            <button type="button" class="lw-btn" data-lw-cmd="outdent" title="Kurangi Indent (Shift+Tab)">⇤</button>
            <button type="button" class="lw-btn" data-lw-cmd="indent" title="Tambah Indent (Tab)">⇥</button>
          </div>

          <div class="lw-group">
            <div class="lw-pop-anchor">
              <button type="button" class="lw-btn lw-btn-accent" id="lwTablePickBtn" title="Sisipkan Tabel">▦ Tabel ▾</button>
              <div id="lwTablePopover" class="lw-popover" hidden>
                <div class="lw-popover-title"><span>Sisipkan Tabel</span><span id="lwTableDimLabel">3 × 3</span></div>
                <div id="lwTableGrid" class="lw-table-grid"></div>
                <label class="lw-popover-opt">
                  <input type="checkbox" id="lwTableBorderlessOpt">
                  <span>Tanpa garis (borderless)</span>
                </label>
              </div>
            </div>
            <button type="button" class="lw-btn lw-btn-accent" id="lwInsertKvBtn" title="Sisipkan blok rata titik dua (:) seperti Hari/Tanggal, Waktu, Tempat">∶ Blok Rapi</button>
            <button type="button" class="lw-btn" id="lwInsertHrBtn" title="Garis Pemisah">—</button>
            <button type="button" class="lw-btn" id="lwInsertImgBtn" title="Sisipkan Gambar / Lampiran">🖼</button>
            <input type="file" id="lwImgFile" accept="image/png,image/jpeg,image/webp" hidden>
            <button type="button" class="lw-btn" id="lwInsertPageBreakBtn" title="Halaman Baru (Page Break)">⤓ Page Break</button>
          </div>

          <div class="lw-group">
            <button type="button" class="lw-btn lw-btn-accent" id="lwImportDocxBtn" title="Import langsung dari file Microsoft Word (.docx)">📄 Import .docx</button>
            <input type="file" id="lwDocxFile" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" hidden>
            <button type="button" class="lw-btn lw-btn-accent" id="lwPreviewDraftBtn" title="Lihat tampilan persis hasil cetak multi-halaman A4 & Download PDF">👁 Preview A4 / PDF</button>
            <button type="button" class="lw-btn" id="lwFullscreenBtn" title="Mode Layar Penuh (Fullscreen)">⛶</button>
          </div>
        </div>

        <div id="lwTableBar" class="lw-table-bar" hidden>
          <span class="lw-table-bar-label">Tabel:</span>
          <button type="button" class="lw-btn" data-lw-tbl="row-above">+ Baris Atas</button>
          <button type="button" class="lw-btn" data-lw-tbl="row-below">+ Baris Bawah</button>
          <button type="button" class="lw-btn" data-lw-tbl="col-left">+ Kolom Kiri</button>
          <button type="button" class="lw-btn" data-lw-tbl="col-right">+ Kolom Kanan</button>
          <button type="button" class="lw-btn" data-lw-tbl="toggle-border">Garis / Tanpa Garis</button>
          <button type="button" class="lw-btn is-danger" data-lw-tbl="del-row">− Baris</button>
          <button type="button" class="lw-btn is-danger" data-lw-tbl="del-col">− Kolom</button>
          <button type="button" class="lw-btn is-danger" data-lw-tbl="del-table">Hapus Tabel</button>
        </div>

        <div id="lwDesk" class="lw-desk">
          <div id="lwRulerStage" class="lw-ruler-stage">
            <div class="lw-ruler-top-bar">
              <div class="lw-ruler-top-inner">
                <div style="position:relative;flex:none">
                  <button type="button" id="lwRulerCornerBtn" class="lw-ruler-corner" title="Pengaturan Margin A4 (cm) · Klik untuk preset atau ubah angka">cm</button>
                  <div id="lwMarginPopover" class="lw-margin-popover" hidden>
                    <div class="lw-margin-pop-head">
                      <span>Pengaturan Margin A4 (cm)</span>
                      <button type="button" class="lw-btn" id="lwMarginResetBtn" style="height:24px;font-size:10.5px;padding:0 7px">Reset</button>
                    </div>
                    <div class="lw-margin-presets">
                      <button type="button" class="lw-margin-preset-btn" data-lw-margin-preset="18,18,12,20">PILARK Resmi<small>1.8 · 1.8 · 1.2 · 2.0 cm</small></button>
                      <button type="button" class="lw-margin-preset-btn" data-lw-margin-preset="25,25,20,25">MS Word Normal<small>2.5 · 2.5 · 2.0 · 2.5 cm</small></button>
                      <button type="button" class="lw-margin-preset-btn" data-lw-margin-preset="13,13,10,16">Sempit (Narrow)<small>1.3 · 1.3 · 1.0 · 1.6 cm</small></button>
                      <button type="button" class="lw-margin-preset-btn" data-lw-margin-preset="30,30,20,25">Lebar (Wide)<small>3.0 · 3.0 · 2.0 · 2.5 cm</small></button>
                    </div>
                    <div class="lw-margin-inputs">
                      <label>Kiri (cm)<input type="number" id="lwMarginInLeft" step="0.1" min="0.8" max="6.5" value="1.8"></label>
                      <label>Kanan (cm)<input type="number" id="lwMarginInRight" step="0.1" min="0.8" max="6.5" value="1.8"></label>
                      <label>Atas (cm)<input type="number" id="lwMarginInTop" step="0.1" min="0.6" max="6.0" value="1.2"></label>
                      <label>Bawah (cm)<input type="number" id="lwMarginInBottom" step="0.1" min="1.4" max="7.5" value="2.0"></label>
                    </div>
                  </div>
                </div>
                <div id="lwRulerH" class="lw-ruler-h" aria-label="Penggaris Horizontal (21 cm)">
                  <div class="lw-ruler-h-track"></div>
                  <div id="lwRulerHTicks" class="lw-ruler-h-ticks"></div>
                  <div id="lwHandleLeft" class="lw-rhandle lw-rhandle-h" title="Geser untuk atur Margin Kiri" role="slider" aria-label="Margin Kiri"></div>
                  <div id="lwHandleRight" class="lw-rhandle lw-rhandle-h" title="Geser untuk atur Margin Kanan" role="slider" aria-label="Margin Kanan"></div>
                </div>
              </div>
            </div>

            <div class="lw-ruler-body-row">
              <div id="lwRulerV" class="lw-ruler-v" aria-label="Penggaris Vertikal (29.7 cm)">
                <div class="lw-ruler-v-track"></div>
                <div id="lwRulerVTicks" class="lw-ruler-v-ticks"></div>
                <div id="lwHandleTop" class="lw-rhandle lw-rhandle-v" title="Geser untuk atur Margin Atas" role="slider" aria-label="Margin Atas"></div>
                <div id="lwHandleBottom" class="lw-rhandle lw-rhandle-v" title="Geser untuk atur Margin Bawah" role="slider" aria-label="Margin Bawah"></div>
              </div>

              <div id="lwPaper" class="lw-paper">
                <div id="lwGuideV" class="lw-ruler-guide-v" hidden></div>
                <div id="lwGuideH" class="lw-ruler-guide-h" hidden></div>
                <div id="lwLiveHead" class="lw-live-head"></div>
                <div id="lwLiveMetaBlock" class="lw-live-meta-block"></div>
                <div class="lw-editor-wrap">
                  <div id="lwEditor" class="lw-editor lw-doc-content" contenteditable="true" spellcheck="true"
                    data-placeholder="Ketik isi surat resmi di sini seperti di Microsoft Word — atau klik 'Import .docx' / paste langsung dari Word. Gunakan toolbar di atas untuk Bold, Italic, Tabel, Blok (:), Numbering, Alignment, dan Page Break."></div>
                </div>
                <div id="lwLiveClosing" class="lw-live-closing"></div>
                <div id="lwLiveFooter" class="lw-live-footer"></div>
              </div>
            </div>
          </div>
          <div id="lwRulerTooltip" class="lw-ruler-tooltip" hidden></div>
        </div>

        <div class="lw-statusbar">
          <div class="lw-status-left">
            <span id="lwWordCount">0 kata · 0 karakter</span>
            <span id="lwPageEstimate" class="lw-status-pill">Estimasi ~1 halaman A4</span>
            <button type="button" id="lwMarginStatusBtn" class="lw-status-margin-btn" title="Klik untuk atur atau reset margin kertas A4">Margin: 1.8 · 1.8 · 1.2 · 2.0 cm</button>
          </div>
          <div class="lw-status-right">
            <span>Tip: Geser penggaris biru (atas/kiri) untuk atur margin A4 · Tekan <b>Tab</b> di tabel untuk pindah/tambah baris</span>
          </div>
        </div>
      </div>
    `;
  }

  /* --------------------------------------------------------------------------
     Event Wiring & Initialization
     -------------------------------------------------------------------------- */
  function bindTablePicker() {
    const grid = $('lwTableGrid');
    const pop = $('lwTablePopover');
    const btn = $('lwTablePickBtn');
    const label = $('lwTableDimLabel');
    if (!grid || !pop || !btn) return;

    const MAX_R = 6;
    const MAX_C = 8;
    grid.innerHTML = '';
    for (let r = 1; r <= MAX_R; r++) {
      for (let c = 1; c <= MAX_C; c++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'lw-table-cell-pick';
        cell.dataset.r = String(r);
        cell.dataset.c = String(c);
        cell.addEventListener('mouseenter', () => {
          label.textContent = r + ' × ' + c;
          grid.querySelectorAll('.lw-table-cell-pick').forEach((el) => {
            const er = Number(el.dataset.r);
            const ec = Number(el.dataset.c);
            el.classList.toggle('is-hot', er <= r && ec <= c);
          });
        });
        cell.addEventListener('mousedown', (e) => e.preventDefault());
        cell.addEventListener('click', () => {
          const borderless = Boolean($('lwTableBorderlessOpt')?.checked);
          pop.hidden = true;
          insertTable(r, c, borderless);
        });
        grid.appendChild(cell);
      }
    }

    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      saveSelection();
      pop.hidden = !pop.hidden;
    });

    document.addEventListener('click', (e) => {
      if (!pop.hidden && !pop.contains(e.target) && e.target !== btn) {
        pop.hidden = true;
      }
    });
  }

  function bindEditorEvents() {
    const ed = getEditor();
    if (!ed) return;

    // Preserve selection on ribbon button clicks
    document.querySelectorAll('#lwShell .lw-btn[data-lw-cmd]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => execCmd(btn.dataset.lwCmd));
    });

    document.querySelectorAll('#lwTableBar .lw-btn[data-lw-tbl]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => handleTableAction(btn.dataset.lwTbl));
    });

    $('lwFontFamily')?.addEventListener('change', (e) => {
      state.opts.font = e.target.value;
      applyInlineStyle('fontFamily', e.target.value);
    });

    $('lwFontSize')?.addEventListener('change', (e) => {
      state.opts.size = e.target.value;
      applyInlineStyle('fontSize', e.target.value);
    });

    $('lwLineSpacing')?.addEventListener('change', (e) => {
      applyLineSpacing(e.target.value);
    });

    $('lwForeColor')?.addEventListener('input', (e) => {
      if ($('lwForeSwatch')) $('lwForeSwatch').style.background = e.target.value;
      execCmd('foreColor', e.target.value);
    });

    $('lwHiliteColor')?.addEventListener('input', (e) => {
      if ($('lwHiliteSwatch')) $('lwHiliteSwatch').style.background = e.target.value;
      execCmd('hiliteColor', e.target.value);
    });

    $('lwClearFormat')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('lwClearFormat')?.addEventListener('click', () => execCmd('removeFormat'));

    $('lwAlphaList')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('lwAlphaList')?.addEventListener('click', applyLetteredList);

    $('lwInsertKvBtn')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('lwInsertKvBtn')?.addEventListener('click', insertKeyValueBlock);

    $('lwInsertHrBtn')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('lwInsertHrBtn')?.addEventListener('click', () => insertHtmlAtCursor('<hr><p><br></p>'));

    $('lwInsertPageBreakBtn')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('lwInsertPageBreakBtn')?.addEventListener('click', insertPageBreak);

    $('lwInsertImgBtn')?.addEventListener('mousedown', (e) => e.preventDefault());
    $('lwInsertImgBtn')?.addEventListener('click', () => {
      saveSelection();
      $('lwImgFile')?.click();
    });
    $('lwImgFile')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > 4 * 1024 * 1024) return alert('Ukuran gambar maksimal 4 MB.');
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          insertHtmlAtCursor('<p><img src="' + reader.result + '" style="max-width:75%;height:auto"></p><p><br></p>');
        }
      };
      reader.readAsDataURL(file);
    });

    // Import .docx (Microsoft Word)
    $('lwImportDocxBtn')?.addEventListener('click', () => $('lwDocxFile')?.click());
    $('lwDocxFile')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      const btn = $('lwImportDocxBtn');
      const prev = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Mengimpor…';
      try {
        await ensureMammoth();
        const buf = await file.arrayBuffer();
        const result = await window.mammoth.convertToHtml({ arrayBuffer: buf });
        const clean = sanitizeRichHtml(result.value || '');
        if (!clean.trim()) throw new Error('File Word kosong atau tidak terbaca.');
        const hasExisting = stripHtmlToText(ed.innerHTML).trim().length > 0;
        if (hasExisting && !confirm('Ganti isi surat saat ini dengan isi dari "' + file.name + '"?')) {
          insertHtmlAtCursor(clean);
        } else {
          ed.innerHTML = clean;
          syncHiddenBody();
        }
      } catch (err) {
        alert('Gagal mengimpor file .docx: ' + (err?.message || err));
      } finally {
        btn.disabled = false;
        btn.textContent = prev;
      }
    });

    // Preview Draft A4 / PDF directly from editor
    $('lwPreviewDraftBtn')?.addEventListener('click', () => {
      openPreview(getFormDraftLetter());
    });

    // Fullscreen toggle
    $('lwFullscreenBtn')?.addEventListener('click', () => {
      const sh = $('lwShell');
      if (!sh) return;
      const on = sh.classList.toggle('is-fullscreen');
      $('lwFullscreenBtn').classList.toggle('active', on);
      document.body.style.overflow = on ? 'hidden' : '';
    });

    // Options checkboxes
    const bindOpt = (id, key, refreshHeader) => {
      $(id)?.addEventListener('change', (e) => {
        state.opts[key] = Boolean(e.target.checked);
        syncHiddenBody();
        if (refreshHeader) syncLivePaperHeaderFooter();
      });
    };
    bindOpt('lwOptLetterhead', 'showLetterheadInEditor', true);
    bindOpt('lwOptSalutation', 'salutation', true);
    bindOpt('lwOptClosing', 'closing', true);
    bindOpt('lwOptRepeatHeader', 'repeatHeader', false);
    bindOpt('lwOptPageNumbers', 'pageNumbers', false);
    $('lwOptRuler')?.addEventListener('change', (e) => {
      state.opts.showRuler = Boolean(e.target.checked);
      applyMarginsToUi();
    });

    // Editor typing, selection, Tab handling & smart Word paste
    ed.addEventListener('input', () => {
      saveSelection();
      recordTextHistory();
      syncHiddenBody();
    });
    ed.addEventListener('keyup', () => {
      saveSelection();
      updateToolbarState();
    });
    ed.addEventListener('mouseup', () => {
      saveSelection();
      updateToolbarState();
    });

    ed.addEventListener('keydown', (e) => {
      // Ctrl+Enter -> insert page break
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        insertPageBreak();
        return;
      }
      // Tab / Shift+Tab smart Word behavior
      if (e.key === 'Tab') {
        e.preventDefault();
        const tblCtx = getActiveTableContext();
        if (tblCtx) {
          const allCells = Array.from(tblCtx.table.querySelectorAll('td, th'));
          const idx = allCells.indexOf(tblCtx.cell);
          const nextIdx = e.shiftKey ? idx - 1 : idx + 1;
          if (nextIdx >= 0 && nextIdx < allCells.length) {
            const target = allCells[nextIdx];
            const r = document.createRange();
            r.selectNodeContents(target);
            r.collapse(false);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
          } else if (!e.shiftKey && nextIdx === allCells.length) {
            // Tab on very last cell adds a new row (just like Microsoft Word!)
            handleTableAction('row-below');
            const updatedCells = Array.from(tblCtx.table.querySelectorAll('td, th'));
            const firstNew = updatedCells[idx + 1];
            if (firstNew) {
              const r = document.createRange();
              r.selectNodeContents(firstNew);
              r.collapse(true);
              const sel = window.getSelection();
              sel.removeAllRanges();
              sel.addRange(r);
            }
          }
          return;
        }
        // Inside list -> indent / outdent
        const sel = window.getSelection();
        const li = sel?.anchorNode?.nodeType === 3
          ? sel.anchorNode.parentElement?.closest('li')
          : sel?.anchorNode?.closest?.('li');
        if (li) {
          execCmd(e.shiftKey ? 'outdent' : 'indent');
          return;
        }
        // Regular paragraph -> insert neat 4-space tab
        if (!e.shiftKey) {
          document.execCommand('insertText', false, '\u00a0\u00a0\u00a0\u00a0');
          recordTextHistory();
          syncHiddenBody();
        }
      }
    });

    // Smart Paste from Microsoft Word / Google Docs
    ed.addEventListener('paste', (e) => {
      const cb = e.clipboardData || window.clipboardData;
      if (!cb) return;
      const html = cb.getData('text/html');
      const text = cb.getData('text/plain');
      if (html) {
        e.preventDefault();
        const clean = sanitizeRichHtml(html);
        document.execCommand('insertHTML', false, clean);
        recordTextHistory();
        syncHiddenBody();
      } else if (text) {
        e.preventDefault();
        const converted = plainTextToHtml(text);
        if (converted) {
          document.execCommand('insertHTML', false, converted);
        } else {
          document.execCommand('insertText', false, text);
        }
        recordTextHistory();
        syncHiddenBody();
      }
    });

    // Live sync whenever any header/recipient/signatory input changes
    [
      'letterCategory', 'letterDirection', 'letterLanguage', 'letterDate',
      'letterNo', 'letterAppendix', 'letterRecipient', 'letterDepartment',
      'letterCompany', 'letterLocation', 'letterSubject', 'letterSignatory', 'letterPosition',
    ].forEach((id) => {
      const inp = $(id);
      if (!inp) return;
      inp.addEventListener('input', syncLivePaperHeaderFooter);
      inp.addEventListener('change', syncLivePaperHeaderFooter);
    });

    // Modal controls
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-letter-preview-close]')) {
        const m = $('letterPreviewModal');
        if (m) m.hidden = true;
      }
    });
    $('letterPreviewDownloadPdf')?.addEventListener('click', () => downloadLetterPdf());
    $('letterPreviewPrintBtn')?.addEventListener('click', printPaginatedSheets);
    $('letterPreviewDraftBtn')?.addEventListener('click', () => openPreview(getFormDraftLetter()));
    window.addEventListener('resize', () => {
      const m = $('letterPreviewModal');
      if (m && !m.hidden) layoutPreviewModalScale();
    });
    document.addEventListener('keydown', (e) => {
      // Unified Ctrl+Z / Ctrl+Y / Cmd+Shift+Z for Word Rulers & Letter Editor
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey) {
        const key = String(e.key || '').toLowerCase();
        const isUndo = key === 'z' && !e.shiftKey;
        const isRedo = key === 'y' || (key === 'z' && e.shiftKey);
        if (isUndo || isRedo) {
          const view = $('view-company-letters');
          const shell = $('lwShell');
          const isViewActive = Boolean((view && view.classList.contains('active')) || (shell && shell.classList.contains('is-fullscreen')));
          if (isViewActive) {
            const active = document.activeElement;
            const inOtherField = active && active !== ed && !ed.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
            const hasMarginAtTop = isUndo
              ? state.undoStack[state.undoStack.length - 1]?.type === 'margin'
              : state.redoStack[state.redoStack.length - 1]?.type === 'margin';
            if (!inOtherField && (hasMarginAtTop || active === ed || ed.contains(active))) {
              e.preventDefault();
              if (isUndo) performUndo();
              else performRedo();
              return;
            }
          }
        }
      }
      if (e.key === 'Escape') {
        const pop = $('lwMarginPopover');
        if (pop && !pop.hidden) {
          pop.hidden = true;
          return;
        }
        const m = $('letterPreviewModal');
        if (m && !m.hidden) {
          m.hidden = true;
          return;
        }
        const sh = $('lwShell');
        if (sh && sh.classList.contains('is-fullscreen')) {
          sh.classList.remove('is-fullscreen');
          $('lwFullscreenBtn')?.classList.remove('active');
          document.body.style.overflow = '';
        }
      }
    });

    bindTablePicker();
    bindRulerControls();
  }

  /* --------------------------------------------------------------------------
     Microsoft Word-Style Interactive Horizontal & Vertical A4 Rulers
     -------------------------------------------------------------------------- */
  function renderRulerTicks(m) {
    const hTicks = $('lwRulerHTicks');
    if (hTicks) {
      let html = '';
      const step = 2.5; // 0.25 cm increments
      const rightEdgeMm = A4_MM_W - m.right;
      // Start from marginLeft outwards left, and from marginLeft rightwards
      const startK = -Math.floor(m.left / step);
      const endK = Math.floor((A4_MM_W - m.left) / step);
      for (let k = startK; k <= endK; k++) {
        const mm = m.left + k * step;
        if (mm < 1 || mm > A4_MM_W - 1) continue;
        const px = mm * PX_PER_MM_X;
        const absK = Math.abs(k);
        const isMajor = absK % 4 === 0;
        const isHalf = !isMajor && absK % 2 === 0;
        const cls = isMajor ? 'is-major' : isHalf ? 'is-half' : 'is-quarter';
        html += '<span class="lw-rtick-h ' + cls + '" style="left:' + px.toFixed(1) + 'px"></span>';
        if (isMajor && absK > 0) {
          const cmNum = absK / 4;
          const inMargin = mm < m.left - 0.5 || mm > rightEdgeMm + 0.5;
          // Avoid overlapping handle triangles at margin edges
          if (Math.abs(mm - rightEdgeMm) > 3.5 && Math.abs(mm - m.left) > 3.5) {
            html +=
              '<span class="lw-rnum-h' +
              (inMargin ? ' is-margin' : '') +
              '" style="left:' +
              px.toFixed(1) +
              'px">' +
              cmNum +
              '</span>';
          }
        }
      }
      hTicks.innerHTML = html;
    }

    const vTicks = $('lwRulerVTicks');
    if (vTicks) {
      let html = '';
      const step = 2.5;
      const bottomEdgeMm = A4_MM_H - m.bottom;
      const startK = -Math.floor(m.top / step);
      const endK = Math.floor((A4_MM_H - m.top) / step);
      for (let k = startK; k <= endK; k++) {
        const mm = m.top + k * step;
        if (mm < 1 || mm > A4_MM_H - 1) continue;
        const px = mm * PX_PER_MM_Y;
        const absK = Math.abs(k);
        const isMajor = absK % 4 === 0;
        const isHalf = !isMajor && absK % 2 === 0;
        const cls = isMajor ? 'is-major' : isHalf ? 'is-half' : 'is-quarter';
        html += '<span class="lw-rtick-v ' + cls + '" style="top:' + px.toFixed(1) + 'px"></span>';
        if (isMajor && absK > 0) {
          const cmNum = absK / 4;
          const inMargin = mm < m.top - 0.5 || mm > bottomEdgeMm + 0.5;
          if (Math.abs(mm - bottomEdgeMm) > 3.5 && Math.abs(mm - m.top) > 3.5) {
            html +=
              '<span class="lw-rnum-v' +
              (inMargin ? ' is-margin' : '') +
              '" style="top:' +
              px.toFixed(1) +
              'px">' +
              cmNum +
              '</span>';
          }
        }
      }
      vTicks.innerHTML = html;
    }
  }

  function applyMarginsToUi() {
    const m = clampMargins(state.opts);
    state.opts.marginLeft = m.left;
    state.opts.marginRight = m.right;
    state.opts.marginTop = m.top;
    state.opts.marginBottom = m.bottom;

    const shell = $('lwShell');
    if (shell) {
      shell.classList.toggle('no-ruler', state.opts.showRuler === false);
      shell.style.setProperty('--lw-ml', m.leftPx + 'px');
      shell.style.setProperty('--lw-mr', m.rightPx + 'px');
      shell.style.setProperty('--lw-mt', m.topPx + 'px');
      shell.style.setProperty('--lw-mb', m.bottomPx + 'px');
    }

    const hLeft = $('lwHandleLeft');
    const hRight = $('lwHandleRight');
    const hTop = $('lwHandleTop');
    const hBottom = $('lwHandleBottom');
    if (hLeft) hLeft.style.left = m.leftPx + 'px';
    if (hRight) hRight.style.left = A4_W - m.rightPx + 'px';
    if (hTop) hTop.style.top = m.topPx + 'px';
    if (hBottom) hBottom.style.top = A4_H - m.bottomPx + 'px';

    const fmtCm = (mm) => (mm / 10).toFixed(1);
    if ($('lwMarginInLeft')) $('lwMarginInLeft').value = fmtCm(m.left);
    if ($('lwMarginInRight')) $('lwMarginInRight').value = fmtCm(m.right);
    if ($('lwMarginInTop')) $('lwMarginInTop').value = fmtCm(m.top);
    if ($('lwMarginInBottom')) $('lwMarginInBottom').value = fmtCm(m.bottom);

    const statusBtn = $('lwMarginStatusBtn');
    if (statusBtn) {
      statusBtn.textContent =
        'Margin: ' + fmtCm(m.left) + ' · ' + fmtCm(m.right) + ' · ' + fmtCm(m.top) + ' · ' + fmtCm(m.bottom) + ' cm';
    }

    renderRulerTicks(m);
  }

  function bindRulerControls() {
    const pop = $('lwMarginPopover');
    const cornerBtn = $('lwRulerCornerBtn');
    const statusBtn = $('lwMarginStatusBtn');
    const togglePopover = (e) => {
      e.stopPropagation();
      if (!pop) return;
      pop.hidden = !pop.hidden;
    };
    cornerBtn?.addEventListener('click', togglePopover);
    statusBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.opts.showRuler === false) {
        state.opts.showRuler = true;
        if ($('lwOptRuler')) $('lwOptRuler').checked = true;
        applyMarginsToUi();
      }
      if (pop) {
        pop.hidden = !pop.hidden;
        if (!pop.hidden) $('lwDesk')?.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
    document.addEventListener('click', (e) => {
      if (pop && !pop.hidden && !pop.contains(e.target) && e.target !== cornerBtn && e.target !== statusBtn) {
        pop.hidden = true;
      }
    });

    // Presets
    document.querySelectorAll('#lwMarginPopover [data-lw-margin-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const parts = String(btn.dataset.lwMarginPreset || '').split(',').map(Number);
        if (parts.length === 4) {
          const before = getMarginSnapshot();
          state.opts.marginLeft = parts[0];
          state.opts.marginRight = parts[1];
          state.opts.marginTop = parts[2];
          state.opts.marginBottom = parts[3];
          applyMarginsToUi();
          recordMarginHistory(before, getMarginSnapshot());
          syncHiddenBody();
        }
        if (pop) pop.hidden = true;
      });
    });

    $('lwMarginResetBtn')?.addEventListener('click', () => {
      const before = getMarginSnapshot();
      state.opts.marginLeft = DEFAULT_OPTS.marginLeft;
      state.opts.marginRight = DEFAULT_OPTS.marginRight;
      state.opts.marginTop = DEFAULT_OPTS.marginTop;
      state.opts.marginBottom = DEFAULT_OPTS.marginBottom;
      applyMarginsToUi();
      recordMarginHistory(before, getMarginSnapshot());
      syncHiddenBody();
    });

    // Numeric cm inputs
    const bindNum = (id, key) => {
      $(id)?.addEventListener('change', (e) => {
        const cm = parseFloat(e.target.value);
        if (!Number.isFinite(cm)) return;
        const before = getMarginSnapshot();
        state.opts[key] = Math.round(cm * 10);
        applyMarginsToUi();
        recordMarginHistory(before, getMarginSnapshot());
        syncHiddenBody();
      });
    };
    bindNum('lwMarginInLeft', 'marginLeft');
    bindNum('lwMarginInRight', 'marginRight');
    bindNum('lwMarginInTop', 'marginTop');
    bindNum('lwMarginInBottom', 'marginBottom');

    // Interactive Dragging for all 4 handles
    const setupDrag = (handleId, axis, edge) => {
      const handle = $(handleId);
      if (!handle) return;
      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (pop) pop.hidden = true;
        const before = getMarginSnapshot();
        handle.setPointerCapture(e.pointerId);
        handle.classList.add('is-dragging');
        const ruler = axis === 'x' ? $('lwRulerH') : $('lwRulerV');
        const guide = axis === 'x' ? $('lwGuideV') : $('lwGuideH');
        const tip = $('lwRulerTooltip');
        if (!ruler) return;

        const rect = ruler.getBoundingClientRect();
        const labelMap = { left: 'Margin Kiri', right: 'Margin Kanan', top: 'Margin Atas', bottom: 'Margin Bawah' };

        const updateFromEvent = (ev) => {
          if (axis === 'x') {
            const relPx = Math.max(0, Math.min(A4_W, ev.clientX - rect.left));
            if (edge === 'left') {
              const maxMm = Math.min(65, A4_MM_W - 80 - state.opts.marginRight);
              const mm = Math.max(8, Math.min(maxMm, Math.round(relPx / PX_PER_MM_X)));
              state.opts.marginLeft = mm;
            } else {
              const maxMm = Math.min(65, A4_MM_W - 80 - state.opts.marginLeft);
              const mm = Math.max(8, Math.min(maxMm, Math.round((A4_W - relPx) / PX_PER_MM_X)));
              state.opts.marginRight = mm;
            }
          } else {
            const relPx = Math.max(0, Math.min(A4_H, ev.clientY - rect.top));
            if (edge === 'top') {
              const mm = Math.max(6, Math.min(60, Math.round(relPx / PX_PER_MM_Y)));
              state.opts.marginTop = mm;
            } else {
              const mm = Math.max(14, Math.min(75, Math.round((A4_H - relPx) / PX_PER_MM_Y)));
              state.opts.marginBottom = mm;
            }
          }
          applyMarginsToUi();
          const m = clampMargins(state.opts);
          if (guide) {
            guide.hidden = false;
            if (axis === 'x') {
              guide.style.left = (edge === 'left' ? m.leftPx : A4_W - m.rightPx) + 'px';
            } else {
              guide.style.top = (edge === 'top' ? m.topPx : A4_H - m.bottomPx) + 'px';
            }
          }
          if (tip) {
            const mmVal = m[edge];
            tip.hidden = false;
            tip.textContent = labelMap[edge] + ': ' + (mmVal / 10).toFixed(1) + ' cm';
            tip.style.left = Math.min(window.innerWidth - 150, ev.clientX + 14) + 'px';
            tip.style.top = Math.max(10, ev.clientY - 34) + 'px';
          }
        };

        updateFromEvent(e);
        const onMove = (ev) => updateFromEvent(ev);
        const onUp = () => {
          handle.classList.remove('is-dragging');
          if (guide) guide.hidden = true;
          if (tip) tip.hidden = true;
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          recordMarginHistory(before, getMarginSnapshot());
          syncHiddenBody();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });
    };

    setupDrag('lwHandleLeft', 'x', 'left');
    setupDrag('lwHandleRight', 'x', 'right');
    setupDrag('lwHandleTop', 'y', 'top');
    setupDrag('lwHandleBottom', 'y', 'bottom');
  }

  /* --------------------------------------------------------------------------
     Public API: init(), setValue(), getValue(), reset(), openPreview(), renderBodyHtml()
     -------------------------------------------------------------------------- */
  function init() {
    if (state.initialized) {
      syncLivePaperHeaderFooter();
      return;
    }
    const mount = $('letterWordEditorMount');
    if (!mount) return;
    mount.innerHTML = buildEditorMarkup();
    state.initialized = true;
    bindEditorEvents();
    applyMarginsToUi();
    syncLivePaperHeaderFooter();
    ensureLogoDataUrl().then(() => syncLivePaperHeaderFooter()).catch(() => {});
    // Keep live letter number synced after RPC fills #letterNo
    setTimeout(syncLivePaperHeaderFooter, 800);
  }

  function applyOptsToUi(opts) {
    state.opts = { ...DEFAULT_OPTS, ...(opts || {}) };
    if ($('lwOptRuler')) $('lwOptRuler').checked = state.opts.showRuler !== false;
    if ($('lwOptLetterhead')) $('lwOptLetterhead').checked = state.opts.showLetterheadInEditor !== false;
    if ($('lwOptSalutation')) $('lwOptSalutation').checked = state.opts.salutation !== false;
    if ($('lwOptClosing')) $('lwOptClosing').checked = state.opts.closing !== false;
    if ($('lwOptRepeatHeader')) $('lwOptRepeatHeader').checked = state.opts.repeatHeader !== false;
    if ($('lwOptPageNumbers')) $('lwOptPageNumbers').checked = state.opts.pageNumbers !== false;
    if ($('lwFontFamily')) $('lwFontFamily').value = state.opts.font || DEFAULT_OPTS.font;
    if ($('lwFontSize')) $('lwFontSize').value = state.opts.size || DEFAULT_OPTS.size;
    if ($('lwLineSpacing')) $('lwLineSpacing').value = state.opts.lineHeight || DEFAULT_OPTS.lineHeight;
    const ed = getEditor();
    if (ed) {
      ed.style.fontFamily = state.opts.font || DEFAULT_OPTS.font;
      ed.style.fontSize = state.opts.size || DEFAULT_OPTS.size;
      ed.style.lineHeight = state.opts.lineHeight || DEFAULT_OPTS.lineHeight;
    }
    applyMarginsToUi();
  }

  function setValue(rawBody) {
    init();
    const ed = getEditor();
    if (!ed) return;
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    const parsed = parseStoredBody(rawBody);
    applyOptsToUi(parsed.opts);
    ed.innerHTML = parsed.html;
    syncHiddenBody();
    syncLivePaperHeaderFooter();
  }

  function getValue() {
    syncHiddenBody();
    return $('letterBody')?.value || '';
  }

  function hasContent() {
    const ed = getEditor();
    if (!ed) return Boolean($('letterBody')?.value?.trim());
    const txt = stripHtmlToText(ed.innerHTML).trim();
    return Boolean(txt || ed.querySelector('img, table, hr'));
  }

  function reset() {
    init();
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    applyOptsToUi(DEFAULT_OPTS);
    const ed = getEditor();
    if (ed) ed.innerHTML = '';
    if ($('letterBody')) $('letterBody').value = '';
    syncLivePaperHeaderFooter();
    updateToolbarState();
  }

  function renderBodyHtml(rawBody) {
    const parsed = parseStoredBody(rawBody);
    return (
      '<div class="lw-doc-content" style="font-family:' +
      esc(parsed.opts.font || DEFAULT_OPTS.font) +
      ';font-size:' +
      esc(parsed.opts.size || DEFAULT_OPTS.size) +
      ';line-height:' +
      esc(parsed.opts.lineHeight || DEFAULT_OPTS.lineHeight) +
      '">' +
      parsed.html +
      '</div>'
    );
  }

  window.PILARK_LETTER_EDITOR = {
    init,
    setValue,
    getValue,
    hasContent,
    reset,
    syncLivePaperHeaderFooter,
    openPreview,
    downloadLetterPdf,
    renderBodyHtml,
    buildPaginatedA4Sheets,
    parseStoredBody,
  };

  document.addEventListener('DOMContentLoaded', () => {
    if ($('letterWordEditorMount')) init();
  });
})();
