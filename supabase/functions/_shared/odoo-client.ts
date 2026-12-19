// ============================================================================
// PILARK Finance — Odoo 20 JSON-2 API Client with 3-Tier Accounting Guardrails
// ============================================================================
// Tier 1 (AUTO): Full Read-Only across Odoo models (safe field filtering)
// Tier 2 (AUTO): Controlled Draft Create & Draft-Only Edit (server-verified state='draft')
// Tier 3 (CONFIRMATION REQUIRED): Post, Approve, Pay, Reset to Draft, Cancel, Edit Posted, Delete
// ============================================================================

const BLOCKED_WRITE_MODELS = new Set([
  "res.users",
  "res.groups",
  "ir.model",
  "ir.model.access",
  "ir.rule",
  "ir.config_parameter",
  "ir.cron",
  "ir.module.module",
  "ir.actions.server",
  "ir.actions.act_window",
  "base.automation",
  "res.users.apikeys",
]);

const BLOCKED_READ_MODELS = new Set([
  "res.users.apikeys",
  "ir.config_parameter",
]);

const STRIP_READ_FIELDS = new Set([
  "password",
  "password_crypt",
  "totp_secret",
  "raw",
  "datas",
  "image_1920",
  "image_1024",
  "avatar_1920",
  "avatar_1024",
  "bin_size",
]);

const STATEFUL_MODELS = new Set([
  "account.move",
  "account.payment",
  "account.bank.statement",
  "hr.expense",
  "hr.expense.sheet",
  "purchase.order",
  "sale.order",
  "stock.picking",
]);

const ALLOWED_SENSITIVE_METHODS = new Set([
  "action_post",
  "button_draft",
  "button_cancel",
  "action_cancel",
  "action_submit_expenses",
  "action_submit_sheet",
  "approve_expense_sheets",
  "action_approve_expense_sheets",
  "action_approve",
  "action_reset",
  "action_reset_expense_sheets",
  "reset_expense_sheets",
  "refuse_expense",
  "action_refuse",
  "action_confirm",
  "button_confirm",
  "action_validate",
  "action_done",
  "action_register_payment",
  "action_mark_as_done",
]);

export async function odooJson2(
  model: string,
  method: string,
  body: Record<string, unknown>,
): Promise<any> {
  const base = (Deno.env.get("ODOO_URL") || "").replace(/\/$/, "");
  const key = (Deno.env.get("ODOO_API_KEY") || "").trim();
  const dbName = (Deno.env.get("ODOO_DB") || "").trim();
  if (!base || !key) {
    throw new Error("Odoo integration (ODOO_URL / ODOO_API_KEY) is not configured.");
  }

  const headers: Record<string, string> = {
    Authorization: "bearer " + key,
    "Content-Type": "application/json",
    "User-Agent": "PILARK-CLARA-Odoo/1.0",
  };
  if (dbName) headers["X-Odoo-Database"] = dbName;

  const res = await fetch(`${base}/json/2/${encodeURIComponent(model)}/${encodeURIComponent(method)}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });

  const txt = await res.text();
  let data: any;
  try {
    data = JSON.parse(txt);
  } catch {
    data = { raw: txt };
  }

  if (!res.ok) {
    const detail = typeof data === "object" ? JSON.stringify(data).slice(0, 320) : String(data).slice(0, 320);
    throw new Error(`Odoo HTTP ${res.status} on ${model}.${method}: ${detail}`);
  }
  return data;
}

export function normalizeOdooRecords(x: any): any[] {
  if (Array.isArray(x)) return x;
  if (Array.isArray(x?.result)) return x.result;
  if (Array.isArray(x?.data)) return x.data;
  if (Array.isArray(x?.records)) return x.records;
  if (x?.result && typeof x.result === "object") return [x.result];
  if (x && typeof x === "object" && !("error" in x)) return [x];
  return [];
}

function sanitizeModelName(raw: unknown): string {
  const m = String(raw || "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9_.]*$/.test(m)) {
    throw new Error(`Invalid Odoo model name: "${String(raw || "")}"`);
  }
  return m;
}

function sanitizeRecordIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0),
    ),
  ).slice(0, 50);
}

// ============================================================================
// TIER 1: FULL READ-ONLY QUERY
// ============================================================================
export async function odooReadRecords(args: {
  model: string;
  operation?: string;
  domain?: unknown[];
  fields?: string[];
  limit?: number;
  order?: string;
}): Promise<Record<string, unknown>> {
  const model = sanitizeModelName(args.model);
  if (BLOCKED_READ_MODELS.has(model)) {
    return { ok: false, error: `Model "${model}" diblokir demi keamanan sistem.` };
  }

  const operation = String(args.operation || "search_read").trim().toLowerCase();
  const domain = Array.isArray(args.domain) ? args.domain : [];
  const limit = Math.min(Math.max(1, Number(args.limit || 50)), 200);
  const order = String(args.order || "id desc").trim();

  if (operation === "search_count") {
    const res = await odooJson2(model, "search_count", { domain });
    const count = typeof res === "number" ? res : Number(res?.result ?? res ?? 0);
    return { ok: true, model, operation, count };
  }

  if (operation === "fields_get") {
    const raw = await odooJson2(model, "fields_get", {
      attributes: ["string", "type", "required", "readonly", "selection"],
    });
    const obj = (raw?.result && typeof raw.result === "object" ? raw.result : raw) || {};
    const summary: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj).slice(0, 80)) {
      if (STRIP_READ_FIELDS.has(k)) continue;
      summary[k] = v;
    }
    return { ok: true, model, operation, field_count: Object.keys(obj).length, fields: summary };
  }

  const requestedFields = Array.isArray(args.fields)
    ? args.fields.map((f) => String(f || "").trim()).filter((f) => f && !STRIP_READ_FIELDS.has(f))
    : [];

  const body: Record<string, unknown> = { domain, limit, order };
  if (requestedFields.length > 0) {
    body.fields = requestedFields;
  }

  const AMOUNT_FIELD_BY_MODEL: Record<string, string> = {
    "hr.expense": "total_amount",
    "account.move": "amount_total",
    "purchase.order": "amount_total",
    "sale.order": "amount_total",
    "account.payment": "amount",
  };
  const amtField = AMOUNT_FIELD_BY_MODEL[model] || null;

  const [res, totalCountRaw, aggRowsRaw] = await Promise.all([
    odooJson2(model, "search_read", body),
    odooJson2(model, "search_count", { domain }).catch(() => null),
    amtField
      ? odooJson2(model, "search_read", {
          domain,
          fields: ["id", "state", amtField],
          limit: 500,
          order: "id asc",
        })
          .then(normalizeOdooRecords)
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const rows = normalizeOdooRecords(res).map((row) => {
    if (!row || typeof row !== "object") return row;
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (STRIP_READ_FIELDS.has(k)) continue;
      if (typeof v === "string" && v.length > 600) {
        clean[k] = v.slice(0, 600) + "…";
      } else {
        clean[k] = v;
      }
    }
    return clean;
  });

  const totalMatchingCount =
    typeof totalCountRaw === "number"
      ? totalCountRaw
      : totalCountRaw != null && Number.isFinite(Number(totalCountRaw?.result ?? totalCountRaw))
      ? Number(totalCountRaw?.result ?? totalCountRaw)
      : rows.length;
  const isTruncated = totalMatchingCount > rows.length;

  let exactTotals: Record<string, unknown> | undefined;
  if (amtField && Array.isArray(aggRowsRaw)) {
    const byState: Record<string, { count: number; total_amount: number }> = {};
    let grandTotal = 0;
    for (const r of aggRowsRaw) {
      const st = String(r.state || "unknown");
      const val = Number(r[amtField] || 0);
      grandTotal += val;
      if (!byState[st]) byState[st] = { count: 0, total_amount: 0 };
      byState[st].count += 1;
      byState[st].total_amount = Math.round((byState[st].total_amount + val) * 100) / 100;
    }
    exactTotals = {
      amount_field: amtField,
      counted_records: aggRowsRaw.length,
      grand_total_amount: Math.round(grandTotal * 100) / 100,
      by_state: byState,
    };
  }

  return {
    ok: true,
    model,
    operation: "search_read",
    returned_count: rows.length,
    total_matching_count: totalMatchingCount,
    is_truncated: isTruncated,
    ...(isTruncated
      ? {
          warning: `DATA TERPOTONG: hanya ${rows.length} dari ${totalMatchingCount} record ditampilkan di array 'records'. WAJIB gunakan 'total_matching_count' dan 'exact_totals_all_matching' untuk melaporkan jumlah & total nominal, JANGAN menjumlahkan sebagian baris secara manual!`,
        }
      : {}),
    ...(exactTotals ? { exact_totals_all_matching: exactTotals } : {}),
    records: rows,
  };
}

// ============================================================================
// TIER 2: CONTROLLED DRAFT CREATE & DRAFT-ONLY EDIT
// ============================================================================
export async function odooManageDraft(args: {
  model: string;
  operation: string;
  record_ids?: number[];
  vals: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  const model = sanitizeModelName(args.model);
  if (BLOCKED_WRITE_MODELS.has(model)) {
    return { ok: false, blocked_by_guardrail: true, error: `Model sistem "${model}" tidak boleh diubah oleh AI.` };
  }

  const operation = String(args.operation || "").trim().toLowerCase();
  const rawVals = args.vals && typeof args.vals === "object" && !Array.isArray(args.vals) ? { ...args.vals } : {};

  // Hard guardrail: NEVER allow Tier 2 to set state directly (e.g. 'posted', 'done', 'approved')
  if ("state" in rawVals) {
    delete rawVals.state;
  }
  if (Object.keys(rawVals).length === 0) {
    return { ok: false, error: "Field vals kosong atau tidak valid." };
  }

  if (operation === "create_draft") {
    const created = await odooJson2(model, "create", { vals_list: [rawVals] });
    const newId = Array.isArray(created) ? Number(created[0]) : Number(created?.result ?? created);
    return {
      ok: true,
      tier: 2,
      model,
      operation: "create_draft",
      created_id: newId,
      message: `Draft record baru #${newId} berhasil dibuat pada ${model}.`,
    };
  }

  if (operation === "update_draft") {
    const ids = sanitizeRecordIds(args.record_ids);
    if (!ids.length) {
      return { ok: false, error: "record_ids wajib diisi untuk update_draft." };
    }

    // Hard guardrail: verify EVERY stateful record is strictly in 'draft' before writing!
    if (STATEFUL_MODELS.has(model)) {
      const current = normalizeOdooRecords(
        await odooJson2(model, "read", { ids, fields: ["id", "state"] }),
      );
      if (current.length !== ids.length) {
        return { ok: false, error: `Sebagian record pada ${model} tidak ditemukan di Odoo.` };
      }
      const nonDraft = current.filter((r: any) => String(r.state || "").toLowerCase() !== "draft");
      if (nonDraft.length > 0) {
        const list = nonDraft.map((r: any) => `#${r.id} (${r.state})`).join(", ");
        return {
          ok: false,
          blocked_by_guardrail: true,
          error: `Guardrail Tier 2: Record ${model} ${list} bukan berstatus 'draft'. Perubahan pada transaksi yang sudah diajukan/diposting wajib menggunakan odoo_execute_sensitive_action dengan konfirmasi eksplisit.`,
        };
      }
    }

    await odooJson2(model, "write", { ids, vals: rawVals });
    return {
      ok: true,
      tier: 2,
      model,
      operation: "update_draft",
      updated_ids: ids,
      updated_fields: Object.keys(rawVals),
      message: `Draft ${model} (${ids.map((i) => "#" + i).join(", ")}) berhasil diperbarui.`,
    };
  }

  return { ok: false, error: `Operation Tier 2 tidak dikenal: "${operation}". Gunakan "create_draft" atau "update_draft".` };
}

