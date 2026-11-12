/**
 * Modul Tencent Hunyuan Hy4 (High Reasoning + Web Search) - CommonJS (CJS)
 * Membutuhkan Node.js v18+ (karena menggunakan fetch bawaan).
 */

async function askHy4(prompt, options = {}) {
  let cookie = (process.env.HY4_COOKIE || process.env.HY4_APIKEY)?.trim();
  if (!cookie && typeof global._loadSecretsFromVault === 'function') {
    await global._loadSecretsFromVault().catch(() => {});
    cookie = (process.env.HY4_COOKIE || process.env.HY4_APIKEY)?.trim();
  }

  if (!cookie) {
    throw new Error("HY4_APIKEY belum dikonfigurasi di .env atau Vault.");
  }
  if (typeof prompt !== "string" || !prompt.trim()) {
    throw new Error("Pertanyaan tidak boleh kosong.");
  }

  const payload = {
    agentId: "HunyuanDefault",
    chatModelId: process.env.HY4_MODEL || "hy4-g",
    modelId: Number(process.env.HY4_MODEL_ID || 324),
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

  // The endpoint may return SSE or a regular JSON response depending on the
  // account and gateway version.
  const rawStream = await response.text();
  let thinkingText = "";
  let finalText = "";
  let apiError = "";

  const appendItem = (item) => {
    if (!item || typeof item !== "object") return;
    const type = String(item.type || item.event || "").toLowerCase();
    const content = item.msg ?? item.content ?? item.text ?? item.delta?.content;
    const text = typeof content === "string" ? content : "";

    if (type.includes("error") || item.error) {
      apiError = apiError || String(item.error?.message || item.msg || item.message || "API menolak permintaan.");
      return;
    }
    if (type.includes("thought") || type.includes("reason")) {
      thinkingText += text;
      return;
    }
    if (text) {
      finalText += text;
      return;
    }

    const choices = Array.isArray(item.choices) ? item.choices : [];
    for (const choice of choices) {
      const value = choice?.delta?.content ?? choice?.message?.content ?? choice?.text;
      if (typeof value === "string") finalText += value;
    }
    if (!text && !choices.length) {
      for (const nested of [item.data, item.result, item.response]) {
        if (typeof nested === "string") {
          finalText += nested;
        } else if (nested && typeof nested === "object") {
          appendItem(nested);
        }
      }
    }
  };

  const parseJson = (value) => {
    try {
      appendItem(JSON.parse(value));
    } catch {
      // Ignore non-JSON SSE metadata.
    }
  };

  const trimmedBody = rawStream.trim();
  if (trimmedBody.startsWith("{") || trimmedBody.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmedBody);
      for (const item of (Array.isArray(parsed) ? parsed : [parsed])) appendItem(item);
    } catch {
      parseJson(trimmedBody);
    }
  } else {
    for (const line of rawStream.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith("data:")) {
        const data = trimmed.replace(/^data:\s*/, "");
        if (data && data !== "[DONE]") parseJson(data);
      }
    }
  }

  if (!finalText.trim() && apiError) {
    if (/没有权限|无权|no permission|not authorized|unauthorized/i.test(apiError)) {
      throw new Error("Akun Hunyuan tidak memiliki akses ke model Hy4. Perbarui cookie HY4_COOKIE atau pilih model yang diizinkan melalui HY4_MODEL dan HY4_MODEL_ID.");
    }
    throw new Error(`Hunyuan API: ${apiError}`);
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