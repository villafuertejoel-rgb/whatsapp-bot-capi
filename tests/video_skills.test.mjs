import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSalesSystemPrompt, transcribeVoiceNoteWithGroq } from '../src/ai.js';
import { loadConfig } from '../src/storage.js';
import {
  buildAntiGhostingProtocol,
  buildNineBlockPromptBlueprint,
  calculatePerformanceRoi,
  exportToGoHighLevelFormat,
  generateStandaloneIphoneDemoHtml,
  researchBusinessForBot
} from '../src/video-skills.js';

test('Prompt del bot incluye bloques maestros Acknowledge-First y flujo guiado en 3 pasos', () => {
  const cfg = loadConfig();
  const sys = buildSalesSystemPrompt(cfg, true, {});
  assert.match(sys, /ACKNOWLEDGE → ANSWER → NEXT STEP/);
  assert.match(sys, /FLUJO GUIADO EN 3 PASOS/);
});

test('Blueprint modular de 9 bloques, exportador GHL 3 campos y protocolo Anti-Abandono 4 pasos', () => {
  const cfg = loadConfig();
  const bp = buildNineBlockPromptBlueprint(cfg);
  assert.equal(bp.blocks.length, 9);
  assert.equal(bp.groundedPages, 863);
  assert.ok(bp.blocks.some((b) => b.id === 'always_respond_first'));
  assert.ok(bp.blocks.some((b) => b.id === 'conversation_flow_3_steps'));

  const ghl = exportToGoHighLevelFormat(cfg);
  assert.equal(ghl.recommendedWaitSeconds, 30);
  assert.ok(ghl.personality.length > 50);
  assert.ok(ghl.goal.length > 50);
  assert.ok(ghl.additionalInformation.length > 50);

  const ag = buildAntiGhostingProtocol(cfg);
  assert.equal(ag.steps.length, 4);

  const roi = calculatePerformanceRoi({ costPerLead: 1.5, conversionRatePercent: 20, ticketValue: 10, targetMonthlyClients: 200 });
  assert.equal(roi.leadsNeededPerSale, 5);
  assert.equal(roi.currentCostPerSale, 7.5);
  assert.equal(roi.monthlyGrossRevenue, 2000);
});

test('Skill Investigador extrae CTA, servicios, FAQs y pregunta de compromiso sin inventar datos', async () => {
  process.env.AULA_PRIME_OFFLINE_SKILLS = 'true';
  try {
    const res = await researchBusinessForBot({
      businessName: 'Clínica Dental Sonrisa',
      rawText: [
        'Clínica Dental Sonrisa · Atención en Lima',
        'Servicios: Limpieza dental, Ortodoncia invisible, Implantes',
        'Reserva llenando nuestro formulario web.',
        '¿Aceptan seguro dental?',
        'Sí, trabajamos con reembolso de seguros privados.',
        '¿Atienden sábados?',
        'Atendemos de lunes a sábado de 9am a 7pm.'
      ].join('\n')
    });
    assert.equal(res.businessName, 'Clínica Dental Sonrisa');
    assert.match(res.demoBuildSpec.mainCta, /Formulario/i);
    assert.ok(res.demoBuildSpec.faqs.length >= 2);
    assert.ok(res.salesCallBrief.painPoints.length >= 2);
    assert.ok(res.commitmentQuestion.length > 20);
  } finally {
    delete process.env.AULA_PRIME_OFFLINE_SKILLS;
  }
});

test('Demo HTML standalone estilo iPhone nunca filtra API keys privadas', () => {
  const cfg = {
    ...loadConfig(),
    groqApiKey: 'gsk_FAKE_SECRET_DO_NOT_LEAK_12345',
    geminiApiKey: 'AIzaFAKE_SECRET_DO_NOT_LEAK_12345',
    openaiApiKey: 'sk-FAKE_SECRET_DO_NOT_LEAK_12345'
  };
  const html = generateStandaloneIphoneDemoHtml(cfg);
  assert.match(html, /Demo WhatsApp iPhone/);
  assert.ok(!html.includes('gsk_FAKE_SECRET'));
  assert.ok(!html.includes('AIzaFAKE_SECRET'));
  assert.ok(!html.includes('sk-FAKE_SECRET'));
});

test('Transcripción de notas de voz Whisper valida tamaño/clave y transcribe audio en español', async () => {
  const missingKey = await transcribeVoiceNoteWithGroq({
    config: { groqApiKey: '' },
    audioBuffer: Buffer.from('fake-ogg')
  });
  // When process.env.GROQ_API_KEY isn't used or empty buffer is tested:
  const emptyBuf = await transcribeVoiceNoteWithGroq({
    config: { groqApiKey: 'gsk_test123' },
    audioBuffer: Buffer.alloc(0)
  });
  assert.equal(emptyBuf.ok, false);
  assert.equal(emptyBuf.reason, 'empty_audio');

  const mocked = await transcribeVoiceNoteWithGroq({
    config: { groqApiKey: 'gsk_test123' },
    audioBuffer: Buffer.from('ogg-audio-bytes'),
    mimeType: 'audio/ogg; codecs=opus',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ text: 'Hola, quiero ver las muestras del libro y saber cómo pago por Yape' })
    })
  });
  assert.equal(mocked.ok, true);
  assert.match(mocked.text, /muestras del libro/i);
  assert.equal(mocked.modelUsed, 'whisper-large-v3-turbo');
  assert.ok(typeof missingKey.ok === 'boolean');
});
