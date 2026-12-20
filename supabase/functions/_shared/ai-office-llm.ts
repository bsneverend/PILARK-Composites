// ============================================================================
// PILARK AI Virtual Office — Multi-Brain Hybrid LLM Engine
// ============================================================================
// Intelligently routes across 3 live AI providers with automatic failover:
//   1. GROQ LPU (primary text & tool brain — sub-second 120B/27B reasoning!)
//      • openai/gpt-oss-120b (~340ms) -> qwen/qwen3.8-27b (~490ms) -> openai/gpt-oss-20b (~290ms)
//   2. BEASTFARMER AI (beastfarmer.xyz/v1 — cloud multi-model backup)
//      • nemotron-lightning -> deepseek-v4.1-flash-1214 -> flint-latest
//   3. GEMINI (multimodal image/PDF vision brain + ultimate fallback)
//      • gemini-3.5-flash-lite -> gemini-3.1-flash-lite -> gemini-3-flash-preview
// ============================================================================

export interface NormalizedLlmResult {
  parts: Array<Record<string, unknown>>;
  provider: "groq" | "beastfarmer" | "gemini";
  modelUsed: string;
  attempts?: string[];
}

export class LlmTransientError extends Error {
  readonly isQuotaOrDemand: boolean;
  constructor(message: string, isQuotaOrDemand = true) {
    super(message);
    this.name = "LlmTransientError";
    this.isQuotaOrDemand = isQuotaOrDemand;
  }
}

const GROQ_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
];

const BEASTFARMER_MODELS = [
  "subq-savant",
  "glm-5.3-flash",
];

function geminiSchemaToJsonSchema(node: unknown, depth = 0, ultraCompact = false): unknown {
  if (Array.isArray(node)) return node.map((x) => geminiSchemaToJsonSchema(x, depth + 1, ultraCompact));
  if (!node || typeof node !== "object") return node;
  const obj = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "type" && typeof v === "string") {
      out[k] = v.toLowerCase();
    } else if (k === "description" && typeof v === "string") {
      if (ultraCompact && depth >= 1) continue;
      out[k] = v.replace(/\s+/g, " ").trim().slice(0, depth === 0 ? 110 : 65);
    } else if (k === "properties" && v && typeof v === "object") {
      const props: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) {
        props[pk] = geminiSchemaToJsonSchema(pv, depth + 1, ultraCompact);
      }
      out[k] = props;
    } else {
      out[k] = geminiSchemaToJsonSchema(v, depth + 1, ultraCompact);
    }
  }
  if (out.type === "object" && !out.properties) {
    out.properties = {};
  }
  return out;
}

function stripReasoningTags(text: string): string {
  return String(text || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^\s*<\/think>\s*/gi, "")
    .trim();
}

function convertGeminiContentsToOpenAi(
  systemPrompt: string,
  contents: Array<Record<string, unknown>>,
  toolRespMaxChars = 3500,
): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [
    { role: "system", content: systemPrompt },
  ];

  // Track generated tool_call_ids across assistant -> tool turns
  let lastToolCallIds: Array<{ id: string; name: string }> = [];
  let callCounter = 1;

  for (const turn of contents) {
    const role = String(turn.role || "user");
    const parts = Array.isArray(turn.parts) ? (turn.parts as Array<Record<string, unknown>>) : [];

    if (role === "model") {
      const fnCalls = parts.filter((p) => p.functionCall);
      const textStr = parts
        .filter((p) => p.thought !== true && typeof p.text === "string")
        .map((p) => String(p.text || ""))
        .join("")
        .trim();

      if (fnCalls.length > 0) {
        lastToolCallIds = [];
        const toolCalls = fnCalls.map((p) => {
          const fc = p.functionCall as { name: string; args?: Record<string, unknown>; _callId?: string };
          const id = fc._callId || `call_${callCounter++}`;
          lastToolCallIds.push({ id, name: fc.name });
          return {
            id,
            type: "function",
            function: {
              name: fc.name,
              arguments: JSON.stringify(fc.args || {}),
            },
          };
        });
        messages.push({
          role: "assistant",
          content: textStr || null,
          tool_calls: toolCalls,
        });
      } else if (textStr) {
        messages.push({ role: "assistant", content: textStr });
      }
      continue;
    }

    // role === "user"
    const fnResps = parts.filter((p) => p.functionResponse);
    if (fnResps.length > 0) {
      fnResps.forEach((p, idx) => {
        const fr = p.functionResponse as { name: string; response: unknown };
        const matched = lastToolCallIds[idx] || lastToolCallIds.find((x) => x.name === fr.name);
        const toolCallId = matched?.id || `call_resp_${callCounter++}`;
        const rawJson = JSON.stringify(fr.response ?? {});
        const safeContent = rawJson.length > toolRespMaxChars ? rawJson.slice(0, toolRespMaxChars) + "...(truncated)" : rawJson;
        messages.push({
          role: "tool",
          tool_call_id: toolCallId,
          name: fr.name,
          content: safeContent,
        });
      });
      continue;
    }

    const userText = parts
      .filter((p) => typeof p.text === "string")
      .map((p) => String(p.text || ""))
      .join("\n")
      .trim();
    if (userText) {
      messages.push({ role: "user", content: userText });
    }
  }

  return messages;
}

