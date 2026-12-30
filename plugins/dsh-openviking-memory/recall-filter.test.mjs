import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RECALL_CONTEXT_TEMPLATE, buildRecallBlockDetailed, estimateTokens } from "./shared/recall-core.mjs";
import { parseKeepIndices, readVlmConfig } from "./shared/recall-filter.mjs";

const ENTRIES = [
  { uri: "viking://user/default/memories/preferences/a.md", category: "preferences", score: 0.81, detail: "overview", text: "User prefers short answers." },
  { uri: "viking://user/default/memories/events/b.md", category: "events", score: 0.79, detail: "uri", text: "" },
];

function assembledContext(entries = ENTRIES) {
  return {
    ok: true,
    status: 200,
    result: {
      rendered: entries.map(entry => `<memory uri="${entry.uri}" type="${entry.category}" score="${entry.score}" detail="${entry.detail}">${entry.text}</memory>`).join("\n"),
      entries,
      stats: {},
    },
  };
}

function renderedEntry(entry) {
  const head = `<memory uri="${entry.uri}" type="${entry.category}" score="${Number(entry.score || 0).toFixed(2)}" detail="${entry.detail}"`;
  if (entry.detail === "uri" || !entry.text) return `${head} />`;
  return `${head}>\n${entry.text}\n</memory>`;
}

function wrapped(body) {
  return RECALL_CONTEXT_TEMPLATE.replace("{context}", () => body);
}

function filterConfig(overrides = {}) {
  return {
    recallLimit: 3,
    scoreThreshold: 0.75,
    recallRelevanceFilter: true,
    recallRelevanceModel: "hy4",
    recallRelevanceFallbackModel: "hy4-flash",
    recallRelevanceThinking: "no_think",
    recallRelevanceTimeoutMs: 3500,
    recallRelevanceMaxItems: 10,
    ovConfigPath: process.env.OPENVIKING_VLM_CONFIG,
    recallPeerScope: "all",
    timeoutMs: 10000,
    ...overrides,
  };
}

test("parseKeepIndices accepts only valid candidate numbers", () => {
  assert.deepEqual(parseKeepIndices("{\"keep\":[0,\"2\"]}", 3), [0, 2]);
  assert.deepEqual(parseKeepIndices("{\"keep\":[]}", 3), []);
  assert.equal(parseKeepIndices("not json", 3), null);
  assert.equal(parseKeepIndices("{\"keep\":[9]}", 3), null);
});

test("readVlmConfig requires both an endpoint and a key", () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const path = join(dir, "ov.conf");
  writeFileSync(path, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  assert.deepEqual(readVlmConfig(path), { apiBase: "https://tokenlink.woa.com/openapi/v1", apiKey: "secret" });
  assert.equal(readVlmConfig(join(dir, "missing.conf")), null);
});

test("empty server candidates do not call the relevance model", async () => {
  let calls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async () => { calls += 1; throw new Error("unexpected model call"); };
  try {
    const result = await buildRecallBlockDetailed(async () => ({
      ok: true, status: 200, result: { rendered: "", entries: [], stats: {} },
    }), filterConfig(), "在吗", { log: () => {} });
    assert.equal(result.block, "");
    assert.equal(calls, 0);
  } finally { globalThis.fetch = original; }
});

test("the relevance model keeps only the numbered original entries", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const configPath = join(dir, "ov.conf");
  writeFileSync(configPath, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  process.env.OPENVIKING_VLM_CONFIG = configPath;
  const original = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "{\"keep\":[0]}" } }] }) };
  };
  try {
    const result = await buildRecallBlockDetailed(async () => assembledContext(), filterConfig(), "Do I prefer short answers?", { log: () => {} });
    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].model, "hy4");
    assert.equal(bodies[0].reasoning_effort, "no_think");
    assert.ok(result.block.includes(ENTRIES[0].uri));
    assert.ok(result.block.includes("User prefers short answers."));
    assert.ok(!result.block.includes(ENTRIES[1].uri));
    assert.ok(result.block.startsWith("<openviking-context>"));
  } finally { globalThis.fetch = original; delete process.env.OPENVIKING_VLM_CONFIG; }
});

test("an empty keep array injects nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const configPath = join(dir, "ov.conf");
  writeFileSync(configPath, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  process.env.OPENVIKING_VLM_CONFIG = configPath;
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "{\"keep\":[]}" } }] }),
  });
  try {
    const result = await buildRecallBlockDetailed(async () => assembledContext(), filterConfig(), "稳", { log: () => {} });
    assert.equal(result.block, "");
  } finally { globalThis.fetch = original; delete process.env.OPENVIKING_VLM_CONFIG; }
});

