// ============================================================================
// PILARK Composites — Universal 8-Department Executive Visual PNG & A4 PDF Engine
// ============================================================================
// Equips EVERY PILARK AI Department Head (Aria/COO, Clara/Finance, Rama/Sales,
// Nadia/CS, Dara/Ops, Sinta/Admin-GA, Kai/R&D, Maya/Social-Brand) to render
// McKinsey / Big-4 / Private Banking grade live executive dashboards as BOTH
// crisp 1654x2339 HD PNG previews AND official multi-page A4 PDF documents!
// ============================================================================

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { initWasm, Resvg } from "https://esm.sh/@resvg/resvg-wasm@2.6.2";
import { PDFDocument } from "https://esm.sh/pdf-lib@1.17.1";
import { normalizeOdooRecords, odooJson2 } from "./odoo-client.ts";

export type UniversalExecutiveReportType =
  | "executive_briefing"
  | "sales_pipeline"
  | "sales_commercial"
  | "social_branding"
  | "ops_inventory_procurement"
  | "cs_communication"
  | "admin_documents"
  | "finance_snapshot"
  | "rd_catalog_schedule";

interface KpiCardSpec {
  label: string;
  value: string;
  sub: string;
  accent: string;
}

interface MixSegmentSpec {
  name: string;
  pct: number;
  detail: string;
}

interface LedgerRowSpec {
  col1Main: string;
  col1Sub?: string;
  col2Badge: string;
  col3Title: string;
  col3Sub: string;
  col4Text: string;
  col5Pill: string;
  col5Tone: "emerald" | "sky" | "amber" | "rose" | "slate" | "navy";
  col6Value: string;
}

interface ExecutiveDocumentSpec {
  reportType: UniversalExecutiveReportType;
  divisionLabel: string;
  docRefPrefix: string;
  kicker: string;
  title: string;
  subtitle: string;
  dataSourceBadge: string;
  preparedByName: string;
  preparedByTitle: string;
  reviewedByName: string;
  reviewedByTitle: string;
  kpis: KpiCardSpec[];
  mixTitle: string;
  mixSegments: MixSegmentSpec[];
  tableHeaders: [string, string, string, string, string, string];
  rows: LedgerRowSpec[];
  grandTotalKicker: string;
  grandTotalSub: string;
  grandTotalValue: string;
  summaryText: string;
}

export interface UniversalReportResult {
  pdfBytes: Uint8Array;
  previewPngBytes: Uint8Array;
  pdfFilename: string;
  pngFilename: string;
  reportTitle: string;
  itemCount: number;
  pageCount: number;
  summaryText: string;
}

const PAGE_W = 1654;
const PAGE_H = 2339;
const A4_PT_W = 595.28;
const A4_PT_H = 841.89;
const MIX_COLORS = ["#0B2540", "#08A6E8", "#C5A25D", "#10B981", "#64748B"];

let wasmReady = false;
let cachedFonts: Uint8Array[] | null = null;

async function ensureResvgFonts(adminDb: SupabaseClient): Promise<Uint8Array[]> {
  if (!wasmReady) {
    try {
      const wasmRes = await fetch("https://esm.sh/@resvg/resvg-wasm@2.6.2/index_bg.wasm");
      if (!wasmRes.ok) throw new Error(`Failed to fetch resvg WASM (${wasmRes.status})`);
      await initWasm(new Uint8Array(await wasmRes.arrayBuffer()));
    } catch (err) {
      if (!/already\s+initialized/i.test(String(err))) throw err;
    }
    wasmReady = true;
  }
  if (!cachedFonts) {
    const [regRes, boldRes] = await Promise.all([
      adminDb.storage.from("accounting-ai").download("fonts/LiberationSans-Regular.ttf"),
      adminDb.storage.from("accounting-ai").download("fonts/LiberationSans-Bold.ttf"),
    ]);
    const list: Uint8Array[] = [];
    if (regRes.data) list.push(new Uint8Array(await regRes.data.arrayBuffer()));
    if (boldRes.data) list.push(new Uint8Array(await boldRes.data.arrayBuffer()));
    if (!list.length) throw new Error("PILARK Storage fonts/LiberationSans-*.ttf not found.");
    cachedFonts = list;
  }
  return cachedFonts;
}

function escXml(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function trunc(s: unknown, max: number): string {
  const str = String(s ?? "").replace(/\s+/g, " ").trim();
  return str.length <= max ? str : str.slice(0, Math.max(1, max - 1)).trimEnd() + "...";
}

function formatIdr(n: number): string {
  const v = Number(n || 0);
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000_000) {
    return `${v < 0 ? "-" : ""}Rp ${(abs / 1_000_000_000_000).toFixed(2).replace(".", ",")} T`;
  }
  if (abs >= 1_000_000_000) {
    return `${v < 0 ? "-" : ""}Rp ${(abs / 1_000_000_000).toFixed(2).replace(".", ",")} M`;
  }
  const formatted = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Math.round(abs));
  return `${v < 0 ? "-" : ""}Rp ${formatted}`;
}

function formatIdrFull(n: number): string {
  const v = Number(n || 0);
  const formatted = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Math.round(Math.abs(v)));
  return `${v < 0 ? "-" : ""}Rp ${formatted}`;
}

function parseNumericValue(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const s = String(v ?? "").trim();
  if (!s) return 0;
  const cleaned = s.replace(/[^\d.,-]/g, "");
  if (!cleaned) return 0;
  // Indonesian thousands separator handling
  const dots = (cleaned.match(/\./g) || []).length;
  const commas = (cleaned.match(/,/g) || []).length;
  if (dots >= 1 && commas === 0 && /\.\d{3}$/.test(cleaned)) {
    return Number(cleaned.replace(/\./g, "")) || 0;
  }
  return Number(cleaned.replace(/,/g, "")) || 0;
}