function parseOpenAiMessageToParts(msg: Record<string, unknown>): Array<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = [];
  const rawContent = typeof msg.content === "string" ? stripReasoningTags(msg.content) : "";
  const toolCalls = Array.isArray(msg.tool_calls) ? (msg.tool_calls as Array<Record<string, unknown>>) : [];

  if (rawContent) {
    parts.push({ text: rawContent });
  }
  for (const tc of toolCalls) {
    const fn = (tc.function || {}) as { name?: string; arguments?: string };
    const name = String(fn.name || "").trim();
    if (!name) continue;
    let parsedArgs: Record<string, unknown> = {};
    if (typeof fn.arguments === "string" && fn.arguments.trim()) {
      try {
        const parsed = JSON.parse(fn.arguments);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsedArgs = parsed as Record<string, unknown>;
        }
      } catch {
        parsedArgs = {};
      }
    }
    parts.push({
      functionCall: {
        name,
        args: parsedArgs,
        _callId: String(tc.id || ""),
      },
    });
  }
  return parts;
}

async function callOpenAiCompatibleProvider(opts: {
  provider: "groq" | "beastfarmer";
  baseUrl: string;
  apiKey: string;
  models: string[];
  systemPrompt: string;
  contents: Array<Record<string, unknown>>;
  toolDeclarations: Array<{ name: string; description: string; parameters: Record<string, unknown> }>;
  forceToolCall: boolean;
  temperature: number;
  maxTokens: number;
  exhaustedKeys: Set<string>;
  timeoutMs: number;
  attempts: string[];
}): Promise<NormalizedLlmResult | null> {
  const ultraCompact = opts.provider === "groq";
  const messages = convertGeminiContentsToOpenAi(opts.systemPrompt, opts.contents, ultraCompact ? 2400 : 4200);
  const tools = opts.toolDeclarations.map((t) => ({
    type: "function",
    function: {
      name: t.name,
      description: String(t.description || "").replace(/\s+/g, " ").trim().slice(0, ultraCompact ? 110 : 160),
      parameters: geminiSchemaToJsonSchema(t.parameters, 0, ultraCompact),
    },
  }));

  for (const model of opts.models) {
    const cacheKey = `${opts.provider}:${model}`;
    if (opts.exhaustedKeys.has(cacheKey)) continue;

    const body: Record<string, unknown> = {
      model,
      messages,
      ...(opts.provider === "beastfarmer" && /subq/i.test(model)
        ? {}
        : { temperature: opts.temperature }),
      max_tokens: opts.provider === "groq" ? Math.min(opts.maxTokens, 900) : opts.maxTokens,
    };
    if (opts.provider === "groq" && /^openai\/gpt-oss/i.test(model)) {
      body.reasoning_effort = "low";
    }
    if (tools.length > 0) {
      body.tools = tools;
      body.tool_choice = opts.forceToolCall ? "required" : "auto";
    }

    try {
      const res = await fetch(`${opts.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${opts.apiKey}`,
          "Content-Type": "application/json",
          "User-Agent": "PILARK-AI-Office/1.0",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const msg = (data as any)?.choices?.[0]?.message;
        if (msg && typeof msg === "object") {
          const parts = parseOpenAiMessageToParts(msg as Record<string, unknown>);
          if (parts.length > 0) {
            opts.attempts.push(`${opts.provider}/${model}:200`);
            return { parts, provider: opts.provider, modelUsed: model, attempts: opts.attempts };
          }
        }
        opts.attempts.push(`${opts.provider}/${model}:empty`);
        continue;
      }

      // 400 tool_use_failed / schema hiccup or 413 payload too large or 429 TPM/RPM -> mark model exhausted for this run and seamlessly try next!
      const status = res.status;
      const errMsg = String((data as any)?.error?.message || `HTTP ${status}`);
      opts.attempts.push(`${opts.provider}/${model}:${status}:${errMsg.slice(0, 90)}`);
      console.warn(`[MultiBrain:${opts.provider}/${model}] HTTP ${status}: ${errMsg.slice(0, 140)}`);
      if (status === 401 || status === 403 || status === 404 || status === 413 || status === 429) {
        opts.exhaustedKeys.add(cacheKey);
      }
      continue;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      opts.attempts.push(`${opts.provider}/${model}:err:${msg.slice(0, 70)}`);
      console.warn(`[MultiBrain:${opts.provider}/${model}] Error: ${msg.slice(0, 120)}`);
      opts.exhaustedKeys.add(cacheKey);
      continue;
    }
  }

  return null;
}