test("timeout uses the fallback model and preserves the original text", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const configPath = join(dir, "ov.conf");
  writeFileSync(configPath, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  process.env.OPENVIKING_VLM_CONFIG = configPath;
  const original = globalThis.fetch;
  const models = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    models.push(body.model);
    if (body.model === "hy4") throw new DOMException("Recall filter timed out", "AbortError");
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "{\"keep\":[0]}" } }] }) };
  };
  try {
    const result = await buildRecallBlockDetailed(async () => assembledContext(), filterConfig(), "Do I prefer short answers?", { log: () => {} });
    assert.deepEqual(models, ["hy4", "hy4-flash"]);
    assert.ok(result.block.includes("User prefers short answers."));
  } finally { globalThis.fetch = original; delete process.env.OPENVIKING_VLM_CONFIG; }
});

test("filter failure injects nothing rather than the whole candidate block", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const configPath = join(dir, "ov.conf");
  writeFileSync(configPath, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  process.env.OPENVIKING_VLM_CONFIG = configPath;
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls += 1; return { ok: false, status: 500, json: async () => ({}) }; };
  try {
    const result = await buildRecallBlockDetailed(async () => assembledContext(), filterConfig(), "Do I prefer short answers?", { log: () => {} });
    assert.equal(calls, 1);
    assert.equal(result.block, "");
  } finally { globalThis.fetch = original; delete process.env.OPENVIKING_VLM_CONFIG; }
});


test("missing VLM config leaves the original recall block intact", async () => {
  const original = globalThis.fetch;
  const configPath = join(mkdtempSync(join(tmpdir(), "ov-vlm-")), "missing.conf");
  process.env.OPENVIKING_VLM_CONFIG = configPath;
  globalThis.fetch = async () => { throw new Error("unexpected model call"); };
  try {
    const result = await buildRecallBlockDetailed(async () => assembledContext(), filterConfig(), "Do I prefer short answers?", { log: () => {} });
    assert.ok(result.block.includes(ENTRIES[0].uri));
  } finally { globalThis.fetch = original; delete process.env.OPENVIKING_VLM_CONFIG; }
});

test("relevance-filtered entries stop at the token budget without cutting an entry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const configPath = join(dir, "ov.conf");
  writeFileSync(configPath, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  const entries = ["a", "b", "c"].map(letter => ({
    uri: `viking://user/default/memories/preferences/${letter}.md`,
    category: "preferences", score: 0.9, detail: "overview", text: "x".repeat(200),
  }));
  const single = wrapped(renderedEntry(entries[0]));
  const budgetTotal = Math.max(200, estimateTokens(single));

  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "{\"keep\":[0,1,2]}" } }] }),
  });
  try {
    const result = await buildRecallBlockDetailed(
      async () => assembledContext(entries),
      filterConfig({ ovConfigPath: configPath, recallTokenBudget: budgetTotal, recallMaxContentChars: 500, recallLimit: 4 }),
      "Do I prefer short answers?", { log: () => {} },
    );
    assert.equal(result.block, single);
    assert.equal(result.contentCount, 1);
    assert.equal(estimateTokens(result.block), estimateTokens(single));
    assert.ok(!result.block.includes("b.md"));
    assert.ok(!result.block.includes("..."));
  } finally { globalThis.fetch = original; }
});

test("exact budget boundary and recallLimit both cap relevance-filtered entries", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const configPath = join(dir, "ov.conf");
  writeFileSync(configPath, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  const entries = ["a", "b", "c"].map(letter => ({
    uri: `viking://user/default/memories/preferences/${letter}.md`,
    category: "preferences", score: 0.9, detail: "overview", text: "short text",
  }));
  const two = wrapped([renderedEntry(entries[0]), renderedEntry(entries[1])].join("\n"));
  const boundary = Math.max(200, estimateTokens(two));
  assert.ok(estimateTokens(wrapped(renderedEntry(entries[0]))) <= boundary);
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "{\"keep\":[0,1,2]}" } }] }),
  });
  try {
    const config = filterConfig({ ovConfigPath: configPath, recallTokenBudget: boundary, recallLimit: 2, recallMaxContentChars: 500 });
    const exact = await buildRecallBlockDetailed(async () => assembledContext(entries), config, "Do I prefer short answers?", { log: () => {} });
    assert.equal(exact.block, two);
    assert.equal(exact.budgetUsed, estimateTokens(two));
    const limited = await buildRecallBlockDetailed(
      async () => assembledContext(entries), { ...config, recallTokenBudget: 2000 }, "Do I prefer short answers?", { log: () => {} },
    );
    assert.equal(limited.block, two);
    assert.equal(limited.budgetUsed, estimateTokens(two));
  } finally { globalThis.fetch = original; }
});

