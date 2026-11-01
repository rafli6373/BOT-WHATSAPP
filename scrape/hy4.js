/**
 * Modul Tencent Hunyuan Hy4 (High Reasoning + Web Search) - CommonJS (CJS)
 * Membutuhkan Node.js v18+ (karena menggunakan fetch bawaan).
 */

async function askHy4(prompt, options = {}) {
  let cookie = (process.env.HY4_APIKEY || process.env.HY4_COOKIE)?.trim();
  if (!cookie && typeof global._loadSecretsFromVault === 'function') {
    await global._loadSecretsFromVault().catch(() => {});
    cookie = (process.env.HY4_APIKEY || process.env.HY4_COOKIE)?.trim();
  }

  if (!cookie) {
    throw new Error("HY4_APIKEY belum dikonfigurasi di .env atau Vault.");
  }
  if (typeof prompt !== "string" || !prompt.trim()) {
    throw new Error("Pertanyaan tidak boleh kosong.");
  }

  const payload = {
    agentId: "HunyuanDefault",
    chatModelId: "hy4-preview-g",
    modelId: 323,
    prompt: prompt,
    displayPrompt: prompt,
    networkSearch: true,         // Aktifkan Web Search
    effort: "high",              // Aktifkan High Reasoning (Deep Think)
    interleavedThinking: true,
    messages: [{ role: "user", content: prompt }]
  };

  const response = await fetch("https://api.hy.tencent.ai/api/new-portal/chat/completions", {
    method: "POST",
    headers: {
      "accept": "text/event-stream, application/json, text/plain, */*",
      "accept-language": "id,en;q=0.9",
      "content-type": "application/json",
      "x-agentid": "HunyuanDefault",
      "x-requested-with": "XMLHttpRequest",
      "x-source": "web",
      "cookie": cookie,
      "Referer": "https://aistudio.tencent.ai/"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(`HTTP Error ${response.status}: ${response.statusText}`);
  }

  // Parsing Server-Sent Events (SSE) Stream
  const rawStream = await response.text();
  const lines = rawStream.split("\n");

  let thinkingText = "";
  let finalText = "";

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;

    const dataStr = trimmed.replace(/^data:\s*/, "");
    if (!dataStr || dataStr === "[DONE]") continue;

    try {
      const item = JSON.parse(dataStr);
      if (item.type === "thought" && item.msg) {
        thinkingText += item.msg;
      } else if (item.type === "text" && item.msg) {
        finalText += item.msg;
      }
    } catch {
      // Abaikan baris metadata non-JSON
    }
  }

  // Jika ingin menyertakan proses pemikiran (Deep Think)
  if (options.includeThinking && thinkingText.trim()) {
    return `🧠 *[Penalaran AI]*\n_${thinkingText.trim()}_\n\n💬 *[Jawaban]*\n${finalText.trim()}`;
  }

  const answer = finalText.trim();
  if (!answer) {
    throw new Error("Hunyuan tidak mengembalikan jawaban.");
  }
  return answer;
}

module.exports = {
  askHy4
};