function formatDateShort(iso: string | null | undefined): string {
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

function toneColors(tone: LedgerRowSpec["col5Tone"]): { bg: string; fg: string; br: string } {
  switch (tone) {
    case "emerald":
      return { bg: "#ECFDF5", fg: "#065F46", br: "#A7F3D0" };
    case "sky":
      return { bg: "#E0F2FE", fg: "#075985", br: "#7DD3FC" };
    case "amber":
      return { bg: "#FEF3C7", fg: "#92400E", br: "#F5D08A" };
    case "rose":
      return { bg: "#FEF2F2", fg: "#991B1B", br: "#FECACA" };
    case "navy":
      return { bg: "#E8F0F8", fg: "#0B2540", br: "#B8CCE0" };
    default:
      return { bg: "#F1F5F9", fg: "#334155", br: "#CBD5E1" };
  }
}

function renderPilarkEmblemSvg(x: number, y: number, size: number): string {
  const scale = size / 512;
  return `<g transform="translate(${x},${y}) scale(${scale.toFixed(5)})">
    <rect x="12" y="12" width="488" height="488" rx="105" fill="#0B2239" stroke="#1E4B72" stroke-width="10"/>
    <path fill="#FFFFFF" d="M91 336V180l62-53h215l53 42v70l-56 41H169l48-46h125l19-16v-31l-19-15H173l-21 20v144H91z"/>
    <rect x="126" y="417" width="260" height="28" rx="14" fill="#08A6E8"/>
  </g>`;
}

function renderExecutivePageSvg(opts: {
  spec: ExecutiveDocumentSpec;
  pageNum: number;
  totalPages: number;
  docRef: string;
  dateLabel: string;
  rows: LedgerRowSpec[];
  startIndex: number;
  includeSignOff: boolean;
}): string {
  const { spec, pageNum, totalPages, docRef, dateLabel, rows, startIndex, includeSignOff } = opts;
  const isFirst = pageNum === 1;
  const isLast = pageNum === totalPages;

  const parts: string[] = [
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
  ];

  if (isFirst) {
    parts.push(
      `<rect x="0" y="0" width="${PAGE_W}" height="206" fill="url(#navyGrad)"/>`,
      `<rect x="0" y="206" width="${PAGE_W}" height="5" fill="url(#goldRule)"/>`,
      renderPilarkEmblemSvg(70, 56, 94),
      `<text x="188" y="84" font-family="Liberation Sans" font-size="16" font-weight="700" letter-spacing="3.2" fill="#D4B36A">PT PANCA INTEGRA LAGUNA REKSA</text>`,
      `<text x="188" y="124" font-family="Liberation Sans" font-size="36" font-weight="700" fill="#FFFFFF">PILARK COMPOSITES</text>`,
      `<text x="188" y="152" font-family="Liberation Sans" font-size="16" font-weight="400" fill="#9BC0DC">${escXml(spec.divisionLabel)}</text>`,

      `<rect x="1238" y="48" width="346" height="32" rx="16" fill="#133554" stroke="#C5A25D" stroke-width="1.4"/>`,
      `<text x="1411" y="69" text-anchor="middle" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="1.6" fill="#E6C983">CONFIDENTIAL · EXECUTIVE BRIEF</text>`,
      `<text x="1584" y="110" text-anchor="end" font-family="Liberation Sans" font-size="15" font-weight="700" fill="#FFFFFF">Ref: ${escXml(docRef)}</text>`,
      `<text x="1584" y="135" text-anchor="end" font-family="Liberation Sans" font-size="14" font-weight="400" fill="#B5D0E6">Dicetak: ${escXml(dateLabel)}</text>`,
      `<text x="1584" y="159" text-anchor="end" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#38BDF8">● ${escXml(spec.dataSourceBadge)}</text>`,

      // Title block
      `<text x="70" y="256" font-family="Liberation Sans" font-size="14" font-weight="700" letter-spacing="2.4" fill="#A68238">${escXml(spec.kicker)}</text>`,
      `<text x="70" y="302" font-family="Liberation Sans" font-size="34" font-weight="700" fill="#0A1E33">${escXml(trunc(spec.title, 66))}</text>`,
      `<text x="70" y="332" font-family="Liberation Sans" font-size="15.5" font-weight="400" fill="#52667A">${escXml(trunc(spec.subtitle, 150))}</text>`,
      `<line x1="70" y1="352" x2="${PAGE_W - 70}" y2="352" stroke="#E2E8F0" stroke-width="1.5"/>`,
    );

    // 4 Executive KPI Cards
    const cardW = 362;
    const cardGap = 22;
    spec.kpis.slice(0, 4).forEach((c, idx) => {
      const cx = 70 + idx * (cardW + cardGap);
      const cy = 372;
      const valFont = c.value.length > 18 ? 21 : c.value.length > 14 ? 24 : 28;
      parts.push(
        `<g filter="url(#cardShadow)">`,
        `<rect x="${cx}" y="${cy}" width="${cardW}" height="126" rx="12" fill="#FFFFFF" stroke="#DCE5EF" stroke-width="1.4"/>`,
        `<rect x="${cx}" y="${cy}" width="${cardW}" height="6" rx="3" fill="${c.accent}"/>`,
        `</g>`,
        `<text x="${cx + 22}" y="${cy + 34}" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1.4" fill="#64748B">${escXml(c.label)}</text>`,
        `<text x="${cx + 22}" y="${cy + 78}" font-family="Liberation Sans" font-size="${valFont}" font-weight="700" fill="#0B1F33">${escXml(trunc(c.value, 24))}</text>`,
        `<text x="${cx + 22}" y="${cy + 106}" font-family="Liberation Sans" font-size="13.5" font-weight="400" fill="#5A6E82">${escXml(trunc(c.sub, 36))}</text>`,
      );
    });

    // Mix / Distribution Bar
    parts.push(
      `<rect x="70" y="518" width="${PAGE_W - 140}" height="96" rx="12" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1.2"/>`,
      `<text x="94" y="544" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1.3" fill="#475569">${escXml(spec.mixTitle)}</text>`,
    );
    const barX = 94;
    const barY = 556;
    const barW = PAGE_W - 188;
    const barH = 14;
    parts.push(`<rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="7" fill="#E2E8F0"/>`);
    let accX = barX;
    spec.mixSegments.slice(0, 5).forEach((seg, i) => {
      if (seg.pct <= 0) return;
      const segW = Math.max(10, Math.round((seg.pct / 100) * barW));
      const clampedW = Math.min(segW, barX + barW - accX);
      if (clampedW > 0) {
        parts.push(
          `<rect x="${accX}" y="${barY}" width="${clampedW}" height="${barH}" rx="${i === 0 ? 7 : 0}" fill="${MIX_COLORS[i % MIX_COLORS.length]}"/>`,
        );
        accX += clampedW;
      }
    });
    const topSegs = spec.mixSegments.slice(0, 4);
    const legStep = Math.floor(barW / Math.max(1, topSegs.length));
    topSegs.forEach((seg, i) => {
      const lx = barX + i * legStep;
      const ly = 596;
      parts.push(
        `<circle cx="${lx + 6}" cy="${ly - 5}" r="5" fill="${MIX_COLORS[i % MIX_COLORS.length]}"/>`,
        `<text x="${lx + 18}" y="${ly}" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#1E293B">${escXml(trunc(seg.name, 19))} <tspan font-weight="400" fill="#64748B">(${seg.pct}% · ${escXml(trunc(seg.detail, 22))})</tspan></text>`,
      );
    });
  } else {
    parts.push(
      `<rect x="0" y="0" width="${PAGE_W}" height="132" fill="url(#navyGrad)"/>`,
      `<rect x="0" y="132" width="${PAGE_W}" height="4" fill="url(#goldRule)"/>`,
      renderPilarkEmblemSvg(70, 32, 68),
      `<text x="156" y="60" font-family="Liberation Sans" font-size="13" font-weight="700" letter-spacing="2.4" fill="#D4B36A">PILARK COMPOSITES · LANJUTAN LAPORAN EKSEKUTIF</text>`,
      `<text x="156" y="96" font-family="Liberation Sans" font-size="25" font-weight="700" fill="#FFFFFF">${escXml(trunc(spec.title, 62))}</text>`,
      `<text x="1584" y="64" text-anchor="end" font-family="Liberation Sans" font-size="14" font-weight="700" fill="#FFFFFF">Ref: ${escXml(docRef)}</text>`,
      `<text x="1584" y="92" text-anchor="end" font-family="Liberation Sans" font-size="13.5" font-weight="400" fill="#9BC0DC">Halaman ${pageNum} dari ${totalPages} · ${escXml(dateLabel)}</text>`,
    );
  }

  // Ledger Table Geometry (exact 1514px width, zero overlap!)
  const tableX = 70;
  const tableW = PAGE_W - 140;
  const tableTop = isFirst ? 636 : 164;
  const headH = 50;
  const rowH = 74;

  const cNo = tableX; // 54
  const c1 = tableX + 54; // 152
  const c2 = tableX + 206; // 118
  const c3 = tableX + 324; // 560
  const c4 = tableX + 884; // 210
  const c5 = tableX + 1094; // 162
  const c6Right = tableX + tableW - 22; // right aligned inside last 258px

  const [h1, h2, h3, h4, h5, h6] = spec.tableHeaders;

  parts.push(
    `<rect x="${tableX}" y="${tableTop}" width="${tableW}" height="${headH}" rx="10" fill="#0B2239"/>`,
    `<rect x="${tableX}" y="${tableTop + headH - 10}" width="${tableW}" height="10" fill="#0B2239"/>`,
    `<text x="${cNo + 27}" y="${tableTop + 31}" text-anchor="middle" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1" fill="#E2E8F0">NO</text>`,
    `<text x="${c1 + 10}" y="${tableTop + 31}" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1" fill="#E2E8F0">${escXml(h1)}</text>`,
    `<text x="${c2 + 59}" y="${tableTop + 31}" text-anchor="middle" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1" fill="#E2E8F0">${escXml(h2)}</text>`,
    `<text x="${c3 + 12}" y="${tableTop + 31}" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1" fill="#E2E8F0">${escXml(h3)}</text>`,
    `<text x="${c4 + 12}" y="${tableTop + 31}" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1" fill="#E2E8F0">${escXml(h4)}</text>`,
    `<text x="${c5 + 81}" y="${tableTop + 31}" text-anchor="middle" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1" fill="#E2E8F0">${escXml(h5)}</text>`,
    `<text x="${c6Right}" y="${tableTop + 31}" text-anchor="end" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1" fill="#E6C983">${escXml(h6)}</text>`,
  );

  let curY = tableTop + headH;
  if (rows.length === 0) {
    parts.push(
      `<rect x="${tableX}" y="${curY}" width="${tableW}" height="96" fill="#FAFCFE"/>`,
      `<text x="${tableX + tableW / 2}" y="${curY + 54}" text-anchor="middle" font-family="Liberation Sans" font-size="16" font-weight="400" fill="#64748B">Belum ada data transaksi tercatat pada filter ini saat laporan dicetak.</text>`,
    );
    curY += 96;
  } else {
    rows.forEach((r, idx) => {
      const num = startIndex + idx + 1;
      const bg = idx % 2 === 0 ? "#FFFFFF" : "#F8FAFC";
      const tc = toneColors(r.col5Tone);
      parts.push(
        `<rect x="${tableX}" y="${curY}" width="${tableW}" height="${rowH}" fill="${bg}"/>`,
        `<line x1="${tableX}" y1="${curY + rowH}" x2="${tableX + tableW}" y2="${curY + rowH}" stroke="#E5ECF3" stroke-width="1"/>`,
        // No
        `<text x="${cNo + 27}" y="${curY + 42}" text-anchor="middle" font-family="Liberation Sans" font-size="14.5" font-weight="700" fill="#64748B">${num}</text>`,
        // Col 1
        `<text x="${c1 + 10}" y="${r.col1Sub ? curY + 34 : curY + 42}" font-family="Liberation Sans" font-size="14" font-weight="700" fill="#0F1F30">${escXml(trunc(r.col1Main, 16))}</text>`,
        r.col1Sub
          ? `<text x="${c1 + 10}" y="${curY + 54}" font-family="Liberation Sans" font-size="12" font-weight="400" fill="#64748B">${escXml(trunc(r.col1Sub, 18))}</text>`
          : "",
        // Col 2 badge
        `<rect x="${c2 + 10}" y="${curY + 23}" width="98" height="28" rx="6" fill="#EEF4FA" stroke="#D3E0EC" stroke-width="1"/>`,
        `<text x="${c2 + 59}" y="${curY + 41.5}" text-anchor="middle" font-family="Liberation Sans" font-size="12" font-weight="700" fill="#0D2C4A">${escXml(trunc(r.col2Badge, 13))}</text>`,
        // Col 3 main + sub
        `<text x="${c3 + 12}" y="${curY + 33}" font-family="Liberation Sans" font-size="15" font-weight="700" fill="#0A1E33">${escXml(trunc(r.col3Title, 50))}</text>`,
        `<text x="${c3 + 12}" y="${curY + 56}" font-family="Liberation Sans" font-size="12.8" font-weight="400" fill="#5A6F84">${escXml(trunc(r.col3Sub, 58))}</text>`,
        // Col 4
        `<text x="${c4 + 12}" y="${curY + 42}" font-family="Liberation Sans" font-size="14" font-weight="400" fill="#1E3347">${escXml(trunc(r.col4Text, 23))}</text>`,
        // Col 5 pill
        `<rect x="${c5 + 16}" y="${curY + 23}" width="130" height="28" rx="14" fill="${tc.bg}" stroke="${tc.br}" stroke-width="1.2"/>`,
        `<text x="${c5 + 81}" y="${curY + 41.5}" text-anchor="middle" font-family="Liberation Sans" font-size="11.5" font-weight="700" fill="${tc.fg}">${escXml(trunc(r.col5Pill, 15))}</text>`,
        // Col 6 value
        `<text x="${c6Right}" y="${curY + 43}" text-anchor="end" font-family="Liberation Sans" font-size="15.5" font-weight="700" fill="#091D31">${escXml(trunc(r.col6Value, 22))}</text>`,
      );
      curY += rowH;
    });
  }

  parts.push(
    `<rect x="${tableX}" y="${tableTop}" width="${tableW}" height="${curY - tableTop}" rx="10" fill="none" stroke="#CBD8E6" stroke-width="1.3"/>`,
  );

  if (isLast) {
    const gtY = curY + 14;
    parts.push(
      `<rect x="${tableX}" y="${gtY}" width="${tableW}" height="74" rx="10" fill="url(#navyGrad)"/>`,
      `<rect x="${tableX}" y="${gtY}" width="8" height="74" rx="4" fill="#C5A25D"/>`,
      `<text x="${tableX + 28}" y="${gtY + 32}" font-family="Liberation Sans" font-size="12.5" font-weight="700" letter-spacing="1.6" fill="#E6C983">${escXml(trunc(spec.grandTotalKicker, 74))}</text>`,
      `<text x="${tableX + 28}" y="${gtY + 56}" font-family="Liberation Sans" font-size="14" font-weight="400" fill="#A9C6DE">${escXml(trunc(spec.grandTotalSub, 92))}</text>`,
      `<text x="${c6Right}" y="${gtY + 48}" text-anchor="end" font-family="Liberation Sans" font-size="${spec.grandTotalValue.length > 18 ? 22 : 27}" font-weight="700" fill="#FFFFFF">${escXml(trunc(spec.grandTotalValue, 26))}</text>`,
    );
    curY = gtY + 74;

    if (includeSignOff) {
      const sigY = Math.max(curY + 26, PAGE_H - 320);
      const boxW = Math.floor((tableW - 40) / 3);
      const signers = [
        { role: "DISIAPKAN OLEH", name: spec.preparedByName, title: spec.preparedByTitle },
        { role: "DIPERIKSA OLEH", name: spec.reviewedByName, title: spec.reviewedByTitle },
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
      `<text x="${tableX + 24}" y="${subY + 31}" font-family="Liberation Sans" font-size="14" font-weight="700" fill="#334155">HALAMAN ${pageNum} (${rows.length} BARIS)  ·  Berlanjut ke halaman berikutnya »</text>`,
      `<text x="${c6Right}" y="${subY + 31}" text-anchor="end" font-family="Liberation Sans" font-size="14" font-weight="700" fill="#0B2239">Hal. ${pageNum}/${totalPages}</text>`,
    );
  }

  // Footer
  parts.push(
    `<line x1="70" y1="${PAGE_H - 86}" x2="${PAGE_W - 70}" y2="${PAGE_H - 86}" stroke="#DCE5EF" stroke-width="1.4"/>`,
    `<text x="70" y="${PAGE_H - 54}" font-family="Liberation Sans" font-size="13" font-weight="700" fill="#334155">PT Panca Integra Laguna Reksa (PILARK Composites)</text>`,
    `<text x="70" y="${PAGE_H - 34}" font-family="Liberation Sans" font-size="12" font-weight="400" fill="#7B8EA3">Dokumen Manajemen Internal Rahasia · ${escXml(spec.dataSourceBadge)}</text>`,
    `<text x="${PAGE_W - 70}" y="${PAGE_H - 46}" text-anchor="end" font-family="Liberation Sans" font-size="13.5" font-weight="700" fill="#0B2239">Halaman ${pageNum} dari ${totalPages}</text>`,
    `</svg>`,
  );
  return parts.join("\n");
}

function buildMixFromCounts(map: Map<string, { count: number; value?: number }>, useValue = false): MixSegmentSpec[] {
  const entries = Array.from(map.entries()).sort((a, b) =>
    useValue ? (b[1].value || 0) - (a[1].value || 0) : b[1].count - a[1].count,
  );
  const total = entries.reduce((s, [, v]) => s + (useValue ? v.value || 0 : v.count), 0);
  if (total <= 0) return [{ name: "Belum Ada Data", pct: 100, detail: "0 item" }];
  return entries.slice(0, 5).map(([name, v]) => {
    const metric = useValue ? v.value || 0 : v.count;
    return {
      name,
      pct: Math.max(1, Math.round((metric / total) * 100)),
      detail: useValue ? formatIdr(v.value || 0) : `${v.count} item`,
    };
  });
}

async function buildDocumentSpec(
  adminDb: SupabaseClient,
  reportType: UniversalExecutiveReportType,
  searchFilter?: string | null,
): Promise<ExecutiveDocumentSpec> {
  const filter = String(searchFilter || "").trim().toLowerCase();

  if (reportType === "sales_pipeline") {
    const [{ data: opps }, { data: accounts }, { data: candidates }] = await Promise.all([
      adminDb
        .from("sales_opportunities")
        .select("id, account_id, opportunity_name, product, application, stage, probability, estimated_pilark_value, project_value_idr, next_action, next_follow_up, sales_owner, updated_at")
        .order("updated_at", { ascending: false })
        .limit(80),
      adminDb.from("sales_accounts").select("id, company_name, city, industry").limit(300),
      adminDb
        .from("sales_prospect_candidates")
        .select("id, company_name, project_name, product, ai_score, review_status, project_value_idr, estimated_pilark_value")
        .order("ai_score", { ascending: false })
        .limit(30),
    ]);
    const accMap = new Map<string, any>((accounts || []).map((a: any) => [String(a.id), a]));
    let oppList = (opps || []) as any[];
    if (filter) {
      oppList = oppList.filter((o) => {
        const acc = accMap.get(String(o.account_id || ""));
        return `${o.opportunity_name || ""} ${o.product || ""} ${o.stage || ""} ${acc?.company_name || ""}`
          .toLowerCase()
          .includes(filter);
      });
    }
    const candList = (candidates || []) as any[];
    const totalPipe = oppList.reduce(
      (s, o) => s + (Number(o.project_value_idr || 0) || parseNumericValue(o.estimated_pilark_value)),
      0,
    );
    const weightedPipe = oppList.reduce(
      (s, o) =>
        s +
        ((Number(o.project_value_idr || 0) || parseNumericValue(o.estimated_pilark_value)) *
          Math.max(0, Math.min(100, Number(o.probability || 25)))) /
          100,
      0,
    );
    const stageMap = new Map<string, { count: number; value: number }>();
    for (const o of oppList) {
      const st = String(o.stage || "Discovery").trim();
      const val = Number(o.project_value_idr || 0) || parseNumericValue(o.estimated_pilark_value);
      const cur = stageMap.get(st) || { count: 0, value: 0 };
      cur.count += 1;
      cur.value += val;
      stageMap.set(st, cur);
    }

    const rows: LedgerRowSpec[] = oppList.slice(0, 36).map((o) => {
      const acc = accMap.get(String(o.account_id || ""));
      const val = Number(o.project_value_idr || 0) || parseNumericValue(o.estimated_pilark_value);
      const st = String(o.stage || "Discovery");
      const stLow = st.toLowerCase();
      const tone: LedgerRowSpec["col5Tone"] =
        stLow.includes("won") || stLow.includes("closing")
          ? "emerald"
          : stLow.includes("proposal") || stLow.includes("negotiation") || stLow.includes("quotation")
          ? "sky"
          : stLow.includes("lost")
          ? "rose"
          : "amber";
      return {
        col1Main: formatDateShort(o.next_follow_up || o.updated_at),
        col1Sub: `Prob. ${Number(o.probability || 0)}%`,
        col2Badge: trunc(o.product || "FRP", 12).toUpperCase(),
        col3Title: o.opportunity_name || acc?.company_name || "Prospek B2B",
        col3Sub: `${acc?.company_name || "Klien B2B"}${o.next_action ? ` · Next: ${o.next_action}` : ""}`,
        col4Text:
          o.sales_owner && !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(o.sales_owner).trim())
            ? String(o.sales_owner)
            : "Tim Sales PILARK",
        col5Pill: st.toUpperCase(),
        col5Tone: tone,
        col6Value: val > 0 ? formatIdr(val) : "Estimasi TBD",
      };
    });

    return {
      reportType,
      divisionLabel: "Commercial & Sales Strategy Division  ·  Pipeline Intelligence",
      docRefPrefix: "SALES-PIPE",
      kicker: "COMMERCIAL PIPELINE & B2B PROSPECTING REGISTER",
      title: filter ? `Pipeline Prospek Komersial — Filter "${searchFilter}"` : "Laporan Pipeline Prospek & Peluang Komersial B2B",
      subtitle: `Rekap peluang aktif CRM PILARK Composites · ${oppList.length} Opportunity Aktif · ${candList.length} Kandidat AI Finder · ${accMap.size} Akun Klien`,
      dataSourceBadge: "LIVE SYNC PILARK CRM",
      preparedByName: "Rama",
      preparedByTitle: "Sales Director · PILARK Composites",
      reviewedByName: "Aria",
      reviewedByTitle: "Chief of Staff · Executive Suite",
      kpis: [
        { label: "PELUANG AKTIF", value: `${oppList.length} Deals`, sub: `${candList.length} kandidat AI siap follow-up`, accent: "#0B2540" },
        { label: "NILAI PIPELINE", value: formatIdr(totalPipe), sub: "Estimasi total proyek aktif", accent: "#08A6E8" },
        { label: "WEIGHTED FORECAST", value: formatIdr(weightedPipe), sub: "Disesuaikan probabilitas closing", accent: "#10B981" },
        { label: "AKUN PERUSAHAAN", value: `${accMap.size} Klien`, sub: "Database akun B2B PILARK", accent: "#C5A25D" },
      ],
      mixTitle: "DISTRIBUSI PIPELINE BERDASARKAN TAHAPAN (STAGE)",
      mixSegments: buildMixFromCounts(stageMap, totalPipe > 0),
      tableHeaders: ["FOLLOW-UP", "PRODUK", "NAMA PELUANG & NEXT ACTION", "PIC SALES", "TAHAP", "ESTIMASI NILAI"],
      rows,
      grandTotalKicker: `TOTAL NILAI PIPELINE KOMERSIAL (${oppList.length} PELUANG AKTIF)`,
      grandTotalSub: `Weighted forecast: ${formatIdr(weightedPipe)} · Ditambah ${candList.length} kandidat prospek AI Finder`,
      grandTotalValue: totalPipe > 0 ? formatIdrFull(totalPipe) : `${oppList.length} Deals`,
      summaryText: `Laporan Pipeline Komersial PILARK (${oppList.length} peluang aktif, nilai pipeline ${formatIdr(totalPipe)}, weighted ${formatIdr(weightedPipe)}).`,
    };
  }

  if (reportType === "sales_commercial") {
    const [{ data: quots }, { data: orders }, { data: partners }, odooSos] = await Promise.all([
      adminDb
        .from("sales_quotations")
        .select("id, quotation_no, quotation_date, project_name, partner_id, total_amount, status, salesperson_name")
        .order("quotation_date", { ascending: false })
        .limit(60),
      adminDb
        .from("sales_orders")
        .select("id, order_no, order_date, reference, partner_id, total_amount, status")
        .order("created_at", { ascending: false })
        .limit(40),
      adminDb.from("accounting_partners").select("id, name").limit(400),
      odooJson2("sale.order", "search_read", {
        domain: [],
        fields: ["id", "name", "partner_id", "date_order", "amount_total", "state"],
        limit: 40,
        order: "id desc",
      })
        .then(normalizeOdooRecords)
        .catch(() => []),
    ]);
    const pMap = new Map<string, string>((partners || []).map((p: any) => [String(p.id), String(p.name || "")]));
    const qList = (quots || []) as any[];
    const oList = (orders || []) as any[];
    const totalQuot = qList.reduce((s, q) => s + Number(q.total_amount || 0), 0);
    const totalOrderCms = oList.reduce((s, o) => s + Number(o.total_amount || 0), 0);
    const totalOrderOdoo = (odooSos as any[])
      .filter((s) => ["sale", "done"].includes(String(s.state || "")))
      .reduce((sum, s) => sum + Number(s.amount_total || 0), 0);
    const actualSales = Math.max(totalOrderCms, totalOrderOdoo);

    const statusMix = new Map<string, { count: number; value: number }>();
    for (const q of qList) {
      const st = String(q.status || "draft").toUpperCase();
      const cur = statusMix.get(st) || { count: 0, value: 0 };
      cur.count += 1;
      cur.value += Number(q.total_amount || 0);
      statusMix.set(st, cur);
    }

    const rows: LedgerRowSpec[] = [];
    for (const so of odooSos as any[]) {
      const partnerName = Array.isArray(so.partner_id) ? String(so.partner_id[1] || "Customer") : "Customer";
      const st = String(so.state || "draft");
      rows.push({
        col1Main: formatDateShort(so.date_order),
        col1Sub: "Odoo SO",
        col2Badge: String(so.name || `SO-${so.id}`),
        col3Title: partnerName,
        col3Sub: "Sales Order Live Odoo 20",
        col4Text: "Odoo Commercial",
        col5Pill: st === "sale" || st === "done" ? "CONFIRMED" : st.toUpperCase(),
        col5Tone: st === "sale" || st === "done" ? "emerald" : st === "cancel" ? "rose" : "sky",
        col6Value: formatIdrFull(Number(so.amount_total || 0)),
      });
    }
    for (const q of qList.slice(0, 32)) {
      const st = String(q.status || "draft").toLowerCase();
      rows.push({
        col1Main: formatDateShort(q.quotation_date),
        col1Sub: "Quotation",
        col2Badge: String(q.quotation_no || "QUOT"),
        col3Title: q.project_name || pMap.get(String(q.partner_id || "")) || "Penawaran Proyek",
        col3Sub: `Klien: ${pMap.get(String(q.partner_id || "")) || "Klien B2B"}`,
        col4Text: q.salesperson_name || "Tim Sales",
        col5Pill: st.toUpperCase(),
        col5Tone: st === "accepted" || st === "won" || st === "confirmed" ? "emerald" : st === "sent" ? "sky" : st === "rejected" ? "rose" : "amber",
        col6Value: formatIdrFull(Number(q.total_amount || 0)),
      });
    }

    return {
      reportType,
      divisionLabel: "Commercial & Sales Strategy Division  ·  Actual Sales & Quotations",
      docRefPrefix: "SALES-ACT",
      kicker: "ACTUAL SALES ORDERS & COMMERCIAL QUOTATION REGISTER",
      title: "Laporan Aktual Penjualan, Sales Order & Penawaran",
      subtitle: `Rekap gabungan live Odoo 20 Sales Order & CMS Quotation · ${qList.length} Penawaran · ${oList.length + (odooSos as any[]).length} Sales Order`,
      dataSourceBadge: "LIVE SYNC ODOO 20 & CMS",
      preparedByName: "Rama",
      preparedByTitle: "Sales Director · PILARK Composites",
      reviewedByName: "Clara",
      reviewedByTitle: "Finance Controller · PILARK Composites",
      kpis: [
        { label: "AKTUAL SALES ORDER", value: formatIdr(actualSales), sub: `${oList.length} CMS · ${(odooSos as any[]).length} Odoo SO`, accent: "#10B981" },
        { label: "TOTAL PENAWARAN", value: formatIdr(totalQuot), sub: `${qList.length} quotation diterbitkan`, accent: "#08A6E8" },
        { label: "QUOTATION AKTIF", value: `${qList.filter((q) => ["sent", "draft", "open"].includes(String(q.status || "").toLowerCase())).length} Dok`, sub: "Menunggu konfirmasi klien", accent: "#0B2540" },
        { label: "RATA-RATA NILAI QUOT", value: formatIdr(qList.length ? totalQuot / qList.length : 0), sub: "Ticket size penawaran B2B", accent: "#C5A25D" },
      ],
      mixTitle: "KOMPOSISI NILAI PENAWARAN BERDASARKAN STATUS",
      mixSegments: buildMixFromCounts(statusMix, totalQuot > 0),
      tableHeaders: ["TANGGAL", "NO DOKUMEN", "PROYEK / KLIEN", "SALES PIC", "STATUS", "TOTAL (IDR)"],
      rows: rows.slice(0, 36),
      grandTotalKicker: `TOTAL PENAWARAN TERBIT (${qList.length} QUOT) & AKTUAL SALES ORDER`,
      grandTotalSub: `Aktual Sales Order tercatat: ${formatIdrFull(actualSales)} · Total nilai Quotation: ${formatIdrFull(totalQuot)}`,
      grandTotalValue: formatIdrFull(totalQuot + actualSales),
      summaryText: `Laporan Aktual Penjualan & Penawaran PILARK (Sales Order ${formatIdr(actualSales)}, ${qList.length} Quotation senilai ${formatIdr(totalQuot)}).`,
    };
  }

  if (reportType === "social_branding") {
    const [{ data: posts }, { data: comments }] = await Promise.all([
      adminDb
        .from("social_media_posts")
        .select("id, post_code, content_type, product_focus, title, platforms, scheduled_at, status, published_at, created_at")
        .order("created_at", { ascending: false })
        .limit(50),
      adminDb
        .from("social_media_comments")
        .select("id, platform, author_name, comment_text, sentiment, intent, status, created_at")
        .order("created_at", { ascending: false })
        .limit(60),
    ]);
    const pList = (posts || []) as any[];
    const cList = (comments || []) as any[];
    const published = pList.filter((p) => String(p.status || "").toLowerCase() === "published").length;
    const scheduled = pList.filter((p) => ["scheduled", "approved", "queued"].includes(String(p.status || "").toLowerCase())).length;
    const leadComments = cList.filter((c) => ["lead", "purchase_intent", "inquiry", "price"].includes(String(c.intent || "").toLowerCase())).length;

    const platMap = new Map<string, { count: number }>();
    for (const p of pList) {
      const plats = Array.isArray(p.platforms) ? p.platforms : [String(p.platforms || "Instagram")];
      for (const pl of plats) {
        const key = String(pl || "Instagram").toUpperCase();
        platMap.set(key, { count: (platMap.get(key)?.count || 0) + 1 });
      }
    }

    const rows: LedgerRowSpec[] = pList.slice(0, 32).map((p) => {
      const st = String(p.status || "draft").toLowerCase();
      const plats = Array.isArray(p.platforms) ? p.platforms.join(", ") : String(p.platforms || "IG");
      return {
        col1Main: formatDateShort(p.published_at || p.scheduled_at || p.created_at),
        col1Sub: String(p.content_type || "Editorial"),
        col2Badge: String(p.post_code || "POST"),
        col3Title: p.title || "Konten Brand PILARK",
        col3Sub: `Fokus Produk: ${p.product_focus || "FRP/GRP Composites"}`,
        col4Text: plats.toUpperCase(),
        col5Pill: st.toUpperCase(),
        col5Tone: st === "published" ? "emerald" : st === "scheduled" || st === "approved" ? "sky" : st === "failed" ? "rose" : "amber",
        col6Value: st === "published" ? "LIVE" : p.scheduled_at ? formatDateShort(p.scheduled_at) : "DRAFT",
      };
    });

    return {
      reportType,
      divisionLabel: "Brand & Social Media Division  ·  Content & Engagement Report",
      docRefPrefix: "BRAND-SOC",
      kicker: "BRAND EQUITY, CONTENT CALENDAR & SOCIAL MEDIA PULSE",
      title: "Laporan Branding, Konten Editorial & Media Sosial",
      subtitle: `Rekap publikasi lintas kanal IG / LinkedIn / Facebook / YouTube / TikTok · ${pList.length} Konten · ${cList.length} Komentar Interaksi`,
      dataSourceBadge: "LIVE SYNC SOCIAL HUB",
      preparedByName: "Maya",
      preparedByTitle: "Social Media & Brand Manager · PILARK",
      reviewedByName: "Kai",
      reviewedByTitle: "Brand & R&D Lead · PILARK Composites",
      kpis: [
        { label: "TOTAL KONTEN", value: `${pList.length} Konten`, sub: `${published} published · ${scheduled} terjadwal`, accent: "#0B2540" },
        { label: "TERPUBLIKASI LIVE", value: `${published} Post`, sub: "Aktif membangun brand awareness", accent: "#10B981" },
        { label: "INTERAKSI KOMENTAR", value: `${cList.length} Komentar`, sub: `${leadComments} terdeteksi potensi lead`, accent: "#08A6E8" },
        { label: "DRAFT EDITORIAL", value: `${Math.max(0, pList.length - published - scheduled)} Draft`, sub: "Siap review & penjadwalan", accent: "#C5A25D" },
      ],
      mixTitle: "DISTRIBUSI KONTEN BERDASARKAN KANAL MEDIA SOSIAL",
      mixSegments: buildMixFromCounts(platMap, false),
      tableHeaders: ["TANGGAL", "KODE POST", "JUDUL KONTEN & FOKUS PRODUK", "PLATFORM", "STATUS", "JADWAL / LIVE"],
      rows,
      grandTotalKicker: `PERFORMA BRANDING & KONTEN PILARK (${pList.length} KONTEN · ${cList.length} KOMENTAR)`,
      grandTotalSub: `${published} konten sudah tayang live · ${scheduled} terjadwal · ${leadComments} sinyal prospek dari komentar`,
      grandTotalValue: `${published}/${pList.length} LIVE`,
      summaryText: `Laporan Branding & Media Sosial PILARK (${pList.length} konten, ${published} tayang live, ${scheduled} terjadwal, ${cList.length} komentar).`,
    };
  }

  if (reportType === "ops_inventory_procurement") {
    const [{ data: prods }, { data: bals }, { data: pos }, odooPos] = await Promise.all([
      adminDb.from("inventory_products").select("id, product_code, name, unit, standard_cost, selling_price, is_active").eq("is_active", true).limit(100),
      adminDb.from("inventory_balances").select("product_id, quantity, stock_value").limit(200),
      adminDb.from("purchase_orders").select("id, order_no, status, order_date, reference, total_amount, odoo_purchase_order_name").order("created_at", { ascending: false }).limit(40),
      odooJson2("purchase.order", "search_read", {
        domain: [],
        fields: ["id", "name", "partner_id", "date_order", "amount_total", "state"],
        limit: 30,
        order: "id desc",
      })
        .then(normalizeOdooRecords)
        .catch(() => []),
    ]);
    const prodList = (prods || []) as any[];
    const balMap = new Map<string, { qty: number; val: number }>();
    for (const b of (bals || []) as any[]) {
      const k = String(b.product_id);
      const cur = balMap.get(k) || { qty: 0, val: 0 };
      cur.qty += Number(b.quantity || 0);
      cur.val += Number(b.stock_value || 0);
      balMap.set(k, cur);
    }
    const zeroStock = prodList.filter((p) => (balMap.get(String(p.id))?.qty || 0) <= 0).length;
    const totalStockVal = Array.from(balMap.values()).reduce((s, x) => s + x.val, 0);
    const poList = (odooPos as any[]).length ? (odooPos as any[]) : (pos || []);
    const totalPoVal = poList.reduce((s: number, p: any) => s + Number(p.amount_total ?? p.total_amount ?? 0), 0);

    const mixMap = new Map<string, { count: number }>();
    mixMap.set("Stok Tersedia", { count: Math.max(0, prodList.length - zeroStock) });
    mixMap.set("Zero Stock (Perlu Restock)", { count: zeroStock });
    mixMap.set("Purchase Order Aktif", { count: poList.length });

    const rows: LedgerRowSpec[] = [];
    for (const po of (odooPos as any[]).slice(0, 14)) {
      const vendor = Array.isArray(po.partner_id) ? String(po.partner_id[1] || "Vendor") : "Vendor";
      const st = String(po.state || "draft");
      rows.push({
        col1Main: formatDateShort(po.date_order),
        col1Sub: "Purchase Order",
        col2Badge: String(po.name || `PO-${po.id}`),
        col3Title: vendor,
        col3Sub: "Pengadaan Vendor (Live Odoo 20)",
        col4Text: "Procurement",
        col5Pill: st === "purchase" || st === "done" ? "CONFIRMED PO" : st.toUpperCase(),
        col5Tone: st === "purchase" || st === "done" ? "emerald" : st === "cancel" ? "rose" : "sky",
        col6Value: formatIdrFull(Number(po.amount_total || 0)),
      });
    }
    for (const p of prodList.slice(0, 24)) {
      const b = balMap.get(String(p.id)) || { qty: 0, val: 0 };
      rows.push({
        col1Main: `${b.qty} ${p.unit || "pcs"}`,
        col1Sub: "Stok Gudang",
        col2Badge: String(p.product_code || "SKU"),
        col3Title: p.name || "Produk Komposit",
        col3Sub: `HPP: ${formatIdrFull(Number(p.standard_cost || 0))} · Harga Jual: ${formatIdrFull(Number(p.selling_price || 0))}`,
        col4Text: "Main Warehouse",
        col5Pill: b.qty > 0 ? "IN STOCK" : "ZERO STOCK",
        col5Tone: b.qty > 0 ? "emerald" : "rose",
        col6Value: formatIdrFull(b.val),
      });
    }

    return {
      reportType,
      divisionLabel: "Supply Chain, Inventory & Procurement Division",
      docRefPrefix: "OPS-INV",
      kicker: "INVENTORY BALANCE & VENDOR PROCUREMENT REGISTER",
      title: "Laporan Stok Gudang, Inventory & Pengadaan (PO)",
      subtitle: `Status live Main Warehouse & Odoo Purchase Order · ${prodList.length} SKU Aktif · ${poList.length} Purchase Order`,
      dataSourceBadge: "LIVE SYNC ERP & ODOO 20",
      preparedByName: "Dara",
      preparedByTitle: "Supply Chain Lead · PILARK Composites",
      reviewedByName: "Aria",
      reviewedByTitle: "Chief of Staff · Executive Suite",
      kpis: [
        { label: "PRODUK AKTIF (SKU)", value: `${prodList.length} SKU`, sub: `${zeroStock} SKU berada di zero-stock`, accent: "#0B2540" },
        { label: "NILAI PERSEDIAAN", value: formatIdr(totalStockVal), sub: "Valuasi stok Main Warehouse", accent: "#10B981" },
        { label: "PURCHASE ORDER", value: `${poList.length} PO`, sub: `Total nilai ${formatIdr(totalPoVal)}`, accent: "#08A6E8" },
        { label: "STATUS RESTOCK", value: zeroStock > 0 ? "Perlu Perhatian" : "Aman", sub: `${zeroStock} item perlu produksi/PO`, accent: zeroStock > 0 ? "#D97706" : "#10B981" },
      ],
      mixTitle: "RINGKASAN KESEHATAN PERSEDIAAN & PENGADAAN",
      mixSegments: buildMixFromCounts(mixMap, false),
      tableHeaders: ["TGL / QTY", "KODE / PO", "VENDOR / NAMA PRODUK", "LOKASI / DIV", "STATUS", "NILAI (IDR)"],
      rows: rows.slice(0, 36),
      grandTotalKicker: `TOTAL NILAI PENGADAAN (PO) & VALUASI PERSEDIAAN`,
      grandTotalSub: `${poList.length} Purchase Order (${formatIdrFull(totalPoVal)}) · ${prodList.length} SKU aktif (${zeroStock} zero-stock)`,
      grandTotalValue: formatIdrFull(totalPoVal + totalStockVal),
      summaryText: `Laporan Operasional & Pengadaan PILARK (${prodList.length} SKU aktif, ${zeroStock} zero-stock, ${poList.length} PO senilai ${formatIdr(totalPoVal)}).`,
    };
  }

  if (reportType === "cs_communication") {
    const [{ data: waConvs }, { data: chatConvs }] = await Promise.all([
      adminDb
        .from("whatsapp_conversations")
        .select("id, wa_id, customer_name, status, last_message_at, created_at")
        .order("last_message_at", { ascending: false })
        .limit(40),
      adminDb
        .from("chat_conversations")
        .select("id, visitor_name, visitor_email, current_page, status, updated_at, created_at")
        .order("updated_at", { ascending: false })
        .limit(40),
    ]);
    const waList = (waConvs || []) as any[];
    const webList = (chatConvs || []) as any[];
    const openWa = waList.filter((c) => !["closed", "resolved"].includes(String(c.status || "").toLowerCase())).length;
    const openWeb = webList.filter((c) => !["closed", "resolved"].includes(String(c.status || "").toLowerCase())).length;

    const mixMap = new Map<string, { count: number }>();
    mixMap.set("WhatsApp Center", { count: waList.length });
    mixMap.set("Website Live Chat", { count: webList.length });

    const rows: LedgerRowSpec[] = [
      ...waList.slice(0, 18).map((c) => ({
        col1Main: formatDateShort(c.last_message_at || c.created_at),
        col1Sub: "WhatsApp",
        col2Badge: "WA CENTER",
        col3Title: c.customer_name || "Customer WhatsApp",
        col3Sub: `Kontak WA: +${String(c.wa_id || "").slice(0, 6)}****`,
        col4Text: "Nadia (CS 24/7)",
        col5Pill: String(c.status || "open").toUpperCase(),
        col5Tone: (String(c.status || "").toLowerCase() === "closed" ? "emerald" : "sky") as LedgerRowSpec["col5Tone"],
        col6Value: "WA Business",
      })),
      ...webList.slice(0, 18).map((c) => ({
        col1Main: formatDateShort(c.updated_at || c.created_at),
        col1Sub: "Web Chat",
        col2Badge: "LIVE CHAT",
        col3Title: c.visitor_name || "Pengunjung Website",
        col3Sub: `${c.visitor_email || "Anonim"}${c.current_page ? ` · Halaman: ${c.current_page}` : ""}`,
        col4Text: "Nadia (CS 24/7)",
        col5Pill: String(c.status || "open").toUpperCase(),
        col5Tone: (String(c.status || "").toLowerCase() === "closed" ? "emerald" : "amber") as LedgerRowSpec["col5Tone"],
        col6Value: "Website",
      })),
    ];

    return {
      reportType,
      divisionLabel: "Customer Communication Division  ·  Omnichannel SLA Report",
      docRefPrefix: "CS-OMNI",
      kicker: "CUSTOMER CARE, LIVE CHAT & WHATSAPP CENTER PULSE",
      title: "Laporan Layanan Pelanggan & Komunikasi Omnichannel",
      subtitle: `Monitoring 24/7 Website Live Chat & WhatsApp Business Center · ${waList.length} Percakapan WA · ${webList.length} Percakapan Web`,
      dataSourceBadge: "LIVE SYNC CS INBOX",
      preparedByName: "Nadia",
      preparedByTitle: "Customer Care Specialist · PILARK",
      reviewedByName: "Rama",
      reviewedByTitle: "Sales Director · PILARK Composites",
      kpis: [
        { label: "TOTAL PERCAKAPAN", value: `${waList.length + webList.length} Chat`, sub: "Gabungan Web & WA Center", accent: "#0B2540" },
        { label: "WHATSAPP CENTER", value: `${waList.length} Thread`, sub: `${openWa} aktif · ${waList.length - openWa} selesai`, accent: "#10B981" },
        { label: "WEBSITE LIVE CHAT", value: `${webList.length} Thread`, sub: `${openWeb} aktif · ${webList.length - openWeb} selesai`, accent: "#08A6E8" },
        { label: "SLA AI RESPON 24/7", value: "Aktif 24/7", sub: "Otomatis terhubung CRM Sales", accent: "#C5A25D" },
      ],
      mixTitle: "DISTRIBUSI KANAL KOMUNIKASI PELANGGAN",
      mixSegments: buildMixFromCounts(mixMap, false),
      tableHeaders: ["AKTIVITAS", "KANAL", "NAMA PELANGGAN / DETAIL", "HANDLER", "STATUS", "SUMBER"],
      rows,
      grandTotalKicker: `RINGKASAN KOMUNIKASI PELANGGAN (${waList.length + webList.length} PERCAKAPAN)`,
      grandTotalSub: `${openWa} percakapan WA aktif · ${openWeb} percakapan Website Live Chat aktif · Seluruh percakapan privat manajemen terpisah aman`,
      grandTotalValue: `${openWa + openWeb} AKTIF`,
      summaryText: `Laporan Customer Care PILARK (${waList.length} WA Center, ${webList.length} Web Live Chat, ${openWa + openWeb} percakapan aktif).`,
    };
  }

  if (reportType === "admin_documents") {
    const { data: letters } = await adminDb
      .from("company_letters")
      .select("id, letter_no, letter_date, category, direction, recipient_name, recipient_company, subject, signatory_name, status")
      .order("letter_date", { ascending: false })
      .limit(60);
    const list = (letters || []) as any[];
    const issued = list.filter((l) => String(l.status || "").toLowerCase() === "issued").length;
    const draft = list.filter((l) => String(l.status || "").toLowerCase() === "draft").length;

    const catMap = new Map<string, { count: number }>();
    for (const l of list) {
      const c = String(l.category || "Umum").toUpperCase();
      catMap.set(c, { count: (catMap.get(c)?.count || 0) + 1 });
    }

    const rows: LedgerRowSpec[] = list.slice(0, 36).map((l) => {
      const st = String(l.status || "draft").toLowerCase();
      return {
        col1Main: formatDateShort(l.letter_date),
        col1Sub: String(l.direction || "outgoing").toUpperCase(),
        col2Badge: trunc(l.letter_no || "DOC", 13),
        col3Title: l.subject || "Surat Resmi Perusahaan",
        col3Sub: `Tujuan: ${l.recipient_company || l.recipient_name || "Eksternal"} · Kategori: ${l.category || "Umum"}`,
        col4Text: l.signatory_name || "Manajemen PILARK",
        col5Pill: st.toUpperCase(),
        col5Tone: st === "issued" || st === "sent" ? "emerald" : st === "draft" ? "amber" : "slate",
        col6Value: String(l.category || "RESMI").toUpperCase(),
      };
    });

    return {
      reportType,
      divisionLabel: "Corporate Administration & HR/GA Division",
      docRefPrefix: "ADM-DOC",
      kicker: "OFFICIAL COMPANY LETTERS & CORPORATE DOCUMENT REGISTER",
      title: "Laporan Document Register & Surat Resmi Perusahaan",
      subtitle: `Rekap penomoran surat resmi & tata kelola administrasi PT Panca Integra Laguna Reksa · ${list.length} Dokumen Tercatat`,
      dataSourceBadge: "LIVE SYNC ADMIN REGISTER",
      preparedByName: "Sinta",
      preparedByTitle: "Corporate Admin & HR/GA · PILARK",
      reviewedByName: "Aria",
      reviewedByTitle: "Chief of Staff · Executive Suite",
      kpis: [
        { label: "TOTAL DOKUMEN", value: `${list.length} Surat`, sub: "Register resmi perusahaan", accent: "#0B2540" },
        { label: "TERBIT (ISSUED)", value: `${issued} Surat`, sub: "Sudah bernomor & sah", accent: "#10B981" },
        { label: "STATUS DRAFT", value: `${draft} Draft`, sub: "Menunggu review / tanda tangan", accent: "#D97706" },
        { label: "KATEGORI DOKUMEN", value: `${catMap.size} Jenis`, sub: "Penomoran otomatis terpadu", accent: "#C5A25D" },
      ],
      mixTitle: "KOMPOSISI DOKUMEN BERDASARKAN KATEGORI",
      mixSegments: buildMixFromCounts(catMap, false),
      tableHeaders: ["TANGGAL", "NO SURAT", "PERIHAL & PENERIMA", "PENANDATANGAN", "STATUS", "KATEGORI"],
      rows,
      grandTotalKicker: `REGISTER ADMINISTRASI KORPORAT (${list.length} DOKUMEN TERCATAT)`,
      grandTotalSub: `${issued} dokumen telah diterbitkan resmi · ${draft} draft masih menunggu finalisasi`,
      grandTotalValue: `${issued}/${list.length} ISSUED`,
      summaryText: `Laporan Document Register PILARK (${list.length} surat tercatat, ${issued} issued, ${draft} draft).`,
    };
  }

  if (reportType === "rd_catalog_schedule") {
    const [{ data: items }, { data: prods }] = await Promise.all([
      adminDb
        .from("research_schedule_items")
        .select("id, code, name, item_type, level, status, progress, start_week, end_week, assignee")
        .order("sort_order", { ascending: true })
        .limit(300),
      adminDb.from("site_products").select("id, title, category, is_active").eq("is_active", true).order("sort_order", { ascending: true }),
    ]);
    const list = (items || []) as any[];
    const groups = list.filter((x) => Number(x.level || 3) === 1);
    const leaves = list.filter((x) => x.item_type === "activity" || Number(x.level || 3) >= 3);
    const completed = leaves.filter((x) => x.status === "completed" || Number(x.progress || 0) >= 100).length;
    const delayed = leaves.filter((x) => x.status === "delayed").length;
    const avgProg = leaves.length ? Math.round(leaves.reduce((s, x) => s + Number(x.progress || 0), 0) / leaves.length) : 0;

    const statusMix = new Map<string, { count: number }>();
    statusMix.set("Completed", { count: completed });
    statusMix.set("In Progress", { count: leaves.filter((x) => x.status === "in_progress").length });
    statusMix.set("Planned", { count: leaves.filter((x) => x.status === "planned").length });
    if (delayed > 0) statusMix.set("Delayed", { count: delayed });

    const rows: LedgerRowSpec[] = groups.map((g) => {
      const kids = leaves.filter((l) => String(l.code || "").startsWith(`${g.code}.`));
      const gAvg = kids.length ? Math.round(kids.reduce((s, k) => s + Number(k.progress || 0), 0) / kids.length) : Number(g.progress || 0);
      const gDone = kids.filter((k) => k.status === "completed" || Number(k.progress || 0) >= 100).length;
      const gDelay = kids.filter((k) => k.status === "delayed").length;
      return {
        col1Main: `W${g.start_week || 1}–W${g.end_week || 76}`,
        col1Sub: `${kids.length} Aktivitas`,
        col2Badge: `GROUP ${g.code}`,
        col3Title: g.name || `Group ${g.code}`,
        col3Sub: `${gDone}/${kids.length} selesai${gDelay > 0 ? ` · ${gDelay} delayed` : " · On track"}`,
        col4Text: g.assignee || "Tim R&D PILARK",
        col5Pill: gAvg >= 100 ? "COMPLETED" : gDelay > 0 ? "DELAYED" : gAvg > 0 ? "IN PROGRESS" : "PLANNED",
        col5Tone: gAvg >= 100 ? "emerald" : gDelay > 0 ? "rose" : gAvg > 0 ? "sky" : "amber",
        col6Value: `${gAvg}%`,
      };
    });

    return {
      reportType,
      divisionLabel: "Research, Development & Product Engineering Division",
      docRefPrefix: "RD-PROG",
      kicker: "76-WEEK R&D MASTER TIMETABLE & PRODUCT PORTFOLIO",
      title: "Laporan Progres Riset 76 Minggu & Katalog Produk",
      subtitle: `Ringkasan live 11 Work Group R&D FRP/GRP/GFRP · ${leaves.length} Aktivitas Terjadwal · ${(prods || []).length} Produk Katalog Aktif`,
      dataSourceBadge: "LIVE SYNC R&D SCHEDULE",
      preparedByName: "Kai",
      preparedByTitle: "Brand & R&D Lead · PILARK Composites",
      reviewedByName: "Aria",
      reviewedByTitle: "Chief of Staff · Executive Suite",
      kpis: [
        { label: "PROGRES KESELURUHAN", value: `${avgProg}%`, sub: `${completed} dari ${leaves.length} aktivitas selesai`, accent: "#08A6E8" },
        { label: "WORK GROUP RISET", value: `${groups.length} Group`, sub: "Roadmap 76 minggu (Agt 26–Feb 28)", accent: "#0B2540" },
        { label: "STATUS KETERLAMBATAN", value: `${delayed} Delayed`, sub: delayed === 0 ? "Semua jalur kritis on-schedule" : "Perlu mitigasi segera", accent: delayed > 0 ? "#EF4444" : "#10B981" },
        { label: "KATALOG PRODUK", value: `${(prods || []).length} Produk`, sub: "FRP/GRP/GFRP live di website", accent: "#C5A25D" },
      ],
      mixTitle: "DISTRIBUSI STATUS AKTIVITAS RISET 76 MINGGU",
      mixSegments: buildMixFromCounts(statusMix, false),
      tableHeaders: ["RENTANG W", "KODE", "NAMA GROUP RISET & CAPAIAN", "KOORDINATOR", "STATUS", "PROGRES"],
      rows,
      grandTotalKicker: `CAPAIAN KUMULATIF PROGRAM RISET 76 MINGGU (${leaves.length} AKTIVITAS)`,
      grandTotalSub: `${completed} selesai · ${delayed} delayed · Katalog aktif: ${(prods || []).length} lini produk komposit PILARK`,
      grandTotalValue: `${avgProg}% SELESAI`,
      summaryText: `Laporan Progres R&D 76 Minggu PILARK (${avgProg}% selesai, ${completed}/${leaves.length} aktivitas tuntas, ${delayed} delayed).`,
    };
  }

  if (reportType === "finance_snapshot") {
    const [journals, draftBills, postedBills, draftExps] = await Promise.all([
      odooJson2("account.journal", "search_read", {
        domain: [["type", "in", ["bank", "cash"]]],
        fields: ["id", "name", "type", "code"],
        limit: 20,
      })
        .then(normalizeOdooRecords)
        .catch(() => []),
      odooJson2("account.move", "search_read", {
        domain: [["move_type", "in", ["in_invoice", "out_invoice"]], ["state", "=", "draft"]],
        fields: ["id", "name", "move_type", "partner_id", "amount_total", "invoice_date", "ref"],
        limit: 40,
        order: "id desc",
      })
        .then(normalizeOdooRecords)
        .catch(() => []),
      odooJson2("account.move", "search_read", {
        domain: [["move_type", "in", ["in_invoice", "out_invoice"]], ["state", "=", "posted"], ["payment_state", "!=", "paid"]],
        fields: ["id", "name", "move_type", "partner_id", "amount_residual", "amount_total", "invoice_date", "payment_state"],
        limit: 40,
        order: "id desc",
      })
        .then(normalizeOdooRecords)
        .catch(() => []),
      odooJson2("hr.expense", "search_read", {
        domain: [["state", "=", "draft"]],
        fields: ["id", "name", "total_amount", "employee_id", "date"],
        limit: 100,
      })
        .then(normalizeOdooRecords)
        .catch(() => []),
    ]);

    const openAr = (postedBills as any[]).filter((m) => m.move_type === "out_invoice").reduce((s, m) => s + Number(m.amount_residual || 0), 0);
    const openAp = (postedBills as any[]).filter((m) => m.move_type === "in_invoice").reduce((s, m) => s + Number(m.amount_residual || 0), 0);
    const draftBillTotal = (draftBills as any[]).reduce((s, m) => s + Number(m.amount_total || 0), 0);
    const draftExpTotal = (draftExps as any[]).reduce((s, e) => s + Number(e.total_amount || 0), 0);

    const mixMap = new Map<string, { count: number; value: number }>();
    if (openAr > 0) mixMap.set("Piutang (AR Open)", { count: 1, value: openAr });
    if (openAp > 0) mixMap.set("Hutang (AP Open)", { count: 1, value: openAp });
    if (draftBillTotal > 0) mixMap.set("Draft Vendor Bill", { count: (draftBills as any[]).length, value: draftBillTotal });
    if (draftExpTotal > 0) mixMap.set("Draft Reimbursement", { count: (draftExps as any[]).length, value: draftExpTotal });

    const rows: LedgerRowSpec[] = [
      ...(draftBills as any[]).map((m) => ({
        col1Main: formatDateShort(m.invoice_date),
        col1Sub: m.move_type === "out_invoice" ? "Customer Inv" : "Vendor Bill",
        col2Badge: String(m.name || `INV-${m.id}`),
        col3Title: Array.isArray(m.partner_id) ? String(m.partner_id[1]) : "Partner Odoo",
        col3Sub: m.ref || "Rancangan Dokumen Draft Odoo 20",
        col4Text: "Odoo Accounting",
        col5Pill: "DRAFT BILL",
        col5Tone: "amber" as LedgerRowSpec["col5Tone"],
        col6Value: formatIdrFull(Number(m.amount_total || 0)),
      })),
      ...(postedBills as any[]).map((m) => ({
        col1Main: formatDateShort(m.invoice_date),
        col1Sub: m.move_type === "out_invoice" ? "Piutang (AR)" : "Hutang (AP)",
        col2Badge: String(m.name || `INV-${m.id}`),
        col3Title: Array.isArray(m.partner_id) ? String(m.partner_id[1]) : "Partner Odoo",
        col3Sub: `Total Tagihan: ${formatIdrFull(Number(m.amount_total || 0))}`,
        col4Text: "Odoo Accounting",
        col5Pill: String(m.payment_state || "open").toUpperCase(),
        col5Tone: (m.move_type === "out_invoice" ? "sky" : "rose") as LedgerRowSpec["col5Tone"],
        col6Value: formatIdrFull(Number(m.amount_residual || m.amount_total || 0)),
      })),
      ...(draftExps as any[]).length
        ? [
            {
              col1Main: "Akumulasi",
              col1Sub: "Odoo Expense",
              col2Badge: `${(draftExps as any[]).length} DRAFT`,
              col3Title: "Total Draft Reimbursement Karyawan (hr.expense)",
              col3Sub: "Gunakan laporan detail draft reimbursement untuk rincian 1 per 1 + bukti struk",
              col4Text: "Expense Center",
              col5Pill: "PERLU REVIEW",
              col5Tone: "amber" as LedgerRowSpec["col5Tone"],
              col6Value: formatIdrFull(draftExpTotal),
            },
          ]
        : [],
    ];

    return {
      reportType,
      divisionLabel: "Finance & Accounting Control Division  ·  Executive Snapshot",
      docRefPrefix: "FIN-SNAP",
      kicker: "EXECUTIVE FINANCIAL POSITION · AR / AP / DRAFT OBLIGATIONS",
      title: "Ringkasan Eksekutif Posisi Keuangan & Odoo Accounting",
      subtitle: `Audit live Odoo 20 ERP · ${(journals as any[]).length} Jurnal Kas/Bank · ${(draftBills as any[]).length} Draft Bill · ${(draftExps as any[]).length} Draft Reimburse`,
      dataSourceBadge: "LIVE SYNC ODOO 20 ERP",
      preparedByName: "Clara",
      preparedByTitle: "Finance Controller · PILARK Composites",
      reviewedByName: "Finance Manager",
      reviewedByTitle: "PT Panca Integra Laguna Reksa",
      kpis: [
        { label: "PIUTANG AKTIF (AR)", value: formatIdr(openAr), sub: "Customer invoice belum lunas", accent: "#10B981" },
        { label: "HUTANG AKTIF (AP)", value: formatIdr(openAp), sub: "Vendor bill posted belum lunas", accent: "#EF4444" },
        { label: "DRAFT VENDOR BILL", value: formatIdr(draftBillTotal), sub: `${(draftBills as any[]).length} tagihan menunggu posting`, accent: "#08A6E8" },
        { label: "DRAFT REIMBURSEMENT", value: formatIdr(draftExpTotal), sub: `${(draftExps as any[]).length} pengajuan menunggu review`, accent: "#C5A25D" },
      ],
      mixTitle: "PROPORSI POSISI AR / AP & KEWAJIBAN DRAFT ODOO",
      mixSegments: buildMixFromCounts(mixMap, true),
      tableHeaders: ["TANGGAL", "NOMOR", "PARTNER / URAIAN", "MODUL", "STATUS", "NOMINAL (IDR)"],
      rows: rows.slice(0, 32),
      grandTotalKicker: "TOTAL KEWAJIBAN DRAFT & OUTSTANDING ODOO",
      grandTotalSub: `AR: ${formatIdrFull(openAr)} · AP: ${formatIdrFull(openAp)} · Draft Bill: ${formatIdrFull(draftBillTotal)} · Draft Reimburse: ${formatIdrFull(draftExpTotal)}`,
      grandTotalValue: formatIdrFull(openAp + draftBillTotal + draftExpTotal),
      summaryText: `Ringkasan Keuangan Odoo PILARK (AR ${formatIdr(openAr)}, AP ${formatIdr(openAp)}, Draft Bill ${formatIdr(draftBillTotal)}, ${(draftExps as any[]).length} Draft Reimburse ${formatIdr(draftExpTotal)}).`,
    };
  }

  // Default: "executive_briefing" — Aria (COO) Company-Wide Boardroom Pack across ALL 7 divisions!
  const [
    { data: opps },
    { data: quots },
    { data: prods },
    { data: bals },
    { data: rdItems },
    { data: waConvs },
    { data: chatConvs },
    { data: posts },
    { data: letters },
    draftBills,
    draftExps,
  ] = await Promise.all([
    adminDb.from("sales_opportunities").select("id, project_value_idr, estimated_pilark_value, stage").limit(100),
    adminDb.from("sales_quotations").select("id, total_amount, status").limit(100),
    adminDb.from("inventory_products").select("id").eq("is_active", true),
    adminDb.from("inventory_balances").select("product_id, quantity, stock_value"),
    adminDb.from("research_schedule_items").select("id, item_type, level, status, progress"),
    adminDb.from("whatsapp_conversations").select("id, status"),
    adminDb.from("chat_conversations").select("id, status"),
    adminDb.from("social_media_posts").select("id, status"),
    adminDb.from("company_letters").select("id, status"),
    odooJson2("account.move", "search_read", {
      domain: [["move_type", "=", "in_invoice"], ["state", "=", "draft"]],
      fields: ["id", "amount_total"],
      limit: 50,
    })
      .then(normalizeOdooRecords)
      .catch(() => []),
    odooJson2("hr.expense", "search_read", {
      domain: [["state", "=", "draft"]],
      fields: ["id", "total_amount"],
      limit: 120,
    })
      .then(normalizeOdooRecords)
      .catch(() => []),
  ]);

  const oppList = (opps || []) as any[];
  const qList = (quots || []) as any[];
  const pipeVal = oppList.reduce((s, o) => s + (Number(o.project_value_idr || 0) || parseNumericValue(o.estimated_pilark_value)), 0);
  const quotVal = qList.reduce((s, q) => s + Number(q.total_amount || 0), 0);
  const draftBillVal = (draftBills as any[]).reduce((s, b) => s + Number(b.amount_total || 0), 0);
  const draftExpVal = (draftExps as any[]).reduce((s, e) => s + Number(e.total_amount || 0), 0);
  const leaves = ((rdItems || []) as any[]).filter((x) => x.item_type === "activity" || Number(x.level || 3) >= 3);
  const rdAvg = leaves.length ? Math.round(leaves.reduce((s, x) => s + Number(x.progress || 0), 0) / leaves.length) : 0;
  const pubPosts = ((posts || []) as any[]).filter((p) => String(p.status || "").toLowerCase() === "published").length;
  const issuedLetters = ((letters || []) as any[]).filter((l) => String(l.status || "").toLowerCase() === "issued").length;
  const skuCount = (prods || []).length;
  const stockVal = ((bals || []) as any[]).reduce((s, b) => s + Number(b.stock_value || 0), 0);
  const totalCs = (waConvs || []).length + (chatConvs || []).length;

  const mixMap = new Map<string, { count: number }>();
  mixMap.set("Sales & CRM", { count: oppList.length + qList.length });
  mixMap.set("Finance Drafts", { count: (draftBills as any[]).length + (draftExps as any[]).length });
  mixMap.set("R&D 76W", { count: leaves.length });
  mixMap.set("Brand & Admin", { count: (posts || []).length + (letters || []).length });

  const rows: LedgerRowSpec[] = [
    {
      col1Main: "DIV-01",
      col1Sub: "Odoo 20 ERP",
      col2Badge: "FINANCE",
      col3Title: "Finance & Accounting Control (Draft Bills & Reimburse)",
      col3Sub: `${(draftBills as any[]).length} Draft Vendor Bill (${formatIdr(draftBillVal)}) · ${(draftExps as any[]).length} Draft Reimburse (${formatIdr(draftExpVal)})`,
      col4Text: "Clara",
      col5Pill: (draftExps as any[]).length > 0 ? "PERLU REVIEW" : "TERKENDALI",
      col5Tone: (draftExps as any[]).length > 0 ? "amber" : "emerald",
      col6Value: formatIdr(draftBillVal + draftExpVal),
    },
    {
      col1Main: "DIV-02",
      col1Sub: "CRM B2B",
      col2Badge: "COMMERCIAL",
      col3Title: "Sales Pipeline & Penawaran Proyek Komersial",
      col3Sub: `${oppList.length} peluang aktif · ${qList.length} quotation diterbitkan senilai ${formatIdr(quotVal)}`,
      col4Text: "Rama",
      col5Pill: "AKTIF",
      col5Tone: "sky",
      col6Value: formatIdr(pipeVal || quotVal),
    },
    {
      col1Main: "DIV-03",
      col1Sub: "76-Week Gantt",
      col2Badge: "R&D LAB",
      col3Title: "Program Riset 76 Minggu & Pengembangan Produk FRP",
      col3Sub: `${leaves.length} aktivitas terjadwal across 11 Work Group · Sinkron WA Tim Engineer`,
      col4Text: "Kai",
      col5Pill: `${rdAvg}% PROGRES`,
      col5Tone: rdAvg > 0 ? "sky" : "amber",
      col6Value: `${rdAvg}% SELESAI`,
    },
    {
      col1Main: "DIV-04",
      col1Sub: "Warehouse",
      col2Badge: "OPERATIONS",
      col3Title: "Inventory Main Warehouse & Vendor Procurement",
      col3Sub: `${skuCount} SKU aktif terdaftar · Monitoring pengadaan PO live Odoo 20`,
      col4Text: "Dara",
      col5Pill: stockVal > 0 ? "TERSEDIA" : "ZERO STOCK",
      col5Tone: stockVal > 0 ? "emerald" : "amber",
      col6Value: formatIdr(stockVal),
    },
    {
      col1Main: "DIV-05",
      col1Sub: "Omnichannel",
      col2Badge: "CUST CARE",
      col3Title: "Customer Service 24/7 (WhatsApp Center & Live Chat)",
      col3Sub: `${(waConvs || []).length} percakapan WA Center · ${(chatConvs || []).length} sesi Website Live Chat`,
      col4Text: "Nadia",
      col5Pill: "ONLINE 24/7",
      col5Tone: "emerald",
      col6Value: `${totalCs} THREAD`,
    },
    {
      col1Main: "DIV-06",
      col1Sub: "Editorial",
      col2Badge: "BRANDING",
      col3Title: "Social Media & Brand Positioning PILARK Composites",
      col3Sub: `${(posts || []).length} total konten · ${pubPosts} sudah tayang live lintas platform`,
      col4Text: "Maya",
      col5Pill: pubPosts > 0 ? "TAYANG LIVE" : "TERJADWAL",
      col5Tone: pubPosts > 0 ? "emerald" : "sky",
      col6Value: `${pubPosts}/${(posts || []).length} POST`,
    },
    {
      col1Main: "DIV-07",
      col1Sub: "Governance",
      col2Badge: "ADMIN HR/GA",
      col3Title: "Corporate Administration & Official Document Register",
      col3Sub: `${(letters || []).length} surat resmi tercatat · ${issuedLetters} sudah diterbitkan resmi`,
      col4Text: "Sinta",
      col5Pill: "TERTIB ARSIP",
      col5Tone: "navy",
      col6Value: `${issuedLetters}/${(letters || []).length} SURAT`,
    },
  ];

  return {
    reportType: "executive_briefing",
    divisionLabel: "Executive Office (COO)  ·  Company-Wide Boardroom Briefing",
    docRefPrefix: "EXEC-BRIEF",
    kicker: "BOARDROOM EXECUTIVE DASHBOARD · ALL 7 DIVISIONS LIVE PULSE",
    title: "Laporan Eksekutif Lintas Divisi — PILARK Composites",
    subtitle: "Ringkasan real-time Finance Odoo 20, Sales & Komersial, R&D 76 Minggu, Operasional, CS 24/7, Branding & Administrasi Korporat",
    dataSourceBadge: "LIVE SYNC ALL 7 DIVISIONS",
    preparedByName: "Aria",
    preparedByTitle: "Chief of Staff (COO) · PILARK Composites",
    reviewedByName: "Manajemen",
    reviewedByTitle: "Board of Management · PILARK",
    kpis: [
      { label: "PIPELINE KOMERSIAL", value: formatIdr(pipeVal || quotVal), sub: `${oppList.length} deals · ${qList.length} quotation`, accent: "#08A6E8" },
      { label: "DRAFT FINANCE ODOO", value: formatIdr(draftBillVal + draftExpVal), sub: `${(draftBills as any[]).length} bill · ${(draftExps as any[]).length} reimburse`, accent: "#C5A25D" },
      { label: "PROGRES R&D 76W", value: `${rdAvg}%`, sub: `${leaves.length} aktivitas riset aktif`, accent: "#10B981" },
      { label: "OMNICHANNEL & BRAND", value: `${totalCs} CS · ${pubPosts} Post`, sub: `${issuedLetters} surat resmi terbit`, accent: "#0B2540" },
    ],
    mixTitle: "SEBARAN AKTIVITAS OPERASIONAL LINTAS DIVISI PILARK",
    mixSegments: buildMixFromCounts(mixMap, false),
    tableHeaders: ["KODE", "DIVISI", "RINGKASAN KINERJA & STATUS TERKINI", "KEPALA DIVISI", "STATUS", "INDIKATOR UTAMA"],
    rows,
    grandTotalKicker: "SELURUH 8 AGENT AI KANTOR DIGITAL PILARK AKTIF 24/7",
    grandTotalSub: "Setiap kepala divisi siap dihubungi langsung via WA untuk laporan PDF/gambar detail divisi masing-masing",
    grandTotalValue: "7 DIVISI SYNC",
    summaryText: `Executive Boardroom Briefing PILARK (Pipeline ${formatIdr(pipeVal || quotVal)}, Draft Odoo ${formatIdr(draftBillVal + draftExpVal)}, R&D ${rdAvg}%, ${totalCs} CS thread, ${pubPosts} post live).`,
  };
}

export async function generateUniversalExecutiveReport(
  adminDb: SupabaseClient,
  opts: {
    reportType: UniversalExecutiveReportType;
    searchFilter?: string | null;
  },
): Promise<UniversalReportResult> {
  const { dateLabel, refDate } = getJakartaMeta();
  const spec = await buildDocumentSpec(adminDb, opts.reportType, opts.searchFilter);
  const docRef = `PILARK/${spec.docRefPrefix}/${refDate}`;

  const FIRST_CAP = 18;
  const NEXT_CAP = 23;
  const chunks: Array<{ rows: LedgerRowSpec[]; startIndex: number }> = [];
  if (spec.rows.length === 0) {
    chunks.push({ rows: [], startIndex: 0 });
  } else {
    let idx = 0;
    while (idx < spec.rows.length) {
      const cap = chunks.length === 0 ? FIRST_CAP : NEXT_CAP;
      chunks.push({ rows: spec.rows.slice(idx, idx + cap), startIndex: idx });
      idx += cap;
    }
  }

  const fontBuffers = await ensureResvgFonts(adminDb);
  const pagePngs: Uint8Array[] = [];
  const totalPages = chunks.length;

  for (let p = 0; p < chunks.length; p++) {
    const isFirst = p === 0;
    const isLast = p === chunks.length - 1;
    const maxWithSign = isFirst ? 14 : 19;
    const svg = renderExecutivePageSvg({
      spec,
      pageNum: p + 1,
      totalPages,
      docRef,
      dateLabel,
      rows: chunks[p].rows,
      startIndex: chunks[p].startIndex,
      includeSignOff: isLast && chunks[p].rows.length <= maxWithSign,
    });
    const resvg = new Resvg(svg, {
      fitTo: { mode: "width", value: 1240 },
      font: {
        fontBuffers,
        loadSystemFonts: false,
        defaultFontFamily: "Liberation Sans",
      },
    });
    const renderedImg = resvg.render();
    const pngCopy = new Uint8Array(renderedImg.asPng());
    try {
      renderedImg.free?.();
      resvg.free?.();
    } catch {
      // ignore if already freed
    }
    pagePngs.push(pngCopy);
  }

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(spec.title);
  pdfDoc.setAuthor(`${spec.preparedByName} — ${spec.preparedByTitle}`);
  pdfDoc.setSubject(`Executive Management Report (${docRef})`);
  pdfDoc.setCreator("PILARK Composites Executive Reporting Engine");

  for (const png of pagePngs) {
    const embedded = await pdfDoc.embedPng(png);
    const page = pdfDoc.addPage([A4_PT_W, A4_PT_H]);
    page.drawImage(embedded, { x: 0, y: 0, width: A4_PT_W, height: A4_PT_H });
  }

  const pdfBytes = await pdfDoc.save();
  const baseName = `PILARK-${spec.docRefPrefix}-${refDate}`;

  return {
    pdfBytes,
    previewPngBytes: pagePngs[0],
    pdfFilename: `${baseName}.pdf`,
    pngFilename: `${baseName}-Preview.png`,
    reportTitle: spec.title,
    itemCount: spec.rows.length,
    pageCount: totalPages,
    summaryText: spec.summaryText,
  };
}