test("recallMaxContentChars caps filtered entries while preserving the memory format", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const configPath = join(dir, "ov.conf");
  writeFileSync(configPath, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  const entry = { ...ENTRIES[0], text: "y".repeat(600) };
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "{\"keep\":[0]}" } }] }),
  });
  try {
    const result = await buildRecallBlockDetailed(
      async () => assembledContext([entry]),
      filterConfig({ ovConfigPath: configPath, recallTokenBudget: 2000, recallMaxContentChars: 100, recallLimit: 4 }),
      "Do I prefer short answers?", { log: () => {} },
    );
    assert.equal(result.block, wrapped(renderedEntry({ ...entry, text: `${"y".repeat(100)}...` })));
    assert.ok(result.block.includes(entry.uri));
    assert.equal(result.contentCount, 1);
  } finally { globalThis.fetch = original; }
});

test("a kept entry that alone exceeds the budget injects nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const configPath = join(dir, "ov.conf");
  writeFileSync(configPath, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  const entry = { ...ENTRIES[0], text: "z".repeat(600) };
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "{\"keep\":[0]}" } }] }),
  });
  try {
    const result = await buildRecallBlockDetailed(
      async () => assembledContext([entry]),
      filterConfig({ ovConfigPath: configPath, recallTokenBudget: 200, recallMaxContentChars: 500, recallLimit: 4 }),
      "Do I prefer short answers?", { log: () => {} },
    );
    assert.equal(result.block, "");
    assert.equal(result.contentCount, 0);
  } finally { globalThis.fetch = original; }
});

test("raw-find relevance-filtered entries also stop at the token budget", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const configPath = join(dir, "ov.conf");
  writeFileSync(configPath, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  const items = ["a", "b", "c"].map(letter => ({
    uri: `viking://user/default/memories/preferences/${letter}.md`,
    category: "preferences", score: 0.9, detail: "overview", level: 2, text: "x".repeat(200),
  }));
  const fetchJSON = async (path, init) => {
    if (path === "/api/v1/search/search") return { ok: false, status: 404, result: {}, error: "unsupported" };
    if (path === "/api/v1/search/find") {
      const body = JSON.parse(init.body);
      return { ok: true, status: 200, result: { memories: body.target_uri.includes("memories") ? items : [], skills: [] } };
    }
    if (path.startsWith("/api/v1/content/read")) {
      const uri = new URL(path, "http://localhost").searchParams.get("uri");
      return { ok: true, status: 200, result: items.find(item => item.uri === uri).text };
    }
    throw new Error(`unexpected request ${path}`);
  };
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "{\"keep\":[0,1,2]}" } }] }),
  });
  try {
    const result = await buildRecallBlockDetailed(
      fetchJSON,
      filterConfig({ ovConfigPath: configPath, recallTokenBudget: 200, recallMaxContentChars: 500, recallLimit: 4 }),
      "Do I prefer short answers?", { log: () => {} },
    );
    const single = wrapped(renderedEntry(items[0]));
    assert.equal(result.block, single);
    assert.equal(result.contentCount, 1);
    assert.equal(result.stage, "ranked");
    assert.equal(estimateTokens(result.block), 150);
  } finally { globalThis.fetch = original; }
});

test("the configured candidate cap limits what reaches the filter model", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ov-vlm-"));
  const configPath = join(dir, "ov.conf");
  writeFileSync(configPath, JSON.stringify({ vlm: { api_base: "https://tokenlink.woa.com/openapi/v1", api_key: "secret" } }));
  process.env.OPENVIKING_VLM_CONFIG = configPath;
  const original = globalThis.fetch;
  let prompt = "";
  globalThis.fetch = async (_url, init) => {
    prompt = JSON.parse(init.body).messages[1].content;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "{\"keep\":[0]}" } }] }) };
  };
  try {
    const result = await buildRecallBlockDetailed(async () => assembledContext([...ENTRIES, { ...ENTRIES[0], uri: ENTRIES[0].uri + "2", text: "Another answer." }]), filterConfig({ recallRelevanceMaxItems: 1 }), "Do I prefer short answers?", { log: () => {} });
    assert.ok(prompt.includes("候选片段（1 条）"));
    assert.ok(result.block.includes(ENTRIES[0].uri));
    assert.ok(!result.block.includes(ENTRIES[0].uri + "2"));
  } finally { globalThis.fetch = original; delete process.env.OPENVIKING_VLM_CONFIG; }
});