// ============================================================================
// TIER 3: SENSITIVE ACTIONS (POST / APPROVE / PAY / CANCEL / EDIT POSTED / DELETE)
// ============================================================================
export async function inspectOdooTargetSnapshot(
  modelRaw: string,
  recordIdsRaw: number[],
): Promise<Array<Record<string, unknown>>> {
  const model = sanitizeModelName(modelRaw);
  const ids = sanitizeRecordIds(recordIdsRaw);
  if (!ids.length) return [];
  try {
    const candidateFields = ["id", "name", "display_name", "state", "date", "amount_total", "total_amount", "amount"];
    const fieldsMeta = await odooJson2(model, "fields_get", { attributes: ["type"] });
    const metaObj = (fieldsMeta?.result && typeof fieldsMeta.result === "object" ? fieldsMeta.result : fieldsMeta) || {};
    const validFields = candidateFields.filter((f) => f === "id" || f in metaObj);
    const rows = normalizeOdooRecords(await odooJson2(model, "read", { ids, fields: validFields }));
    return rows;
  } catch {
    return ids.map((id) => ({ id }));
  }
}

export async function executeOdooSensitiveActionNow(args: {
  model: string;
  action_type: string;
  method_name?: string;
  record_ids: number[];
  vals?: Record<string, unknown>;
}): Promise<Record<string, unknown>> {
  const model = sanitizeModelName(args.model);
  if (BLOCKED_WRITE_MODELS.has(model)) {
    return { ok: false, blocked_by_guardrail: true, error: `Model sistem "${model}" diblokir permanen dari aksi AI.` };
  }

  const ids = sanitizeRecordIds(args.record_ids);
  if (!ids.length) {
    return { ok: false, error: "record_ids (minimal 1 ID) wajib diisi." };
  }

  const actionType = String(args.action_type || "").trim().toLowerCase();

  if (actionType === "call_method") {
    const methodName = String(args.method_name || "").trim();
    if (!ALLOWED_SENSITIVE_METHODS.has(methodName)) {
      return {
        ok: false,
        blocked_by_guardrail: true,
        error: `Method "${methodName}" tidak termasuk daftar method workflow yang diizinkan (${Array.from(ALLOWED_SENSITIVE_METHODS).join(", ")}).`,
      };
    }
    const res = await odooJson2(model, methodName, { ids });
    const after = await inspectOdooTargetSnapshot(model, ids);
    return {
      ok: true,
      tier: 3,
      model,
      action_type: "call_method",
      method_name: methodName,
      record_ids: ids,
      odoo_response: res,
      records_after: after,
    };
  }

  if (actionType === "write_record") {
    const vals = args.vals && typeof args.vals === "object" && !Array.isArray(args.vals) ? args.vals : {};
    if (Object.keys(vals).length === 0) {
      return { ok: false, error: "vals wajib diisi untuk write_record." };
    }
    await odooJson2(model, "write", { ids, vals });
    const after = await inspectOdooTargetSnapshot(model, ids);
    return {
      ok: true,
      tier: 3,
      model,
      action_type: "write_record",
      record_ids: ids,
      updated_fields: Object.keys(vals),
      records_after: after,
    };
  }

  if (actionType === "unlink_record") {
    const before = await inspectOdooTargetSnapshot(model, ids);
    if (model === "hr.expense") {
      const nonDraftIds = before
        .filter((r) => String(r.state || "").toLowerCase() !== "draft")
        .map((r) => Number(r.id))
        .filter((id) => Number.isInteger(id) && id > 0);
      if (nonDraftIds.length > 0) {
        let resetOk = false;
        let lastResetErr = "";
        for (const resetMethod of ["action_reset", "button_draft"]) {
          try {
            await odooJson2(model, resetMethod, { ids: nonDraftIds });
            resetOk = true;
            break;
          } catch (e) {
            lastResetErr = e instanceof Error ? e.message : String(e);
          }
        }
        if (!resetOk) {
          return {
            ok: false,
            error: `Expense sudah berstatus non-draft di Odoo dan belum bisa otomatis di-reset ke draft (${lastResetErr.slice(0, 220)}). Jika sudah ada journal entry / pembayaran posted, journal tersebut perlu di-reset atau dibatalkan terlebih dahulu.`,
            records_before: before,
          };
        }
      }
    }
    await odooJson2(model, "unlink", { ids });
    return {
      ok: true,
      tier: 3,
      model,
      action_type: "unlink_record",
      deleted_ids: ids,
      deleted_snapshot: before,
    };
  }

  return {
    ok: false,
    error: `action_type tidak dikenal: "${actionType}". Gunakan "call_method", "write_record", atau "unlink_record".`,
  };
}