function contentsHaveInlineMedia(contents: Array<Record<string, unknown>>): boolean {
  for (const turn of contents) {
    const parts = Array.isArray(turn.parts) ? (turn.parts as Array<Record<string, unknown>>) : [];
    if (parts.some((p) => Boolean(p.inline_data))) return true;
  }
  return false;
}

// Convert cross-provider tool turns (without Gemini's thoughtSignature) to plain-text turns
// so Gemini 3/3.5 never rejects a seamless mid-conversation failover from Groq/BeastFarmer!
function buildSafeContentsForGemini(contents: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  let prevTurnWasConvertedToolCall = false;

  for (const turn of contents) {
    const role = String(turn.role || "user");
    const parts = Array.isArray(turn.parts) ? (turn.parts as Array<Record<string, unknown>>) : [];

    if (role === "model") {
      const fnCalls = parts.filter((p) => p.functionCall);
      const hasCrossProviderCall = fnCalls.some((p) => !p.thoughtSignature && !(p.functionCall as any)?.thoughtSignature);
      if (fnCalls.length > 0 && hasCrossProviderCall) {
        prevTurnWasConvertedToolCall = true;
        const summaryLines = fnCalls.map((p) => {
          const fc = p.functionCall as { name: string; args?: Record<string, unknown> };
          return `[Tool dipanggil: ${fc.name}(${JSON.stringify(fc.args || {}).slice(0, 500)})]`;
        });
        const textBits = parts
          .filter((p) => p.thought !== true && typeof p.text === "string" && String(p.text).trim())
          .map((p) => String(p.text).trim());
        out.push({
          role: "model",
          parts: [{ text: [...textBits, ...summaryLines].join("\n") }],
        });
        continue;
      }
      prevTurnWasConvertedToolCall = false;
      out.push({
        ...turn,
        parts: parts.map((p) => {
          if (p.functionCall && typeof p.functionCall === "object") {
            const { _callId: _omit, ...restFc } = p.functionCall as Record<string, unknown>;
            return { ...p, functionCall: restFc };
          }
          return p;
        }),
      });
      continue;
    }

    const fnResps = parts.filter((p) => p.functionResponse);
    if (fnResps.length > 0 && prevTurnWasConvertedToolCall) {
      prevTurnWasConvertedToolCall = false;
      const respLines = fnResps.map((p) => {
        const fr = p.functionResponse as { name: string; response: unknown };
        const json = JSON.stringify(fr.response ?? {});
        return `[Hasil nyata tool ${fr.name}]: ${json.length > 6000 ? json.slice(0, 6000) + "...(truncated)" : json}`;
      });
      out.push({
        role: "user",
        parts: [{ text: respLines.join("\n\n") }],
      });
      continue;
    }

    prevTurnWasConvertedToolCall = false;
    out.push(turn);
  }

  return out;
}

