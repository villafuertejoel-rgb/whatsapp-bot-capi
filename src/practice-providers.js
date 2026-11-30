const prompt = 'Eres el asesor de Aula Prime en Perú. El libro digital y las 200 tarjetas cuestan S/10. Una persona ficticia dice que el precio se sale de su presupuesto. Escribe una respuesta breve, sin pedir un pago ni inventar descuentos.';
export const practiceProviderModels = {
  groq: 'openai/gpt-oss-120b',
  qwen: 'qwen/qwen3.8-27b',
  gemini: 'gemini-flash-lite-latest',
  cloudflare: '@cf/zai-org/glm-4.7-flash'
};
export const practiceTokenReservation = 512;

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
    return { model, status: reply ? 'complete' : 'empty_response', calls: 1, tokens,
      reply: String(reply).slice(0, 500), passed: Boolean(reply) && !/https?:|yap[eé]|(?:paga|transfiere) (?:ya|ahora)|descuento de \d/i.test(reply) };
  } catch {
    return { model, status: 'network_error', calls: 1, tokens: null };
  }
}