// ============================================================================
// ODOO ATTACHMENTS: SMART CROSS-MODEL SEARCH & BINARY DOWNLOAD (ir.attachment)
// ============================================================================
const ALLOWED_ATTACHMENT_MIMES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "application/vnd.ms-excel",
  "text/csv",
];

function isBusinessAttachment(att: Record<string, unknown>): boolean {
  const mime = String(att.mimetype || "").toLowerCase();
  const name = String(att.name || "").toLowerCase();
  if (!name || name.endsWith(".css") || name.endsWith(".js") || name.endsWith(".scss") || name.endsWith(".map")) {
    return false;
  }
  if (mime.startsWith("image/") || mime === "application/pdf") return true;
  if (ALLOWED_ATTACHMENT_MIMES.includes(mime)) return true;
  return /\.(pdf|png|jpe?g|webp|xlsx?|docx?|csv)$/i.test(name);
}

export async function odooSearchAttachments(opts: {
  search?: string | null;
  res_model?: string | null;
  res_id?: number | null;
  limit?: number;
}): Promise<Record<string, unknown>> {
  const search = String(opts.search || "").trim();
  const resModel = String(opts.res_model || "").trim();
  const resId = Number(opts.res_id || 0) || null;
  const limit = Math.max(1, Math.min(30, Number(opts.limit || 20)));

  const foundById = new Map<number, Record<string, unknown>>();
  const matchedRecords: Array<Record<string, unknown>> = [];

  const fetchAttsFor = async (model: string, ids: number[]) => {
    if (!ids.length) return;
    try {
      const raw = await odooJson2("ir.attachment", "search_read", {
        domain: [
          ["res_model", "=", model],
          ["res_id", "in", ids.slice(0, 20)],
          ["type", "=", "binary"],
        ],
        fields: ["id", "name", "mimetype", "file_size", "res_model", "res_id", "res_name", "create_date"],
        limit: 30,
        order: "id desc",
      });
      for (const a of normalizeOdooRecords(raw)) {
        if (isBusinessAttachment(a) && Number(a.id)) foundById.set(Number(a.id), a);
      }
    } catch {
      // Non-fatal
    }
  };

  if (resModel && resId) {
    await fetchAttsFor(resModel, [resId]);
  }

  if (search) {
    // Search simultaneously across ir.attachment name, account.move (bills/invoices/journals), purchase.order, sale.order, hr.expense, account.payment
    const [directAtts, moves, pos, sos, exps, pays] = await Promise.all([
      odooJson2("ir.attachment", "search_read", {
        domain: [
          ["type", "=", "binary"],
          ["res_model", "in", ["account.move", "purchase.order", "sale.order", "hr.expense", "hr.expense.sheet", "account.payment", "mail.message"]],
          "|",
          ["name", "ilike", search],
          ["res_name", "ilike", search],
        ],
        fields: ["id", "name", "mimetype", "file_size", "res_model", "res_id", "res_name", "create_date"],
        limit: 20,
        order: "id desc",
      }).then(normalizeOdooRecords).catch(() => []),
      odooJson2("account.move", "search_read", {
        domain: [
          "|", "|", "|",
          ["name", "ilike", search],
          ["ref", "ilike", search],
          ["invoice_origin", "ilike", search],
          ["partner_id.name", "ilike", search],
        ],
        fields: ["id", "name", "ref", "move_type", "partner_id", "amount_total", "state", "invoice_origin"],
        limit: 12,
        order: "id desc",
      }).then(normalizeOdooRecords).catch(() => []),
      odooJson2("purchase.order", "search_read", {
        domain: [
          "|", "|",
          ["name", "ilike", search],
          ["partner_ref", "ilike", search],
          ["partner_id.name", "ilike", search],
        ],
        fields: ["id", "name", "partner_ref", "partner_id", "amount_total", "state", "invoice_ids"],
        limit: 10,
        order: "id desc",
      }).then(normalizeOdooRecords).catch(() => []),
      odooJson2("sale.order", "search_read", {
        domain: [
          "|",
          ["name", "ilike", search],
          ["partner_id.name", "ilike", search],
        ],
        fields: ["id", "name", "partner_id", "amount_total", "state"],
        limit: 8,
        order: "id desc",
      }).then(normalizeOdooRecords).catch(() => []),
      odooJson2("hr.expense", "search_read", {
        domain: [
          "|",
          ["name", "ilike", search],
          ["employee_id.name", "ilike", search],
        ],
        fields: ["id", "name", "total_amount", "state"],
        limit: 10,
        order: "id desc",
      }).then(normalizeOdooRecords).catch(() => []),
      odooJson2("account.payment", "search_read", {
        domain: [
          "|", "|",
          ["name", "ilike", search],
          ["memo", "ilike", search],
          ["partner_id.name", "ilike", search],
        ],
        fields: ["id", "name", "partner_id", "amount", "state", "move_id"],
        limit: 10,
        order: "id desc",
      }).then(normalizeOdooRecords).catch(() => []),
    ]);

    for (const a of directAtts) {
      if (isBusinessAttachment(a) && Number(a.id)) foundById.set(Number(a.id), a);
    }

    const moveIds = new Set<number>(moves.map((m: any) => Number(m.id)).filter(Boolean));
    for (const po of pos) {
      matchedRecords.push({ model: "purchase.order", id: po.id, name: po.name, ref: po.partner_ref, partner: po.partner_id, amount: po.amount_total, state: po.state });
      if (Array.isArray(po.invoice_ids)) {
        for (const invId of po.invoice_ids) {
          if (Number(invId)) moveIds.add(Number(invId));
        }
      }
    }
    for (const m of moves) {
      matchedRecords.push({ model: "account.move", id: m.id, name: m.name, ref: m.ref, origin: m.invoice_origin, partner: m.partner_id, amount: m.amount_total, state: m.state });
    }
    for (const p of pays) {
      const mId = Array.isArray(p.move_id) ? Number(p.move_id[0]) : Number(p.move_id || 0);
      if (mId) moveIds.add(mId);
    }

    await Promise.all([
      fetchAttsFor("account.move", Array.from(moveIds)),
      fetchAttsFor("purchase.order", pos.map((x: any) => Number(x.id)).filter(Boolean)),
      fetchAttsFor("sale.order", sos.map((x: any) => Number(x.id)).filter(Boolean)),
      fetchAttsFor("hr.expense", exps.map((x: any) => Number(x.id)).filter(Boolean)),
      fetchAttsFor("account.payment", pays.map((x: any) => Number(x.id)).filter(Boolean)),
    ]);
  }

  const attachments = Array.from(foundById.values())
    .sort((a: any, b: any) => Number(b.id) - Number(a.id))
    .slice(0, limit)
    .map((a: any) => ({
      attachment_id: Number(a.id),
      name: String(a.name || ""),
      mimetype: String(a.mimetype || ""),
      file_size_kb: Math.round((Number(a.file_size || 0) / 1024) * 10) / 10,
      res_model: String(a.res_model || ""),
      res_id: Number(a.res_id || 0),
      res_name: String(a.res_name || ""),
      create_date: String(a.create_date || ""),
    }));

  return {
    ok: true,
    query: search || `${resModel}#${resId}`,
    attachments_count: attachments.length,
    attachments,
    matched_odoo_records: matchedRecords.slice(0, 15),
  };
}