export async function callMultiBrainLlm(opts: {
  systemPrompt: string;
  contents: Array<Record<string, unknown>>;
  toolDeclarations: Array<{ name: string; description: string; parameters: Record<string, unknown> }>;
  forceToolCall?: boolean;
  temperature?: number;
  maxTokens?: number;
  preferredThinking?: "minimal" | "low";
  geminiApiKey: string;
  geminiModels: string[];
  exhaustedKeys: Set<string>;
  geminiFallbackFn: (
    payload: Record<string, unknown>,
    preferredThinking: "minimal" | "low",
  ) => Promise<{ data: Record<string, unknown>; modelUsed: string }>;
}): Promise<NormalizedLlmResult> {
  const groqKey = (Deno.env.get("GROQ_API_KEY") || "").trim();
  const bfKey = (Deno.env.get("BEASTFARMER_API_KEY") || "").trim();
  const bfBaseUrl = (Deno.env.get("BEASTFARMER_BASE_URL") || "https://beastfarmer.xyz/v1").trim();
  const hasMedia = contentsHaveInlineMedia(opts.contents);
  const temperature = opts.temperature ?? 0.25;
  const maxTokens = opts.maxTokens ?? 2048;
  const forceTool = opts.forceToolCall === true && opts.toolDeclarations.length > 0;
  const attempts: string[] = [];

  // 1. Light Text & Initial Tool turns -> GROQ LPU FIRST (120B/27B reasoning in ~1-2s!)
  //    Skip Groq automatically if conversation already carries large tool results (avoids Free-Tier 8K TPM 429/413 stall).
  const approxContentChars = JSON.stringify(opts.contents).length + opts.systemPrompt.length;
  const fitsGroq8kBucket = approxContentChars < 12000 && opts.toolDeclarations.length <= 24;
  if (!hasMedia && groqKey && fitsGroq8kBucket) {
    const customGroq = (Deno.env.get("GROQ_MODELS") || "").split(",").map((s) => s.trim()).filter(Boolean);
    const groqResult = await callOpenAiCompatibleProvider({
      provider: "groq",
      baseUrl: "https://api.groq.com/openai/v1",
      apiKey: groqKey,
      models: customGroq.length > 0 ? customGroq : GROQ_MODELS,
      systemPrompt: opts.systemPrompt,
      contents: opts.contents,
      toolDeclarations: opts.toolDeclarations,
      forceToolCall: forceTool,
      temperature,
      maxTokens,
      exhaustedKeys: opts.exhaustedKeys,
      timeoutMs: 8000,
      attempts,
    });
    if (groqResult) return groqResult;
  }

  // 2. Secondary Cloud Brain -> BEASTFARMER AI (nemotron-lightning / flint-latest)
  if (!hasMedia && bfKey) {
    const customBf = (Deno.env.get("BEASTFARMER_MODELS") || "").split(",").map((s) => s.trim()).filter(Boolean);
    const bfResult = await callOpenAiCompatibleProvider({
      provider: "beastfarmer",
      baseUrl: bfBaseUrl,
      apiKey: bfKey,
      models: customBf.length > 0 ? customBf : BEASTFARMER_MODELS,
      systemPrompt: opts.systemPrompt,
      contents: opts.contents,
      toolDeclarations: opts.toolDeclarations,
      forceToolCall: forceTool,
      temperature,
      maxTokens,
      exhaustedKeys: opts.exhaustedKeys,
      timeoutMs: 5500,
      attempts,
    });
    if (bfResult) return bfResult;
  }

  // 3. Multimodal Vision (images/PDFs) & Ultimate Reliable Fallback -> GEMINI
  const geminiPayload: Record<string, unknown> = {
    system_instruction: { parts: [{ text: opts.systemPrompt }] },
    contents: buildSafeContentsForGemini(opts.contents),
    generationConfig: { temperature, maxOutputTokens: maxTokens },
  };
  if (opts.toolDeclarations.length > 0) {
    geminiPayload.tools = [{ functionDeclarations: opts.toolDeclarations }];
    if (forceTool) {
      geminiPayload.tool_config = { function_calling_config: { mode: "ANY" } };
    }
  }

  const { data, modelUsed } = await opts.geminiFallbackFn(geminiPayload, opts.preferredThinking || "low");
  const candidates = Array.isArray(data?.candidates) ? data.candidates : [];
  const candidate = (candidates[0] || {}) as { content?: { parts?: Array<Record<string, unknown>> } };
  const parts: Array<Record<string, unknown>> = candidate?.content?.parts || [];
  attempts.push(`gemini/${modelUsed}:200`);
  return { parts, provider: "gemini", modelUsed, attempts };
}
