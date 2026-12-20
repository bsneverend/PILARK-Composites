/* ============================================================================
   PILARK Composites — Executive Quotation Word Studio, Live Field Sync & A4 PDF
   Global Enterprise CPQ Proposal Composer (Microsoft Word Ribbon + A4 Rulers)
   ============================================================================ */
(function () {
  const A4_W = 794;
  const A4_H = 1123;
  const A4_MM_W = 210;
  const A4_MM_H = 297;
  const PX_PER_MM_X = A4_W / A4_MM_W;
  const PX_PER_MM_Y = A4_H / A4_MM_H;
  const META_PREFIX = '<!--pilark-quotation-meta:';
  const META_SUFFIX = '-->';
  const VAT_RATE = 11;

  const DEFAULT_OPTS = {
    lang: 'en',
    repeatHeader: true,
    pageNumbers: true,
    showLetterheadInEditor: true,
    showRuler: true,
    marginLeft: 16,
    marginRight: 16,
    marginTop: 11,
    marginBottom: 18,
    font: 'Arial, Helvetica, sans-serif',
    size: '9.8pt',
    lineHeight: '1.46',
  };

  const DEFAULT_COPY = {
    en: {
      offer_period: 'Price could be changed without any prior notice',
      warranty: '1 Year',
      terms:
        '1. Above costs are includes the Loading cost at PT. Panca Integra Laguna Reksa Warehouse.\n' +
        '2. Every event of late payment will incur 0.1% / day and maximum pinalty of 10% of the total Purchase Order.\n' +
        '3. Any disputes arising from the implementation of the activities referred to in this Proposal Offer, all parties involved will resolve by deliberation to reach consensus. If the process of deliberation and consensus does not occur, all parties involved agree to resolve it by choosing legal common law in Central Jakarta District Court. The laws governing this agreement is the Law of the Republic of Indonesia.\n' +
        '4. PT. Panca Integra Laguna Reksa will not be responsible for problems resulting from external causes such as accident, abuse, misuse, mishandling, negligence, fire, water damage, theft, vandalism, riot, explosion, natural disaster, or other external causes unrelated to product performance.',
    },
    id: {
      offer_period: 'Harga dapat berubah sewaktu-waktu tanpa pemberitahuan sebelumnya',
      warranty: '1 Tahun',
      terms:
        '1. Harga di atas sudah termasuk biaya pemuatan (loading) di Gudang PT. Panca Integra Laguna Reksa.\n' +
        '2. Setiap keterlambatan pembayaran akan dikenakan denda sebesar 0,1% per hari dengan batas maksimal 10% dari total nilai Purchase Order.\n' +
        '3. Segala perselisihan yang timbul dari pelaksanaan Penawaran Harga ini akan diselesaikan secara musyawarah untuk mufakat oleh para pihak. Apabila musyawarah tidak mencapai mufakat, para pihak sepakat memilih domisili hukum tetap di Pengadilan Negeri Jakarta Pusat. Hukum yang berlaku adalah Hukum Negara Republik Indonesia.\n' +
        '4. PT. Panca Integra Laguna Reksa tidak bertanggung jawab atas permasalahan yang diakibatkan oleh faktor eksternal seperti kecelakaan, penyalahgunaan, kesalahan penanganan, kelalaian, kebakaran, kerusakan akibat air, pencurian, vandalisme, kerusuhan, ledakan, bencana alam, maupun penyebab eksternal lain yang tidak berkaitan dengan performa produk.',
    },
  };

  const state = {
    initialized: false,
    opts: { ...DEFAULT_OPTS },
    manualSlots: new Set(),
    isProgrammaticSync: false,
    savedRange: null,
    logoDataUrl: '',
    logoSourceUrl: '',
    waveDataUrl: '',
    cdnPromises: {},
    undoStack: [],
    redoStack: [],
    previewSheets: [],
    previewMeta: { quotationNo: 'DRAFT', savedId: null },
    previewBusy: false,
    lastHtmlSnapshot: '',
    htmlSnapshotTimer: null,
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

  function money(n) {
    return 'Rp ' + Math.round(Number(n || 0)).toLocaleString('id-ID');
  }

  function clampMargins(opts) {
    let left = Math.round(Number(opts?.marginLeft ?? DEFAULT_OPTS.marginLeft));
    let right = Math.round(Number(opts?.marginRight ?? DEFAULT_OPTS.marginRight));
    let top = Math.round(Number(opts?.marginTop ?? DEFAULT_OPTS.marginTop));
    let bottom = Math.round(Number(opts?.marginBottom ?? DEFAULT_OPTS.marginBottom));
    if (!Number.isFinite(left)) left = DEFAULT_OPTS.marginLeft;
    if (!Number.isFinite(right)) right = DEFAULT_OPTS.marginRight;
    if (!Number.isFinite(top)) top = DEFAULT_OPTS.marginTop;
    if (!Number.isFinite(bottom)) bottom = DEFAULT_OPTS.marginBottom;
    left = Math.max(8, Math.min(55, left));
    right = Math.max(8, Math.min(55, right));
    if (A4_MM_W - left - right < 90) right = Math.max(8, A4_MM_W - 90 - left);
    top = Math.max(6, Math.min(50, top));
    bottom = Math.max(12, Math.min(65, bottom));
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

  /* --------------------------------------------------------------------------
     External Script Lazy Loader (html2canvas & jsPDF)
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

  /* --------------------------------------------------------------------------
     PILARK Wave Footer & Branded Header Logo (Hi-DPI inline DataURL)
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
    const drawWave = (p, color, lw) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lw * sy * 0.95;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p[0] * sx, p[1] * sy);
      ctx.bezierCurveTo(p[2] * sx, p[3] * sy, p[4] * sx, p[5] * sy, p[6] * sx, p[7] * sy);
      const r1x = 2 * p[6] - p[4];
      const r1y = 2 * p[7] - p[5];
      ctx.bezierCurveTo(r1x * sx, r1y * sy, p[8] * sx, p[9] * sy, p[10] * sx, p[11] * sy);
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

  function rasterizeImageToPng(url, maxW, maxH) {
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
          c.getContext('2d').drawImage(img, 0, 0, cw, ch);
          resolve(c.toDataURL('image/png'));
        } catch (_) {
          resolve('');
        }
      };
      img.onerror = () => resolve('');
      img.src = url;
    });
  }

  async function fetchAsDataUrl(url) {
    if (!url) return '';
    try {
      const res = await fetch(url, { mode: 'cors' });
      if (!res.ok) return '';
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      try {
        if (blob.type.includes('svg')) return await rasterizeImageToPng(objUrl, 190, 60);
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

  async function setLogoUrl(url) {
    const clean = String(url || '').trim();
    if (!clean) return;
    if (clean === state.logoSourceUrl && state.logoDataUrl) {
      syncHeaderAndFooter();
      return;
    }
    state.logoSourceUrl = clean;
    const dataUrl = await fetchAsDataUrl(clean);
    state.logoDataUrl = dataUrl || clean;
    syncHeaderAndFooter();
  }

  async function ensureLogoDataUrl() {
    // Prefer currently selected card in Step 02 logo library
    const selectedImg = document.querySelector('#quotationLogoLibrary .quotation-logo-card.selected img');
    if (selectedImg?.src) {
      await setLogoUrl(selectedImg.src);
      if (state.logoDataUrl) return state.logoDataUrl;
    }
    if (state.logoDataUrl) return state.logoDataUrl;
    try {
      const db = window.PILARK_CMS?.client;
      if (db) {
        const { data } = await db
          .from('quotation_logo_settings')
          .select('storage_path')
          .eq('id', 1)
          .maybeSingle();
        if (data?.storage_path) {
          const pub = db.storage.from('quotation-assets').getPublicUrl(data.storage_path)?.data?.publicUrl;
          if (pub) {
            await setLogoUrl(pub);
            if (state.logoDataUrl) return state.logoDataUrl;
          }
        }
      }
    } catch (_) {}
    const fallback = await fetchAsDataUrl('assets/pilark-logo.svg');
    state.logoDataUrl = fallback || 'assets/pilark-logo.svg';
    return state.logoDataUrl;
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

  /* --------------------------------------------------------------------------
     Metadata Serialization & Sanitization
     -------------------------------------------------------------------------- */
  function parseStoredDocument(raw) {
    const s = String(raw || '');
    if (!s.trim()) return { opts: { ...DEFAULT_OPTS }, html: '' };
    let opts = { ...DEFAULT_OPTS };
    let html = s;
    if (s.startsWith(META_PREFIX)) {
      const end = s.indexOf(META_SUFFIX);
      if (end !== -1) {
        try {
          const parsed = JSON.parse(s.slice(META_PREFIX.length, end));
          opts = { ...DEFAULT_OPTS, ...(parsed || {}) };
        } catch (_) {}
        html = s.slice(end + META_SUFFIX.length);
      }
    }
    return { opts, html };
  }

  function serializeStoredDocument(html, opts) {
    const cleanOpts = {
      lang: opts.lang === 'id' ? 'id' : 'en',
      repeatHeader: opts.repeatHeader !== false,
      pageNumbers: opts.pageNumbers !== false,
      showLetterheadInEditor: opts.showLetterheadInEditor !== false,
      showRuler: opts.showRuler !== false,
      marginLeft: clampMargins(opts).left,
      marginRight: clampMargins(opts).right,
      marginTop: clampMargins(opts).top,
      marginBottom: clampMargins(opts).bottom,
      font: opts.font || DEFAULT_OPTS.font,
      size: opts.size || DEFAULT_OPTS.size,
      lineHeight: opts.lineHeight || DEFAULT_OPTS.lineHeight,
    };
    return META_PREFIX + JSON.stringify(cleanOpts) + META_SUFFIX + String(html || '').trim();
  }

  /* --------------------------------------------------------------------------
     Form Field Reader -> Official Quotation Slot HTML Builders (EN / ID)
     -------------------------------------------------------------------------- */
  function formatDocDate(iso, lang) {
    if (!iso) return '—';
    try {
      const locale = lang === 'id' ? 'id-ID' : 'en-GB';
      return new Date(iso + 'T00:00:00').toLocaleDateString(locale, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    } catch (_) {
      return iso;
    }
  }

  function readFormData() {
    const partnerSel = $('quotationPartner');
    const partnerName =
      partnerSel && partnerSel.selectedIndex >= 0 && partnerSel.value
        ? partnerSel.options[partnerSel.selectedIndex].textContent.trim()
        : '—';
    const lines = [...document.querySelectorAll('#quotationLines .quotation-line')].map((r, i) => {
      const qty = Number(r.querySelector('.q-qty')?.value || 0);
      const price = Number(r.querySelector('.q-price')?.value || 0);
      const lineTotal = Math.round(qty * price * 100) / 100;
      return {
        line_no: i + 1,
        item_code: r.querySelector('.q-item-code')?.value.trim() || '',
        item_name: r.querySelector('.q-item-name')?.value.trim() || '',
        description: r.querySelector('.q-desc')?.value.trim() || '',
        quantity: qty,
        uom: r.querySelector('.q-uom')?.value.trim() || 'PCS',
        unit_price: price,
        line_total: lineTotal,
      };
    });
    const subtotal = lines.reduce((a, l) => a + l.line_total, 0);
    const taxAmount = Math.round(subtotal * VAT_RATE) / 100;
    const totalAmount = subtotal + taxAmount;
    return {
      quotation_no: $('quotationNo')?.value.trim() || $('quotationRefBadge')?.textContent.trim() || 'QL.DRAFT',
      quotation_date: $('quotationDate')?.value || new Date().toISOString().slice(0, 10),
      customer_name: partnerName,
      project_name: $('quotationProject')?.value.trim() || '',
      reference: $('quotationReference')?.value.trim() || '',
      delivery_time: $('quotationDeliveryTime')?.value.trim() || 'TBA',
      offer_period: $('quotationOfferPeriod')?.value.trim() || '',
      delivery_term: $('quotationDeliveryTerm')?.value.trim() || '',
      warranty: $('quotationWarranty')?.value.trim() || '',
      notes: $('quotationNotes')?.value.trim() || '',
      terms_conditions: $('quotationTerms')?.value.trim() || '',
      salesperson_name: $('quotationSalesperson')?.value.trim() || 'Sales Engineer',
      lines,
      subtotal,
      tax_amount: taxAmount,
      total_amount: totalAmount,
    };
  }

  function buildSlotTitleHtml(data, lang) {
    const idn = lang === 'id';
    return (
      '<div class="qw-doc-title-band">' +
      '<h1>' + (idn ? 'PENAWARAN HARGA RESMI' : 'COMMERCIAL QUOTATION') + '</h1>' +
      '<div class="qw-doc-title-ref">' + esc(data.quotation_no || 'DRAFT') + '</div>' +
      '</div>'
    );
  }

  function buildSlotMetaHtml(data, lang) {
    const idn = lang === 'id';
    return (
      '<table class="qw-meta-table"><tr>' +
      '<td style="width:54%"><div class="qw-meta-box">' +
      '<div class="qw-meta-kicker">' + (idn ? 'Kepada Yth. / Pelanggan' : 'Prepared For / Customer') + '</div>' +
      '<div class="qw-meta-line"><b>' + esc(data.customer_name || '—') + '</b></div>' +
      (data.project_name
        ? '<div class="qw-meta-line"><span>' + (idn ? 'Proyek: ' : 'Project: ') + '</span><b>' + esc(data.project_name) + '</b></div>'
        : '<div class="qw-meta-line" style="color:#64748b">' + (idn ? 'Proyek: —' : 'Project: —') + '</div>') +
      (data.reference
        ? '<div class="qw-meta-line"><span>' + (idn ? 'Ref. Pelanggan / RFQ: ' : 'Customer Ref / RFQ: ') + '</span>' + esc(data.reference) + '</div>'
        : '') +
      '</div></td>' +
      '<td style="width:46%"><div class="qw-meta-box">' +
      '<div class="qw-meta-kicker">' + (idn ? 'Detail Dokumen Penawaran' : 'Quotation Reference') + '</div>' +
      '<div class="qw-meta-line"><span>' + (idn ? 'No. Penawaran: ' : 'Quotation No.: ') + '</span><b>' + esc(data.quotation_no || '—') + '</b></div>' +
      '<div class="qw-meta-line"><span>' + (idn ? 'Tanggal: ' : 'Date: ') + '</span><b>' + esc(formatDocDate(data.quotation_date, lang)) + '</b></div>' +
      '<div class="qw-meta-line"><span>' + (idn ? 'Mata Uang: ' : 'Currency: ') + '</span>IDR (Indonesian Rupiah)</div>' +
      '</div></td>' +
      '</tr></table>'
    );
  }

  function buildSlotItemsHtml(data, lang) {
    const idn = lang === 'id';
    const validLines = (data.lines || []).filter((l) => l.item_name || l.item_code || l.description || l.line_total > 0);
    const bodyRows = validLines.length
      ? validLines
          .map(
            (l, i) =>
              '<tr>' +
              '<td class="ctr" style="width:32px">' + (i + 1) + '</td>' +
              '<td style="width:86px;font-weight:600;color:#0b4c7a">' + esc(l.item_code || '—') + '</td>' +
              '<td><div class="qw-item-title">' + esc(l.item_name || '—') + '</div>' +
              (l.description ? '<div class="qw-item-desc">' + esc(l.description) + '</div>' : '') +
              '</td>' +
              '<td class="num" style="width:52px">' + esc(l.quantity) + '</td>' +
              '<td class="ctr" style="width:50px">' + esc(l.uom || 'PCS') + '</td>' +
              '<td class="num" style="width:104px">' + esc(money(l.unit_price)) + '</td>' +
              '<td class="num" style="width:112px;font-weight:700">' + esc(money(l.line_total)) + '</td>' +
              '</tr>'
          )
          .join('')
      : '<tr><td colspan="7" style="text-align:center;color:#64748b;padding:12px">' +
        (idn ? 'Belum ada item produk. Tambahkan baris item pada Langkah 03.' : 'No line items yet. Add commercial items in Step 03 above.') +
        '</td></tr>';

    return (
      '<table class="qw-items-table">' +
      '<thead><tr>' +
      '<th class="ctr">No</th>' +
      '<th>' + (idn ? 'Kode' : 'Code') + '</th>' +
      '<th>' + (idn ? 'Nama Item &amp; Spesifikasi' : 'Item &amp; Specification') + '</th>' +
      '<th class="num">Qty</th>' +
      '<th class="ctr">' + (idn ? 'Sat.' : 'UOM') + '</th>' +
      '<th class="num">' + (idn ? 'Harga Satuan' : 'Unit Price') + '</th>' +
      '<th class="num">' + (idn ? 'Jumlah' : 'Amount') + '</th>' +
      '</tr></thead>' +
      '<tbody>' +
      bodyRows +
      '<tr class="qw-totals-row"><td colspan="5" style="border:0!important;background:#fff!important"></td><td class="num">' +
      (idn ? 'Subtotal' : 'Subtotal') +
      '</td><td class="num">' + esc(money(data.subtotal)) + '</td></tr>' +
      '<tr class="qw-totals-row"><td colspan="5" style="border:0!important;background:#fff!important"></td><td class="num">' +
      (idn ? 'PPN (11%)' : 'VAT (11%)') +
      '</td><td class="num">' + esc(money(data.tax_amount)) + '</td></tr>' +
      '<tr class="qw-grand-row"><td colspan="5" style="border:0!important;background:#fff!important"></td><td class="num qw-grand-label">' +
      (idn ? 'TOTAL HARGA' : 'GRAND TOTAL') +
      '</td><td class="num">' + esc(money(data.total_amount)) + '</td></tr>' +
      '</tbody></table>'
    );
  }

  function buildSlotTermsSummaryHtml(data, lang) {
    const idn = lang === 'id';
    return (
      '<div class="qw-section-heading">' + (idn ? 'Ketentuan Komersial &amp; Pengiriman' : 'Commercial &amp; Delivery Terms') + '</div>' +
      '<table class="qw-terms-grid">' +
      '<tr>' +
      '<td class="qw-tk">' + (idn ? 'Waktu Pengiriman' : 'Time of Delivery') + '</td>' +
      '<td>' + esc(data.delivery_time || 'TBA') + '</td>' +
      '<td class="qw-tk">' + (idn ? 'Masa Berlaku' : 'Offer Period') + '</td>' +
      '<td>' + esc(data.offer_period || '—') + '</td>' +
      '</tr>' +
      '<tr>' +
      '<td class="qw-tk">' + (idn ? 'Syarat Pengiriman' : 'Delivery Term') + '</td>' +
      '<td>' + esc(data.delivery_term || 'Ex-Works / Warehouse PILARK') + '</td>' +
      '<td class="qw-tk">' + (idn ? 'Garansi Produk' : 'Warranty') + '</td>' +
      '<td>' + esc(data.warranty || '1 Year') + '</td>' +
      '</tr>' +
      '</table>'
    );
  }

  function buildSlotNotesHtml(data, lang) {
    const idn = lang === 'id';
    if (!data.notes) return '';
    return (
      '<div class="qw-callout-box">' +
      '<b>' + (idn ? 'Catatan Tambahan: ' : 'Commercial / Technical Notes: ') + '</b>' +
      esc(data.notes).replace(/\n/g, '<br>') +
      '</div>'
    );
  }

  function buildSlotTermsConditionsHtml(data, lang) {
    const idn = lang === 'id';
    if (!data.terms_conditions) return '';
    return (
      '<div class="qw-section-heading">' + (idn ? 'Syarat &amp; Ketentuan Umum' : 'Terms &amp; Conditions') + '</div>' +
      '<div class="qw-terms-list">' + esc(data.terms_conditions).replace(/\n/g, '<br>') + '</div>'
    );
  }

  function buildSlotSignatoryHtml(data, lang) {
    const idn = lang === 'id';
    return (
      '<table class="qw-sign-table"><tr>' +
      '<td>' +
      '<div>' + (idn ? 'Hormat kami,' : 'Best regards,') + '</div>' +
      '<div><b>PT. Panca Integra Laguna Reksa</b></div>' +
      '<div class="qw-sign-space"></div>' +
      '<div class="qw-sign-line">' + esc(data.salesperson_name || 'Sales Engineer') + '</div>' +
      '<div style="font-size:8pt;color:#546c7b">PILARK Composites · Commercial Engineering</div>' +
      '</td>' +
      '<td>' +
      '<div>' + (idn ? 'Disetujui &amp; Dikonfirmasi Oleh,' : 'Customer Acceptance &amp; Confirmation,') + '</div>' +
      '<div><b>' + esc(data.customer_name && data.customer_name !== '—' ? data.customer_name : (idn ? 'Pihak Pembeli' : 'Authorized Client Representative')) + '</b></div>' +
      '<div class="qw-sign-space"></div>' +
      '<div class="qw-sign-line">' + (idn ? 'Nama, Jabatan &amp; Stempel Perusahaan' : 'Name, Title &amp; Company Stamp') + '</div>' +
      '<div style="font-size:8pt;color:#546c7b">' + (idn ? 'Tanggal Persetujuan: ____ / ____ / 20__' : 'Date Approved: ____ / ____ / 20__') + '</div>' +
      '</td>' +
      '</tr></table>'
    );
  }

  function buildFullQuotationHtml(data, lang) {
    const idn = lang === 'id';
    const introText = idn
      ? 'Dengan hormat, terima kasih atas permintaan penawaran dari perusahaan Bapak/Ibu. Bersama ini kami sampaikan penawaran harga resmi untuk pengadaan produk material komposit FRP <b>PILARK Composites</b> dengan rincian sebagai berikut:'
      : 'Dear Sir / Madam, thank you for your inquiry. We are pleased to submit our official commercial quotation for the supply of <b>PILARK Composites</b> engineered FRP composite products as detailed below:';

    return (
      '<div data-q-slot="title">' + buildSlotTitleHtml(data, lang) + '</div>' +
      '<div data-q-slot="meta">' + buildSlotMetaHtml(data, lang) + '</div>' +
      '<p class="qw-intro-p">' + introText + '</p>' +
      '<div data-q-slot="items">' + buildSlotItemsHtml(data, lang) + '</div>' +
      '<div data-q-slot="terms-summary">' + buildSlotTermsSummaryHtml(data, lang) + '</div>' +
      '<div data-q-slot="notes">' + buildSlotNotesHtml(data, lang) + '</div>' +
      '<div data-q-slot="terms-conditions">' + buildSlotTermsConditionsHtml(data, lang) + '</div>' +
      '<div data-q-slot="signatory">' + buildSlotSignatoryHtml(data, lang) + '</div>'
    );
  }

  /* --------------------------------------------------------------------------
     Unified Undo / Redo Stack (Text Edits + Margin Ruler Drags + Reset)
     -------------------------------------------------------------------------- */
  function getMarginSnapshot() {
    const m = clampMargins(state.opts);
    return { left: m.left, right: m.right, top: m.top, bottom: m.bottom };
  }

  function pushUndoEntry(entry) {
    state.undoStack.push(entry);
    if (state.undoStack.length > 50) state.undoStack.shift();
    state.redoStack.length = 0;
  }

  function captureHtmlUndoIfChanged() {
    const ed = $('qwEditor');
    if (!ed) return;
    const current = ed.innerHTML;
    if (current !== state.lastHtmlSnapshot) {
      pushUndoEntry({ type: 'html', before: state.lastHtmlSnapshot, after: current });
      state.lastHtmlSnapshot = current;
    }
  }

  function scheduleHtmlSnapshot() {
    clearTimeout(state.htmlSnapshotTimer);
    state.htmlSnapshotTimer = setTimeout(captureHtmlUndoIfChanged, 450);
  }

  function performUndo() {
    const ed = $('qwEditor');
    if (!ed) return;
    // Flush pending edit into stack first
    captureHtmlUndoIfChanged();
    const top = state.undoStack.pop();
    if (!top) {
      document.execCommand('undo', false, null);
      syncHiddenField();
      return;
    }
    state.redoStack.push(top);
    if (top.type === 'margin') {
      state.opts.marginLeft = top.before.left;
      state.opts.marginRight = top.before.right;
      state.opts.marginTop = top.before.top;
      state.opts.marginBottom = top.before.bottom;
      applyMarginsToUi();
    } else if (top.type === 'html') {
      state.isProgrammaticSync = true;
      ed.innerHTML = top.before;
      state.lastHtmlSnapshot = top.before;
      state.isProgrammaticSync = false;
    }
    syncHiddenField();
    updateSyncStatusUi();
  }

  function performRedo() {
    const ed = $('qwEditor');
    if (!ed) return;
    const top = state.redoStack.pop();
    if (!top) {
      document.execCommand('redo', false, null);
      syncHiddenField();
      return;
    }
    state.undoStack.push(top);
    if (top.type === 'margin') {
      state.opts.marginLeft = top.after.left;
      state.opts.marginRight = top.after.right;
      state.opts.marginTop = top.after.top;
      state.opts.marginBottom = top.after.bottom;
      applyMarginsToUi();
    } else if (top.type === 'html') {
      state.isProgrammaticSync = true;
      ed.innerHTML = top.after;
      state.lastHtmlSnapshot = top.after;
      state.isProgrammaticSync = false;
    }
    syncHiddenField();
    updateSyncStatusUi();
  }

  /* --------------------------------------------------------------------------
     Selection Save/Restore & Formatting Commands
     -------------------------------------------------------------------------- */
  function saveSelection() {
    const ed = $('qwEditor');
    if (!ed) return;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const r = sel.getRangeAt(0);
    if (ed.contains(r.commonAncestorContainer)) state.savedRange = r.cloneRange();
  }

  function restoreSelection() {
    const ed = $('qwEditor');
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

  function execCmd(cmd, val) {
    captureHtmlUndoIfChanged();
    restoreSelection();
    try {
      document.execCommand('styleWithCSS', false, true);
    } catch (_) {}
    document.execCommand(cmd, false, val ?? null);
    markSelectionSlotManual();
    captureHtmlUndoIfChanged();
    syncHiddenField();
    updateToolbarActiveState();
  }

  function insertHtmlAtCursor(html) {
    const ed = $('qwEditor');
    if (!ed) return;
    captureHtmlUndoIfChanged();
    if (!restoreSelection()) {
      ed.focus();
      const range = document.createRange();
      range.selectNodeContents(ed);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    document.execCommand('insertHTML', false, html);
    captureHtmlUndoIfChanged();
    syncHiddenField();
  }

  function markSelectionSlotManual() {
    const ed = $('qwEditor');
    if (!ed) return;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    let node = sel.anchorNode;
    if (node && node.nodeType === Node.TEXT_NODE) node = node.parentElement;
    const slotEl = node && node.closest ? node.closest('[data-q-slot]') : null;
    if (slotEl && ed.contains(slotEl)) {
      const slotName = slotEl.getAttribute('data-q-slot');
      if (slotName) {
        state.manualSlots.add(slotName);
        slotEl.classList.add('is-slot-manual');
        updateSyncStatusUi();
      }
    }
  }

  function updateSyncStatusUi() {
    const pill = $('qwSyncPill');
    const txt = $('qwSyncStatusText');
    if (!pill || !txt) return;
    const n = state.manualSlots.size;
    if (n === 0) {
      pill.classList.remove('is-custom');
      txt.textContent = 'Live Field Sync Active · Auto-updates from Steps 01–04';
    } else {
      pill.classList.add('is-custom');
      txt.textContent = 'Custom Edited (' + n + ' section' + (n > 1 ? 's' : '') + ' protected) · Click ↻ Sync to refresh';
    }
    const ed = $('qwEditor');
    const wordEl = $('qwWordCount');
    if (ed && wordEl) {
      const words = (ed.textContent || '').trim().split(/\s+/).filter(Boolean).length;
      wordEl.textContent = words + ' words';
    }
  }

  function updateToolbarActiveState() {
    document.querySelectorAll('#quotationWordEditorMount [data-qw-cmd]').forEach((btn) => {
      const cmd = btn.dataset.qwCmd;
      if (['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList', 'justifyLeft', 'justifyCenter', 'justifyRight', 'justifyFull'].includes(cmd)) {
        try {
          btn.classList.toggle('is-active', document.queryCommandState(cmd));
        } catch (_) {}
      }
    });
  }

  /* --------------------------------------------------------------------------
     Live Sync Engine (Steps 01–04 -> Word Document Slots)
     -------------------------------------------------------------------------- */
  function syncHeaderAndFooter() {
    const paper = $('qwPaper');
    const head = $('qwLiveHead');
    const foot = $('qwLiveFooter');
    const showLH = state.opts.showLetterheadInEditor !== false;
    if (paper) paper.classList.toggle('no-letterhead', !showLH);
    if (head) head.innerHTML = buildHeaderMarkup(state.logoDataUrl);
    if (foot) {
      foot.innerHTML =
        '<img src="' + getWaveFooterDataUrl() + '" alt="">' +
        '<div class="qw-live-footer-site">www.pilarkomposit.com</div>';
    }
  }

  function syncFromForm(slotFilter) {
    if (!state.initialized) return;
    const ed = $('qwEditor');
    if (!ed) return;
    const data = readFormData();
    const lang = state.opts.lang || 'en';
    const builders = {
      title: () => buildSlotTitleHtml(data, lang),
      meta: () => buildSlotMetaHtml(data, lang),
      items: () => buildSlotItemsHtml(data, lang),
      'terms-summary': () => buildSlotTermsSummaryHtml(data, lang),
      notes: () => buildSlotNotesHtml(data, lang),
      'terms-conditions': () => buildSlotTermsConditionsHtml(data, lang),
      signatory: () => buildSlotSignatoryHtml(data, lang),
    };
    const targets = slotFilter ? (Array.isArray(slotFilter) ? slotFilter : [slotFilter]) : Object.keys(builders);
    state.isProgrammaticSync = true;
    targets.forEach((slotName) => {
      if (state.manualSlots.has(slotName)) return;
      const slotEl = ed.querySelector('[data-q-slot="' + slotName + '"]');
      if (slotEl && builders[slotName]) {
        slotEl.innerHTML = builders[slotName]();
      }
    });
    state.lastHtmlSnapshot = ed.innerHTML;
    state.isProgrammaticSync = false;
    syncHiddenField();
    updateSyncStatusUi();
  }

  function forceSyncAllSlots() {
    const ed = $('qwEditor');
    if (!ed) return;
    if (state.manualSlots.size > 0 && !confirm('Sinkronkan ulang semua data dari Form Steps 01–04 ke dokumen Word? Paragraf atau tabel tambahan di luar slot tetap dipertahankan.')) {
      return;
    }
    captureHtmlUndoIfChanged();
    state.manualSlots.clear();
    ed.querySelectorAll('[data-q-slot]').forEach((el) => el.classList.remove('is-slot-manual'));
    // If user deleted core slots accidentally, rebuild full template cleanly
    if (!ed.querySelector('[data-q-slot="items"]')) {
      state.isProgrammaticSync = true;
      ed.innerHTML = buildFullQuotationHtml(readFormData(), state.opts.lang || 'en');
      state.isProgrammaticSync = false;
    } else {
      syncFromForm();
    }
    captureHtmlUndoIfChanged();
    updateSyncStatusUi();
  }

  function syncFormLanguageDefaults(nextLang) {
    const lang = nextLang === 'id' ? 'id' : 'en';
    const prev = lang === 'id' ? 'en' : 'id';
    const norm = (s) => String(s || '').replace(/\r\n/g, '\n').trim();
    const sel = $('quotationLanguage');
    if (sel && sel.value !== lang) sel.value = lang;

    const offerEl = $('quotationOfferPeriod');
    if (offerEl && (!norm(offerEl.value) || norm(offerEl.value) === norm(DEFAULT_COPY[prev].offer_period))) {
      offerEl.value = DEFAULT_COPY[lang].offer_period;
    }
    const warEl = $('quotationWarranty');
    if (warEl && (!norm(warEl.value) || norm(warEl.value) === norm(DEFAULT_COPY[prev].warranty))) {
      warEl.value = DEFAULT_COPY[lang].warranty;
    }
    const termsEl = $('quotationTerms');
    if (termsEl && (!norm(termsEl.value) || norm(termsEl.value) === norm(DEFAULT_COPY[prev].terms))) {
      termsEl.value = DEFAULT_COPY[lang].terms;
    }
  }

  function resetTemplate(newLang, opts) {
    const ed = $('qwEditor');
    if (!ed) return;
    captureHtmlUndoIfChanged();
    if (newLang) {
      const lang = newLang === 'id' ? 'id' : 'en';
      state.opts.lang = lang;
      if (!opts || opts.translateDefaults !== false) {
        syncFormLanguageDefaults(lang);
      }
    }
    state.manualSlots.clear();
    state.isProgrammaticSync = true;
    ed.innerHTML = buildFullQuotationHtml(readFormData(), state.opts.lang);
    state.isProgrammaticSync = false;
    captureHtmlUndoIfChanged();
    syncHiddenField();
    updateLangButtons();
    updateSyncStatusUi();
  }

  function updateLangButtons() {
    const lang = state.opts.lang || 'en';
    document.querySelectorAll('#quotationWordEditorMount [data-qw-lang]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.qwLang === lang);
    });
    const sel = $('quotationLanguage');
    if (sel && sel.value !== lang) sel.value = lang;
  }

  function syncHiddenField() {
    const ed = $('qwEditor');
    const ta = $('quotationCustomDocHtml');
    if (!ed || !ta) return;
    ta.value = serializeStoredDocument(ed.innerHTML, state.opts);
  }

  /* --------------------------------------------------------------------------
     Interactive Horizontal (0–21 cm) & Vertical (0–29.7 cm) Rulers
     -------------------------------------------------------------------------- */
  function buildRulerTicks() {
    const hTicks = $('qwRulerTicksH');
    const vTicks = $('qwRulerTicksV');
    if (hTicks && !hTicks.childElementCount) {
      let html = '';
      for (let mm = 0; mm <= A4_MM_W; mm += 2) {
        const x = Math.round(mm * PX_PER_MM_X);
        const isCm = mm % 10 === 0;
        const isHalf = mm % 10 === 5;
        const h = isCm ? 13 : isHalf ? 8 : 4;
        html +=
          '<div class="qw-tick-h" style="left:' + x + 'px;height:' + h + 'px">' +
          (isCm && mm > 0 && mm < A4_MM_W ? '<span>' + mm / 10 + '</span>' : '') +
          '</div>';
      }
      hTicks.innerHTML = html;
    }
    if (vTicks && !vTicks.childElementCount) {
      let html = '';
      for (let mm = 0; mm <= A4_MM_H; mm += 2) {
        const y = Math.round(mm * PX_PER_MM_Y);
        const isCm = mm % 10 === 0;
        const isHalf = mm % 10 === 5;
        const w = isCm ? 13 : isHalf ? 8 : 4;
        html +=
          '<div class="qw-tick-v" style="top:' + y + 'px;width:' + w + 'px">' +
          (isCm && mm > 0 && mm < A4_MM_H ? '<span>' + mm / 10 + '</span>' : '') +
          '</div>';
      }
      vTicks.innerHTML = html;
    }
  }

  function applyMarginsToUi() {
    const m = clampMargins(state.opts);
    const frame = $('qwRulerFrame');
    const paper = $('qwPaper');
    if (frame) frame.classList.toggle('hide-rulers', state.opts.showRuler === false);
    if (paper) {
      paper.style.setProperty('--qw-ml', m.leftPx + 'px');
      paper.style.setProperty('--qw-mr', m.rightPx + 'px');
      paper.style.setProperty('--qw-mt', m.topPx + 'px');
      paper.style.setProperty('--qw-mb', m.bottomPx + 'px');
    }
    const hLeft = $('qwHandleLeft');
    const hRight = $('qwHandleRight');
    const hTop = $('qwHandleTop');
    const hBottom = $('qwHandleBottom');
    const sLeft = $('qwShadeLeft');
    const sRight = $('qwShadeRight');
    const sTop = $('qwShadeTop');
    const sBottom = $('qwShadeBottom');
    if (hLeft) hLeft.style.left = m.leftPx + 'px';
    if (hRight) hRight.style.left = A4_W - m.rightPx + 'px';
    if (hTop) hTop.style.top = m.topPx + 'px';
    if (hBottom) hBottom.style.top = A4_H - m.bottomPx + 'px';
    if (sLeft) sLeft.style.width = m.leftPx + 'px';
    if (sRight) sRight.style.width = m.rightPx + 'px';
    if (sTop) sTop.style.height = m.topPx + 'px';
    if (sBottom) sBottom.style.height = m.bottomPx + 'px';
    const marginReadout = $('qwMarginReadout');
    if (marginReadout) {
      marginReadout.textContent =
        'Margins: L ' + (m.left / 10).toFixed(1) + ' · R ' + (m.right / 10).toFixed(1) +
        ' · T ' + (m.top / 10).toFixed(1) + ' · B ' + (m.bottom / 10).toFixed(1) + ' cm';
    }
  }

  function bindRulerDrag() {
    const frame = $('qwRulerFrame');
    const guideH = $('qwGuideH');
    const guideV = $('qwGuideV');
    const tip = $('qwRulerTooltip');
    if (!frame) return;

    function attach(handleId, axis, side) {
      const handle = $(handleId);
      if (!handle) return;
      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        handle.classList.add('is-dragging');
        const before = getMarginSnapshot();
        const paper = $('qwPaper');
        const rect = paper.getBoundingClientRect();

        const onMove = (ev) => {
          if (axis === 'x') {
            const relX = ev.clientX - rect.left;
            if (side === 'left') {
              state.opts.marginLeft = Math.round(relX / PX_PER_MM_X);
            } else {
              state.opts.marginRight = Math.round((A4_W - relX) / PX_PER_MM_X);
            }
            const m = clampMargins(state.opts);
            state.opts.marginLeft = m.left;
            state.opts.marginRight = m.right;
            const gx = 26 + (side === 'left' ? m.leftPx : A4_W - m.rightPx);
            if (guideH) {
              guideH.style.display = 'block';
              guideH.style.left = gx + 'px';
            }
            if (tip) {
              tip.style.display = 'block';
              tip.style.left = Math.min(A4_W - 60, Math.max(30, gx - 28)) + 'px';
              tip.style.top = '30px';
              tip.textContent = (side === 'left' ? 'Left: ' : 'Right: ') + ((side === 'left' ? m.left : m.right) / 10).toFixed(1) + ' cm';
            }
          } else {
            const relY = ev.clientY - rect.top;
            if (side === 'top') {
              state.opts.marginTop = Math.round(relY / PX_PER_MM_Y);
            } else {
              state.opts.marginBottom = Math.round((A4_H - relY) / PX_PER_MM_Y);
            }
            const m = clampMargins(state.opts);
            state.opts.marginTop = m.top;
            state.opts.marginBottom = m.bottom;
            const gy = 26 + (side === 'top' ? m.topPx : A4_H - m.bottomPx);
            if (guideV) {
              guideV.style.display = 'block';
              guideV.style.top = gy + 'px';
            }
            if (tip) {
              tip.style.display = 'block';
              tip.style.left = '34px';
              tip.style.top = Math.max(30, gy - 12) + 'px';
              tip.textContent = (side === 'top' ? 'Top: ' : 'Bottom: ') + ((side === 'top' ? m.top : m.bottom) / 10).toFixed(1) + ' cm';
            }
          }
          applyMarginsToUi();
        };

        const onUp = () => {
          handle.classList.remove('is-dragging');
          if (guideH) guideH.style.display = 'none';
          if (guideV) guideV.style.display = 'none';
          if (tip) tip.style.display = 'none';
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          const after = getMarginSnapshot();
          if (before.left !== after.left || before.right !== after.right || before.top !== after.top || before.bottom !== after.bottom) {
            pushUndoEntry({ type: 'margin', before, after });
            syncHiddenField();
          }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
    }

    attach('qwHandleLeft', 'x', 'left');
    attach('qwHandleRight', 'x', 'right');
    attach('qwHandleTop', 'y', 'top');
    attach('qwHandleBottom', 'y', 'bottom');
  }

  /* --------------------------------------------------------------------------
     Executive Snippets (Global CPQ Quick-Insert Blocks)
     -------------------------------------------------------------------------- */
  function getExecutiveSnippet(key) {
    const idn = (state.opts.lang || 'en') === 'id';
    if (key === 'payment-schedule') {
      return (
        '<div class="qw-section-heading">' + (idn ? 'Jadwal Pembayaran (Payment Schedule)' : 'Payment Schedule') + '</div>' +
        '<table><thead><tr><th>' + (idn ? 'Tahap' : 'Milestone') + '</th><th>%</th><th>' + (idn ? 'Keterangan' : 'Trigger Condition') + '</th></tr></thead>' +
        '<tbody>' +
        '<tr><td><b>Down Payment (DP)</b></td><td>30%</td><td>' + (idn ? 'Saat penerbitan Purchase Order (PO)' : 'Upon official Purchase Order (PO) issuance') + '</td></tr>' +
        '<tr><td><b>' + (idn ? 'Sebelum Pengiriman' : 'Pre-Delivery') + '</b></td><td>50%</td><td>' + (idn ? 'Setelah barang siap kirim &amp; inspeksi pabrik (FAT)' : 'Upon manufacturing completion &amp; Factory Acceptance Test') + '</td></tr>' +
        '<tr><td><b>' + (idn ? 'Pelunasan' : 'Final Settlement') + '</b></td><td>20%</td><td>' + (idn ? '14 hari kalender setelah serah terima (BAST)' : '14 calendar days after site delivery / BAST') + '</td></tr>' +
        '</tbody></table><p></p>'
      );
    }
    if (key === 'bank-details') {
      return (
        '<div class="qw-callout-box">' +
        '<b>' + (idn ? 'Rekening Resmi Pembayaran (PT. Panca Integra Laguna Reksa):' : 'Official Bank Remittance Account (PT. Panca Integra Laguna Reksa):') + '</b><br>' +
        'Bank: <b>Bank Mandiri / BCA (IDR Account)</b><br>' +
        (idn ? 'Atas Nama: ' : 'Account Name: ') + '<b>PT. Panca Integra Laguna Reksa</b><br>' +
        (idn ? 'No. Rekening: ' : 'Account No.: ') + '<b>[Masukkan Nomor Rekening Resmi]</b>' +
        '</div><p></p>'
      );
    }
    if (key === 'tkdn-compliance') {
      return (
        '<div class="qw-callout-box">' +
        '<b>' + (idn ? 'Jaminan Mutu, Sertifikasi TKDN &amp; ISO 9001:' : 'Quality Assurance, TKDN &amp; ISO 9001 Certification:') + '</b><br>' +
        (idn
          ? 'Seluruh produk FRP Composites PILARK diproduksi sesuai standar kualitas ISO 9001, tahan korosi kimia &amp; air laut, dilengkapi sertifikat uji material (Mill Test Certificate), serta memenuhi persyaratan TKDN industri nasional.'
          : 'All PILARK FRP Composite products are manufactured under ISO 9001 quality standards, engineered for superior chemical &amp; marine corrosion resistance, supplied with Mill Test Certificates, and compliant with Indonesian TKDN domestic content standards.') +
        '</div><p></p>'
      );
    }
    if (key === 'page-break') {
      return '<div class="qw-page-break" contenteditable="false"></div><p></p>';
    }
    return '';
  }

  /* --------------------------------------------------------------------------
     Exact Multi-Page A4 Paginator & Preview Modal + PDF Export
     -------------------------------------------------------------------------- */
  function createA4Sheet(logoUrl, waveUrl, opts, pageIndex) {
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
    body.className = 'lw-sheet-body qw-doc-content';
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

  function flattenNodesForPagination(html) {
    const box = document.createElement('div');
    box.innerHTML = html || '';
    const out = [];
    const pushChildren = (container) => {
      for (const child of Array.from(container.childNodes)) {
        if (child.nodeType === Node.TEXT_NODE) {
          if (!child.textContent.trim()) continue;
          const p = document.createElement('p');
          p.textContent = child.textContent.trim();
          out.push(p);
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          // Unwrap slot wrappers so individual heading / table / signatory blocks paginate cleanly!
          if (child.hasAttribute('data-q-slot')) {
            pushChildren(child);
          } else {
            out.push(child.cloneNode(true));
          }
        }
      }
    };
    pushChildren(box);
    return out;
  }

  async function buildPaginatedA4Sheets(rawDocHtml) {
    const { opts, html } = parseStoredDocument(rawDocHtml);
    const logoUrl = await ensureLogoDataUrl();
    const waveUrl = getWaveFooterDataUrl();

    const stage = document.createElement('div');
    stage.style.cssText = 'position:fixed;left:-10000px;top:0;width:820px;visibility:hidden;pointer-events:none;z-index:-1;';
    document.body.appendChild(stage);

    const pages = [];
    const newPage = () => {
      const p = createA4Sheet(logoUrl, waveUrl, opts, pages.length);
      stage.appendChild(p.sheet);
      p.maxFlowH = Math.max(220, p.body.clientHeight - 4);
      pages.push(p);
      return p;
    };

    try {
      let cur = newPage();
      const nodes = flattenNodesForPagination(html);
      for (const node of nodes) {
        if (node.classList?.contains('qw-page-break')) {
          if (cur.flow.childElementCount > 0) cur = newPage();
          continue;
        }
        cur.flow.appendChild(node);
        if (cur.flow.scrollHeight <= cur.maxFlowH) continue;

        // If a large commercial items table overflows, split cleanly by tbody rows repeating thead!
        if (node.tagName === 'TABLE' && node.tBodies?.[0] && node.tBodies[0].rows.length > 1) {
          cur.flow.removeChild(node);
          const thead = node.tHead ? node.tHead.cloneNode(true) : null;
          const rows = Array.from(node.tBodies[0].rows);
          let partTable = node.cloneNode(false);
          if (thead) partTable.appendChild(thead.cloneNode(true));
          let partBody = document.createElement('tbody');
          partTable.appendChild(partBody);
          cur.flow.appendChild(partTable);

          for (const tr of rows) {
            partBody.appendChild(tr);
            if (cur.flow.scrollHeight > cur.maxFlowH && partBody.rows.length > 1) {
              partBody.removeChild(tr);
              cur = newPage();
              partTable = node.cloneNode(false);
              if (thead) partTable.appendChild(thead.cloneNode(true));
              partBody = document.createElement('tbody');
              partTable.appendChild(partBody);
              partBody.appendChild(tr);
              cur.flow.appendChild(partTable);
            }
          }
          continue;
        }

        // Move whole block to next page if current page already has content
        if (cur.flow.childElementCount > 1) {
          cur.flow.removeChild(node);
          cur = newPage();
          cur.flow.appendChild(node);
        }
      }

      const total = pages.length;
      const idn = opts.lang === 'id';
      pages.forEach((p, idx) => {
        const pg = p.footer.querySelector('.lw-sheet-footer-page');
        if (pg) {
          pg.textContent = opts.pageNumbers !== false ? (idn ? 'Halaman ' : 'Page ') + (idx + 1) + (idn ? ' dari ' : ' of ') + total : '';
        }
        stage.removeChild(p.sheet);
      });
      return pages.map((p) => p.sheet);
    } finally {
      stage.remove();
    }
  }

  function ensurePreviewModal() {
    let modal = $('quotationPreviewModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'quotationPreviewModal';
    modal.className = 'qw-preview-modal';
    modal.hidden = true;
    modal.innerHTML =
      '<div class="qw-preview-backdrop" data-qw-preview-close></div>' +
      '<div class="qw-preview-card" role="dialog" aria-modal="true" aria-labelledby="qwPreviewTitle">' +
      '<div class="qw-preview-head">' +
      '<div><h2 id="qwPreviewTitle">Quotation Preview A4</h2><p id="qwPreviewSubtitle">Exact multi-page A4 commercial proposal preview before saving or exporting PDF.</p></div>' +
      '<div class="qw-preview-actions">' +
      '<button id="qwPreviewDownloadPdf" class="primary-btn" type="button">⬇ Download PDF (A4)</button>' +
      '<button id="qwPreviewPrintBtn" class="accounting-small-btn" type="button">🖨 Print</button>' +
      '<button id="qwPreviewLegacyPdf" class="accounting-small-btn" type="button" hidden>Classic Server PDF</button>' +
      '<button class="crm-modal-close" type="button" data-qw-preview-close aria-label="Close">×</button>' +
      '</div></div>' +
      '<div id="qwPreviewViewport" class="qw-preview-viewport"></div>' +
      '</div>';
    document.body.appendChild(modal);

    modal.querySelectorAll('[data-qw-preview-close]').forEach((b) =>
      b.addEventListener('click', () => {
        modal.hidden = true;
      })
    );
    $('qwPreviewDownloadPdf')?.addEventListener('click', () => downloadPdf());
    $('qwPreviewPrintBtn')?.addEventListener('click', () => printPreview());
    $('qwPreviewLegacyPdf')?.addEventListener('click', () => {
      if (state.previewMeta.savedId && typeof window.PILARK_LEGACY_PRINT_QUOTATION === 'function') {
        window.PILARK_LEGACY_PRINT_QUOTATION(state.previewMeta.savedId);
      }
    });
    return modal;
  }

  async function openPreview(savedQuotation, savedLines) {
    const modal = ensurePreviewModal();
    const viewport = $('qwPreviewViewport');
    const titleEl = $('qwPreviewTitle');
    const subEl = $('qwPreviewSubtitle');
    const legacyBtn = $('qwPreviewLegacyPdf');
    if (!viewport) return;

    modal.hidden = false;
    viewport.innerHTML = '<div style="padding:40px;color:#4f6777;font-weight:700">Preparing exact A4 multi-page preview…</div>';

    let rawDoc = '';
    let qNo = 'DRAFT';
    let savedId = null;

    if (savedQuotation) {
      qNo = savedQuotation.quotation_no || 'QUOTATION';
      savedId = savedQuotation.id || null;
      if (savedQuotation.custom_document_html && savedQuotation.custom_document_html.trim()) {
        rawDoc = savedQuotation.custom_document_html;
      } else {
        const mapped = {
          quotation_no: savedQuotation.quotation_no || '—',
          quotation_date: savedQuotation.quotation_date || '',
          customer_name: savedQuotation.accounting_partners?.name || '—',
          project_name: savedQuotation.project_name || '',
          reference: savedQuotation.reference || '',
          delivery_time: savedQuotation.delivery_time || 'TBA',
          offer_period: savedQuotation.offer_period || '',
          delivery_term: savedQuotation.delivery_term || '',
          warranty: savedQuotation.warranty || '',
          notes: savedQuotation.notes || '',
          terms_conditions: savedQuotation.terms_conditions || '',
          salesperson_name: savedQuotation.salesperson_name || 'Sales Engineer',
          lines: savedLines || [],
          subtotal: Number(savedQuotation.subtotal || 0),
          tax_amount: Number(savedQuotation.tax_amount || 0),
          total_amount: Number(savedQuotation.total_amount || 0),
        };
        rawDoc = serializeStoredDocument(buildFullQuotationHtml(mapped, state.opts.lang || 'en'), state.opts);
      }
    } else {
      syncHiddenField();
      rawDoc = $('quotationCustomDocHtml')?.value || serializeStoredDocument(buildFullQuotationHtml(readFormData(), state.opts.lang || 'en'), state.opts);
      qNo = $('quotationNo')?.value || $('quotationRefBadge')?.textContent || 'DRAFT';
    }

    state.previewMeta = { quotationNo: qNo, savedId };
    if (legacyBtn) legacyBtn.hidden = !savedId;
    if (titleEl) titleEl.textContent = 'Quotation A4 Preview · ' + qNo;

    try {
      const sheets = await buildPaginatedA4Sheets(rawDoc);
      state.previewSheets = sheets;
      viewport.innerHTML = '';
      const availW = Math.max(260, (viewport.clientWidth || window.innerWidth) - 24);
      const scale = availW < A4_W ? Math.min(1, availW / A4_W) : 1;
      sheets.forEach((sheet, idx) => {
        const wrap = document.createElement('div');
        wrap.className = 'qw-preview-sheet-wrap';
        const tag = document.createElement('div');
        tag.className = 'qw-preview-page-tag';
        tag.textContent = 'A4 SHEET ' + (idx + 1) + ' OF ' + sheets.length;
        wrap.appendChild(tag);
        if (scale < 0.995) {
          const box = document.createElement('div');
          box.className = 'qw-preview-scale-box';
          box.style.width = Math.round(A4_W * scale) + 'px';
          box.style.height = Math.round(A4_H * scale) + 'px';
          const inner = document.createElement('div');
          inner.style.width = A4_W + 'px';
          inner.style.height = A4_H + 'px';
          inner.style.transform = 'scale(' + scale.toFixed(4) + ')';
          inner.style.transformOrigin = 'top left';
          inner.appendChild(sheet);
          box.appendChild(inner);
          wrap.appendChild(box);
        } else {
          wrap.appendChild(sheet);
        }
        viewport.appendChild(wrap);
      });
      if (subEl) {
        subEl.textContent =
          sheets.length +
          ' A4 page' +
          (sheets.length > 1 ? 's' : '') +
          ' · Exact WYSIWYG layout with PILARK letterhead, live margins & wave footer.';
      }
    } catch (err) {
      viewport.innerHTML = '<div style="padding:32px;color:#b91c1c;font-weight:700">Preview failed: ' + esc(err?.message || 'Unknown error') + '</div>';
    }
  }

  async function downloadPdf() {
    if (state.previewBusy) return;
    if (!state.previewSheets.length) {
      await openPreview();
      if (!state.previewSheets.length) return;
    }
    const btn = $('qwPreviewDownloadPdf');
    const origText = btn?.textContent || '⬇ Download PDF (A4)';
    state.previewBusy = true;
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Generating Hi-Res PDF…';
    }
    const offscreen = document.createElement('div');
    offscreen.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;z-index:-1;pointer-events:none;background:#fff;';
    document.body.appendChild(offscreen);
    try {
      await ensurePdfLibs();
      const { jsPDF } = window.jspdf;
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
      for (let i = 0; i < state.previewSheets.length; i++) {
        const clone = state.previewSheets[i].cloneNode(true);
        offscreen.innerHTML = '';
        offscreen.appendChild(clone);
        const canvas = await window.html2canvas(clone, {
          scale: 2,
          useCORS: true,
          allowTaint: false,
          backgroundColor: '#ffffff',
          width: A4_W,
          height: A4_H,
        });
        const imgData = canvas.toDataURL('image/jpeg', 0.95);
        if (i > 0) pdf.addPage('a4', 'portrait');
        pdf.addImage(imgData, 'JPEG', 0, 0, A4_MM_W, A4_MM_H, undefined, 'FAST');
      }
      const safeNo = String(state.previewMeta.quotationNo || 'DRAFT').replace(/[^A-Za-z0-9._-]+/g, '_');
      pdf.save('PILARK_Quotation_' + safeNo + '.pdf');
    } catch (err) {
      alert('PDF export failed: ' + (err?.message || 'Unknown error'));
    } finally {
      offscreen.remove();
      state.previewBusy = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  }

  function printPreview() {
    if (!state.previewSheets.length) return;
    const w = window.open('', '_blank', 'width=900,height=980');
    if (!w) return alert('Please allow pop-ups to print.');
    const cssLinks = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .map((l) => '<link rel="stylesheet" href="' + esc(l.href) + '">')
      .join('');
    const bodyHtml = state.previewSheets.map((s) => s.outerHTML).join('');
    w.document.write(
      '<!doctype html><html><head><meta charset="utf-8"><title>PILARK Quotation ' +
        esc(state.previewMeta.quotationNo) +
        '</title>' +
        cssLinks +
        '<style>@page{size:A4 portrait;margin:0}html,body{margin:0;padding:0;background:#fff}.lw-preview-sheet{margin:0 auto!important;box-shadow:none!important;border:0!important;page-break-after:always;break-after:page}.lw-preview-sheet:last-child{page-break-after:auto;break-after:auto}</style>' +
        '</head><body>' +
        bodyHtml +
        '<script>window.onload=()=>setTimeout(()=>{window.print();},300);</script></body></html>'
    );
    w.document.close();
  }

  /* --------------------------------------------------------------------------
     Build Full Editor Shell Markup & Bind Events
     -------------------------------------------------------------------------- */
  function buildEditorMarkup() {
    return (
      '<div class="qw-shell">' +
      '<div class="qw-syncbar">' +
      '<div class="qw-syncbar-left">' +
      '<span id="qwSyncPill" class="qw-sync-pill"><i></i><span id="qwSyncStatusText">Live Field Sync Active · Auto-updates from Steps 01–04</span></span>' +
      '<div class="qw-lang-switch" role="group" aria-label="Proposal Template Language">' +
      '<button type="button" class="qw-lang-btn active" data-qw-lang="en">EN</button>' +
      '<button type="button" class="qw-lang-btn" data-qw-lang="id">ID</button>' +
      '</div>' +
      '</div>' +
      '<div class="qw-syncbar-right">' +
      '<select id="qwSnippetSelect" class="qw-snippet-select" aria-label="Insert executive block">' +
      '<option value="">+ Insert Block ▾</option>' +
      '<option value="payment-schedule">Payment Schedule Table</option>' +
      '<option value="bank-details">PILARK Bank Remittance Box</option>' +
      '<option value="tkdn-compliance">TKDN &amp; ISO 9001 Assurance</option>' +
      '<option value="page-break">Page Break (Next A4 Sheet)</option>' +
      '</select>' +
      '<button type="button" id="qwForceSyncBtn" class="qw-cmd-btn" title="Refresh synced fields from Steps 01–04">↻ Sync Fields</button>' +
      '<button type="button" id="qwResetTplBtn" class="qw-cmd-btn" title="Regenerate official PILARK template">↺ Reset Template</button>' +
      '<button type="button" id="qwRibbonPreviewBtn" class="qw-cmd-btn qw-cmd-btn--cyan">👁 Preview A4</button>' +
      '<button type="button" id="qwRibbonPdfBtn" class="qw-cmd-btn qw-cmd-btn--gold">⬇ PDF</button>' +
      '</div>' +
      '</div>' +

      '<div class="qw-ribbon" role="toolbar" aria-label="Quotation Word Formatting Ribbon">' +
      '<div class="qw-group">' +
      '<button type="button" id="qwUndoBtn" class="qw-btn" title="Undo (Ctrl+Z)">↶</button>' +
      '<button type="button" id="qwRedoBtn" class="qw-btn" title="Redo (Ctrl+Y)">↷</button>' +
      '</div>' +
      '<div class="qw-group">' +
      '<select id="qwFontFamily" class="qw-select" title="Font family">' +
      '<option value="Arial, Helvetica, sans-serif">Arial</option>' +
      '<option value="Calibri, Arial, sans-serif">Calibri</option>' +
      '<option value="Inter, Arial, sans-serif">Inter</option>' +
      '<option value="Georgia, serif">Georgia</option>' +
      '<option value="\'Times New Roman\', Times, serif">Times New Roman</option>' +
      '</select>' +
      '<select id="qwFontSize" class="qw-select" title="Base font size">' +
      '<option value="8.5pt">8.5 pt</option>' +
      '<option value="9pt">9 pt</option>' +
      '<option value="9.8pt" selected>9.8 pt</option>' +
      '<option value="10.5pt">10.5 pt</option>' +
      '<option value="11.5pt">11.5 pt</option>' +
      '<option value="12.5pt">12.5 pt</option>' +
      '</select>' +
      '<select id="qwLineHeight" class="qw-select" title="Line spacing">' +
      '<option value="1.25">1.25×</option>' +
      '<option value="1.46" selected>1.46×</option>' +
      '<option value="1.65">1.65×</option>' +
      '<option value="1.85">1.85×</option>' +
      '</select>' +
      '</div>' +
      '<div class="qw-group">' +
      '<button type="button" class="qw-btn" data-qw-cmd="bold" title="Bold (Ctrl+B)"><b>B</b></button>' +
      '<button type="button" class="qw-btn" data-qw-cmd="italic" title="Italic (Ctrl+I)"><i>I</i></button>' +
      '<button type="button" class="qw-btn" data-qw-cmd="underline" title="Underline (Ctrl+U)"><u>U</u></button>' +
      '<button type="button" class="qw-btn" data-qw-cmd="strikeThrough" title="Strikethrough"><s>S</s></button>' +
      '<label class="qw-color-wrap" title="Text color"><span style="border-bottom:2.5px solid #08a6e8">A</span><input type="color" id="qwTextColor" value="#07121a"></label>' +
      '<label class="qw-color-wrap" title="Highlight color"><span style="background:#fef08a;padding:0 3px;border-radius:3px">ab</span><input type="color" id="qwHighlightColor" value="#fef08a"></label>' +
      '</div>' +
      '<div class="qw-group">' +
      '<button type="button" class="qw-btn" data-qw-cmd="justifyLeft" title="Align Left">≡</button>' +
      '<button type="button" class="qw-btn" data-qw-cmd="justifyCenter" title="Center">≣</button>' +
      '<button type="button" class="qw-btn" data-qw-cmd="justifyRight" title="Align Right">⫸</button>' +
      '<button type="button" class="qw-btn" data-qw-cmd="justifyFull" title="Justify">▤</button>' +
      '</div>' +
      '<div class="qw-group">' +
      '<button type="button" class="qw-btn" data-qw-cmd="insertUnorderedList" title="Bullet list">• List</button>' +
      '<button type="button" class="qw-btn" data-qw-cmd="insertOrderedList" title="Numbered list">1. List</button>' +
      '<button type="button" id="qwInsertTableBtn" class="qw-btn" title="Insert custom 3×3 table">⊞ Table</button>' +
      '<button type="button" class="qw-btn" data-qw-cmd="removeFormat" title="Clear formatting">Tx</button>' +
      '</div>' +
      '<div class="qw-group">' +
      '<label class="qw-toggle"><input type="checkbox" id="qwOptRuler" checked>Rulers</label>' +
      '<label class="qw-toggle"><input type="checkbox" id="qwOptLetterhead" checked>Letterhead</label>' +
      '<label class="qw-toggle"><input type="checkbox" id="qwOptRepeatHeader" checked>Repeat Header</label>' +
      '</div>' +
      '</div>' +

      '<div class="qw-stage">' +
      '<div id="qwRulerFrame" class="qw-ruler-frame">' +
      '<div id="qwRulerCorner" class="qw-ruler-corner" title="Margin Presets (cm)">cm' +
      '<div id="qwMarginPopover" class="qw-margin-popover" hidden>' +
      '<b>Page Margin Presets (A4)</b>' +
      '<button type="button" class="qw-margin-preset-btn" data-qw-margin="16,16,11,18">Executive Standard (1.6 cm)</button>' +
      '<button type="button" class="qw-margin-preset-btn" data-qw-margin="11,11,9,15">Compact / Many Items (1.1 cm)</button>' +
      '<button type="button" class="qw-margin-preset-btn" data-qw-margin="22,22,14,22">Wide Prestige (2.2 cm)</button>' +
      '</div></div>' +
      '<div id="qwRulerH" class="qw-ruler-h">' +
      '<div id="qwShadeLeft" class="qw-ruler-shade-h" style="left:0"></div>' +
      '<div id="qwShadeRight" class="qw-ruler-shade-h" style="right:0"></div>' +
      '<div id="qwRulerTicksH" class="qw-ruler-ticks-h"></div>' +
      '<div id="qwHandleLeft" class="qw-handle qw-handle--left" title="Drag left margin"></div>' +
      '<div id="qwHandleRight" class="qw-handle qw-handle--right" title="Drag right margin"></div>' +
      '</div>' +
      '<div id="qwRulerV" class="qw-ruler-v">' +
      '<div id="qwShadeTop" class="qw-ruler-shade-v" style="top:0"></div>' +
      '<div id="qwShadeBottom" class="qw-ruler-shade-v" style="bottom:0"></div>' +
      '<div id="qwRulerTicksV" class="qw-ruler-ticks-v"></div>' +
      '<div id="qwHandleTop" class="qw-handle qw-handle--top" title="Drag top margin"></div>' +
      '<div id="qwHandleBottom" class="qw-handle qw-handle--bottom" title="Drag bottom margin"></div>' +
      '</div>' +
      '<div id="qwPaper" class="qw-paper">' +
      '<div id="qwLiveHead" class="qw-live-head"></div>' +
      '<div id="qwEditor" class="qw-editor qw-doc-content" contenteditable="true" spellcheck="true" aria-label="Quotation A4 Document Editor"></div>' +
      '<div id="qwLiveFooter" class="qw-live-footer"></div>' +
      '</div>' +
      '<div id="qwGuideH" class="qw-guide-h"></div>' +
      '<div id="qwGuideV" class="qw-guide-v"></div>' +
      '<div id="qwRulerTooltip" class="qw-ruler-tooltip"></div>' +
      '</div>' +
      '</div>' +

      '<div class="qw-statusbar">' +
      '<span><b>Word Studio Tip:</b> Edit teks, ubah warna/font, tambah tabel atau geser ruler A4 langsung di kertas di atas. Input di Langkah 01–04 tersinkronisasi otomatis.</span>' +
      '<span><span id="qwMarginReadout">Margins: L 1.6 · R 1.6 · T 1.1 · B 1.8 cm</span> &nbsp;|&nbsp; <b id="qwWordCount">0 words</b></span>' +
      '</div>' +
      '</div>'
    );
  }

  function bindEvents() {
    const ed = $('qwEditor');
    if (!ed) return;

    // Formatting commands
    document.querySelectorAll('#quotationWordEditorMount [data-qw-cmd]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => execCmd(btn.dataset.qwCmd));
    });

    $('qwUndoBtn')?.addEventListener('click', performUndo);
    $('qwRedoBtn')?.addEventListener('click', performRedo);
    $('qwForceSyncBtn')?.addEventListener('click', forceSyncAllSlots);
    $('qwResetTplBtn')?.addEventListener('click', () => {
      if (confirm('Reset seluruh format dokumen ke template resmi PILARK menggunakan data Steps 01–04 saat ini?')) {
        resetTemplate(state.opts.lang);
      }
    });
    $('qwRibbonPreviewBtn')?.addEventListener('click', () => openPreview());
    $('qwRibbonPdfBtn')?.addEventListener('click', async () => {
      await openPreview();
      await downloadPdf();
    });

    document.querySelectorAll('#quotationWordEditorMount [data-qw-lang]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextLang = btn.dataset.qwLang === 'id' ? 'id' : 'en';
        if (nextLang === state.opts.lang) return;
        resetTemplate(nextLang);
      });
    });

    $('qwSnippetSelect')?.addEventListener('change', (e) => {
      const val = e.target.value;
      e.target.value = '';
      if (!val) return;
      const html = getExecutiveSnippet(val);
      if (html) insertHtmlAtCursor(html);
    });

    $('qwInsertTableBtn')?.addEventListener('click', () => {
      insertHtmlAtCursor(
        '<table><thead><tr><th>Column 1</th><th>Column 2</th><th>Column 3</th></tr></thead>' +
          '<tbody><tr><td>Detail 1</td><td>Spec</td><td>Value</td></tr><tr><td>Detail 2</td><td>Spec</td><td>Value</td></tr></tbody></table><p></p>'
      );
    });

    $('qwFontFamily')?.addEventListener('change', (e) => {
      state.opts.font = e.target.value;
      ed.style.fontFamily = state.opts.font;
      syncHiddenField();
    });
    $('qwFontSize')?.addEventListener('change', (e) => {
      state.opts.size = e.target.value;
      ed.style.fontSize = state.opts.size;
      syncHiddenField();
    });
    $('qwLineHeight')?.addEventListener('change', (e) => {
      state.opts.lineHeight = e.target.value;
      ed.style.lineHeight = state.opts.lineHeight;
      syncHiddenField();
    });

    $('qwTextColor')?.addEventListener('input', (e) => execCmd('foreColor', e.target.value));
    $('qwHighlightColor')?.addEventListener('input', (e) => execCmd('hiliteColor', e.target.value));

    $('qwOptRuler')?.addEventListener('change', (e) => {
      state.opts.showRuler = e.target.checked;
      applyMarginsToUi();
      syncHiddenField();
    });
    $('qwOptLetterhead')?.addEventListener('change', (e) => {
      state.opts.showLetterheadInEditor = e.target.checked;
      syncHeaderAndFooter();
      syncHiddenField();
    });
    $('qwOptRepeatHeader')?.addEventListener('change', (e) => {
      state.opts.repeatHeader = e.target.checked;
      syncHiddenField();
    });

    // Margin presets corner popover
    const corner = $('qwRulerCorner');
    const pop = $('qwMarginPopover');
    corner?.addEventListener('click', (e) => {
      if (e.target.closest('.qw-margin-popover')) return;
      if (pop) pop.hidden = !pop.hidden;
    });
    document.querySelectorAll('#quotationWordEditorMount [data-qw-margin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [l, r, t, b] = btn.dataset.qwMargin.split(',').map(Number);
        const before = getMarginSnapshot();
        state.opts.marginLeft = l;
        state.opts.marginRight = r;
        state.opts.marginTop = t;
        state.opts.marginBottom = b;
        applyMarginsToUi();
        pushUndoEntry({ type: 'margin', before, after: getMarginSnapshot() });
        syncHiddenField();
        if (pop) pop.hidden = true;
      });
    });
    document.addEventListener('click', (e) => {
      if (pop && !pop.hidden && !e.target.closest('#qwRulerCorner')) pop.hidden = true;
    });

    // Editor typing / selection / keyboard shortcuts
    ed.addEventListener('keyup', () => {
      saveSelection();
      updateToolbarActiveState();
    });
    ed.addEventListener('mouseup', () => {
      saveSelection();
      updateToolbarActiveState();
    });
    ed.addEventListener('input', () => {
      if (state.isProgrammaticSync) return;
      markSelectionSlotManual();
      scheduleHtmlSnapshot();
      syncHiddenField();
      updateSyncStatusUi();
    });
    ed.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) performRedo();
        else performUndo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        performRedo();
      }
    });

    // Global Ctrl+Z when focus is outside inputs while Quotation tab is visible & top stack is margin
    document.addEventListener('keydown', (e) => {
      const panel = document.querySelector('[data-sales-panel="quotations"]');
      if (!panel || panel.hidden) return;
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active === ed)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && state.undoStack.length) {
        e.preventDefault();
        if (e.shiftKey) performRedo();
        else performUndo();
      } else if (mod && e.key.toLowerCase() === 'y' && state.redoStack.length) {
        e.preventDefault();
        performRedo();
      }
    });

    // Live-Sync listeners on Steps 01–04 form inputs!
    const bindField = (id, slots) => {
      const node = $(id);
      if (!node || node.dataset.qwSyncBound === '1') return;
      node.dataset.qwSyncBound = '1';
      ['input', 'change'].forEach((ev) => node.addEventListener(ev, () => syncFromForm(slots)));
    };
    bindField('quotationPartner', ['meta', 'signatory']);
    bindField('quotationDate', ['meta']);
    bindField('quotationNo', ['title', 'meta']);
    bindField('quotationProject', ['meta']);
    bindField('quotationReference', ['meta']);
    bindField('quotationDeliveryTime', ['terms-summary']);
    bindField('quotationOfferPeriod', ['terms-summary']);
    bindField('quotationDeliveryTerm', ['terms-summary']);
    bindField('quotationWarranty', ['terms-summary']);
    bindField('quotationNotes', ['notes']);
    bindField('quotationTerms', ['terms-conditions']);
    bindField('quotationSalesperson', ['signatory']);

    const langSel = $('quotationLanguage');
    if (langSel && langSel.dataset.qwSyncBound !== '1') {
      langSel.dataset.qwSyncBound = '1';
      langSel.addEventListener('change', () => {
        const nextLang = langSel.value === 'id' ? 'id' : 'en';
        if (nextLang !== state.opts.lang) {
          resetTemplate(nextLang);
        }
      });
    }

    const linesBox = $('quotationLines');
    if (linesBox && linesBox.dataset.qwSyncBound !== '1') {
      linesBox.dataset.qwSyncBound = '1';
      ['input', 'change', 'click'].forEach((ev) =>
        linesBox.addEventListener(ev, () => setTimeout(() => syncFromForm(['items']), 10))
      );
    }
    $('addQuotationLine')?.addEventListener('click', () => setTimeout(() => syncFromForm(['items']), 20));

    // Preview buttons outside ribbon (Header & Save Bar)
    $('quotationPreviewTopBtn')?.addEventListener('click', () => openPreview());
    $('quotationPreviewBarBtn')?.addEventListener('click', () => openPreview());
  }

  function applyOptsToUi(opts) {
    state.opts = { ...DEFAULT_OPTS, ...(opts || {}) };
    if ($('qwOptRuler')) $('qwOptRuler').checked = state.opts.showRuler !== false;
    if ($('qwOptLetterhead')) $('qwOptLetterhead').checked = state.opts.showLetterheadInEditor !== false;
    if ($('qwOptRepeatHeader')) $('qwOptRepeatHeader').checked = state.opts.repeatHeader !== false;
    if ($('qwFontFamily')) $('qwFontFamily').value = state.opts.font || DEFAULT_OPTS.font;
    if ($('qwFontSize')) $('qwFontSize').value = state.opts.size || DEFAULT_OPTS.size;
    if ($('qwLineHeight')) $('qwLineHeight').value = state.opts.lineHeight || DEFAULT_OPTS.lineHeight;
    const ed = $('qwEditor');
    if (ed) {
      ed.style.fontFamily = state.opts.font || DEFAULT_OPTS.font;
      ed.style.fontSize = state.opts.size || DEFAULT_OPTS.size;
      ed.style.lineHeight = state.opts.lineHeight || DEFAULT_OPTS.lineHeight;
    }
    updateLangButtons();
    applyMarginsToUi();
    syncHeaderAndFooter();
  }

  /* --------------------------------------------------------------------------
     Public Lifecycle API
     -------------------------------------------------------------------------- */
  function init() {
    const mount = $('quotationWordEditorMount');
    if (!mount) return;
    if (state.initialized) {
      syncFromForm();
      syncHeaderAndFooter();
      return;
    }
    mount.innerHTML = buildEditorMarkup();
    state.initialized = true;
    buildRulerTicks();
    bindRulerDrag();
    bindEvents();
    applyOptsToUi(DEFAULT_OPTS);

    const ed = $('qwEditor');
    state.isProgrammaticSync = true;
    ed.innerHTML = buildFullQuotationHtml(readFormData(), state.opts.lang);
    state.lastHtmlSnapshot = ed.innerHTML;
    state.isProgrammaticSync = false;
    syncHiddenField();
    updateSyncStatusUi();

    ensureLogoDataUrl().then(() => syncHeaderAndFooter()).catch(() => {});
    setTimeout(() => syncFromForm(['title', 'meta', 'items']), 650);
  }

  function setValue(storedHtml) {
    init();
    const ed = $('qwEditor');
    if (!ed) return;
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    state.manualSlots.clear();

    if (storedHtml && String(storedHtml).trim()) {
      const parsed = parseStoredDocument(storedHtml);
      applyOptsToUi(parsed.opts);
      state.isProgrammaticSync = true;
      ed.innerHTML = parsed.html;
      state.lastHtmlSnapshot = ed.innerHTML;
      state.isProgrammaticSync = false;
      syncHiddenField();
    } else {
      applyOptsToUi(DEFAULT_OPTS);
      state.isProgrammaticSync = true;
      ed.innerHTML = buildFullQuotationHtml(readFormData(), state.opts.lang);
      state.lastHtmlSnapshot = ed.innerHTML;
      state.isProgrammaticSync = false;
      syncHiddenField();
    }
    updateSyncStatusUi();
  }

  function getValue() {
    syncHiddenField();
    return $('quotationCustomDocHtml')?.value || '';
  }

  function reset() {
    init();
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    state.manualSlots.clear();
    applyOptsToUi(DEFAULT_OPTS);
    const ed = $('qwEditor');
    if (ed) {
      state.isProgrammaticSync = true;
      ed.innerHTML = buildFullQuotationHtml(readFormData(), state.opts.lang);
      state.lastHtmlSnapshot = ed.innerHTML;
      state.isProgrammaticSync = false;
    }
    syncHiddenField();
    updateSyncStatusUi();
  }

  window.PILARK_QUOTATION_EDITOR = {
    init,
    setValue,
    getValue,
    reset,
    syncFromForm,
    forceSyncAllSlots,
    setLogoUrl,
    openPreview,
    downloadPdf,
    printPreview,
  };

  document.addEventListener('DOMContentLoaded', () => {
    if ($('quotationWordEditorMount')) init();
  });
})();