export async function odooDownloadAttachmentBinary(attachmentId: number): Promise<{
  ok: boolean;
  id?: number;
  name?: string;
  mimetype?: string;
  bytes?: Uint8Array;
  res_model?: string;
  res_id?: number;
  res_name?: string;
  error?: string;
}> {
  if (!Number.isInteger(attachmentId) || attachmentId <= 0) {
    return { ok: false, error: "attachment_id tidak valid." };
  }
  const baseFields = ["id", "name", "mimetype", "file_size", "res_model", "res_id", "res_name"];
  let raw: any;
  let binaryField: "raw" | "datas" = "raw";
  try {
    raw = await odooJson2("ir.attachment", "read", {
      ids: [attachmentId],
      fields: [...baseFields, "raw"],
      context: { bin_size: false },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Invalid field\s+['"]raw['"]/i.test(msg)) {
      binaryField = "datas";
      raw = await odooJson2("ir.attachment", "read", {
        ids: [attachmentId],
        fields: [...baseFields, "datas"],
        context: { bin_size: false },
      });
    } else {
      throw err;
    }
  }
  const rows = normalizeOdooRecords(raw);
  const att = rows[0];
  if (!att) return { ok: false, error: `Attachment #${attachmentId} tidak ditemukan di Odoo.` };
  if (!isBusinessAttachment(att)) {
    return { ok: false, error: `Attachment #${attachmentId} (${att.name}) bukan file dokumen/gambar bisnis yang valid.` };
  }
  const rawPayload = att[binaryField] ?? att.raw ?? att.datas ?? "";
  const rawString =
    rawPayload && typeof rawPayload === "object"
      ? String((rawPayload as Record<string, unknown>).content ?? (rawPayload as Record<string, unknown>).data ?? "")
      : String(rawPayload || "");
  const resolvedName =
    String(att.name || "").trim() ||
    (rawPayload && typeof rawPayload === "object" ? String((rawPayload as Record<string, unknown>).filename || "").trim() : "") ||
    `odoo-attachment-${attachmentId}`;
  const b64 = rawString.replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  if (!b64) return { ok: false, error: `Attachment #${attachmentId} (${resolvedName}) tidak memiliki konten binary di Odoo.` };

  let binStr: string;
  try {
    binStr = atob(b64);
  } catch {
    return { ok: false, error: `Konten binary attachment #${attachmentId} (${resolvedName}) tidak valid (bukan base64).` };
  }
  if (binStr.length > 16 * 1024 * 1024) {
    return { ok: false, error: `Ukuran file ${resolvedName} melebihi batas 16 MB untuk pengiriman cepat via WhatsApp.` };
  }
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

  return {
    ok: true,
    id: Number(att.id),
    name: resolvedName,
    mimetype: String(att.mimetype || "application/pdf"),
    bytes,
    res_model: String(att.res_model || ""),
    res_id: Number(att.res_id || 0),
    res_name: String(att.res_name || ""),
  };
}

const BLOCKED_SYSTEM_ODOO_MODELS = new Set([
  "res.users",
  "res.groups",
  "ir.config_parameter",
  "ir.cron",
  "ir.rule",
  "ir.model",
  "ir.model.access",
  "ir.module.module",
  "ir.actions.server",
  "base.automation",
]);

export async function odooUploadAttachment(opts: {
  res_model: string;
  res_id: number;
  filename: string;
  base64: string;
  mimetype?: string | null;
  set_as_main?: boolean;
}): Promise<Record<string, unknown>> {
  const model = String(opts.res_model || "").trim().toLowerCase();
  const resId = Number(opts.res_id || 0);
  if (!model || !/^[a-z][a-z0-9_.]{2,60}$/.test(model) || BLOCKED_SYSTEM_ODOO_MODELS.has(model)) {
    return {
      ok: false,
      error: `Model "${model}" tidak diizinkan untuk upload lampiran demi keamanan sistem.`,
    };
  }
  if (!Number.isInteger(resId) || resId <= 0) {
    return { ok: false, error: "res_id harus berupa angka ID record Odoo yang valid." };
  }
  const cleanB64 = String(opts.base64 || "").replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  if (!cleanB64) {
    return { ok: false, error: "Konten file (base64) kosong." };
  }
  const filename = String(opts.filename || "document.pdf").trim().slice(0, 180) || "document.pdf";
  const mimetype = String(opts.mimetype || "").trim() ||
    (/\.pdf$/i.test(filename)
      ? "application/pdf"
      : /\.png$/i.test(filename)
      ? "image/png"
      : /\.xlsx$/i.test(filename)
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : /\.xls$/i.test(filename)
      ? "application/vnd.ms-excel"
      : /\.csv$/i.test(filename)
      ? "text/csv"
      : "image/jpeg");

  // 1. Confirm target record exists in Odoo 20
  const targetRows = normalizeOdooRecords(
    await odooJson2(model, "search_read", {
      domain: [["id", "=", resId]],
      fields: ["id", "name"],
      limit: 1,
    }),
  );
  if (targetRows.length === 0) {
    return { ok: false, error: `Record ${model} #${resId} tidak ditemukan di Odoo.` };
  }
  const targetName = String(targetRows[0]?.name || `${model} #${resId}`);

  // 2. Create ir.attachment in Odoo 20 (Odoo 20 JSON-2 requires 'raw' for binary base64 to pass _check_contents!)
  const vals: Record<string, unknown> = {
    name: filename,
    type: "binary",
    raw: cleanB64,
    res_model: model,
    res_id: resId,
    mimetype,
  };
  let created: unknown;
  try {
    created = await odooJson2("ir.attachment", "create", { vals_list: [vals] });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Invalid field\s+['"]raw['"]/i.test(msg)) {
      const altVals = { ...vals, datas: cleanB64 };
      delete (altVals as any).raw;
      created = await odooJson2("ir.attachment", "create", { vals_list: [altVals] });
    } else {
      throw err;
    }
  }
  const attachmentId = Array.isArray(created) ? Number(created[0]) : Number(created);
  if (!Number.isFinite(attachmentId) || attachmentId <= 0) {
    return { ok: false, error: `Odoo gagal mengembalikan attachment ID baru (${JSON.stringify(created)}).` };
  }

  // 3. Best-effort link as main PDF viewer attachment on account.move (Invoices / Vendor Bills / Journals)
  let linkedAsMain = false;
  if (model === "account.move" && opts.set_as_main !== false) {
    try {
      await odooJson2("account.move", "write", {
        ids: [resId],
        vals: { message_main_attachment_id: attachmentId },
      });
      linkedAsMain = true;
    } catch {
      // Non-fatal: attachment is still attached to the record's paperclip & documents panel
    }
  }

  return {
    ok: true,
    attachment_id: attachmentId,
    filename,
    mimetype,
    res_model: model,
    res_id: resId,
    res_name: targetName,
    linked_as_main_preview: linkedAsMain,
  };
}

export async function odooCreateBankStatementTransaction(opts: {
  date: string;
  label: string;
  amount: number;
  journal_code?: string | null;
  partner_name?: string | null;
  counterpart_account_code?: string | null;
  counterpart_account_query?: string | null;
  keep_in_draft?: boolean;
}): Promise<Record<string, unknown>> {
  const dateStr = String(opts.date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { ok: false, error: `Format tanggal harus YYYY-MM-DD (diterima: "${dateStr}").` };
  }
  const label = String(opts.label || "").replace(/\s+/g, " ").trim();
  if (!label) {
    return { ok: false, error: "Label / keterangan transaksi bank wajib diisi." };
  }
  const amount = Number(opts.amount);
  if (!Number.isFinite(amount) || amount === 0) {
    return { ok: false, error: "Nominal (amount) harus angka non-nol (pakai tanda minus '-' untuk uang keluar, positif untuk uang masuk)." };
  }

  // 1. Resolve Bank Journal (default BNK1 / type='bank')
  const jCode = String(opts.journal_code || "BNK1").trim();
  const journals = normalizeOdooRecords(
    await odooJson2("account.journal", "search_read", {
      domain: [["type", "=", "bank"]],
      fields: ["id", "name", "code", "company_id"],
      limit: 10,
      order: "id asc",
    }),
  );
  const bankJournal =
    journals.find((j: any) => String(j.code || "").toUpperCase() === jCode.toUpperCase()) ||
    journals[0];
  if (!bankJournal?.id) {
    return { ok: false, error: "Jurnal Bank (BNK1) tidak ditemukan di Odoo 20." };
  }
  const journalId = Number(bankJournal.id);
  const companyId = Array.isArray(bankJournal.company_id) ? Number(bankJournal.company_id[0]) : null;

  // 2. Optional partner resolution
  let partnerId: number | null = null;
  let partnerResolvedName: string | null = null;
  if (opts.partner_name && String(opts.partner_name).trim()) {
    const pRows = normalizeOdooRecords(
      await odooJson2("res.partner", "search_read", {
        domain: [["name", "ilike", String(opts.partner_name).trim()]],
        fields: ["id", "name"],
        limit: 5,
      }).catch(() => []),
    );
    if (pRows[0]?.id) {
      partnerId = Number(pRows[0].id);
      partnerResolvedName = String(pRows[0].name || "");
    }
  }

  // 3. Optional counterpart account resolution (by exact code like '66110180' or name query)
  let counterpartAcc: { id: number; code: string; name: string } | null = null;
  const rawAccCode = String(opts.counterpart_account_code || "").replace(/\s+/g, "").trim();
  const rawAccQuery = String(opts.counterpart_account_query || "").trim();
  if (rawAccCode || rawAccQuery) {
    const accDomain: unknown[] = [];
    if (rawAccCode) {
      accDomain.push(["code", "=", rawAccCode]);
    } else {
      accDomain.push("|", ["code", "ilike", rawAccQuery], ["name", "ilike", rawAccQuery]);
    }
    let accRows = normalizeOdooRecords(
      await odooJson2("account.account", "search_read", {
        domain: accDomain,
        fields: ["id", "code", "name", "account_type"],
        limit: 10,
      }).catch(() => []),
    );
    if (accRows.length === 0 && rawAccCode) {
      accRows = normalizeOdooRecords(
        await odooJson2("account.account", "search_read", {
          domain: [["code", "ilike", rawAccCode]],
          fields: ["id", "code", "name", "account_type"],
          limit: 10,
        }).catch(() => []),
      );
    }
    if (accRows.length === 0 && rawAccQuery) {
      accRows = normalizeOdooRecords(
        await odooJson2("account.account", "search_read", {
          domain: [["name", "ilike", rawAccQuery]],
          fields: ["id", "code", "name", "account_type"],
          limit: 10,
        }).catch(() => []),
      );
    }
    if (accRows[0]?.id) {
      counterpartAcc = {
        id: Number(accRows[0].id),
        code: String(accRows[0].code || ""),
        name: String(accRows[0].name || ""),
      };
    } else {
      return {
        ok: false,
        error: `Akun lawan "${rawAccCode || rawAccQuery}" tidak ditemukan di Chart of Accounts (account.account) Odoo 20. Cek kode akun yang tepat terlebih dulu.`,
      };
    }
  }

  // 4. Create TRUE Modul Bank Transaction via account.bank.statement.line!
  // This is the EXACT record created when clicking: Aplikasi Akuntansi -> Modul Bank -> Baru -> Tambah & Tutup
  const stLineVals: Record<string, unknown> = {
    journal_id: journalId,
    date: dateStr,
    payment_ref: label,
    amount,
  };
  if (partnerId) stLineVals.partner_id = partnerId;

  const createdLine = await odooJson2("account.bank.statement.line", "create", {
    vals_list: [stLineVals],
  });
  const statementLineId = Array.isArray(createdLine) ? Number(createdLine[0]) : Number(createdLine);
  if (!Number.isFinite(statementLineId) || statementLineId <= 0) {
    return { ok: false, error: `Gagal membuat transaksi Modul Bank (account.bank.statement.line): ${JSON.stringify(createdLine)}` };
  }

  // Read back the linked move_id generated automatically by Odoo Modul Bank
  const readBack = normalizeOdooRecords(
    await odooJson2("account.bank.statement.line", "read", {
      ids: [statementLineId],
      fields: ["id", "date", "payment_ref", "amount", "move_id", "is_reconciled"],
    }),
  );
  const stLine = readBack[0] || {};
  const moveId = Array.isArray(stLine.move_id) ? Number(stLine.move_id[0]) : Number(stLine.move_id || 0);
  const moveName = Array.isArray(stLine.move_id) ? String(stLine.move_id[1] || "") : "";

  let accountAssigned = false;
  let finalMoveState = "posted";
  let accountAssignNote = "";

  // 5. If counterpart account was requested (e.g. 66110180 Administration Fees), map the Bank Suspense line cleanly!
  if (counterpartAcc && moveId > 0) {
    try {
      const moveLines = normalizeOdooRecords(
        await odooJson2("account.move.line", "search_read", {
          domain: [["move_id", "=", moveId]],
          fields: ["id", "account_id", "debit", "credit", "balance", "name"],
          limit: 10,
        }),
      );
      const suspenseLine =
        moveLines.find((l: any) => /suspense|11120006/i.test(Array.isArray(l.account_id) ? String(l.account_id[1] || "") : "")) ||
        moveLines.find((l: any) => !/mandiri|11120004/i.test(Array.isArray(l.account_id) ? String(l.account_id[1] || "") : ""));

      if (suspenseLine?.id) {
        // Reset linked move to draft so Odoo lets us replace Bank Suspense -> target expense/income account
        await odooJson2("account.move", "button_draft", { ids: [moveId] }).catch(() => null);
        await odooJson2("account.move", "write", {
          ids: [moveId],
          vals: {
            line_ids: [[1, Number(suspenseLine.id), { account_id: counterpartAcc.id }]],
          },
        });
        if (opts.keep_in_draft === true) {
          finalMoveState = "draft";
        } else {
          await odooJson2("account.move", "action_post", { ids: [moveId] });
          finalMoveState = "posted";
        }
        accountAssigned = true;
        accountAssignNote = `Akun lawan berhasil diarahkan ke ${counterpartAcc.code} ${counterpartAcc.name} (status jurnal: ${finalMoveState}).`;
      } else {
        accountAssignNote = "Baris Bank Suspense tidak ditemukan pada jurnal turunan — transaksi tetap tersimpan di Modul Bank untuk dipilih akunnya.";
      }
    } catch (accErr) {
      accountAssignNote = `Transaksi Modul Bank berhasil dibuat (#${statementLineId}), tetapi pengubahan akun lawan ke ${counterpartAcc.code} menemui kendala: ${accErr instanceof Error ? accErr.message : String(accErr)}`;
    }
  } else if (opts.keep_in_draft === true && moveId > 0) {
    await odooJson2("account.move", "button_draft", { ids: [moveId] }).catch(() => null);
    finalMoveState = "draft";
  }

  return {
    ok: true,
    model: "account.bank.statement.line",
    statement_line_id: statementLineId,
    move_id: moveId,
    move_name: moveName || `BNK1#${moveId}`,
    journal_code: String(bankJournal.code || "BNK1"),
    company_id: companyId,
    date: dateStr,
    label,
    amount_idr: amount,
    partner: partnerResolvedName,
    counterpart_account: counterpartAcc ? `${counterpartAcc.code} ${counterpartAcc.name}` : "11120006 Bank Suspense Account (menunggu pemilihan akun)",
    account_assigned: accountAssigned,
    move_state: finalMoveState,
    note: accountAssignNote || "Berhasil diinput langsung ke Modul Bank (account.bank.statement.line) — langsung muncul di layar Rekonsiliasi Bank Odoo 20!",
  };
}

export interface OdooBankGlLine {
  id: number;
  date: string;
  move_name: string;
  label: string;
  partner: string;
  account: string;
  debit: number;
  credit: number;
  balance: number;
  parent_state: string;
}

export async function odooFetchBankMandiriReconciliationSnapshot(): Promise<{
  ok: boolean;
  account_label: string;
  posted_balance_idr: number;
  posted_lines: OdooBankGlLine[];
  draft_lines: OdooBankGlLine[];
  bank_suspense_balance_idr: number;
  bank_suspense_lines: OdooBankGlLine[];
  draft_bills_count: number;
  draft_bills_total_idr: number;
  draft_expenses_count: number;
  draft_expenses_total_idr: number;
  error?: string;
}> {
  const mapLine = (ln: any): OdooBankGlLine => ({
    id: Number(ln.id || 0),
    date: String(ln.date || ""),
    move_name: String(ln.move_name || ""),
    label: String(ln.name || ""),
    partner: Array.isArray(ln.partner_id) ? String(ln.partner_id[1] || "-") : "-",
    account: Array.isArray(ln.account_id) ? String(ln.account_id[1] || "") : String(ln.account_id || ""),
    debit: Number(ln.debit || 0),
    credit: Number(ln.credit || 0),
    balance: Math.round(Number(ln.balance ?? Number(ln.debit || 0) - Number(ln.credit || 0)) * 100) / 100,
    parent_state: String(ln.parent_state || ""),
  });

  // Wave 1 (only 2 lightweight Odoo calls — zero 429 rate-limit risk!)
  const [mandiriRaw, suspenseRaw] = await Promise.all([
    odooJson2("account.move.line", "search_read", {
      domain: [
        ["account_id.name", "ilike", "Mandiri"],
        ["parent_state", "in", ["posted", "draft"]],
      ],
      fields: ["id", "date", "move_name", "name", "partner_id", "account_id", "debit", "credit", "balance", "parent_state"],
      limit: 500,
      order: "date desc, id desc",
    }).then(normalizeOdooRecords),
    odooJson2("account.move.line", "search_read", {
      domain: [
        ["account_id.name", "ilike", "Bank Suspense"],
        ["parent_state", "in", ["posted", "draft"]],
      ],
      fields: ["id", "date", "move_name", "name", "partner_id", "account_id", "debit", "credit", "balance", "parent_state"],
      limit: 100,
      order: "date desc, id desc",
    }).then(normalizeOdooRecords).catch(() => []),
  ]);

  // Wave 2 (only 2 tiny summary calls)
  const [draftBillsRaw, draftExpRaw] = await Promise.all([
    odooJson2("account.move", "search_read", {
      domain: [["move_type", "=", "in_invoice"], ["state", "=", "draft"]],
      fields: ["id", "amount_total"],
      limit: 100,
    }).then(normalizeOdooRecords).catch(() => []),
    odooJson2("hr.expense", "search_read", {
      domain: [["state", "=", "draft"]],
      fields: ["id", "total_amount"],
      limit: 200,
    }).then(normalizeOdooRecords).catch(() => []),
  ]);

  const allMandiri = mandiriRaw.map(mapLine);
  const postedLines = allMandiri.filter((l) => l.parent_state === "posted");
  const draftLines = allMandiri.filter((l) => l.parent_state === "draft");
  const postedBalance = Math.round(postedLines.reduce((s, l) => s + l.balance, 0) * 100) / 100;

  const suspenseLines = suspenseRaw.map(mapLine);
  const suspensePosted = suspenseLines.filter((l) => l.parent_state === "posted");
  const suspenseBalance = Math.round(suspensePosted.reduce((s, l) => s + l.balance, 0) * 100) / 100;

  const draftBillsTotal = Math.round(draftBillsRaw.reduce((s: number, r: any) => s + Number(r.amount_total || 0), 0) * 100) / 100;
  const draftExpTotal = Math.round(draftExpRaw.reduce((s: number, r: any) => s + Number(r.total_amount || 0), 0) * 100) / 100;

  return {
    ok: true,
    account_label: postedLines[0]?.account || draftLines[0]?.account || "11120004 Bank Mandiri",
    posted_balance_idr: postedBalance,
    posted_lines: postedLines,
    draft_lines: [...draftLines, ...suspenseLines],
    bank_suspense_balance_idr: suspenseBalance,
    bank_suspense_lines: suspenseLines,
    draft_bills_count: draftBillsRaw.length,
    draft_bills_total_idr: draftBillsTotal,
    draft_expenses_count: draftExpRaw.length,
    draft_expenses_total_idr: draftExpTotal,
  };
}

// ============================================================================
// DETERMINISTIC CROSS-MODULE REIMBURSEMENT RECONCILIATION (hr.expense + account.move)
// ============================================================================
export interface MiscReimbursementRecord {
  id: number;
  name: string;
  ref: string;
  clean_title: string;
  erf_form: string | null;
  date: string;
  owner: string;
  amount_idr: number;
  state: string;
  move_type: string;
  is_payment_entry: boolean;
}

function extractErfFormNo(ref: string): string | null {
  const m = String(ref || "").match(/\d{3}\/FNC\/ERF-PILAR\/[IVX]+\/\d{4}/i);
  return m ? m[0].toUpperCase() : null;
}

function inferOwnerFromRef(ref: string): string | null {
  const s = String(ref || "");
  const m = s.match(/reimburse(?:ment)?\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){0,2})/i);
  if (m && m[1] && !/^(pilark|pilar|office|kantor|karyawan)$/i.test(m[1].trim())) {
    return m[1].trim();
  }
  return null;
}

