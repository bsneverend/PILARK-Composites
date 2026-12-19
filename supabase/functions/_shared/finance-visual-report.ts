// ============================================================================
// PILARK Finance — Ultra-Premium Executive Accounting PDF & HD PNG Generator
// ============================================================================
// Generates Big-4 / Private Banking grade financial registers directly from
// live Odoo 20 ERP (hr.expense & account.move + real ir.attachment proofs):
//   • Page 1..N: Razor-sharp A4 Portrait (1654x2339) vector SVG -> PNG via
//     @resvg/resvg-wasm + PILARK's own Supabase Storage LiberationSans fonts
//   • Master PDF: Multi-page A4 PDF compiled via pdf-lib with optional real
//     Odoo receipt photo appendix (2x2 large readable cards/page) + merged
//     original PDF invoices!
// ============================================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { initWasm, Resvg } from "https://esm.sh/@resvg/resvg-wasm@2.6.2";
import { PDFDocument, StandardFonts, rgb } from "https://esm.sh/pdf-lib@1.17.1";
import { fetchMiscReimbursementsFromOdoo, normalizeOdooRecords, odooDownloadAttachmentBinary, odooJson2 } from "./odoo-client.ts";

let wasmInitialized = false;
let cachedFontBuffers: Uint8Array[] | null = null;

async function ensureResvgAndFonts(adminDb: SupabaseClient): Promise<Uint8Array[]> {
  if (!wasmInitialized) {
    try {
      const wasmRes = await fetch("https://esm.sh/@resvg/resvg-wasm@2.6.2/index_bg.wasm");
      if (!wasmRes.ok) throw new Error(`Failed to fetch resvg WASM (${wasmRes.status})`);
      const wasmBuf = await wasmRes.arrayBuffer();
      await initWasm(new Uint8Array(wasmBuf));
    } catch (err) {
      if (!/already\s+initialized/i.test(String(err))) throw err;
    }
    wasmInitialized = true;
  }

  if (!cachedFontBuffers) {
    const [regRes, boldRes] = await Promise.all([
      adminDb.storage.from("accounting-ai").download("fonts/LiberationSans-Regular.ttf"),
      adminDb.storage.from("accounting-ai").download("fonts/LiberationSans-Bold.ttf"),
    ]);
    const fonts: Uint8Array[] = [];
    if (regRes.data) fonts.push(new Uint8Array(await regRes.data.arrayBuffer()));
    if (boldRes.data) fonts.push(new Uint8Array(await boldRes.data.arrayBuffer()));
    if (!fonts.length) {
      throw new Error("PILARK Storage fonts/LiberationSans-*.ttf not found.");
    }
    cachedFontBuffers = fonts;
  }
  return cachedFontBuffers;
}

