// GENERATED FROM examples/agent-hook-plugin/lib. DO NOT EDIT.
import { readFileSync } from "node:fs";

const FILTER_SYSTEM_PROMPT = [
  "你是一个严格的相关性过滤器。输入是一个用户问题和若干条候选记忆片段（带编号）。你的任务：只保留那些“如果直接注入给回答该问题的助手，会有实质帮助”的片段；宁缺毋滥。",
  "判断标准：",
  "- 片段必须直接回答问题，或提供回答所必需的事实/偏好/约束/历史决定；只是同主题、同词出现、泛泛相关，一律不保留。",
  "- 仅标题、没有正文的条目不能回答任何问题，一律不保留。",
  "- 寒暄、测试、确认类问题（如“在吗”“只回复一个字：稳”“只回复两个字：在的”）没有任何检索需求，一律返回空数组。",
  "- 如果没有任何片段达到标准，返回空数组 []。",
  "- 不要因为“可能有参考价值”而保留；不要改写、总结片段内容。",
  "输出格式：只输出一行 JSON，例如 {\"keep\":[1,4]}，编号从 0 开始；不要解释。",
].join("\n");

/** Read the server VLM config for the relevance filter endpoint and key. */
export function readVlmConfig(path) {
  try {
    const vlm = JSON.parse(readFileSync(path, "utf-8")).vlm;
    if (!vlm || typeof vlm !== "object") return null;
    const apiBase = String(vlm.api_base || "").trim().replace(/\/+$/, "");
    const apiKey = String(vlm.api_key || "").trim();
    return apiBase && apiKey ? { apiBase, apiKey } : null;
  } catch {
    return null;
  }
}

/** Read the model chosen indices from one line of JSON. */
export function parseKeepIndices(text, count) {
  const match = /\{[^}]*\}/.exec(String(text || ""));
  if (!match) return null;
  let parsed;
  try { parsed = JSON.parse(match[0]); } catch { return null; }
  const raw = Array.isArray(parsed) ? parsed : parsed?.keep;
  if (!Array.isArray(raw)) return null;
  const numeric = value => (typeof value === "number" && Number.isInteger(value))
    || (typeof value === "string" && /^\d+$/.test(value));
  if (raw.some(value => numeric(value) && Number(value) >= count)) return null;
  const keep = new Set();
  for (const value of raw) {
    if (numeric(value) && Number(value) < count) keep.add(Number(value));
  }
  return [...keep].sort((left, right) => left - right);
}

/** One no-think relevance call; rejects on timeout, invalid JSON or HTTP failure. */
export async function requestRecallFilter({
  endpoint, apiKey, model, thinking, timeoutMs, query, entries, signal,
}) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("Recall filter timed out")), timeoutMs);
  try {
    const lines = entries.map((entry, index) => (
      `[${index}] 类别：${entry.category} 分数：${entry.score} 地址：${entry.uri}\n${entry.text || "（仅标题，无正文）"}`
    ));
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: FILTER_SYSTEM_PROMPT },
          { role: "user", content: `用户问题：\n${query}\n\n候选片段（${entries.length} 条）：\n\n${lines.join("\n\n")}` },
        ],
        max_tokens: 200,
        reasoning_effort: thinking,
      }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Recall filter HTTP ${response.status}`);
    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    const keep = parseKeepIndices(content, entries.length);
    if (!keep) throw new Error("Recall filter returned invalid JSON");
    return keep;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}