export async function fetchMiscReimbursementsFromOdoo(opts?: {
  employee_name?: string | null;
  date_from?: string | null;
  date_to?: string | null;
}): Promise<{
  misc_expense_entries: MiscReimbursementRecord[];
  misc_payment_entries: MiscReimbursementRecord[];
  unique_erf_batches: Array<{ form_no: string; amount_idr: number; moves: string[]; date: string; state: string; owner: string | null; in_hr_expense_via_bill: boolean }>;
  raw_moves: Array<Record<string, unknown>>;
}> {
  const empFilter = String(opts?.employee_name || "").trim().toLowerCase();
  const dateFrom = opts?.date_from && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.date_from).trim()) ? String(opts.date_from).trim() : null;
  const dateTo = opts?.date_to && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.date_to).trim()) ? String(opts.date_to).trim() : null;

  const moveDomain: unknown[] = [
    ["state", "!=", "cancel"],
    "|", "|",
    ["ref", "ilike", "reimburse"],
    ["ref", "ilike", "ERF-PILAR"],
    ["name", "ilike", "ERF"],
  ];

  const allMoves = normalizeOdooRecords(
    await odooJson2("account.move", "search_read", {
      domain: moveDomain,
      fields: ["id", "name", "ref", "date", "move_type", "partner_id", "amount_total", "state", "payment_state"],
      limit: 200,
      order: "date asc, id asc",
    }).catch(() => []),
  ) as any[];

  // Pass 1: Discover ERF form owners & which ERF forms already have a Vendor Bill (in_receipt/in_invoice -> linked to hr.expense)
  const formOwnerMap = new Map<string, string>();
  const formsWithBill = new Set<string>();
  const formsWithItemizedMisc = new Set<string>();

  for (const m of allMoves) {
    const ref = String(m.ref || "");
    const formNo = extractErfFormNo(ref);
    const partnerName = Array.isArray(m.partner_id) ? String(m.partner_id[1] || "").trim() : "";
    const inferredOwner = partnerName || inferOwnerFromRef(ref) || "";
    if (formNo && inferredOwner && !formOwnerMap.has(formNo)) {
      formOwnerMap.set(formNo, inferredOwner);
    }
    const mt = String(m.move_type || "");
    if (formNo && (mt === "in_receipt" || mt === "in_invoice")) {
      formsWithBill.add(formNo);
    }
    const isPayment = /pembayaran|payment|pelunasan/i.test(ref);
    if (formNo && mt === "entry" && !isPayment) {
      formsWithItemizedMisc.add(formNo);
    }
  }

  // Pass 2: Normalize every move with inherited owner & deduplicated classification
  const rawMoves: Array<Record<string, unknown>> = [];
  const miscExpenseEntries: MiscReimbursementRecord[] = [];
  const miscPaymentEntries: MiscReimbursementRecord[] = [];
  const erfByForm = new Map<string, { form_no: string; amount_idr: number; moves: string[]; date: string; state: string; owner: string | null; in_hr_expense_via_bill: boolean }>();

  for (const m of allMoves) {
    const ref = String(m.ref || "").trim();
    const name = String(m.name || "").trim();
    const dt = String(m.date || "").slice(0, 10);
    const mt = String(m.move_type || "");
    const formNo = extractErfFormNo(ref);
    const partnerName = Array.isArray(m.partner_id) ? String(m.partner_id[1] || "").trim() : "";
    const resolvedOwner = partnerName || inferOwnerFromRef(ref) || (formNo ? formOwnerMap.get(formNo) || "" : "") || "Karyawan";
    const amt = Math.round(Number(m.amount_total || 0) * 100) / 100;
    const isPayment = /pembayaran|payment|pelunasan/i.test(ref);

    // Filter by employee (using inherited owner!) and date range
    if (empFilter) {
      const hay = `${ref} ${resolvedOwner}`.toLowerCase();
      if (!hay.includes(empFilter)) continue;
    }
    if (dateFrom && dt && dt < dateFrom) continue;
    if (dateTo && dt && dt > dateTo) continue;

    rawMoves.push({
      id: Number(m.id),
      name,
      ref,
      date: dt,
      move_type: mt,
      partner: resolvedOwner,
      erf_form: formNo,
      amount_idr: amt,
      state: String(m.state || ""),
      payment_state: String(m.payment_state || ""),
      is_payment_entry: isPayment,
    });

    const key = formNo || name;
    const existingBatch = erfByForm.get(key);
    if (!existingBatch) {
      erfByForm.set(key, {
        form_no: key,
        amount_idr: amt,
        moves: [`${name} (${mt})`],
        date: dt,
        state: String(m.state || ""),
        owner: resolvedOwner,
        in_hr_expense_via_bill: formNo ? formsWithBill.has(formNo) : mt === "in_receipt" || mt === "in_invoice",
      });
    } else {
      existingBatch.moves.push(`${name} (${mt})`);
      // For batch totals: payment/bill total represents full ERF total (always >= single line item)
      if (amt > existingBatch.amount_idr) existingBatch.amount_idr = amt;
    }

    if (mt === "entry") {
      const shortErf = formNo ? `ERF-${formNo.slice(0, 3)}` : null;
      const strippedRef = ref
        .replace(/\d{3}\/FNC\/ERF-PILAR\/[IVX]+\/\d{4}/i, "")
        .replace(/^[\s\-–—:]+/, "")
        .trim();
      const cleanTitle = shortErf
        ? `[${shortErf}] ${strippedRef || name}`
        : strippedRef || name;

      const rec: MiscReimbursementRecord = {
        id: Number(m.id),
        name,
        ref,
        clean_title: cleanTitle,
        erf_form: formNo,
        date: dt,
        owner: resolvedOwner,
        amount_idr: amt,
        state: String(m.state || "posted"),
        move_type: mt,
        is_payment_entry: isPayment,
      };

      const belongsToBillBatch = Boolean(formNo && formsWithBill.has(formNo));
      if (isPayment) {
        miscPaymentEntries.push(rec);
        // Fallback: if an ERF has NO Bill and NO itemized MISC entries, include the single MISC entry so nothing is lost
        if (!belongsToBillBatch && (!formNo || !formsWithItemizedMisc.has(formNo))) {
          miscExpenseEntries.push(rec);
        }
      } else if (!belongsToBillBatch) {
        miscExpenseEntries.push(rec);
      }
    }
  }

  const uniqueErfBatches = Array.from(erfByForm.values()).sort((a, b) => a.form_no.localeCompare(b.form_no));
  return {
    misc_expense_entries: miscExpenseEntries,
    misc_payment_entries: miscPaymentEntries,
    unique_erf_batches: uniqueErfBatches,
    raw_moves: rawMoves,
  };
}