function escXml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function asciiSafe(s: unknown): string {
  return String(s ?? "")
    .replace(/[—–]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function trunc(s: unknown, max: number): string {
  const str = String(s ?? "").replace(/\s+/g, " ").trim();
  return str.length <= max ? str : str.slice(0, Math.max(1, max - 1)).trimEnd() + "…";
}

function formatIdr(amount: number): string {
  const n = Number(amount || 0);
  const abs = Math.abs(n);
  const hasDec = Math.abs(abs - Math.round(abs)) >= 0.01;
  const formatted = new Intl.NumberFormat("id-ID", {
    minimumFractionDigits: hasDec ? 2 : 0,
    maximumFractionDigits: hasDec ? 2 : 0,
  }).format(abs);
  return `${n < 0 ? "-" : ""}Rp ${formatted}`;
}

function formatDateId(iso: string | null | undefined): string {
  const s = String(iso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s || "—";
  const [y, m, d] = s.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agt", "Sep", "Okt", "Nov", "Des"];
  return `${String(d).padStart(2, "0")} ${months[(m - 1) % 12] || "Jan"} ${y}`;
}

function getJakartaMeta(): { dateLabel: string; refDate: string } {
  const now = new Date();
  const dateLabel =
    new Intl.DateTimeFormat("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(now) + " WIB";
  const refDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(now)
    .replace(/-/g, "");
  return { dateLabel, refDate };
}

function many2oneName(v: unknown): string {
  if (Array.isArray(v) && v.length >= 2) return String(v[1] || "").trim();
  if (typeof v === "string") return v.trim();
  return "";
}

function cleanCategoryLabel(raw: string): string {
  return raw
    .replace(/^\[[^\]]+\]\s*/, "")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim() || "Operasional Umum";
}

function statusBadgeMeta(state: string): { label: string; bg: string; fg: string; border: string } {
  const st = String(state || "").toLowerCase();
  if (st === "draft") return { label: "DRAFT", bg: "#FEF3C7", fg: "#92400E", border: "#F5D08A" };
  if (st === "reported" || st === "submitted") return { label: "DIAJUKAN", bg: "#E0F2FE", fg: "#075985", border: "#7DD3FC" };
  if (st === "approved") return { label: "DISETUJUI", bg: "#ECFDF5", fg: "#065F46", border: "#A7F3D0" };
  if (st === "in_payment") return { label: "IN PAYMENT", bg: "#DBEAFE", fg: "#1D4ED8", border: "#93C5FD" };
  if (st === "posted" || st === "done" || st === "paid") return { label: "LUNAS", bg: "#D1FAE5", fg: "#064E3B", border: "#6EE7B7" };
  if (st === "refused" || st === "cancel") return { label: "DITOLAK", bg: "#FEE2E2", fg: "#991B1B", border: "#FCA5A5" };
  return { label: st.toUpperCase() || "OPEN", bg: "#F1F5F9", fg: "#334155", border: "#CBD5E1" };
}

export interface FinanceLedgerItem {
  id: number;
  code: string;
  date: string;
  title: string;
  category: string;
  party: string;
  state: string;
  amount: number;
  attachments: Array<{ id: number; name: string; mimetype: string }>;
}

export interface FinanceReportResult {
  pdfBytes: Uint8Array;
  previewPngBytes: Uint8Array;
  pdfFilename: string;
  pngFilename: string;
  reportTitle: string;
  itemCount: number;
  totalAmountIdr: number;
  withReceiptCount: number;
  receiptPagesAdded: number;
  mergedPdfPagesAdded: number;
  ledgerPageCount: number;
  summaryText: string;
}

const PAGE_W = 1654;
const PAGE_H = 2339;
const A4_PT_W = 595.28;
const A4_PT_H = 841.89;

const CATEGORY_COLORS = ["#0B2540", "#08A6E8", "#C5A25D", "#10B981", "#64748B"];

function renderPilarkEmblemSvg(x: number, y: number, size: number): string {
  const scale = size / 512;
  return `<g transform="translate(${x},${y}) scale(${scale.toFixed(5)})">
    <rect x="12" y="12" width="488" height="488" rx="105" fill="#0B2239" stroke="#1E4B72" stroke-width="10"/>
    <path fill="#FFFFFF" d="M91 336V180l62-53h215l53 42v70l-56 41H169l48-46h125l19-16v-31l-19-15H173l-21 20v144H91z"/>
    <rect x="126" y="417" width="260" height="28" rx="14" fill="#08A6E8"/>
  </g>`;
}

function renderLedgerPageSvg(opts: {
  pageNum: number;
  totalLedgerPages: number;
  isFirstPage: boolean;
  isLastPage: boolean;
  title: string;
  kicker: string;
  subtitle: string;
  docRef: string;
  dateLabel: string;
  items: FinanceLedgerItem[];
  startIndex: number;
  allItemsCount: number;
  grandTotal: number;
  withReceiptCount: number;
  partySummary: string;
  periodSummary: string;
  categories: Array<{ name: string; total: number; count: number; pct: number }>;
  includeSignOffOnThisPage: boolean;
  showReceiptAppendixNote: boolean;
  countKpiLabel?: string;
  amountKpiLabel?: string;
  partyColHeader?: string;
  partyKpiLabel?: string;
  categoryChartTitle?: string;
  grandTotalLabel?: string;
}): string {
  const {
    pageNum,
    totalLedgerPages,
    isFirstPage,
    isLastPage,
    title,
    kicker,
    subtitle,
    docRef,
    dateLabel,
    items,
    startIndex,
    allItemsCount,
    grandTotal,
    withReceiptCount,
    partySummary,
    periodSummary,
    categories,
    includeSignOffOnThisPage,
    showReceiptAppendixNote,
    countKpiLabel = "TOTAL PENGAJUAN",
    amountKpiLabel = "TOTAL NOMINAL (IDR)",
    partyColHeader = "PENGAJU",
    partyKpiLabel = "PENGAJU & PERIODE",
    categoryChartTitle = "KOMPOSISI BIAYA BERDASARKAN KATEGORI AKUN",
    grandTotalLabel = "GRAND TOTAL PENGAJUAN",
  } = opts;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_W}" height="${PAGE_H}" viewBox="0 0 ${PAGE_W} ${PAGE_H}">`,
    `<defs>
      <linearGradient id="navyGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#071625"/>
        <stop offset="55%" stop-color="#0D253E"/>
        <stop offset="100%" stop-color="#113152"/>
      </linearGradient>
      <linearGradient id="goldRule" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#B08B42"/>
        <stop offset="50%" stop-color="#DEC07C"/>
        <stop offset="100%" stop-color="#08A6E8"/>
      </linearGradient>
      <filter id="cardShadow" x="-2%" y="-4%" width="104%" height="112%">
        <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#0B1F33" flood-opacity="0.06"/>
      </filter>
    </defs>`,
    `<rect width="${PAGE_W}" height="${PAGE_H}" fill="#FFFFFF"/>`,
  );

  // Subtle decorative top corner accent
  if (isFirstPage) {
    // Full Executive Masthead (0..210)
    parts.push(
      `<rect x="0" y="0" width="${PAGE_W}" height="206" fill="url(#navyGrad)"/>`,
      `<rect x="0" y="206" width="${PAGE_W}" height="5" fill="url(#goldRule)"/>`,
      renderPilarkEmblemSvg(70, 56, 94),
      `<text x="188" y="84" font-family="Liberation Sans" font-size="16" font-weight="700" letter-spacing="3.2" fill="#D4B36A">PT PANCA INTEGRA LAGUNA REKSA</text>`,
      `<text x="188" y="124" font-family="Liberation Sans" font-size="36" font-weight="700" fill="#FFFFFF">PILARK COMPOSITES</text>`,
      `<text x="188" y="152" font-family="Liberation Sans" font-size="16" font-weight="400" fill="#9BC0DC">Finance &amp; Accounting Control Division  ·  Executive Financial Statement</text>`,

      // Right-hand classification & metadata block
      `<rect x="1238" y="48" width="346" height="32" rx="16" fill="#133554" stroke="#C5A25D" stroke-width="1.4"/>`,
      `<text x="1411" y="69" text-anchor="middle" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="1.6" fill="#E6C983">CONFIDENTIAL · INTERNAL AUDIT</text>`,
      `<text x="1584" y="110" text-anchor="end" font-family="Liberation Sans" font-size="15" font-weight="700" fill="#FFFFFF">Ref: ${escXml(docRef)}</text>`,
      `<text x="1584" y="135" text-anchor="end" font-family="Liberation Sans" font-size="14" font-weight="400" fill="#B5D0E6">Dicetak: ${escXml(dateLabel)}</text>`,
      `<text x="1584" y="159" text-anchor="end" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#38BDF8">● LIVE SYNC ODOO 20 ERP</text>`,
    );

    // Title Block (238..346)
    parts.push(
      `<text x="70" y="256" font-family="Liberation Sans" font-size="14" font-weight="700" letter-spacing="2.4" fill="#A68238">${escXml(kicker)}</text>`,
      `<text x="70" y="302" font-family="Liberation Sans" font-size="34" font-weight="700" fill="#0A1E33">${escXml(trunc(title, 66))}</text>`,
      `<text x="70" y="332" font-family="Liberation Sans" font-size="15.5" font-weight="400" fill="#52667A">${escXml(trunc(subtitle, 150))}</text>`,
      `<line x1="70" y1="352" x2="${PAGE_W - 70}" y2="352" stroke="#E2E8F0" stroke-width="1.5"/>`,
    );

    // 4 Executive KPI Cards (372..500)
    const avgAmount = allItemsCount > 0 ? Math.round(grandTotal / allItemsCount) : 0;
    const proofPct = allItemsCount > 0 ? Math.round((withReceiptCount / allItemsCount) * 100) : 0;
    const kpiCards = [
      {
        label: countKpiLabel,
        value: `${allItemsCount} Item`,
        sub: kicker.includes("DRAFT") ? "Status: Draft Odoo 20" : "Seluruh Status Aktif Odoo 20",
        accent: "#0B2540",
      },
      {
        label: amountKpiLabel,
        value: formatIdr(grandTotal),
        sub: `Rata-rata ${formatIdr(avgAmount)} / item`,
        accent: "#08A6E8",
      },
      {
        label: "KELENGKAPAN BUKTI",
        value: `${withReceiptCount} / ${allItemsCount} Bukti`,
        sub: `${proofPct}% Terlampir di Odoo`,
        accent: proofPct >= 100 ? "#10B981" : "#D97706",
      },
      {
        label: partyKpiLabel,
        value: trunc(partySummary, 22),
        sub: trunc(periodSummary, 30),
        accent: "#C5A25D",
      },
    ];
    const cardW = 362;
    const cardGap = 22;
    kpiCards.forEach((c, idx) => {
      const cx = 70 + idx * (cardW + cardGap);
      const cy = 372;
      parts.push(
        `<g filter="url(#cardShadow)">`,
        `<rect x="${cx}" y="${cy}" width="${cardW}" height="126" rx="12" fill="#FFFFFF" stroke="#DCE5EF" stroke-width="1.4"/>`,
        `<rect x="${cx}" y="${cy}" width="${cardW}" height="6" rx="3" fill="${c.accent}"/>`,
        `</g>`,
        `<text x="${cx + 22}" y="${cy + 34}" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1.4" fill="#64748B">${escXml(c.label)}</text>`,
        `<text x="${cx + 22}" y="${cy + 78}" font-family="Liberation Sans" font-size="${c.value.length > 16 ? 24 : 28}" font-weight="700" fill="#0B1F33">${escXml(c.value)}</text>`,
        `<text x="${cx + 22}" y="${cy + 106}" font-family="Liberation Sans" font-size="13.5" font-weight="400" fill="#5A6E82">${escXml(c.sub)}</text>`,
      );
    });

    // Category Allocation Bar (518..614)
    parts.push(
      `<rect x="70" y="518" width="${PAGE_W - 140}" height="96" rx="12" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1.2"/>`,
      `<text x="94" y="544" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1.3" fill="#475569">${escXml(categoryChartTitle)}</text>`,
    );
    const barX = 94;
    const barY = 556;
    const barW = PAGE_W - 188;
    const barH = 14;
    parts.push(`<rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="7" fill="#E2E8F0"/>`);
    let accX = barX;
    categories.slice(0, 5).forEach((cat, i) => {
      const segW = Math.max(8, Math.round((cat.pct / 100) * barW));
      const clampedW = Math.min(segW, barX + barW - accX);
      if (clampedW > 0) {
        parts.push(
          `<rect x="${accX}" y="${barY}" width="${clampedW}" height="${barH}" rx="${i === 0 ? 7 : 0}" fill="${CATEGORY_COLORS[i % CATEGORY_COLORS.length]}"/>`,
        );
        accX += clampedW;
      }
    });
    // Legend items on 1 clean horizontal row
    const topCats = categories.slice(0, 4);
    const legStep = Math.floor(barW / Math.max(1, topCats.length));
    topCats.forEach((cat, i) => {
      const lx = barX + i * legStep;
      const ly = 596;
      const col = CATEGORY_COLORS[i % CATEGORY_COLORS.length];
      parts.push(
        `<circle cx="${lx + 6}" cy="${ly - 5}" r="5" fill="${col}"/>`,
        `<text x="${lx + 18}" y="${ly}" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#1E293B">${escXml(trunc(cat.name, 20))} <tspan font-weight="400" fill="#64748B">(${cat.pct}% · ${escXml(formatIdr(cat.total))})</tspan></text>`,
      );
    });
  } else {
    // Sleek Continuation Masthead matching Page 1 Brand System (0..140)
    parts.push(
      `<rect x="0" y="0" width="${PAGE_W}" height="136" fill="url(#navyGrad)"/>`,
      `<rect x="0" y="136" width="${PAGE_W}" height="4" fill="url(#goldRule)"/>`,
      renderPilarkEmblemSvg(70, 32, 72),
      `<text x="160" y="58" font-family="Liberation Sans" font-size="13.5" font-weight="700" letter-spacing="2.4" fill="#D4B36A">PILARK COMPOSITES  ·  LANJUTAN REGISTER KEUANGAN</text>`,
      `<text x="160" y="96" font-family="Liberation Sans" font-size="25" font-weight="700" fill="#FFFFFF">${escXml(trunc(title, 58))}</text>`,
      `<text x="1584" y="56" text-anchor="end" font-family="Liberation Sans" font-size="14" font-weight="700" fill="#FFFFFF">Ref: ${escXml(docRef)}</text>`,
      `<text x="1584" y="82" text-anchor="end" font-family="Liberation Sans" font-size="13.5" font-weight="400" fill="#B5D0E6">Halaman ${pageNum} dari ${totalLedgerPages} · ${escXml(dateLabel)}</text>`,
      `<text x="1584" y="106" text-anchor="end" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#38BDF8">● LIVE SYNC ODOO 20 ERP</text>`,
    );
  }

  // Ledger Table Geometry (100% identical across Page 1 & Continuation Pages)
  const tableX = 70;
  const tableW = PAGE_W - 140; // 1514
  const tableTop = isFirstPage ? 636 : 168;
  const headH = 50;
  const rowH = 74;

  // Column x coordinates (Generous 164px ID ODOO column prevents ANY overlap on BNK1/2026/00026 or MISC/2026/10/0007!)
  const cNo = tableX; // w: 56
  const cDate = tableX + 56; // w: 146
  const cId = tableX + 202; // w: 164
  const cDesc = tableX + 366; // w: 536
  const cParty = tableX + 902; // w: 200
  const cProof = tableX + 1102; // w: 152
  const cAmtRight = tableX + tableW - 22; // right aligned inside last 260px

  // Table Header
  parts.push(
    `<rect x="${tableX}" y="${tableTop}" width="${tableW}" height="${headH}" rx="10" fill="#0B2239"/>`,
    `<rect x="${tableX}" y="${tableTop + headH - 10}" width="${tableW}" height="10" fill="#0B2239"/>`,
    `<text x="${cNo + 28}" y="${tableTop + 31}" text-anchor="middle" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="1" fill="#E2E8F0">NO</text>`,
    `<text x="${cDate + 12}" y="${tableTop + 31}" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="1" fill="#E2E8F0">TANGGAL</text>`,
    `<text x="${cId + 82}" y="${tableTop + 31}" text-anchor="middle" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="1" fill="#E2E8F0">ID ODOO</text>`,
    `<text x="${cDesc + 12}" y="${tableTop + 31}" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="1" fill="#E2E8F0">URAIAN TRANSAKSI &amp; KATEGORI BIAYA</text>`,
    `<text x="${cParty + 12}" y="${tableTop + 31}" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="1" fill="#E2E8F0">${escXml(partyColHeader)}</text>`,
    `<text x="${cProof + 76}" y="${tableTop + 31}" text-anchor="middle" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="1" fill="#E2E8F0">LAMPIRAN</text>`,
    `<text x="${cAmtRight}" y="${tableTop + 31}" text-anchor="end" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="1" fill="#E6C983">NOMINAL (IDR)</text>`,
  );

  // Table Rows
  let curY = tableTop + headH;
  items.forEach((it, idx) => {
    const rowNum = startIndex + idx + 1;
    const bg = idx % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
    const hasProof = it.attachments.length > 0;
    const hasPdf = it.attachments.some((a) => a.mimetype.toLowerCase().includes("pdf") || a.name.toLowerCase().endsWith(".pdf"));
    const proofLabel = hasProof
      ? it.attachments.length > 1
        ? `${it.attachments.length} FILE`
        : hasPdf
        ? "PDF"
        : "STRUK"
      : "BELUM ADA";
    const proofBg = hasProof ? "#ECFDF5" : "#FEF2F2";
    const proofFg = hasProof ? "#065F46" : "#991B1B";
    const proofBr = hasProof ? "#A7F3D0" : "#FECACA";
    const stMeta = statusBadgeMeta(it.state);
    const proofIconSvg = hasProof
      ? `<path d="M${cProof + 36} ${curY + 37} l4 4 l8 -8" fill="none" stroke="${proofFg}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`
      : "";
    const codeText = trunc(it.code, 19);
    const codeFontSize = codeText.length > 14 ? 11.5 : codeText.length > 10 ? 12.5 : 13.5;

    parts.push(
      `<rect x="${tableX}" y="${curY}" width="${tableW}" height="${rowH}" fill="${bg}"/>`,
      `<line x1="${tableX}" y1="${curY + rowH}" x2="${tableX + tableW}" y2="${curY + rowH}" stroke="#E5ECF3" stroke-width="1"/>`,
      // No
      `<text x="${cNo + 28}" y="${curY + 42}" text-anchor="middle" font-family="Liberation Sans" font-size="15" font-weight="700" fill="#64748B">${rowNum}</text>`,
      // Date + Status Pill
      `<text x="${cDate + 12}" y="${curY + 34}" font-family="Liberation Sans" font-size="14.5" font-weight="700" fill="#0F1F30">${escXml(formatDateId(it.date))}</text>`,
      `<rect x="${cDate + 12}" y="${curY + 44}" width="76" height="20" rx="10" fill="${stMeta.bg}" stroke="${stMeta.border}" stroke-width="1"/>`,
      `<text x="${cDate + 50}" y="${curY + 58}" text-anchor="middle" font-family="Liberation Sans" font-size="10.5" font-weight="700" fill="${stMeta.fg}">${escXml(stMeta.label)}</text>`,
      // ID Odoo (148px pill cleanly fits EXP-66 AND BNK1/2026/00026 / MISC/2026/10/0007)
      `<rect x="${cId + 8}" y="${curY + 23}" width="148" height="28" rx="6" fill="#EEF4FA" stroke="#D3E0EC" stroke-width="1"/>`,
      `<text x="${cId + 82}" y="${curY + 41.5}" text-anchor="middle" font-family="Liberation Sans" font-size="${codeFontSize}" font-weight="700" fill="#0D2C4A">${escXml(codeText)}</text>`,
      // Description + Category
      `<text x="${cDesc + 12}" y="${curY + 33}" font-family="Liberation Sans" font-size="15.5" font-weight="700" fill="#0A1E33">${escXml(trunc(it.title, 48))}</text>`,
      `<text x="${cDesc + 12}" y="${curY + 56}" font-family="Liberation Sans" font-size="13" font-weight="400" fill="#5A6F84">Kategori: ${escXml(trunc(it.category, 50))}</text>`,
      // Party
      `<text x="${cParty + 12}" y="${curY + 42}" font-family="Liberation Sans" font-size="14.5" font-weight="400" fill="#1E3347">${escXml(trunc(it.party, 22))}</text>`,
      // Proof pill with crisp vector SVG checkmark
      `<rect x="${cProof + 20}" y="${curY + 23}" width="112" height="28" rx="14" fill="${proofBg}" stroke="${proofBr}" stroke-width="1.2"/>`,
      proofIconSvg,
      `<text x="${hasProof ? cProof + 84 : cProof + 76}" y="${curY + 41.5}" text-anchor="middle" font-family="Liberation Sans" font-size="12" font-weight="700" fill="${proofFg}">${escXml(proofLabel)}</text>`,
      // Amount
      `<text x="${cAmtRight}" y="${curY + 43}" text-anchor="end" font-family="Liberation Sans" font-size="16.5" font-weight="700" fill="#091D31">${escXml(formatIdr(it.amount))}</text>`,
    );
    curY += rowH;
  });

  // Outer table side border
  parts.push(
    `<rect x="${tableX}" y="${tableTop}" width="${tableW}" height="${curY - tableTop}" rx="10" fill="none" stroke="#CBD8E6" stroke-width="1.3"/>`,
  );

  // Page Subtotal or Grand Total Band
  const pageSum = items.reduce((acc, x) => acc + Number(x.amount || 0), 0);
  if (isLastPage) {
    const gtY = curY + 14;
    parts.push(
      `<rect x="${tableX}" y="${gtY}" width="${tableW}" height="74" rx="10" fill="url(#navyGrad)"/>`,
      `<rect x="${tableX}" y="${gtY}" width="8" height="74" rx="4" fill="#C5A25D"/>`,
      `<text x="${tableX + 28}" y="${gtY + 32}" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1.6" fill="#E6C983">${escXml(grandTotalLabel)} (${allItemsCount} ITEM TERCATAT DI ODOO 20)</text>`,
      `<text x="${tableX + 28}" y="${gtY + 56}" font-family="Liberation Sans" font-size="14" font-weight="400" fill="#A9C6DE">${withReceiptCount} dari ${allItemsCount} transaksi memiliki lampiran bukti digital${showReceiptAppendixNote ? "  ·  Lampiran bukti asli terlampir pada halaman berikutnya" : ""}</text>`,
      `<text x="${cAmtRight}" y="${gtY + 48}" text-anchor="end" font-family="Liberation Sans" font-size="28" font-weight="700" fill="#FFFFFF">${escXml(formatIdr(grandTotal))}</text>`,
    );
    curY = gtY + 74;

    // Formal Sign-Off Block (if fits comfortably above footer)
    if (includeSignOffOnThisPage) {
      const sigY = Math.max(curY + 28, PAGE_H - 320);
      const boxW = Math.floor((tableW - 40) / 3);
      const signers = [
        { role: "DISIAPKAN OLEH", name: "Clara", title: "Finance Controller · PILARK Composites" },
        { role: "DIPERIKSA & DIVERIFIKASI OLEH", name: "Finance Manager", title: "PT Panca Integra Laguna Reksa" },
        { role: "DISETUJUI OLEH", name: "Director", title: "PT Panca Integra Laguna Reksa" },
      ];
      signers.forEach((s, i) => {
        const sx = tableX + i * (boxW + 20);
        parts.push(
          `<rect x="${sx}" y="${sigY}" width="${boxW}" height="196" rx="10" fill="#FAFCFE" stroke="#DCE5EF" stroke-width="1.2"/>`,
          `<text x="${sx + 22}" y="${sigY + 30}" font-family="Liberation Sans" font-size="11.5" font-weight="700" letter-spacing="1.3" fill="#64748B">${escXml(s.role)}</text>`,
          `<line x1="${sx + 22}" y1="${sigY + 132}" x2="${sx + boxW - 22}" y2="${sigY + 132}" stroke="#94A3B8" stroke-width="1.2" stroke-dasharray="4 4"/>`,
          `<text x="${sx + 22}" y="${sigY + 158}" font-family="Liberation Sans" font-size="16" font-weight="700" fill="#0B1F33">${escXml(s.name)}</text>`,
          `<text x="${sx + 22}" y="${sigY + 180}" font-family="Liberation Sans" font-size="13" font-weight="400" fill="#64748B">${escXml(s.title)}</text>`,
        );
      });
    }
  } else {
    const subY = curY + 12;
    parts.push(
      `<rect x="${tableX}" y="${subY}" width="${tableW}" height="52" rx="8" fill="#F1F5F9" stroke="#CBD8E6" stroke-width="1.2"/>`,
      `<text x="${tableX + 24}" y="${subY + 31}" font-family="Liberation Sans" font-size="14" font-weight="700" fill="#334155">SUBTOTAL HALAMAN ${pageNum} (${items.length} ITEM)  ·  Berlanjut ke halaman berikutnya »</text>`,
      `<text x="${cAmtRight}" y="${subY + 32}" text-anchor="end" font-family="Liberation Sans" font-size="18" font-weight="700" fill="#0B2239">${escXml(formatIdr(pageSum))}</text>`,
    );
  }

  // Executive Footer
  parts.push(
    `<line x1="70" y1="${PAGE_H - 86}" x2="${PAGE_W - 70}" y2="${PAGE_H - 86}" stroke="#DCE5EF" stroke-width="1.4"/>`,
    `<text x="70" y="${PAGE_H - 54}" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#334155">PT Panca Integra Laguna Reksa (PILARK Composites)</text>`,
    `<text x="70" y="${PAGE_H - 34}" font-family="Liberation Sans" font-size="12" font-weight="400" fill="#7B8EA3">Dokumen Keuangan Rahasia Internal · Sumber Data Langsung Odoo 20 ERP</text>`,
    `<text x="${PAGE_W - 70}" y="${PAGE_H - 46}" text-anchor="end" font-family="Liberation Sans" font-size="13.5" font-weight="700" fill="#0B2239">Halaman ${pageNum} dari ${totalLedgerPages}${showReceiptAppendixNote ? " (+ Lampiran Bukti)" : ""}</text>`,
    `</svg>`,
  );

  return parts.join("\n");
}

function renderSvgToPng(svg: string, fontBuffers: Uint8Array[], targetWidth = 1320): Uint8Array {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: targetWidth },
    font: {
      fontBuffers,
      loadSystemFonts: false,
      defaultFontFamily: "Liberation Sans",
    },
  });
  const rendered = resvg.render();
  const copy = new Uint8Array(rendered.asPng());
  try {
    rendered.free?.();
    resvg.free?.();
  } catch {
    // ignore
  }
  return copy;
}

