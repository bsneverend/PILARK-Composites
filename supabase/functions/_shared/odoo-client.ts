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
  const limit = Math.min(Math.max(1, Number(args.limit || 20)), 50);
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

  const res = await odooJson2(model, "search_read", body);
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

  return {
    ok: true,
    model,
    operation: "search_read",
    count: rows.length,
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