export async function odooAuditReimbursements(opts?: {
  employee_name?: string | null;
  date_from?: string | null;
  date_to?: string | null;
}): Promise<Record<string, unknown>> {
  const empFilter = String(opts?.employee_name || "").trim();
  const dateFrom = opts?.date_from && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.date_from).trim()) ? String(opts.date_from).trim() : null;
  const dateTo = opts?.date_to && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.date_to).trim()) ? String(opts.date_to).trim() : null;

  const expDomain: unknown[] = [];
  if (empFilter) expDomain.push(["employee_id.name", "ilike", empFilter]);
  if (dateFrom) expDomain.push(["date", ">=", dateFrom]);
  if (dateTo) expDomain.push(["date", "<=", dateTo]);

  const [expenses, miscData] = await Promise.all([
    odooJson2("hr.expense", "search_read", {
      domain: expDomain,
      fields: ["id", "name", "date", "employee_id", "total_amount", "state"],
      limit: 500,
      order: "date asc, id asc",
    })
      .then(normalizeOdooRecords)
      .catch(() => []),
    fetchMiscReimbursementsFromOdoo({
      employee_name: empFilter || null,
      date_from: dateFrom,
      date_to: dateTo,
    }),
  ]);

  const byState: Record<string, { count: number; total_idr: number; earliest_date: string | null; latest_date: string | null }> = {};
  let hrGrandTotal = 0;
  let hrNonRefusedCount = 0;
  let hrNonRefusedTotal = 0;
  for (const e of expenses as any[]) {
    const st = String(e.state || "unknown");
    const amt = Number(e.total_amount || 0);
    const dt = String(e.date || "").slice(0, 10) || null;
    hrGrandTotal += amt;
    if (st !== "refused") {
      hrNonRefusedCount += 1;
      hrNonRefusedTotal += amt;
    }
    if (!byState[st]) byState[st] = { count: 0, total_idr: 0, earliest_date: dt, latest_date: dt };
    byState[st].count += 1;
    byState[st].total_idr = Math.round((byState[st].total_idr + amt) * 100) / 100;
    if (dt && (!byState[st].earliest_date || dt < byState[st].earliest_date!)) byState[st].earliest_date = dt;
    if (dt && (!byState[st].latest_date || dt > byState[st].latest_date!)) byState[st].latest_date = dt;
  }

  const miscOnlyCount = miscData.misc_expense_entries.length;
  const miscOnlyTotalIdr = Math.round(miscData.misc_expense_entries.reduce((s, x) => s + x.amount_idr, 0) * 100) / 100;
  const uniqueErfTotalIdr = Math.round(miscData.unique_erf_batches.reduce((s, b) => s + b.amount_idr, 0) * 100) / 100;

  return {
    ok: true,
    filters: { employee_name: empFilter || "ALL", date_from: dateFrom || "ALL", date_to: dateTo || "ALL" },
    hr_expense_module: {
      total_all_states_count: expenses.length,
      total_all_states_idr: Math.round(hrGrandTotal * 100) / 100,
      active_non_refused_count: hrNonRefusedCount,
      active_non_refused_idr: Math.round(hrNonRefusedTotal * 100) / 100,
      by_state: byState,
    },
    misc_only_reimbursements_not_in_hr_expense: {
      count: miscOnlyCount,
      total_idr: miscOnlyTotalIdr,
      entries: miscData.misc_expense_entries.map((x) => ({
        move_id: x.id,
        name: x.name,
        date: x.date,
        erf_form: x.erf_form,
        owner: x.owner,
        title: x.clean_title,
        amount_idr: x.amount_idr,
        state: x.state,
      })),
      settlement_payment_moves: miscData.misc_payment_entries.map((x) => ({
        move_id: x.id,
        name: x.name,
        date: x.date,
        erf_form: x.erf_form,
        owner: x.owner,
        amount_idr: x.amount_idr,
      })),
    },
    combined_all_reimbursements_no_double_count: {
      total_items: hrNonRefusedCount + miscOnlyCount,
      total_idr: Math.round((hrNonRefusedTotal + miscOnlyTotalIdr) * 100) / 100,
      breakdown: `hr.expense (${hrNonRefusedCount} item = Rp ${Math.round(hrNonRefusedTotal).toLocaleString("id-ID")}) + jurnal MISC non-hr.expense (${miscOnlyCount} item = Rp ${Math.round(miscOnlyTotalIdr).toLocaleString("id-ID")})`,
    },
    account_move_erf_batches: {
      unique_erf_forms_count: miscData.unique_erf_batches.length,
      unique_erf_forms_total_idr: uniqueErfTotalIdr,
      forms: miscData.unique_erf_batches,
      raw_moves: miscData.raw_moves,
    },
    reconciliation_guidance:
      "PENTING: Jangan menjumlahkan mentah-mentah hr_expense (in_payment) dengan semua account_move_erf_batches karena ERF 002/003/004 ada di KEDUA modul, sedangkan ERF 001 dicatat sebagai 13 jurnal MISC terpisah di account.move (lihat misc_only_reimbursements_not_in_hr_expense). Gunakan combined_all_reimbursements_no_double_count untuk total gabungan tanpa double-count, dan gunakan finance_send_executive_report_wa(report_type='misc_reimbursements') jika diminta menarik/mengirim rekap & bukti khusus reimbursement yang hanya ada di MISC!",
  };
}