function drawVectorFinanceContinuationPage(opts: {
  pdfDoc: PDFDocument;
  helvBold: any;
  helvReg: any;
  pageNum: number;
  totalLedgerPages: number;
  isLastPage: boolean;
  title: string;
  docRef: string;
  dateLabel: string;
  items: FinanceLedgerItem[];
  startIndex: number;
  allItemsCount: number;
  grandTotal: number;
  withReceiptCount: number;
  showReceiptAppendixNote: boolean;
  partyColHeader?: string;
  grandTotalLabel?: string;
  includeSignOff?: boolean;
}) {
  const {
    pdfDoc,
    helvBold,
    helvReg,
    pageNum,
    totalLedgerPages,
    isLastPage,
    title,
    docRef,
    dateLabel,
    items,
    startIndex,
    allItemsCount,
    grandTotal,
    withReceiptCount,
    showReceiptAppendixNote,
    partyColHeader = "PENGAJU",
    grandTotalLabel = "GRAND TOTAL PENGAJUAN",
    includeSignOff = true,
  } = opts;

  const page = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
  const navy = rgb(0.043, 0.133, 0.224);
  const gold = rgb(0.773, 0.635, 0.365);
  const goldText = rgb(0.902, 0.788, 0.514);
  const ink = rgb(0.04, 0.12, 0.2);
  const slate = rgb(0.36, 0.44, 0.52);
  const muted = rgb(0.5, 0.57, 0.64);
  const border = rgb(0.84, 0.89, 0.93);
  const zebra = rgb(0.973, 0.984, 0.992);

  // Sleek Navy Continuation Masthead
  page.drawRectangle({ x: 0, y: A4_PT_H - 52, width: A4_PT_W, height: 52, color: navy });
  page.drawRectangle({ x: 0, y: A4_PT_H - 54.5, width: A4_PT_W, height: 2.5, color: gold });
  page.drawText("PILARK COMPOSITES  -  LANJUTAN REGISTER KEUANGAN", {
    x: 26,
    y: A4_PT_H - 22,
    size: 8,
    font: helvBold,
    color: goldText,
  });
  page.drawText(asciiSafe(trunc(title, 58)), {
    x: 26,
    y: A4_PT_H - 39,
    size: 11.5,
    font: helvBold,
    color: rgb(1, 1, 1),
  });
  const refTxt = asciiSafe(`Ref: ${docRef}`);
  page.drawText(refTxt, {
    x: A4_PT_W - 26 - helvBold.widthOfTextAtSize(refTxt, 8),
    y: A4_PT_H - 22,
    size: 8,
    font: helvBold,
    color: rgb(1, 1, 1),
  });
  const pgTxt = asciiSafe(`Halaman ${pageNum} dari ${totalLedgerPages} | ${dateLabel}`);
  page.drawText(pgTxt, {
    x: A4_PT_W - 26 - helvReg.widthOfTextAtSize(pgTxt, 7.5),
    y: A4_PT_H - 37,
    size: 7.5,
    font: helvReg,
    color: rgb(0.66, 0.78, 0.88),
  });

  // Table Geometry (543.28pt wide, left 26, right 26) — exact Page 1 column order + wide 76pt ID column
  const tx = 26;
  const tw = A4_PT_W - 52;
  const topY = A4_PT_H - 72;
  const headH = 22;
  const rowH = 26;

  // Column x offsets (ZERO overlap even for 19-char codes like BNK1/2026/00026)
  const xNo = tx; // 22
  const xDate = tx + 22; // 58
  const xId = tx + 80; // 78
  const xDesc = tx + 158; // 184
  const xParty = tx + 342; // 66
  const xProof = tx + 408; // 54
  const xAmtR = tx + tw - 8; // right edge (~81pt)

  // Table Header
  page.drawRectangle({ x: tx, y: topY - headH, width: tw, height: headH, color: navy });
  const hY = topY - 14.5;
  page.drawText("NO", { x: xNo + 5, y: hY, size: 7, font: helvBold, color: rgb(0.89, 0.92, 0.95) });
  page.drawText("TANGGAL", { x: xDate + 2, y: hY, size: 7, font: helvBold, color: rgb(0.89, 0.92, 0.95) });
  page.drawText("ID ODOO", { x: xId + 18, y: hY, size: 7, font: helvBold, color: rgb(0.89, 0.92, 0.95) });
  page.drawText("URAIAN TRANSAKSI & KATEGORI", { x: xDesc + 4, y: hY, size: 7, font: helvBold, color: rgb(0.89, 0.92, 0.95) });
  page.drawText(asciiSafe(trunc(partyColHeader, 12)), { x: xParty + 4, y: hY, size: 7, font: helvBold, color: rgb(0.89, 0.92, 0.95) });
  page.drawText("LAMPIRAN", { x: xProof + 6, y: hY, size: 7, font: helvBold, color: rgb(0.89, 0.92, 0.95) });
  const amtHead = "NOMINAL (IDR)";
  page.drawText(amtHead, {
    x: xAmtR - helvBold.widthOfTextAtSize(amtHead, 7),
    y: hY,
    size: 7,
    font: helvBold,
    color: goldText,
  });

  let curTop = topY - headH;
  items.forEach((it, idx) => {
    const rowBottom = curTop - rowH;
    if (idx % 2 === 1) {
      page.drawRectangle({ x: tx, y: rowBottom, width: tw, height: rowH, color: zebra });
    }
    page.drawLine({ start: { x: tx, y: rowBottom }, end: { x: tx + tw, y: rowBottom }, thickness: 0.5, color: border });

    const rowNum = String(startIndex + idx + 1);
    page.drawText(rowNum, { x: xNo + 5, y: rowBottom + 10, size: 7.5, font: helvBold, color: slate });
    page.drawText(asciiSafe(formatDateId(it.date)), { x: xDate + 2, y: rowBottom + 13.5, size: 7.2, font: helvBold, color: ink });
    const stLabel = statusBadgeMeta(it.state).label;
    const isDraft = it.state.toLowerCase() === "draft";
    page.drawText(asciiSafe(trunc(stLabel, 10)), {
      x: xDate + 2,
      y: rowBottom + 4.5,
      size: 6,
      font: helvBold,
      color: isDraft ? rgb(0.65, 0.32, 0.05) : rgb(0.02, 0.42, 0.28),
    });

    // Wide ID ODOO pill (72pt wide)
    const idCode = asciiSafe(trunc(it.code, 19));
    const idSize = idCode.length > 13 ? 6.2 : 6.8;
    page.drawRectangle({ x: xId + 2, y: rowBottom + 6.5, width: 72, height: 13, color: rgb(0.933, 0.957, 0.98) });
    const idW = helvBold.widthOfTextAtSize(idCode, idSize);
    page.drawText(idCode, { x: xId + 38 - idW / 2, y: rowBottom + 10.5, size: idSize, font: helvBold, color: navy });

    page.drawText(asciiSafe(trunc(it.title, 40)), { x: xDesc + 4, y: rowBottom + 13.5, size: 7.4, font: helvBold, color: ink });
    page.drawText(asciiSafe(`Kategori: ${trunc(it.category, 38)}`), { x: xDesc + 4, y: rowBottom + 4.5, size: 6.2, font: helvReg, color: slate });
    page.drawText(asciiSafe(trunc(it.party, 14)), { x: xParty + 4, y: rowBottom + 10, size: 7, font: helvReg, color: ink });

    // Lampiran pill matching Page 1
    const hasProof = it.attachments.length > 0;
    const hasPdf = it.attachments.some((a) => a.mimetype.toLowerCase().includes("pdf") || a.name.toLowerCase().endsWith(".pdf"));
    const proofLabel = hasProof ? (it.attachments.length > 1 ? `${it.attachments.length} FILE` : hasPdf ? "PDF" : "STRUK") : "BELUM ADA";
    const pBg = hasProof ? rgb(0.925, 0.992, 0.961) : rgb(0.996, 0.949, 0.949);
    const pFg = hasProof ? rgb(0.024, 0.373, 0.275) : rgb(0.6, 0.106, 0.106);
    page.drawRectangle({ x: xProof + 2, y: rowBottom + 7, width: 48, height: 12, color: pBg });
    const pW = helvBold.widthOfTextAtSize(proofLabel, 6);
    page.drawText(proofLabel, { x: xProof + 26 - pW / 2, y: rowBottom + 10.5, size: 6, font: helvBold, color: pFg });

    const amtStr = asciiSafe(formatIdr(it.amount));
    page.drawText(amtStr, {
      x: xAmtR - helvBold.widthOfTextAtSize(amtStr, 7.6),
      y: rowBottom + 10,
      size: 7.6,
      font: helvBold,
      color: ink,
    });
    curTop = rowBottom;
  });

  // Outer table border
  page.drawRectangle({
    x: tx,
    y: curTop,
    width: tw,
    height: topY - curTop,
    borderColor: rgb(0.78, 0.84, 0.9),
    borderWidth: 0.7,
  });

  const pageSum = items.reduce((s, x) => s + Number(x.amount || 0), 0);
  if (isLastPage) {
    const gtTop = curTop - 10;
    const gtH = 34;
    page.drawRectangle({ x: tx, y: gtTop - gtH, width: tw, height: gtH, color: navy });
    page.drawRectangle({ x: tx, y: gtTop - gtH, width: 4, height: gtH, color: gold });
    page.drawText(asciiSafe(`${grandTotalLabel} (${allItemsCount} ITEM TERCATAT DI ODOO 20)`), {
      x: tx + 14,
      y: gtTop - 13,
      size: 7.5,
      font: helvBold,
      color: goldText,
    });
    page.drawText(
      asciiSafe(
        `${withReceiptCount} dari ${allItemsCount} transaksi memiliki lampiran bukti digital${showReceiptAppendixNote ? " | Lampiran struk pada halaman berikutnya" : ""}`,
      ),
      { x: tx + 14, y: gtTop - 25, size: 7, font: helvReg, color: rgb(0.68, 0.79, 0.88) },
    );
    const gtVal = asciiSafe(formatIdr(grandTotal));
    page.drawText(gtVal, {
      x: xAmtR - helvBold.widthOfTextAtSize(gtVal, 13),
      y: gtTop - 21,
      size: 13,
      font: helvBold,
      color: rgb(1, 1, 1),
    });

    // Formal 3-column Sign-Off block if requested and vertical space permits (>= 110pt above footer)
    const sigTop = gtTop - gtH - 16;
    if (includeSignOff && sigTop >= 115) {
      const sigH = 74;
      const boxW = (tw - 16) / 3;
      const signers = [
        { role: "DISIAPKAN OLEH", name: "Clara", sub: "Finance Controller - PILARK" },
        { role: "DIPERIKSA & DIVERIFIKASI OLEH", name: "Finance Manager", sub: "PT Panca Integra Laguna Reksa" },
        { role: "DISETUJUI OLEH", name: "Director", sub: "PT Panca Integra Laguna Reksa" },
      ];
      signers.forEach((s, i) => {
        const sx = tx + i * (boxW + 8);
        page.drawRectangle({
          x: sx,
          y: sigTop - sigH,
          width: boxW,
          height: sigH,
          color: rgb(0.985, 0.992, 0.997),
          borderColor: border,
          borderWidth: 0.7,
        });
        page.drawText(s.role, { x: sx + 10, y: sigTop - 14, size: 6.3, font: helvBold, color: slate });
        page.drawLine({
          start: { x: sx + 10, y: sigTop - 48 },
          end: { x: sx + boxW - 10, y: sigTop - 48 },
          thickness: 0.6,
          color: muted,
        });
        page.drawText(s.name, { x: sx + 10, y: sigTop - 60, size: 8.5, font: helvBold, color: ink });
        page.drawText(s.sub, { x: sx + 10, y: sigTop - 70, size: 6.8, font: helvReg, color: slate });
      });
    }
  } else {
    const subTop = curTop - 8;
    page.drawRectangle({ x: tx, y: subTop - 22, width: tw, height: 22, color: rgb(0.945, 0.96, 0.976), borderColor: border, borderWidth: 0.6 });
    page.drawText(asciiSafe(`SUBTOTAL HALAMAN ${pageNum} (${items.length} ITEM)  -  Berlanjut ke halaman berikutnya >>`), {
      x: tx + 10,
      y: subTop - 14,
      size: 7.5,
      font: helvBold,
      color: ink,
    });
    const subVal = asciiSafe(formatIdr(pageSum));
    page.drawText(subVal, {
      x: xAmtR - helvBold.widthOfTextAtSize(subVal, 8.5),
      y: subTop - 14,
      size: 8.5,
      font: helvBold,
      color: navy,
    });
  }

  // Footer
  page.drawLine({ start: { x: 26, y: 34 }, end: { x: A4_PT_W - 26, y: 34 }, thickness: 0.7, color: border });
  page.drawText("PT Panca Integra Laguna Reksa (PILARK Composites)  |  Live Sync Odoo 20 ERP", {
    x: 26,
    y: 21,
    size: 7,
    font: helvReg,
    color: muted,
  });
  const ftRight = `Halaman ${pageNum} dari ${totalLedgerPages}${showReceiptAppendixNote ? " (+ Lampiran)" : ""}`;
  page.drawText(ftRight, {
    x: A4_PT_W - 26 - helvBold.widthOfTextAtSize(ftRight, 7.5),
    y: 21,
    size: 7.5,
    font: helvBold,
    color: navy,
  });
}

function inferMiscCategory(title: string): string {
  const t = String(title || "").toLowerCase();
  if (/tablet|peralatan|laptop|monitor|device|hardware/.test(t)) return "Jurnal MISC · Peralatan";
  if (/brochure|hampers|cetak|printing|marketing/.test(t)) return "Jurnal MISC · Marketing & Cetak";
  if (/transport|grab|gojek|kereta|tiket|tol|parkir|bensin/.test(t) && /restoran|makan|meal/.test(t)) {
    return "Jurnal MISC · Transport & Meals";
  }
  if (/transport|grab|gojek|kereta|tiket|tol|parkir|bensin/.test(t)) return "Jurnal MISC · Transportasi";
  if (/restoran|makan|meal|kopi|cafe/.test(t)) return "Jurnal MISC · Meals & Restoran";
  if (/habis pakai|atk|office/.test(t)) return "Jurnal MISC · Office Supplies";
  return "Jurnal MISC · Accounting";
}

async function fetchAccountMoveAttachmentsMap(
  moveIds: number[],
): Promise<Map<number, Array<{ id: number; name: string; mimetype: string }>>> {
  const attMap = new Map<number, Array<{ id: number; name: string; mimetype: string }>>();
  if (!moveIds.length) return attMap;
  const rawAtts = normalizeOdooRecords(
    await odooJson2("ir.attachment", "search_read", {
      domain: [
        ["res_model", "=", "account.move"],
        ["res_id", "in", moveIds],
        ["type", "=", "binary"],
      ],
      fields: ["id", "name", "mimetype", "res_id"],
      limit: 500,
      order: "id asc",
    }).catch(() => []),
  );
  for (const a of rawAtts) {
    const rid = Number(a.res_id || 0);
    const mime = String(a.mimetype || "").toLowerCase();
    const nm = String(a.name || "");
    if (!rid || /\.(css|js|scss|map)$/i.test(nm)) continue;
    if (!attMap.has(rid)) attMap.set(rid, []);
    attMap.get(rid)!.push({ id: Number(a.id), name: nm, mimetype: mime });
  }
  return attMap;
}

async function fetchModelAttachmentsMap(
  resModel: string,
  ids: number[],
): Promise<Map<number, Array<{ id: number; name: string; mimetype: string }>>> {
  const attMap = new Map<number, Array<{ id: number; name: string; mimetype: string }>>();
  if (!ids.length) return attMap;
  const rawAtts = normalizeOdooRecords(
    await odooJson2("ir.attachment", "search_read", {
      domain: [
        ["res_model", "=", resModel],
        ["res_id", "in", ids],
        ["type", "=", "binary"],
      ],
      fields: ["id", "name", "mimetype", "res_id"],
      limit: 500,
      order: "id asc",
    }).catch(() => []),
  );
  for (const a of rawAtts) {
    const rid = Number(a.res_id || 0);
    const mime = String(a.mimetype || "").toLowerCase();
    const nm = String(a.name || "");
    if (!rid || /\.(css|js|scss|map)$/i.test(nm)) continue;
    if (!attMap.has(rid)) attMap.set(rid, []);
    attMap.get(rid)!.push({ id: Number(a.id), name: nm, mimetype: mime });
  }
  return attMap;
}

