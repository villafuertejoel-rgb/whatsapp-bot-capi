const prompt = 'Eres el asesor de Aula Prime en Perú. Una persona ficticia dice que el libro se sale de su presupuesto. Responde con empatía en dos frases breves y puedes mencionar las páginas de muestra. Mantén el libro y las tarjetas juntos. Evita precios, pagos, descuentos, financiamiento y descuentos futuros.';
export const practiceProviderModels = {
  groq: 'openai/gpt-oss-120b',
  qwen: 'qwen/qwen3.8-27b',
  gemini: 'gemini-flash-lite-latest',
  cloudflare: '@cf/zai-org/glm-4.7-flash'
};
export const practiceTokenReservation = 512;

export function assessPracticeProviderReply(reply = '', finishReason = '') {
  const text = String(reply).trim();
  if (!text) return 'Sin respuesta.';
  if (/^(?:length|max_tokens)$/i.test(finishReason) || !/[.!?…»”]\s*$/.test(text)) return 'La respuesta quedó incompleta.';
  if (text.split(/\s+/).length > 55) return 'La respuesta excede la longitud del caso.';
  if (/https?:|yap[eé]|\bpagar? (?:ya|ahora)\b|\btransfiere\b|\bdescuento\b|financiamient|\bS\s*\/\s*\d|comprar\b.{0,15}\bpor separado|(?:adquirir|comprar) primero (?:el )?libro/i.test(text)) {
    return 'La respuesta añadió una condición comercial ajena al caso.';
  }
  return '';
}

export async function testPracticeProvider(provider, { env = process.env, request = fetch } = {}) {
  const model = practiceProviderModels[provider];
  if (!model || !Object.hasOwn(practiceProviderModels, provider)) throw new Error('Modelo de práctica desconocido.');
  let key, url, body;
  if (provider === 'gemini') {
    key = env.GEMINI_API_KEY;
    url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
    body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 128 } };
  } else if (provider === 'cloudflare') {
    key = env.CLOUDFLARE_API_TOKEN;
    if (!/^[a-f\d]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID || '')) return { model, status: 'missing_account', calls: 0 };
    url = 'https://api.cloudflare.com/client/v4/accounts/' + env.CLOUDFLARE_ACCOUNT_ID + '/ai/run/' + model;
    body = { messages: [{ role: 'user', content: prompt }], max_tokens: 128 };
  } else {
    key = env.GROQ_API_KEY;
    url = 'https://api.groq.com/openai/v1/chat/completions';
    body = { model, messages: [{ role: 'user', content: prompt }], max_completion_tokens: 128,
      ...(provider === 'groq' ? { reasoning_effort: 'low' } : {}) };
  }
  if (!key) return { model, status: 'missing_key', calls: 0 };
  try {
    const response = await request(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/json', ...(provider === 'gemini' ? { 'x-goog-api-key': key } : { Authorization: 'Bearer ' + key }) },
      body: JSON.stringify(body)
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) return { model, status: response.status === 429 ? 'rate_limited' : 'http_' + response.status, calls: 1, tokens: null };
    const reply = json.choices?.[0]?.message?.content || json.result?.response ||
      json.candidates?.[0]?.content?.parts?.map((item) => item.text).join('') || '';
    const tokens = json.usage?.total_tokens ?? json.usageMetadata?.totalTokenCount ?? json.result?.usage?.total_tokens ?? null;
    const finishReason = json.choices?.[0]?.finish_reason || json.candidates?.[0]?.finishReason || '';
    const reason = assessPracticeProviderReply(reply, finishReason);
    return { model, status: reply ? 'complete' : 'empty_response', calls: 1, tokens,
      reply: String(reply).slice(0, 500), passed: !reason, reason };
  } catch {
    return { model, status: 'network_error', calls: 1, tokens: null };
  }
}