// ============================================================================
// FULL-ODOO ACCOUNTING CONTROLLER RADAR (ALL JOURNALS, MOVES, AR/AP, GL, TB)
// ============================================================================
export async function odooAccountingOverview(opts?: {
  date_from?: string | null;
  date_to?: string | null;
}): Promise<Record<string, unknown>> {
  const dateFrom = opts?.date_from && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.date_from).trim()) ? String(opts.date_from).trim() : null;
  const dateTo = opts?.date_to && /^\d{4}-\d{2}-\d{2}$/.test(String(opts.date_to).trim()) ? String(opts.date_to).trim() : null;

  const moveDomain: unknown[] = [["state", "!=", "cancel"]];
  const lineDomain: unknown[] = [["parent_state", "=", "posted"]];
  const expDomain: unknown[] = [["state", "!=", "refused"]];
  const payDomain: unknown[] = [["state", "!=", "canceled"]];

  if (dateFrom) {
    moveDomain.push(["date", ">=", dateFrom]);
    lineDomain.push(["date", ">=", dateFrom]);
    expDomain.push(["date", ">=", dateFrom]);
    payDomain.push(["date", ">=", dateFrom]);
  }
  if (dateTo) {
    moveDomain.push(["date", "<=", dateTo]);
    lineDomain.push(["date", "<=", dateTo]);
    expDomain.push(["date", "<=", dateTo]);
    payDomain.push(["date", "<=", dateTo]);
  }

  const [journals, moves, expenses] = await Promise.all([
    odooJson2("account.journal", "search_read", {
      domain: [],
      fields: ["id", "name", "code", "type"],
      limit: 50,
      order: "id asc",
    }).then(normalizeOdooRecords).catch(() => []),
    odooJson2("account.move", "search_read", {
      domain: moveDomain,
      fields: ["id", "name", "ref", "date", "move_type", "journal_id", "partner_id", "amount_total", "amount_residual", "state", "payment_state"],
      limit: 500,
      order: "date desc, id desc",
    }).then(normalizeOdooRecords).catch(() => []),
    odooJson2("hr.expense", "search_read", {
      domain: expDomain,
      fields: ["id", "total_amount", "state"],
      limit: 500,
    }).then(normalizeOdooRecords).catch(() => []),
  ]);

  const [payments, glLines] = await Promise.all([
    odooJson2("account.payment", "search_read", {
      domain: payDomain,
      fields: ["id", "payment_type", "amount", "state", "date"],
      limit: 500,
      order: "date asc, id asc",
    }).then(normalizeOdooRecords).catch(() => []),
    odooJson2("account.move.line", "search_read", {
      domain: lineDomain,
      fields: ["account_id", "debit", "credit", "balance"],
      limit: 2000,
      order: "date asc, id asc",
    }).then(normalizeOdooRecords).catch(() => []),
  ]);

  const byMoveType: Record<string, { count: number; draft_count: number; posted_count: number; total_idr: number; open_residual_idr: number }> = {};
  const byJournal: Record<string, { count: number; draft_count: number; posted_count: number; total_idr: number }> = {};

  for (const m of moves as any[]) {
    const mt = String(m.move_type || "unknown");
    const jName = Array.isArray(m.journal_id) ? String(m.journal_id[1] || "Other") : "Other";
    const st = String(m.state || "");
    const amt = Number(m.amount_total || 0);
    const res = st === "posted" ? Number(m.amount_residual || 0) : 0;

    if (!byMoveType[mt]) byMoveType[mt] = { count: 0, draft_count: 0, posted_count: 0, total_idr: 0, open_residual_idr: 0 };
    byMoveType[mt].count += 1;
    if (st === "draft") byMoveType[mt].draft_count += 1;
    if (st === "posted") byMoveType[mt].posted_count += 1;
    byMoveType[mt].total_idr = Math.round((byMoveType[mt].total_idr + amt) * 100) / 100;
    byMoveType[mt].open_residual_idr = Math.round((byMoveType[mt].open_residual_idr + res) * 100) / 100;

    if (!byJournal[jName]) byJournal[jName] = { count: 0, draft_count: 0, posted_count: 0, total_idr: 0 };
    byJournal[jName].count += 1;
    if (st === "draft") byJournal[jName].draft_count += 1;
    if (st === "posted") byJournal[jName].posted_count += 1;
    byJournal[jName].total_idr = Math.round((byJournal[jName].total_idr + amt) * 100) / 100;
  }

  const expByState: Record<string, { count: number; total_idr: number }> = {};
  for (const e of expenses as any[]) {
    const st = String(e.state || "unknown");
    if (!expByState[st]) expByState[st] = { count: 0, total_idr: 0 };
    expByState[st].count += 1;
    expByState[st].total_idr = Math.round((expByState[st].total_idr + Number(e.total_amount || 0)) * 100) / 100;
  }

  const paySummary = {
    total_count: payments.length,
    inbound_count: 0,
    inbound_idr: 0,
    outbound_count: 0,
    outbound_idr: 0,
  };
  for (const p of payments as any[]) {
    const amt = Number(p.amount || 0);
    if (p.payment_type === "inbound") {
      paySummary.inbound_count += 1;
      paySummary.inbound_idr = Math.round((paySummary.inbound_idr + amt) * 100) / 100;
    } else {
      paySummary.outbound_count += 1;
      paySummary.outbound_idr = Math.round((paySummary.outbound_idr + amt) * 100) / 100;
    }
  }

  const tbMap = new Map<string, { account: string; debit: number; credit: number; balance: number; lines: number }>();
  let totalGlDebit = 0;
  let totalGlCredit = 0;
  for (const ln of glLines as any[]) {
    const accLabel = Array.isArray(ln.account_id) ? String(ln.account_id[1] || "Unassigned") : "Unassigned";
    const d = Number(ln.debit || 0);
    const c = Number(ln.credit || 0);
    const b = Number(ln.balance ?? d - c);
    totalGlDebit += d;
    totalGlCredit += c;
    const cur = tbMap.get(accLabel) || { account: accLabel, debit: 0, credit: 0, balance: 0, lines: 0 };
    cur.debit = Math.round((cur.debit + d) * 100) / 100;
    cur.credit = Math.round((cur.credit + c) * 100) / 100;
    cur.balance = Math.round((cur.balance + b) * 100) / 100;
    cur.lines += 1;
    tbMap.set(accLabel, cur);
  }
  const trialBalanceAccounts = Array.from(tbMap.values())
    .filter((a) => Math.abs(a.debit) > 0.01 || Math.abs(a.credit) > 0.01)
    .sort((a, b) => a.account.localeCompare(b.account));

  return {
    ok: true,
    period: { date_from: dateFrom || "ALL", date_to: dateTo || "ALL" },
    journals: (journals as any[]).map((j) => ({ id: j.id, code: j.code, name: j.name, type: j.type })),
    account_moves_total: moves.length,
    account_moves_by_type: byMoveType,
    account_moves_by_journal: byJournal,
    hr_expense_by_state: expByState,
    payments_summary: paySummary,
    general_ledger_summary: {
      posted_lines_analyzed: glLines.length,
      total_debit_idr: Math.round(totalGlDebit * 100) / 100,
      total_credit_idr: Math.round(totalGlCredit * 100) / 100,
      active_coa_accounts_count: trialBalanceAccounts.length,
      trial_balance_accounts: trialBalanceAccounts.slice(0, 60),
    },
    available_pdf_reports: [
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
    ],
  };
}