export type FinanceExecutiveReportType =
  | "bank_outflows"
  | "bank_mutations"
  | "draft_reimbursements"
  | "misc_reimbursements"
  | "all_reimbursements"
  | "draft_bills"
  | "all_bills"
  | "customer_invoices"
  | "journal_entries"
  | "general_ledger"
  | "trial_balance"
  | "payments"
  | "custom_odoo_query";

export const VALID_FINANCE_REPORT_TYPES: FinanceExecutiveReportType[] = [
  "bank_outflows",
  "bank_mutations",
  "draft_reimbursements",
  "misc_reimbursements",
  "all_reimbursements",
  "draft_bills",
  "all_bills",
  "customer_invoices",
  "journal_entries",
  "general_ledger",
  "trial_balance",
  "payments",
  "custom_odoo_query",
];

export async function generateExecutiveFinanceReport(
  adminDb: SupabaseClient,
  opts: {
    reportType: FinanceExecutiveReportType;
    employeeName?: string | null;
    partnerName?: string | null;
    journalCode?: string | null;
    accountQuery?: string | null;
    searchQuery?: string | null;
    stateFilter?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
    includeMisc?: boolean;
    includeReceipts?: boolean;
    maxReceipts?: number;
    customModel?: string | null;
    customDomain?: unknown[] | null;
    customTitle?: string | null;
    customSubtitle?: string | null;
    includeSignature?: boolean;
  },
): Promise<FinanceReportResult> {
  const { dateLabel, refDate } = getJakartaMeta();
  const employeeFilter = String(opts.employeeName || "").trim();
  const partnerFilter = String(opts.partnerName || opts.employeeName || "").trim();
  const journalCode = String(opts.journalCode || "").trim();
  const accountQuery = String(opts.accountQuery || "").trim();
  const searchQuery = String(opts.searchQuery || "").trim();
  const stateFilter = String(opts.stateFilter || "").trim().toLowerCase();
  const dateFrom = opts.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.dateFrom).trim()) ? String(opts.dateFrom).trim() : null;
  const dateTo = opts.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.dateTo).trim()) ? String(opts.dateTo).trim() : null;
  const includeReceipts = opts.includeReceipts === true;
  const requestedMaxReceipts = Math.max(1, Math.min(30, Number(opts.maxReceipts || 26)));

  let ledgerItems: FinanceLedgerItem[] = [];
  let bonusSettlementAtts: Array<{ code: string; date: string; title: string; amount: number; id: number; name: string; mimetype: string }> = [];
  let reportTitle = "";
  let kicker = "";
  let docRefPrefix = "REIMB";
  let partyPluralUnit = "Karyawan";
  let subtitleLead = "Rincian resmi pengajuan pengeluaran langsung dari Odoo 20 ERP";
  let overrideGrandTotal: number | null = null;
  let bankEndingBalanceIdr: number | null = null;
  let customSummarySuffix = "";

  if (opts.reportType === "draft_bills" || opts.reportType === "all_bills") {
    const isDraftOnly = opts.reportType === "draft_bills";
    docRefPrefix = "BILL";
    partyPluralUnit = "Vendor";
    subtitleLead = "Daftar resmi tagihan vendor & pembelian langsung dari Odoo 20 Accounting";
    kicker = isDraftOnly
      ? "EXECUTIVE ACCOUNTS PAYABLE REGISTER · ODOO DRAFT VERIFICATION"
      : "EXECUTIVE ACCOUNTS PAYABLE REGISTER · ODOO FULL VENDOR BILLS";
    reportTitle = isDraftOnly
      ? "Daftar Rancangan Tagihan Vendor (Draft Bills Odoo)"
      : partnerFilter
      ? `Rekapitulasi Vendor Bills & Tagihan — ${partnerFilter}`
      : "Rekapitulasi Lengkap Vendor Bills & Purchase Receipts (Odoo)";

    const moveDomain: unknown[] = [
      ["move_type", "in", ["in_invoice", "in_refund", "in_receipt"]],
    ];
    if (isDraftOnly) {
      moveDomain.push(["state", "=", "draft"]);
    } else if (stateFilter && stateFilter !== "all") {
      moveDomain.push(["state", "=", stateFilter]);
    } else {
      moveDomain.push(["state", "!=", "cancel"]);
    }
    if (partnerFilter) moveDomain.push(["partner_id.name", "ilike", partnerFilter]);
    if (dateFrom) moveDomain.push(["date", ">=", dateFrom]);
    if (dateTo) moveDomain.push(["date", "<=", dateTo]);
    if (searchQuery) {
      moveDomain.push("|", "|", ["name", "ilike", searchQuery], ["ref", "ilike", searchQuery], ["invoice_origin", "ilike", searchQuery]);
    }

    const rawMoves = normalizeOdooRecords(
      await odooJson2("account.move", "search_read", {
        domain: moveDomain,
        fields: ["id", "name", "ref", "invoice_date", "date", "partner_id", "journal_id", "amount_total", "amount_residual", "state", "payment_state", "invoice_origin", "move_type"],
        limit: 200,
        order: "date asc, id asc",
      }),
    );
    const ids = rawMoves.map((m: any) => Number(m.id)).filter(Boolean);
    const attMap = await fetchAccountMoveAttachmentsMap(ids);
    ledgerItems = rawMoves.map((m: any) => {
      const residual = Number(m.amount_residual || 0);
      const paySt = String(m.payment_state || "");
      const effState = m.state === "posted" && (paySt === "paid" || paySt === "in_payment") ? paySt : String(m.state || "draft");
      return {
        id: Number(m.id),
        code: String(m.name || `BILL#${m.id}`),
        date: String(m.invoice_date || m.date || ""),
        title: String(m.ref || m.name || "Vendor Bill"),
        category: m.invoice_origin
          ? `Sumber PO: ${m.invoice_origin}`
          : m.state === "posted" && residual > 0
          ? `Open AP · Sisa ${formatIdr(residual)}`
          : many2oneName(m.journal_id) || "Vendor Bills",
        party: many2oneName(m.partner_id) || "Vendor",
        state: effState,
        amount: Number(m.amount_total || 0),
        attachments: attMap.get(Number(m.id)) || [],
      };
    });
  } else if (opts.reportType === "customer_invoices") {
    docRefPrefix = "AR-INV";
    partyPluralUnit = "Customer";
    subtitleLead = "Daftar resmi faktur penjualan & piutang usaha (AR) langsung dari Odoo 20 Accounting";
    kicker = "EXECUTIVE ACCOUNTS RECEIVABLE REGISTER · ODOO CUSTOMER INVOICES";
    reportTitle = partnerFilter
      ? `Rekapitulasi Faktur Penjualan & Piutang (AR) — ${partnerFilter}`
      : "Rekapitulasi Lengkap Customer Invoices & Piutang (AR Odoo)";

    const moveDomain: unknown[] = [["move_type", "in", ["out_invoice", "out_refund", "out_receipt"]]];
    if (stateFilter && stateFilter !== "all") {
      moveDomain.push(["state", "=", stateFilter]);
    } else {
      moveDomain.push(["state", "!=", "cancel"]);
    }
    if (partnerFilter) moveDomain.push(["partner_id.name", "ilike", partnerFilter]);
    if (dateFrom) moveDomain.push(["date", ">=", dateFrom]);
    if (dateTo) moveDomain.push(["date", "<=", dateTo]);
    if (searchQuery) {
      moveDomain.push("|", "|", ["name", "ilike", searchQuery], ["ref", "ilike", searchQuery], ["invoice_origin", "ilike", searchQuery]);
    }

    const rawMoves = normalizeOdooRecords(
      await odooJson2("account.move", "search_read", {
        domain: moveDomain,
        fields: ["id", "name", "ref", "invoice_date", "date", "partner_id", "journal_id", "amount_total", "amount_residual", "state", "payment_state", "invoice_origin"],
        limit: 200,
        order: "date asc, id asc",
      }),
    );
    const ids = rawMoves.map((m: any) => Number(m.id)).filter(Boolean);
    const attMap = await fetchAccountMoveAttachmentsMap(ids);
    ledgerItems = rawMoves.map((m: any) => {
      const residual = Number(m.amount_residual || 0);
      const paySt = String(m.payment_state || "");
      const effState = m.state === "posted" && (paySt === "paid" || paySt === "in_payment") ? paySt : String(m.state || "draft");
      return {
        id: Number(m.id),
        code: String(m.name || `INV#${m.id}`),
        date: String(m.invoice_date || m.date || ""),
        title: String(m.ref || m.invoice_origin || m.name || "Customer Invoice"),
        category: m.state === "posted" && residual > 0 ? `Piutang Terbuka · Sisa ${formatIdr(residual)}` : many2oneName(m.journal_id) || "Customer Invoices",
        party: many2oneName(m.partner_id) || "Customer",
        state: effState,
        amount: Number(m.amount_total || 0),
        attachments: attMap.get(Number(m.id)) || [],
      };
    });
  } else if (opts.reportType === "journal_entries") {
    docRefPrefix = journalCode ? `JRN-${journalCode.toUpperCase().replace(/[^A-Z0-9]/g, "")}` : "JOURNAL";
    partyPluralUnit = "Pihak / Jurnal";
    subtitleLead = "Daftar resmi seluruh entri jurnal akuntansi langsung dari Odoo 20 ERP";
    kicker = journalCode
      ? `EXECUTIVE ACCOUNTING REGISTER · ODOO JOURNAL (${journalCode.toUpperCase()})`
      : "EXECUTIVE ACCOUNTING REGISTER · ALL ODOO JOURNAL ENTRIES";
    reportTitle = journalCode
      ? `Daftar Jurnal Akuntansi (${journalCode.toUpperCase()}) — Odoo Accounting`
      : "Rekapitulasi Lengkap Seluruh Jurnal Akuntansi (Odoo)";

    const moveDomain: unknown[] = [];
    if (stateFilter && stateFilter !== "all") {
      moveDomain.push(["state", "=", stateFilter]);
    } else {
      moveDomain.push(["state", "!=", "cancel"]);
    }
    if (journalCode) {
      moveDomain.push("|", "|", ["journal_id.code", "ilike", journalCode], ["journal_id.name", "ilike", journalCode], ["name", "ilike", journalCode]);
    }
    if (partnerFilter) {
      moveDomain.push("|", ["partner_id.name", "ilike", partnerFilter], ["ref", "ilike", partnerFilter]);
    }
    if (searchQuery) {
      moveDomain.push("|", ["name", "ilike", searchQuery], ["ref", "ilike", searchQuery]);
    }
    if (dateFrom) moveDomain.push(["date", ">=", dateFrom]);
    if (dateTo) moveDomain.push(["date", "<=", dateTo]);

    const rawMoves = normalizeOdooRecords(
      await odooJson2("account.move", "search_read", {
        domain: moveDomain,
        fields: ["id", "name", "ref", "date", "move_type", "journal_id", "partner_id", "amount_total", "state", "payment_state"],
        limit: 200,
        order: "date asc, id asc",
      }),
    );
    const ids = rawMoves.map((m: any) => Number(m.id)).filter(Boolean);
    const attMap = await fetchAccountMoveAttachmentsMap(ids);
    ledgerItems = rawMoves.map((m: any) => {
      const jName = many2oneName(m.journal_id) || "General Journal";
      return {
        id: Number(m.id),
        code: String(m.name || `MOVE#${m.id}`),
        date: String(m.date || ""),
        title: String(m.ref || m.name || jName),
        category: jName,
        party: many2oneName(m.partner_id) || jName,
        state: String(m.state || "posted"),
        amount: Number(m.amount_total || 0),
        attachments: attMap.get(Number(m.id)) || [],
      };
    });
  } else if (opts.reportType === "bank_outflows" || opts.reportType === "bank_mutations") {
    const isOutflowsOnly = opts.reportType === "bank_outflows";
    const bankLabel = accountQuery || journalCode || "Bank & Kas";
    docRefPrefix = isOutflowsOnly ? "BANK-OUT" : "BANK-MUT";
    partyPluralUnit = "Pihak / Bank";
    kicker = isOutflowsOnly
      ? "EXECUTIVE BANK TREASURY · ODOO PENGELUARAN REKENING BANK"
      : "EXECUTIVE BANK TREASURY · ODOO MUTASI REKENING BANK";
    reportTitle = isOutflowsOnly
      ? `Rekapitulasi Pengeluaran Rekening — ${bankLabel}`
      : `Mutasi Lengkap Rekening Bank — ${bankLabel}`;

    const lineDomain: unknown[] = [["parent_state", "=", "posted"]];
    if (accountQuery) {
      lineDomain.push("|", ["account_id.code", "ilike", accountQuery], ["account_id.name", "ilike", accountQuery]);
    } else if (journalCode) {
      lineDomain.push("|", ["journal_id.code", "ilike", journalCode], ["journal_id.name", "ilike", journalCode]);
    } else {
      lineDomain.push("|", ["account_id.account_type", "=", "asset_cash"], ["account_id.code", "ilike", "111"]);
    }
    if (partnerFilter) {
      lineDomain.push("|", ["partner_id.name", "ilike", partnerFilter], ["name", "ilike", partnerFilter]);
    }
    if (searchQuery) {
      lineDomain.push("|", ["name", "ilike", searchQuery], ["move_name", "ilike", searchQuery]);
    }
    if (dateFrom) lineDomain.push(["date", ">=", dateFrom]);
    if (dateTo) lineDomain.push(["date", "<=", dateTo]);

    const rawLines = normalizeOdooRecords(
      await odooJson2("account.move.line", "search_read", {
        domain: lineDomain,
        fields: ["id", "date", "move_id", "move_name", "journal_id", "account_id", "partner_id", "name", "debit", "credit", "balance", "parent_state"],
        limit: 400,
        order: "date asc, id asc",
      }),
    );

    const parentMoveIds = Array.from(
      new Set(rawLines.map((l: any) => (Array.isArray(l.move_id) ? Number(l.move_id[0]) : 0)).filter(Boolean)),
    );
    const attMap = await fetchAccountMoveAttachmentsMap(parentMoveIds);

    const cleanBankMemo = (raw: string, fallback: string, amount: number): string => {
      const cleaned = String(raw || "")
        .replace(/"+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleaned) {
        return amount > 0 && amount <= 25000 ? "Biaya Transfer / Admin Bank" : fallback;
      }
      return cleaned;
    };

    const classifyBankCategory = (memo: string, partner: string, isInflow: boolean, amount: number): string => {
      const s = `${memo} ${partner}`.toLowerCase();
      if (isInflow) {
        if (/bunga|interest/.test(s)) return "Bunga Bank";
        if (/inhousetrf|setor|modal|transfer|masuk/.test(s)) return "Dana Masuk / Setoran";
        return "Penerimaan Bank";
      }
      if (/sewa|rent|kantor|gudang|tri energi/.test(s)) return "Sewa & Properti";
      if (/konsult|jasa|legal|notaris|akta|fee/.test(s) && !/hutang pph|pph 21|pph 23|pph final/.test(s)) return "Biaya Konsultan & Jasa";
      if (/pph|ppn|pajak|tax|spt/.test(s)) return "Pajak (PPh / PPN)";
      if (/reimb|erf|expense|perjalanan|dinas/.test(s)) return "Reimbursement & Perjalanan";
      if (/gaji|salary|payroll|tunjangan|bpjs/.test(s)) return "Gaji & SDM";
      if (/tarik tunai|cash|atm/.test(s)) return "Tarik Tunai / Kas";
      if (/adm|admin|monthly card|card charge|materai|biaya bank|bi-fast|rtgs|kliring/.test(s) || amount <= 25000) {
        return "Biaya Admin & Bank";
      }
      if (/prf|pembayaran|bayar|vendor|supplier|po\b|material|bahan/.test(s)) return "Pembayaran Vendor / PRF";
      return "Pengeluaran Operasional";
    };

    let totalIn = 0;
    let totalOut = 0;
    let resolvedAccountName = bankLabel;
    for (const l of rawLines as any[]) {
      totalIn += Number(l.debit || 0);
      totalOut += Number(l.credit || 0);
      if (resolvedAccountName === bankLabel && l.account_id) {
        resolvedAccountName = many2oneName(l.account_id) || bankLabel;
      }
    }
    const endingBalance = Math.round((totalIn - totalOut) * 100) / 100;
    bankEndingBalanceIdr = endingBalance;
    const filteredLines = isOutflowsOnly
      ? (rawLines as any[]).filter((l) => Number(l.credit || 0) > 0)
      : (rawLines as any[]);

    subtitleLead = isOutflowsOnly
      ? `Pengeluaran resmi dari ${resolvedAccountName} (Odoo 20) · Total Masuk ${formatIdr(totalIn)} | Total Keluar ${formatIdr(totalOut)} | Saldo Akhir ${formatIdr(endingBalance)}`
      : `Mutasi resmi ${resolvedAccountName} (Odoo 20) · Total Masuk ${formatIdr(totalIn)} | Total Keluar ${formatIdr(totalOut)} | Saldo Akhir ${formatIdr(endingBalance)}`;

    ledgerItems = filteredLines.map((l: any) => {
      const d = Number(l.debit || 0);
      const c = Number(l.credit || 0);
      const isInflow = d > 0 && c === 0;
      const moveId = Array.isArray(l.move_id) ? Number(l.move_id[0]) : 0;
      const moveCode = String(l.move_name || many2oneName(l.move_id) || `BNK#${l.id}`);
      const partner = many2oneName(l.partner_id) || many2oneName(l.journal_id) || "Bank";
      const amtAbs = isOutflowsOnly ? c : (isInflow ? d : c);
      const memo = cleanBankMemo(String(l.name || ""), moveCode, amtAbs);
      return {
        id: Number(l.id),
        code: moveCode,
        date: String(l.date || ""),
        title: isOutflowsOnly ? memo : `${isInflow ? "[MASUK]" : "[KELUAR]"} ${memo}`,
        category: classifyBankCategory(memo, partner, isInflow, amtAbs),
        party: partner,
        state: String(l.parent_state || "posted"),
        amount: isOutflowsOnly
          ? Math.round(c * 100) / 100
          : Math.round((d - c) * 100) / 100,
        attachments: attMap.get(moveId) || [],
      };
    });

    overrideGrandTotal = isOutflowsOnly
      ? Math.round(totalOut * 100) / 100
      : endingBalance;
    customSummarySuffix = ` (${resolvedAccountName}: Total Dana Masuk ${formatIdr(totalIn)} | Total Pengeluaran Keluar ${formatIdr(totalOut)} | Saldo Akhir ${formatIdr(endingBalance)})`;
  } else if (opts.reportType === "general_ledger") {
    docRefPrefix = "GL";
    partyPluralUnit = "Pihak / Akun";
    subtitleLead = "Mutasi Buku Besar (General Ledger · account.move.line) langsung dari Odoo 20 Accounting";
    kicker = "EXECUTIVE GENERAL LEDGER · ODOO BUKU BESAR (ACCOUNT.MOVE.LINE)";
    reportTitle = accountQuery
      ? `Buku Besar (General Ledger) — Akun "${accountQuery}"`
      : journalCode
      ? `Buku Besar (General Ledger) — Jurnal ${journalCode.toUpperCase()}`
      : "Laporan Buku Besar (General Ledger) — Odoo 20 Accounting";

    const lineDomain: unknown[] = [];
    if (stateFilter === "draft") {
      lineDomain.push(["parent_state", "=", "draft"]);
    } else if (stateFilter === "all") {
      lineDomain.push(["parent_state", "!=", "cancel"]);
    } else {
      lineDomain.push(["parent_state", "=", "posted"]);
    }
    if (accountQuery) {
      lineDomain.push("|", ["account_id.code", "ilike", accountQuery], ["account_id.name", "ilike", accountQuery]);
    }
    if (journalCode) {
      lineDomain.push("|", ["journal_id.code", "ilike", journalCode], ["journal_id.name", "ilike", journalCode]);
    }
    if (partnerFilter) {
      lineDomain.push("|", ["partner_id.name", "ilike", partnerFilter], ["name", "ilike", partnerFilter]);
    }
    if (searchQuery) {
      lineDomain.push("|", ["name", "ilike", searchQuery], ["move_name", "ilike", searchQuery]);
    }
    if (dateFrom) lineDomain.push(["date", ">=", dateFrom]);
    if (dateTo) lineDomain.push(["date", "<=", dateTo]);

    const rawLines = normalizeOdooRecords(
      await odooJson2("account.move.line", "search_read", {
        domain: lineDomain,
        fields: ["id", "date", "move_id", "move_name", "journal_id", "account_id", "partner_id", "name", "debit", "credit", "balance", "parent_state"],
        limit: 250,
        order: "date asc, id asc",
      }),
    );

    const parentMoveIds = Array.from(
      new Set(rawLines.map((l: any) => (Array.isArray(l.move_id) ? Number(l.move_id[0]) : 0)).filter(Boolean)),
    );
    const attMap = await fetchAccountMoveAttachmentsMap(parentMoveIds);

    let totalD = 0;
    let totalC = 0;
    ledgerItems = rawLines.map((l: any) => {
      const d = Number(l.debit || 0);
      const c = Number(l.credit || 0);
      const bal = Number(l.balance ?? d - c);
      totalD += d;
      totalC += c;
      const moveId = Array.isArray(l.move_id) ? Number(l.move_id[0]) : 0;
      const moveCode = String(l.move_name || many2oneName(l.move_id) || `GL#${l.id}`);
      const dkTag = d > 0 && c === 0 ? "[D]" : c > 0 && d === 0 ? "[K]" : "[DK]";
      return {
        id: Number(l.id),
        code: moveCode,
        date: String(l.date || ""),
        title: `${dkTag} ${String(l.name || moveCode)}`,
        category: many2oneName(l.account_id) || "Unassigned CoA",
        party: many2oneName(l.partner_id) || many2oneName(l.journal_id) || "Internal",
        state: String(l.parent_state || "posted"),
        amount: Math.round(bal * 100) / 100,
        attachments: attMap.get(moveId) || [],
      };
    });
    customSummarySuffix = ` (Total Debit ${formatIdr(totalD)}, Total Kredit ${formatIdr(totalC)}, Net ${formatIdr(totalD - totalC)})`;
  } else if (opts.reportType === "trial_balance") {
    docRefPrefix = "TB";
    partyPluralUnit = "Akun CoA";
    subtitleLead = "Neraca Saldo (Trial Balance · Agregasi Posted account.move.line per CoA) dari Odoo 20";
    kicker = "EXECUTIVE TRIAL BALANCE · ODOO CHART OF ACCOUNTS SUMMARY";
    reportTitle = accountQuery
      ? `Neraca Saldo (Trial Balance) — Filter "${accountQuery}"`
      : "Neraca Saldo Lengkap (Trial Balance) — Odoo 20 Accounting";

    const lineDomain: unknown[] = [["parent_state", "=", "posted"]];
    if (accountQuery) {
      lineDomain.push("|", ["account_id.code", "ilike", accountQuery], ["account_id.name", "ilike", accountQuery]);
    }
    if (dateFrom) lineDomain.push(["date", ">=", dateFrom]);
    if (dateTo) lineDomain.push(["date", "<=", dateTo]);

    const rawLines = normalizeOdooRecords(
      await odooJson2("account.move.line", "search_read", {
        domain: lineDomain,
        fields: ["account_id", "debit", "credit", "balance", "date"],
        limit: 2000,
        order: "date asc, id asc",
      }),
    );

    const accMap = new Map<string, { id: number; code: string; name: string; debit: number; credit: number; balance: number; lines: number; lastDate: string }>();
    let totalDebitAll = 0;
    let totalCreditAll = 0;
    for (const l of rawLines as any[]) {
      const accId = Array.isArray(l.account_id) ? Number(l.account_id[0]) : 0;
      const fullLabel = many2oneName(l.account_id) || "Unassigned";
      const sp = fullLabel.indexOf(" ");
      const accCode = sp > 0 ? fullLabel.slice(0, sp) : String(accId);
      const accName = sp > 0 ? fullLabel.slice(sp + 1).trim() : fullLabel;
      const d = Number(l.debit || 0);
      const c = Number(l.credit || 0);
      const b = Number(l.balance ?? d - c);
      totalDebitAll += d;
      totalCreditAll += c;
      const cur = accMap.get(fullLabel) || { id: accId, code: accCode, name: accName, debit: 0, credit: 0, balance: 0, lines: 0, lastDate: "" };
      cur.debit = Math.round((cur.debit + d) * 100) / 100;
      cur.credit = Math.round((cur.credit + c) * 100) / 100;
      cur.balance = Math.round((cur.balance + b) * 100) / 100;
      cur.lines += 1;
      const dt = String(l.date || "").slice(0, 10);
      if (dt > cur.lastDate) cur.lastDate = dt;
      accMap.set(fullLabel, cur);
    }

    ledgerItems = Array.from(accMap.values())
      .filter((a) => Math.abs(a.debit) > 0.01 || Math.abs(a.credit) > 0.01)
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((a) => ({
        id: a.id,
        code: a.code,
        date: a.lastDate || dateTo || refDate,
        title: a.name,
        category: `D: ${formatIdr(a.debit)} | K: ${formatIdr(a.credit)}`,
        party: `${a.lines} baris GL`,
        state: "posted",
        amount: a.balance,
        attachments: [],
      }));
    overrideGrandTotal = Math.round(totalDebitAll * 100) / 100;
    customSummarySuffix = ` (Total Debit ${formatIdr(totalDebitAll)} | Total Kredit ${formatIdr(totalCreditAll)} | Selisih Balance ${formatIdr(totalDebitAll - totalCreditAll)})`;
  } else if (opts.reportType === "payments") {
    docRefPrefix = "PAY";
    partyPluralUnit = "Partner";
    subtitleLead = "Daftar resmi pembayaran masuk & keluar (account.payment) langsung dari Odoo 20";
    kicker = "EXECUTIVE TREASURY REGISTER · ODOO BANK & CASH PAYMENTS";
    reportTitle = partnerFilter
      ? `Rekapitulasi Pembayaran Kas & Bank — ${partnerFilter}`
      : "Rekapitulasi Lengkap Pembayaran Kas & Bank (Odoo)";

    const payDomain: unknown[] = [];
    if (stateFilter && stateFilter !== "all") {
      payDomain.push(["state", "=", stateFilter]);
    } else {
      payDomain.push(["state", "!=", "canceled"]);
    }
    if (partnerFilter) payDomain.push(["partner_id.name", "ilike", partnerFilter]);
    if (dateFrom) payDomain.push(["date", ">=", dateFrom]);
    if (dateTo) payDomain.push(["date", "<=", dateTo]);
    if (searchQuery) {
      payDomain.push("|", ["name", "ilike", searchQuery], ["memo", "ilike", searchQuery]);
    }

    const rawPays = normalizeOdooRecords(
      await odooJson2("account.payment", "search_read", {
        domain: payDomain,
        fields: ["id", "name", "date", "partner_id", "journal_id", "payment_type", "amount", "state", "memo"],
        limit: 200,
        order: "date asc, id asc",
      }),
    );
    const ids = rawPays.map((p: any) => Number(p.id)).filter(Boolean);
    const attMap = await fetchModelAttachmentsMap("account.payment", ids);
    ledgerItems = rawPays.map((p: any) => ({
      id: Number(p.id),
      code: String(p.name || `PAY#${p.id}`),
      date: String(p.date || ""),
      title: String(p.memo || p.name || (p.payment_type === "inbound" ? "Penerimaan Dana" : "Pembayaran Keluar")),
      category: `${p.payment_type === "inbound" ? "Masuk (Inbound)" : "Keluar (Outbound)"} · ${many2oneName(p.journal_id) || "Bank/Kas"}`,
      party: many2oneName(p.partner_id) || "Internal / Partner",
      state: String(p.state || "posted"),
      amount: Number(p.amount || 0),
      attachments: attMap.get(Number(p.id)) || [],
    }));
  } else if (opts.reportType === "custom_odoo_query") {
    const modelName = String(opts.customModel || "account.move").trim();
    const safeModel = /^[a-z0-9_.]+$/i.test(modelName) ? modelName : "account.move";
    docRefPrefix = safeModel.toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 14);
    partyPluralUnit = "Entitas";
    subtitleLead = `Ekstraksi laporan resmi langsung dari tabel Odoo 20 (${safeModel})`;
    kicker = `EXECUTIVE ODOO DATA REGISTER · ${safeModel.toUpperCase()}`;
    reportTitle = String(opts.customTitle || "").trim() || `Laporan Data Odoo (${safeModel})`;

    const domain: unknown[] = Array.isArray(opts.customDomain) ? [...opts.customDomain] : [];
    const fieldsMeta = await odooJson2(safeModel, "fields_get", { attributes: ["type"] }).catch(() => ({}));
    const metaObj = (fieldsMeta?.result && typeof fieldsMeta.result === "object" ? fieldsMeta.result : fieldsMeta) || {};
    const wanted = [
      "id", "name", "display_name", "ref", "memo", "date", "invoice_date", "date_order", "create_date",
      "partner_id", "employee_id", "journal_id", "account_id", "product_id", "state", "payment_state",
      "amount_total", "total_amount", "amount", "balance", "debit", "credit", "origin", "invoice_origin",
    ].filter((f) => f === "id" || f in metaObj);

    const rawRows = normalizeOdooRecords(
      await odooJson2(safeModel, "search_read", {
        domain,
        fields: wanted.length ? wanted : ["id", "display_name"],
        limit: 200,
        order: "date" in metaObj ? "date asc, id asc" : "id desc",
      }),
    );
    const ids = rawRows.map((r: any) => Number(r.id)).filter(Boolean);
    const attMap = await fetchModelAttachmentsMap(safeModel, ids);
    ledgerItems = rawRows.map((r: any) => {
      const rawAmt = r.amount_total ?? r.total_amount ?? r.amount ?? r.balance ?? (Number(r.debit || 0) - Number(r.credit || 0)) ?? 0;
      const dt = String(r.invoice_date || r.date || r.date_order || r.create_date || "").slice(0, 10);
      return {
        id: Number(r.id),
        code: String(r.name || `#${r.id}`),
        date: dt,
        title: String(r.ref || r.memo || r.display_name || r.name || `Record #${r.id}`),
        category: many2oneName(r.journal_id) || many2oneName(r.account_id) || many2oneName(r.product_id) || safeModel,
        party: many2oneName(r.partner_id) || many2oneName(r.employee_id) || "PILARK",
        state: String(r.state || "posted"),
        amount: Number(rawAmt || 0),
        attachments: attMap.get(Number(r.id)) || [],
      };
    });
  } else if (opts.reportType === "misc_reimbursements") {
    docRefPrefix = "MISC-REIMB";
    kicker = "EXECUTIVE ACCOUNTING REGISTER · ODOO MISC JOURNAL REIMBURSEMENTS";
    reportTitle = employeeFilter
      ? `Rekapitulasi Reimbursement Jurnal MISC (Non-Expense) — ${employeeFilter}`
      : "Rekapitulasi Reimbursement Jurnal MISC (Accounting Odoo)";

    const miscData = await fetchMiscReimbursementsFromOdoo({
      employee_name: employeeFilter || null,
      date_from: dateFrom,
      date_to: dateTo,
    });
    const expenseMoves = miscData.misc_expense_entries;
    const erfFormsInMisc = new Set(expenseMoves.map((m) => m.erf_form).filter(Boolean));
    const relevantPayments = miscData.misc_payment_entries.filter(
      (p) => p.erf_form && erfFormsInMisc.has(p.erf_form),
    );
    const allMoveIds = Array.from(
      new Set([...expenseMoves.map((m) => m.id), ...relevantPayments.map((p) => p.id)]),
    );
    const attMap = await fetchAccountMoveAttachmentsMap(allMoveIds);

    ledgerItems = expenseMoves.map((m) => ({
      id: m.id,
      code: m.name,
      date: m.date,
      title: m.clean_title,
      category: inferMiscCategory(m.clean_title),
      party: m.owner || employeeFilter || "Karyawan",
      state: m.state || "posted",
      amount: m.amount_idr,
      attachments: attMap.get(m.id) || [],
    }));

    for (const pm of relevantPayments) {
      const pAtts = attMap.get(pm.id) || [];
      for (const a of pAtts) {
        bonusSettlementAtts.push({
          code: pm.name,
          date: pm.date,
          title: `Bukti Pembayaran ${pm.erf_form || pm.name}`,
          amount: pm.amount_idr,
          id: a.id,
          name: a.name,
          mimetype: a.mimetype,
        });
      }
    }
  } else {
    docRefPrefix = "REIMB";
    const isDraftOnly = opts.reportType === "draft_reimbursements" && (!stateFilter || stateFilter === "draft");
    const shouldMergeMisc = opts.reportType === "all_reimbursements" && opts.includeMisc !== false;
    const domain: unknown[] = [];
    if (isDraftOnly) {
      domain.push(["state", "=", "draft"]);
    } else if (stateFilter && stateFilter !== "all") {
      domain.push(["state", "=", stateFilter]);
    } else {
      domain.push(["state", "!=", "refused"]);
    }
    if (employeeFilter) {
      domain.push(["employee_id.name", "ilike", employeeFilter]);
    }
    if (dateFrom) domain.push(["date", ">=", dateFrom]);
    if (dateTo) domain.push(["date", "<=", dateTo]);

    const [rawExpenses, miscData] = await Promise.all([
      odooJson2("hr.expense", "search_read", {
        domain,
        fields: ["id", "name", "date", "employee_id", "product_id", "account_id", "total_amount", "state", "payment_mode"],
        limit: 200,
        order: "date asc, id asc",
      }).then(normalizeOdooRecords),
      shouldMergeMisc
        ? fetchMiscReimbursementsFromOdoo({
            employee_name: employeeFilter || null,
            date_from: dateFrom,
            date_to: dateTo,
          })
        : Promise.resolve(null),
    ]);

    const ids = rawExpenses.map((e: any) => Number(e.id)).filter(Boolean);
    const miscMoves = miscData?.misc_expense_entries || [];
    const miscIds = miscMoves.map((m) => m.id);

    const [expRawAtts, miscAttMap] = await Promise.all([
      ids.length
        ? odooJson2("ir.attachment", "search_read", {
            domain: [
              ["res_model", "=", "hr.expense"],
              ["res_id", "in", ids],
              ["type", "=", "binary"],
            ],
            fields: ["id", "name", "mimetype", "res_id"],
            limit: 500,
            order: "id desc",
          })
            .then(normalizeOdooRecords)
            .catch(() => [])
        : Promise.resolve([]),
      miscIds.length ? fetchAccountMoveAttachmentsMap(miscIds) : Promise.resolve(new Map()),
    ]);

    const attMap = new Map<number, Array<{ id: number; name: string; mimetype: string }>>();
    for (const a of expRawAtts) {
      const rid = Number(a.res_id || 0);
      const mime = String(a.mimetype || "").toLowerCase();
      const nm = String(a.name || "");
      if (!rid || /\.(css|js|scss|map)$/i.test(nm)) continue;
      if (!attMap.has(rid)) attMap.set(rid, []);
      attMap.get(rid)!.push({ id: Number(a.id), name: nm, mimetype: mime });
    }

    kicker = isDraftOnly
      ? "EXECUTIVE REIMBURSEMENT REGISTER · ODOO DRAFT VERIFICATION"
      : miscMoves.length > 0
      ? "EXECUTIVE REIMBURSEMENT REGISTER · ODOO FULL LEDGER (EXPENSE + MISC)"
      : "EXECUTIVE REIMBURSEMENT REGISTER · ODOO FULL EXPENSE LEDGER";
    reportTitle = isDraftOnly
      ? employeeFilter
        ? `Daftar Pengajuan Reimbursement (Draft) — ${employeeFilter}`
        : "Daftar Pengajuan Reimbursement — Status Draft Odoo"
      : employeeFilter
      ? `Rekapitulasi Reimbursement Lengkap (Expense + MISC) — ${employeeFilter}`
      : "Rekapitulasi Pengajuan Reimbursement Lengkap (Expense + MISC)";

    const hrLedger: FinanceLedgerItem[] = rawExpenses.map((e: any) => ({
      id: Number(e.id),
      code: `EXP-${e.id}`,
      date: String(e.date || ""),
      title: String(e.name || `Pengeluaran #${e.id}`),
      category: cleanCategoryLabel(many2oneName(e.product_id) || many2oneName(e.account_id)),
      party: many2oneName(e.employee_id) || "Karyawan",
      state: String(e.state || "draft"),
      amount: Number(e.total_amount || 0),
      attachments: attMap.get(Number(e.id)) || [],
    }));

    const miscLedger: FinanceLedgerItem[] = miscMoves.map((m) => ({
      id: m.id,
      code: m.name,
      date: m.date,
      title: m.clean_title,
      category: inferMiscCategory(m.clean_title),
      party: m.owner || employeeFilter || "Karyawan",
      state: m.state || "posted",
      amount: m.amount_idr,
      attachments: miscAttMap.get(m.id) || [],
    }));

    ledgerItems = [...hrLedger, ...miscLedger].sort((a, b) => {
      const cmp = String(a.date || "").localeCompare(String(b.date || ""));
      return cmp !== 0 ? cmp : a.id - b.id;
    });
  }

  const grandTotal =
    overrideGrandTotal !== null
      ? overrideGrandTotal
      : Math.round(ledgerItems.reduce((s, x) => s + Number(x.amount || 0), 0) * 100) / 100;
  const withReceiptCount = ledgerItems.filter((x) => x.attachments.length > 0).length;
  const uniqueParties = Array.from(new Set(ledgerItems.map((x) => x.party).filter(Boolean)));
  const partySummary =
    uniqueParties.length === 1
      ? uniqueParties[0]
      : uniqueParties.length > 1
      ? `${uniqueParties.length} ${partyPluralUnit}`
      : partnerFilter || `Semua ${partyPluralUnit}`;

  const dates = ledgerItems.map((x) => x.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const periodSummary =
    dates.length >= 2
      ? `${formatDateId(dates[0])} – ${formatDateId(dates[dates.length - 1])}`
      : dates.length === 1
      ? formatDateId(dates[0])
      : "Periode Berjalan";

  const catTotals = new Map<string, { total: number; absTotal: number; count: number }>();
  for (const it of ledgerItems) {
    const cur = catTotals.get(it.category) || { total: 0, absTotal: 0, count: 0 };
    cur.total += it.amount;
    cur.absTotal += Math.abs(it.amount);
    cur.count += 1;
    catTotals.set(it.category, cur);
  }
  const sumAbsCat = Array.from(catTotals.values()).reduce((s, v) => s + v.absTotal, 0);
  const categories = Array.from(catTotals.entries())
    .map(([name, v]) => ({
      name,
      total: v.total,
      count: v.count,
      pct: sumAbsCat > 0 ? Math.max(1, Math.round((v.absTotal / sumAbsCat) * 100)) : 0,
    }))
    .sort((a, b) => Math.abs(b.total) - Math.abs(a.total));

  const docRef = `PILARK/FIN/${docRefPrefix}/${refDate}`;
  if (opts.customTitle && String(opts.customTitle).trim()) {
    reportTitle = String(opts.customTitle).trim();
  }
  const subtitle = opts.customSubtitle && String(opts.customSubtitle).trim()
    ? String(opts.customSubtitle).trim()
    : `${subtitleLead} · Lingkup: ${partySummary} · Periode: ${periodSummary} · Mata Uang: IDR`;
  const allowSignature = opts.includeSignature !== false;

  // Report-aware executive labels (so Bank/Bills/GL reports never say "PENGAJUAN")
  const isBankOutflow = opts.reportType === "bank_outflows";
  const isBankMut = opts.reportType === "bank_mutations";
  const isBillRpt = opts.reportType === "draft_bills" || opts.reportType === "all_bills";
  const isInvRpt = opts.reportType === "customer_invoices";
  const isReimbRpt =
    opts.reportType === "draft_reimbursements" ||
    opts.reportType === "misc_reimbursements" ||
    opts.reportType === "all_reimbursements";
  const partyKpiValue =
    isBankOutflow && bankEndingBalanceIdr !== null
      ? formatIdr(bankEndingBalanceIdr)
      : partySummary;
  const uiLabels = {
    countKpiLabel: isReimbRpt
      ? "TOTAL PENGAJUAN"
      : isBankOutflow
      ? "TOTAL PENGELUARAN"
      : isBankMut
      ? "TOTAL MUTASI BANK"
      : isBillRpt || isInvRpt
      ? "TOTAL DOKUMEN"
      : "TOTAL TRANSAKSI",
    amountKpiLabel: isBankOutflow
      ? "TOTAL KELUAR (IDR)"
      : isBankMut
      ? "SALDO AKHIR (IDR)"
      : "TOTAL NOMINAL (IDR)",
    partyColHeader: isReimbRpt
      ? "PENGAJU"
      : isBankOutflow || isBankMut
      ? "PIHAK / BANK"
      : isBillRpt
      ? "VENDOR"
      : isInvRpt
      ? "PELANGGAN"
      : "PIHAK / AKUN",
    partyKpiLabel: isReimbRpt
      ? "PENGAJU & PERIODE"
      : isBankOutflow && bankEndingBalanceIdr !== null
      ? "SISA SALDO REKENING (ODOO)"
      : isBankOutflow || isBankMut
      ? "REKENING & PERIODE"
      : "LINGKUP & PERIODE",
    categoryChartTitle: isBankOutflow
      ? "KOMPOSISI PENGELUARAN REKENING BERDASARKAN KATEGORI"
      : isBankMut
      ? "KOMPOSISI MUTASI REKENING BERDASARKAN KATEGORI"
      : "KOMPOSISI BIAYA BERDASARKAN KATEGORI AKUN",
    grandTotalLabel: isReimbRpt
      ? "GRAND TOTAL PENGAJUAN"
      : isBankOutflow
      ? "GRAND TOTAL PENGELUARAN REKENING"
      : isBankMut
      ? "SALDO AKHIR REKENING"
      : isBillRpt || isInvRpt
      ? "GRAND TOTAL TAGIHAN"
      : "GRAND TOTAL TRANSAKSI",
  };

  // Paginate cleanly: Page 1 (18 rows), Pages 2..N (24 rows/page, leaving generous room for Grand Total + Sign-Off)
  const FIRST_PAGE_CAP = 18;
  const CONT_PAGE_CAP = 24;
  const pagesData: Array<{ items: FinanceLedgerItem[]; startIndex: number }> = [];
  if (ledgerItems.length === 0) {
    pagesData.push({ items: [], startIndex: 0 });
  } else {
    pagesData.push({ items: ledgerItems.slice(0, FIRST_PAGE_CAP), startIndex: 0 });
    let idx = FIRST_PAGE_CAP;
    while (idx < ledgerItems.length) {
      pagesData.push({ items: ledgerItems.slice(idx, idx + CONT_PAGE_CAP), startIndex: idx });
      idx += CONT_PAGE_CAP;
    }
  }

  const totalLedgerPages = pagesData.length;
  const fontBuffers = await ensureResvgAndFonts(adminDb);
  const page1Svg = renderLedgerPageSvg({
    pageNum: 1,
    totalLedgerPages,
    isFirstPage: true,
    isLastPage: totalLedgerPages === 1,
    title: reportTitle,
    kicker,
    subtitle,
    docRef,
    dateLabel,
    items: pagesData[0].items,
    startIndex: 0,
    allItemsCount: ledgerItems.length,
    grandTotal,
    withReceiptCount,
    partySummary: partyKpiValue,
    periodSummary,
    categories,
    includeSignOffOnThisPage: allowSignature && totalLedgerPages === 1 && pagesData[0].items.length <= 14,
    showReceiptAppendixNote: includeReceipts && withReceiptCount > 0,
    ...uiLabels,
  });
  const previewPngBytes = renderSvgToPng(page1Svg, fontBuffers);

  // Compile Master Multi-Page A4 PDF via pdf-lib
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(reportTitle);
  pdfDoc.setAuthor("Clara — Finance Controller, PT Panca Integra Laguna Reksa (PILARK Composites)");
  pdfDoc.setSubject(`Executive Accounting Register (${docRef})`);
  pdfDoc.setCreator("PILARK Composites Finance Control Engine");

  const helvBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const helvReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  // Page 1: High-res Executive Cover + KPIs + Ledger rows 1..18
  const p1Img = await pdfDoc.embedPng(previewPngBytes);
  const firstPage = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
  firstPage.drawImage(p1Img, { x: 0, y: 0, width: A4_PT_W, height: A4_PT_H });

  // Pages 2..3: Pixel-identical SVG->PNG executive template (covers up to 66 items: Mandiri, Draft Reimb, Bills, MISC!)
  // Pages 4+: Ultra-fast aligned vector fallback (5ms/page, identical 7-column layout & wide zero-overlap ID pill) so 90–250 row reports stay well under Supabase CPU limits.
  const MAX_SVG_LEDGER_PAGES = 3;
  for (let p = 1; p < pagesData.length; p++) {
    const isLast = p === pagesData.length - 1;
    if (p < MAX_SVG_LEDGER_PAGES) {
      const contSvg = renderLedgerPageSvg({
        pageNum: p + 1,
        totalLedgerPages,
        isFirstPage: false,
        isLastPage: isLast,
        title: reportTitle,
        kicker,
        subtitle,
        docRef,
        dateLabel,
        items: pagesData[p].items,
        startIndex: pagesData[p].startIndex,
        allItemsCount: ledgerItems.length,
        grandTotal,
        withReceiptCount,
        partySummary,
        periodSummary,
        categories,
        includeSignOffOnThisPage: allowSignature && isLast && pagesData[p].items.length <= 21,
        showReceiptAppendixNote: includeReceipts && withReceiptCount > 0,
        ...uiLabels,
      });
      const contPng = renderSvgToPng(contSvg, fontBuffers, 1180);
      const cImg = await pdfDoc.embedPng(contPng);
      const cPage = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
      cPage.drawImage(cImg, { x: 0, y: 0, width: A4_PT_W, height: A4_PT_H });
    } else {
      drawVectorFinanceContinuationPage({
        pdfDoc,
        helvBold,
        helvReg,
        pageNum: p + 1,
        totalLedgerPages,
        isLastPage: isLast,
        title: reportTitle,
        docRef,
        dateLabel,
        items: pagesData[p].items,
        startIndex: pagesData[p].startIndex,
        allItemsCount: ledgerItems.length,
        grandTotal,
        withReceiptCount,
        showReceiptAppendixNote: includeReceipts && withReceiptCount > 0,
        partyColHeader: uiLabels.partyColHeader,
        grandTotalLabel: uiLabels.grandTotalLabel,
        includeSignOff: allowSignature,
      });
    }
  }

  // Optional Real Receipt Proof Appendix (smartly capped so large historical reports stay fast & within memory!)
  const maxReceipts =
    opts.reportType === "misc_reimbursements"
      ? 28
      : ledgerItems.length > 35
      ? Math.min(requestedMaxReceipts, 16)
      : requestedMaxReceipts;
  let receiptPagesAdded = 0;
  let mergedPdfPagesAdded = 0;

  if (includeReceipts && (withReceiptCount > 0 || bonusSettlementAtts.length > 0)) {
    interface EvidenceItem {
      itemNo: number;
      code: string;
      date: string;
      title: string;
      amount: number;
      attId: number;
      attName: string;
      mimetype: string;
    }

    const targets: EvidenceItem[] = [];
    // Prioritize draft items first if huge historical list, then chronological
    const indexed = ledgerItems.map((it, idx) => ({ it, idx }));
    const ordered =
      ledgerItems.length > maxReceipts
        ? [...indexed.filter((x) => x.it.state === "draft"), ...indexed.filter((x) => x.it.state !== "draft")]
        : indexed;
    const includeAllAttsPerItem = opts.reportType === "misc_reimbursements" && ledgerItems.length <= 20;
    for (const { it, idx } of ordered) {
      if (targets.length >= maxReceipts) break;
      if (!it.attachments.length) continue;
      const seenNames = new Set<string>();
      const itemAtts = includeAllAttsPerItem
        ? it.attachments.filter((a) => {
            const key = a.name.toLowerCase();
            if (seenNames.has(key)) return false;
            seenNames.add(key);
            return true;
          })
        : [it.attachments[0]];
      for (const att of itemAtts) {
        if (targets.length >= maxReceipts) break;
        targets.push({
          itemNo: idx + 1,
          code: it.code,
          date: it.date,
          title: it.title,
          amount: it.amount,
          attId: att.id,
          attName: att.name,
          mimetype: att.mimetype,
        });
      }
    }
    for (const b of bonusSettlementAtts) {
      if (targets.length >= maxReceipts + 4) break;
      targets.push({
        itemNo: ledgerItems.length + 1,
        code: b.code,
        date: b.date,
        title: b.title,
        amount: b.amount,
        attId: b.id,
        attName: b.name,
        mimetype: b.mimetype,
      });
    }

    // Batch-read attachments from Odoo 20 (6 IDs per HTTP call -> 6x faster & avoids Odoo rate-limit drops)
    const imageEvidence: Array<{ ev: EvidenceItem; bytes: Uint8Array; mime: string }> = [];
    const pdfEvidence: Array<{ ev: EvidenceItem; bytes: Uint8Array }> = [];
    const targetByAttId = new Map<number, EvidenceItem>(targets.map((t) => [t.attId, t]));

    for (let i = 0; i < targets.length; i += 6) {
      const batchIds = targets.slice(i, i + 6).map((t) => t.attId);
      let rows: any[] = [];
      try {
        rows = normalizeOdooRecords(
          await odooJson2("ir.attachment", "read", {
            ids: batchIds,
            fields: ["id", "name", "mimetype", "raw"],
            context: { bin_size: false },
          }),
        );
      } catch {
        // Fallback to single downloads if batch fails
        for (const id of batchIds) {
          try {
            const dl = await odooDownloadAttachmentBinary(id);
            if (dl.ok && dl.bytes) {
              rows.push({ id, name: dl.name, mimetype: dl.mimetype, _bytes: dl.bytes });
            }
          } catch {
            // skip
          }
        }
      }
      // Preserve exact ledger order within each batch
      const rowById = new Map<number, any>(rows.map((r: any) => [Number(r.id), r]));
      for (const attId of batchIds) {
        const row = rowById.get(attId);
        const ev = targetByAttId.get(attId);
        if (!row || !ev) continue;
        let bytes: Uint8Array | null = row._bytes || null;
        if (!bytes) {
          const rp = row.raw ?? row.datas ?? "";
          const rawStr = rp && typeof rp === "object" ? String(rp.content ?? rp.data ?? "") : String(rp || "");
          const b64 = rawStr.replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
          if (!b64) continue;
          try {
            const bin = atob(b64);
            if (bin.length > 10 * 1024 * 1024) continue;
            bytes = new Uint8Array(bin.length);
            for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
          } catch {
            continue;
          }
        }
        if (!bytes || bytes.length < 16) continue;
        const isPdfMagic = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
        const isJpgMagic = bytes[0] === 0xff && bytes[1] === 0xd8;
        const isPngMagic = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
        const mime = String(row.mimetype || ev.mimetype || "").toLowerCase();
        if (isPdfMagic || mime.includes("pdf") || ev.attName.toLowerCase().endsWith(".pdf")) {
          pdfEvidence.push({ ev, bytes });
        } else if (isJpgMagic || isPngMagic || mime.includes("jpeg") || mime.includes("jpg") || mime.includes("png")) {
          imageEvidence.push({ ev, bytes, mime: isPngMagic ? "image/png" : "image/jpeg" });
        }
      }
    }

    // Render 2x2 Large Readable Receipt Cards per A4 Page
    const CARDS_PER_PAGE = 4;
    const totalImgPages = Math.ceil(imageEvidence.length / CARDS_PER_PAGE);
    for (let p = 0; p < totalImgPages; p++) {
      const slice = imageEvidence.slice(p * CARDS_PER_PAGE, (p + 1) * CARDS_PER_PAGE);
      const page = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
      receiptPagesAdded += 1;

      // Navy header bar
      page.drawRectangle({ x: 0, y: A4_PT_H - 54, width: A4_PT_W, height: 54, color: rgb(0.043, 0.133, 0.224) });
      page.drawRectangle({ x: 0, y: A4_PT_H - 56.5, width: A4_PT_W, height: 2.5, color: rgb(0.773, 0.635, 0.365) });
      page.drawText("PILARK COMPOSITES  |  LAMPIRAN BUKTI STRUK ASLI (ODOO 20)", {
        x: 28,
        y: A4_PT_H - 24,
        size: 10,
        font: helvBold,
        color: rgb(0.902, 0.788, 0.514),
      });
      page.drawText(asciiSafe(`${reportTitle}  -  Lampiran ${p + 1}/${totalImgPages}`).slice(0, 88), {
        x: 28,
        y: A4_PT_H - 42,
        size: 11,
        font: helvBold,
        color: rgb(1, 1, 1),
      });

      const marginX = 28;
      const gapX = 16;
      const gapY = 16;
      const cardW = (A4_PT_W - marginX * 2 - gapX) / 2; // ~261.6 pt
      const cardH = 356;
      const topStartY = A4_PT_H - 74;

      for (let c = 0; c < slice.length; c++) {
        const entry = slice[c];
        const col = c % 2;
        const row = Math.floor(c / 2);
        const cx = marginX + col * (cardW + gapX);
        const cyTop = topStartY - row * (cardH + gapY);
        const cyBottom = cyTop - cardH;

        // Card frame & header strip
        page.drawRectangle({
          x: cx,
          y: cyBottom,
          width: cardW,
          height: cardH,
          color: rgb(1, 1, 1),
          borderColor: rgb(0.82, 0.87, 0.92),
          borderWidth: 1,
        });
        page.drawRectangle({
          x: cx,
          y: cyTop - 46,
          width: cardW,
          height: 46,
          color: rgb(0.96, 0.98, 0.99),
        });
        page.drawText(
          asciiSafe(`#${entry.ev.itemNo}  ${entry.ev.code}  |  ${formatDateId(entry.ev.date)}`),
          {
            x: cx + 10,
            y: cyTop - 16,
            size: 8.5,
            font: helvBold,
            color: rgb(0.05, 0.16, 0.28),
          },
        );
        page.drawText(asciiSafe(formatIdr(entry.ev.amount)), {
          x: cx + cardW - 10 - helvBold.widthOfTextAtSize(asciiSafe(formatIdr(entry.ev.amount)), 8.5),
          y: cyTop - 16,
          size: 8.5,
          font: helvBold,
          color: rgb(0.03, 0.45, 0.68),
        });
        page.drawText(asciiSafe(trunc(entry.ev.title, 44)), {
          x: cx + 10,
          y: cyTop - 34,
          size: 8,
          font: helvReg,
          color: rgb(0.32, 0.4, 0.48),
        });

        // Embed real receipt image aspect-ratio-fitted inside card body
        const boxX = cx + 8;
        const boxY = cyBottom + 8;
        const boxW = cardW - 16;
        const boxH = cardH - 60;
        try {
          const isPng =
            entry.mime.includes("png") ||
            (entry.bytes.length >= 4 && entry.bytes[0] === 0x89 && entry.bytes[1] === 0x50);
          const embedded = isPng
            ? await pdfDoc.embedPng(entry.bytes)
            : await pdfDoc.embedJpg(entry.bytes);
          const scale = Math.min(boxW / embedded.width, boxH / embedded.height);
          const drawW = embedded.width * scale;
          const drawH = embedded.height * scale;
          page.drawImage(embedded, {
            x: boxX + (boxW - drawW) / 2,
            y: boxY + (boxH - drawH) / 2,
            width: drawW,
            height: drawH,
          });
        } catch {
          page.drawText("Preview gambar tidak dapat dirender otomatis.", {
            x: boxX + 12,
            y: boxY + boxH / 2,
            size: 8.5,
            font: helvReg,
            color: rgb(0.55, 0.2, 0.2),
          });
        }
      }

      // Footer
      page.drawText(asciiSafe(`Ref: ${docRef}  |  Lampiran Bukti Digital Odoo 20 ERP`), {
        x: 28,
        y: 18,
        size: 8,
        font: helvReg,
        color: rgb(0.45, 0.53, 0.61),
      });
    }

    // Merge any PDF-type receipt attachments right at the end of the master PDF!
    for (const pe of pdfEvidence) {
      try {
        const src = await PDFDocument.load(pe.bytes, { ignoreEncryption: true });
        const indices = src.getPageIndices().slice(0, 6);
        const copied = await pdfDoc.copyPages(src, indices);
        for (const cp of copied) {
          pdfDoc.addPage(cp);
          mergedPdfPagesAdded += 1;
        }
      } catch {
        // Non-fatal if a specific vendor PDF uses unsupported encryption
      }
    }
  }

  const pdfBytes = await pdfDoc.save();
  const slugTarget = (partnerFilter || accountQuery || journalCode || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  const slugSuffix = slugTarget ? `-${slugTarget}` : "";
  const baseName = `PILARK-${docRefPrefix}${slugSuffix}-${refDate}`;

  return {
    pdfBytes,
    previewPngBytes,
    pdfFilename: `${baseName}.pdf`,
    pngFilename: `${baseName}-Summary.png`,
    reportTitle,
    itemCount: ledgerItems.length,
    totalAmountIdr: grandTotal,
    withReceiptCount,
    receiptPagesAdded,
    mergedPdfPagesAdded,
    ledgerPageCount: totalLedgerPages,
    summaryText:
      `${reportTitle} (${ledgerItems.length} baris, total ${formatIdr(grandTotal)}${customSummarySuffix}${withReceiptCount > 0 ? `, ${withReceiptCount}/${ledgerItems.length} ada lampiran` : ""}).`,
  };
}

export interface FlexibleCustomPdfOptions {
  title: string;
  subtitle?: string | null;
  kicker?: string | null;
  divisionLabel?: string | null;
  columns: Array<{ label: string; align?: "left" | "right" | "center"; widthPct?: number }>;
  rows: string[][];
  kpis?: Array<{ label: string; value: string; sub?: string }>;
  summaryFooter?: { label: string; value: string; note?: string } | null;
  notes?: string[];
  includeSignature?: boolean;
  signers?: Array<{ role: string; name: string; title: string }>;
  filenameSlug?: string | null;
}

export async function generateFlexibleCustomPdf(
  adminDb: SupabaseClient,
  opts: FlexibleCustomPdfOptions,
): Promise<{ pdfBytes: Uint8Array; previewPngBytes: Uint8Array; pdfFilename: string; pageCount: number }> {
  const { dateLabel, refDate } = getJakartaMeta();
  const fontBuffers = await ensureResvgAndFonts(adminDb);
  const title = String(opts.title || "Laporan Khusus PILARK Composites").trim();
  const subtitle = String(opts.subtitle || `Disusun langsung dari data live ERP & CMS PILARK · ${dateLabel}`).trim();
  const kicker = String(opts.kicker || "PILARK COMPOSITES · CUSTOM EXECUTIVE REPORT").toUpperCase().trim();
  const division = String(opts.divisionLabel || "Executive Control Division").trim();
  const docRef = `PILARK/CUSTOM/${refDate}`;

  const colsRaw = Array.isArray(opts.columns) && opts.columns.length > 0
    ? opts.columns.slice(0, 7)
    : [{ label: "ITEM" }, { label: "KETERANGAN" }, { label: "NILAI", align: "right" as const }];
  const totalPct = colsRaw.reduce((s, c) => s + (Number(c.widthPct) > 0 ? Number(c.widthPct) : 0), 0);
  const defaultPct = totalPct > 0 ? 0 : 100 / colsRaw.length;
  const cols = colsRaw.map((c) => {
    const pct = totalPct > 0 ? ((Number(c.widthPct) || 10) / totalPct) * 100 : defaultPct;
    return {
      label: String(c.label || "").toUpperCase(),
      align: (c.align === "right" || c.align === "center" ? c.align : "left") as "left" | "right" | "center",
      pct,
    };
  });

  const rows = Array.isArray(opts.rows)
    ? opts.rows.map((r) => (Array.isArray(r) ? r.map((cell) => String(cell ?? "")) : [String(r ?? "")]))
    : [];
  const kpis = Array.isArray(opts.kpis) ? opts.kpis.slice(0, 4) : [];
  const notes = Array.isArray(opts.notes) ? opts.notes.map((n) => String(n || "").trim()).filter(Boolean).slice(0, 8) : [];
  const includeSignature = opts.includeSignature === true;
  const signers = Array.isArray(opts.signers) && opts.signers.length > 0
    ? opts.signers.slice(0, 3)
    : [
        { role: "DISIAPKAN OLEH", name: "Clara", title: "Finance Controller · PILARK Composites" },
        { role: "DIPERIKSA OLEH", name: "Finance Manager", title: "PT Panca Integra Laguna Reksa" },
        { role: "DISETUJUI OLEH", name: "Director", title: "PT Panca Integra Laguna Reksa" },
      ];

  const hasKpis = kpis.length > 0;
  const firstPageCap = hasKpis ? 19 : 22;
  const contPageCap = 25;
  const pages: Array<{ rows: string[][]; startIdx: number }> = [];
  if (rows.length === 0) {
    pages.push({ rows: [], startIdx: 0 });
  } else {
    pages.push({ rows: rows.slice(0, firstPageCap), startIdx: 0 });
    let idx = firstPageCap;
    while (idx < rows.length) {
      pages.push({ rows: rows.slice(idx, idx + contPageCap), startIdx: idx });
      idx += contPageCap;
    }
  }

  const totalPages = pages.length;
  const tableX = 70;
  const tableW = PAGE_W - 140; // 1514
  const colRects: Array<{ x: number; w: number; label: string; align: "left" | "right" | "center" }> = [];
  let cxAcc = tableX;
  cols.forEach((c, i) => {
    const w = i === cols.length - 1 ? tableX + tableW - cxAcc : Math.round((c.pct / 100) * tableW);
    colRects.push({ x: cxAcc, w, label: c.label, align: c.align });
    cxAcc += w;
  });

  const buildPageSvg = (pageIdx: number): string => {
    const isFirst = pageIdx === 0;
    const isLast = pageIdx === totalPages - 1;
    const pageRows = pages[pageIdx].rows;
    const p: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_W}" height="${PAGE_H}" viewBox="0 0 ${PAGE_W} ${PAGE_H}">`,
      `<defs>
        <linearGradient id="navyGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#071625"/><stop offset="55%" stop-color="#0D253E"/><stop offset="100%" stop-color="#113152"/>
        </linearGradient>
        <linearGradient id="goldRule" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#B08B42"/><stop offset="50%" stop-color="#DEC07C"/><stop offset="100%" stop-color="#08A6E8"/>
        </linearGradient>
      </defs>`,
      `<rect width="${PAGE_W}" height="${PAGE_H}" fill="#FFFFFF"/>`,
    ];

    let curY = 0;
    if (isFirst) {
      p.push(
        `<rect x="0" y="0" width="${PAGE_W}" height="196" fill="url(#navyGrad)"/>`,
        `<rect x="0" y="196" width="${PAGE_W}" height="5" fill="url(#goldRule)"/>`,
        renderPilarkEmblemSvg(70, 52, 92),
        `<text x="186" y="80" font-family="Liberation Sans" font-size="16" font-weight="700" letter-spacing="3.2" fill="#D4B36A">PT PANCA INTEGRA LAGUNA REKSA</text>`,
        `<text x="186" y="120" font-family="Liberation Sans" font-size="35" font-weight="700" fill="#FFFFFF">PILARK COMPOSITES</text>`,
        `<text x="186" y="148" font-family="Liberation Sans" font-size="15.5" font-weight="400" fill="#9BC0DC">${escXml(division)}  ·  Executive Custom Report</text>`,
        `<text x="1584" y="84" text-anchor="end" font-family="Liberation Sans" font-size="15" font-weight="700" fill="#FFFFFF">Ref: ${escXml(docRef)}</text>`,
        `<text x="1584" y="110" text-anchor="end" font-family="Liberation Sans" font-size="14" font-weight="400" fill="#B5D0E6">Dicetak: ${escXml(dateLabel)}</text>`,
        `<text x="1584" y="136" text-anchor="end" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#38BDF8">● LIVE DATA PILARK ERP/CMS</text>`,
        `<text x="70" y="246" font-family="Liberation Sans" font-size="13.5" font-weight="700" letter-spacing="2.2" fill="#A68238">${escXml(kicker)}</text>`,
        `<text x="70" y="290" font-family="Liberation Sans" font-size="32" font-weight="700" fill="#0A1E33">${escXml(trunc(title, 66))}</text>`,
        `<text x="70" y="320" font-family="Liberation Sans" font-size="15" font-weight="400" fill="#52667A">${escXml(trunc(subtitle, 150))}</text>`,
        `<line x1="70" y1="340" x2="${PAGE_W - 70}" y2="340" stroke="#E2E8F0" stroke-width="1.5"/>`,
      );
      curY = 362;

      if (hasKpis) {
        const gap = 20;
        const cardW = Math.floor((tableW - gap * (kpis.length - 1)) / kpis.length);
        const accents = ["#0B2540", "#08A6E8", "#10B981", "#C5A25D"];
        kpis.forEach((k, idx) => {
          const kx = tableX + idx * (cardW + gap);
          p.push(
            `<rect x="${kx}" y="${curY}" width="${cardW}" height="118" rx="12" fill="#FFFFFF" stroke="#DCE5EF" stroke-width="1.4"/>`,
            `<rect x="${kx}" y="${curY}" width="${cardW}" height="6" rx="3" fill="${accents[idx % accents.length]}"/>`,
            `<text x="${kx + 20}" y="${curY + 32}" font-family="Liberation Sans" font-size="12" font-weight="700" letter-spacing="1.3" fill="#64748B">${escXml(trunc(k.label.toUpperCase(), 26))}</text>`,
            `<text x="${kx + 20}" y="${curY + 74}" font-family="Liberation Sans" font-size="${String(k.value).length > 18 ? 21 : 26}" font-weight="700" fill="#0B1F33">${escXml(trunc(k.value, 28))}</text>`,
            `<text x="${kx + 20}" y="${curY + 100}" font-family="Liberation Sans" font-size="13" font-weight="400" fill="#5A6E82">${escXml(trunc(k.sub || "", 34))}</text>`,
          );
        });
        curY += 140;
      }
    } else {
      p.push(
        `<rect x="0" y="0" width="${PAGE_W}" height="132" fill="url(#navyGrad)"/>`,
        `<rect x="0" y="132" width="${PAGE_W}" height="4" fill="url(#goldRule)"/>`,
        renderPilarkEmblemSvg(70, 30, 72),
        `<text x="160" y="56" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="2.2" fill="#D4B36A">PILARK COMPOSITES  ·  LANJUTAN LAPORAN</text>`,
        `<text x="160" y="92" font-family="Liberation Sans" font-size="24" font-weight="700" fill="#FFFFFF">${escXml(trunc(title, 58))}</text>`,
        `<text x="1584" y="60" text-anchor="end" font-family="Liberation Sans" font-size="14" font-weight="700" fill="#FFFFFF">Ref: ${escXml(docRef)}</text>`,
        `<text x="1584" y="88" text-anchor="end" font-family="Liberation Sans" font-size="13" font-weight="400" fill="#B5D0E6">Halaman ${pageIdx + 1} dari ${totalPages} · ${escXml(dateLabel)}</text>`,
      );
      curY = 164;
    }

    // Table Header
    const tableTop = curY;
    const headH = 48;
    const rowH = 62;
    p.push(
      `<rect x="${tableX}" y="${tableTop}" width="${tableW}" height="${headH}" rx="10" fill="#0B2239"/>`,
      `<rect x="${tableX}" y="${tableTop + headH - 10}" width="${tableW}" height="10" fill="#0B2239"/>`,
    );
    colRects.forEach((col, ci) => {
      const anchor = col.align === "right" ? "end" : col.align === "center" ? "middle" : "start";
      const tx = col.align === "right" ? col.x + col.w - 16 : col.align === "center" ? col.x + col.w / 2 : col.x + 16;
      const fill = ci === colRects.length - 1 && col.align === "right" ? "#E6C983" : "#E2E8F0";
      p.push(
        `<text x="${tx}" y="${tableTop + 30}" text-anchor="${anchor}" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="0.9" fill="${fill}">${escXml(trunc(col.label, Math.max(8, Math.floor(col.w / 11))))}</text>`,
      );
    });
    curY = tableTop + headH;

    pageRows.forEach((r, ri) => {
      const bg = ri % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
      p.push(
        `<rect x="${tableX}" y="${curY}" width="${tableW}" height="${rowH}" fill="${bg}"/>`,
        `<line x1="${tableX}" y1="${curY + rowH}" x2="${tableX + tableW}" y2="${curY + rowH}" stroke="#E5ECF3" stroke-width="1"/>`,
      );
      colRects.forEach((col, ci) => {
        const val = String(r[ci] ?? "");
        const anchor = col.align === "right" ? "end" : col.align === "center" ? "middle" : "start";
        const tx = col.align === "right" ? col.x + col.w - 16 : col.align === "center" ? col.x + col.w / 2 : col.x + 16;
        const maxChars = Math.max(10, Math.floor((col.w - 26) / 8.8));
        const isBold = ci === 0 || (ci === colRects.length - 1 && col.align === "right");
        p.push(
          `<text x="${tx}" y="${curY + 37}" text-anchor="${anchor}" font-family="Liberation Sans" font-size="14.5" font-weight="${isBold ? "700" : "400"}" fill="${isBold ? "#0A1E33" : "#1E3347"}">${escXml(trunc(val, maxChars))}</text>`,
        );
      });
      curY += rowH;
    });

    p.push(`<rect x="${tableX}" y="${tableTop}" width="${tableW}" height="${curY - tableTop}" rx="10" fill="none" stroke="#CBD8E6" stroke-width="1.3"/>`);

    if (isLast && opts.summaryFooter && opts.summaryFooter.label) {
      const gtY = curY + 14;
      p.push(
        `<rect x="${tableX}" y="${gtY}" width="${tableW}" height="70" rx="10" fill="url(#navyGrad)"/>`,
        `<rect x="${tableX}" y="${gtY}" width="8" height="70" rx="4" fill="#C5A25D"/>`,
        `<text x="${tableX + 26}" y="${gtY + 30}" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1.5" fill="#E6C983">${escXml(opts.summaryFooter.label.toUpperCase())}</text>`,
        `<text x="${tableX + 26}" y="${gtY + 52}" font-family="Liberation Sans" font-size="13.5" font-weight="400" fill="#A9C6DE">${escXml(trunc(opts.summaryFooter.note || `${rows.length} baris data`, 96))}</text>`,
        `<text x="${tableX + tableW - 22}" y="${gtY + 46}" text-anchor="end" font-family="Liberation Sans" font-size="26" font-weight="700" fill="#FFFFFF">${escXml(opts.summaryFooter.value)}</text>`,
      );
      curY = gtY + 70;
    }

    if (isLast && notes.length > 0 && curY + 48 + notes.length * 24 < PAGE_H - 110) {
      const ny = curY + 16;
      const nh = 38 + notes.length * 24;
      p.push(
        `<rect x="${tableX}" y="${ny}" width="${tableW}" height="${nh}" rx="10" fill="#F8FAFC" stroke="#DCE5EF" stroke-width="1.2"/>`,
        `<text x="${tableX + 22}" y="${ny + 24}" font-family="Liberation Sans" font-size="11.5" font-weight="700" letter-spacing="1.3" fill="#475569">CATATAN EKSEKUTIF</text>`,
      );
      notes.forEach((n, i) => {
        p.push(
          `<text x="${tableX + 22}" y="${ny + 48 + i * 24}" font-family="Liberation Sans" font-size="13.5" font-weight="400" fill="#1E3347">• ${escXml(trunc(n, 130))}</text>`,
        );
      });
      curY = ny + nh;
    }

    if (isLast && includeSignature && curY + 210 < PAGE_H - 96) {
      const sigY = Math.max(curY + 24, PAGE_H - 310);
      const boxW = Math.floor((tableW - 20 * (signers.length - 1)) / signers.length);
      signers.forEach((s, i) => {
        const sx = tableX + i * (boxW + 20);
        p.push(
          `<rect x="${sx}" y="${sigY}" width="${boxW}" height="186" rx="10" fill="#FAFCFE" stroke="#DCE5EF" stroke-width="1.2"/>`,
          `<text x="${sx + 20}" y="${sigY + 28}" font-family="Liberation Sans" font-size="11" font-weight="700" letter-spacing="1.2" fill="#64748B">${escXml(s.role)}</text>`,
          `<line x1="${sx + 20}" y1="${sigY + 124}" x2="${sx + boxW - 20}" y2="${sigY + 124}" stroke="#94A3B8" stroke-width="1.2" stroke-dasharray="4 4"/>`,
          `<text x="${sx + 20}" y="${sigY + 150}" font-family="Liberation Sans" font-size="15.5" font-weight="700" fill="#0B1F33">${escXml(s.name)}</text>`,
          `<text x="${sx + 20}" y="${sigY + 171}" font-family="Liberation Sans" font-size="12.5" font-weight="400" fill="#64748B">${escXml(s.title)}</text>`,
        );
      });
    }

    p.push(
      `<line x1="70" y1="${PAGE_H - 84}" x2="${PAGE_W - 70}" y2="${PAGE_H - 84}" stroke="#DCE5EF" stroke-width="1.4"/>`,
      `<text x="70" y="${PAGE_H - 52}" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#334155">PT Panca Integra Laguna Reksa (PILARK Composites)</text>`,
      `<text x="70" y="${PAGE_H - 32}" font-family="Liberation Sans" font-size="12" font-weight="400" fill="#7B8EA3">Dokumen Internal PILARK · Disusun Otomatis dari Data Live</text>`,
      `<text x="${PAGE_W - 70}" y="${PAGE_H - 44}" text-anchor="end" font-family="Liberation Sans" font-size="13.5" font-weight="700" fill="#0B2239">Halaman ${pageIdx + 1} dari ${totalPages}</text>`,
      `</svg>`,
    );
    return p.join("\n");
  };

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(title);
  pdfDoc.setAuthor("PT Panca Integra Laguna Reksa (PILARK Composites)");
  pdfDoc.setCreator("PILARK Composites Custom Executive PDF Engine");

  let firstPng: Uint8Array | null = null;
  const maxPages = Math.min(totalPages, 4);
  for (let i = 0; i < maxPages; i++) {
    const svg = buildPageSvg(i);
    const png = renderSvgToPng(svg, fontBuffers, i === 0 ? 1280 : 1160);
    if (i === 0) firstPng = png;
    const embedded = await pdfDoc.embedPng(png);
    const pg = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
    pg.drawImage(embedded, { x: 0, y: 0, width: A4_PT_W, height: A4_PT_H });
  }

  const pdfBytes = await pdfDoc.save();
  const slug = String(opts.filenameSlug || title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32) || "report";
  return {
    pdfBytes,
    previewPngBytes: firstPng || new Uint8Array(),
    pdfFilename: `PILARK-${slug}-${refDate}.pdf`,
    pageCount: maxPages,
  };
}

