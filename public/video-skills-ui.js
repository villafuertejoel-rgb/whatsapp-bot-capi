/* global $, escapeHtml, showToast, fetchConfig */
(function initVideoSkillsToolkit() {
  const root = document.getElementById('videoSkillsToolkit');
  if (!root) return;

  let lastResearchPayload = null;
  let cachedBlueprint = null;

  async function fetchBlueprint() {
    const res = await fetch('/api/skills/blueprint');
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo cargar el blueprint.');
    cachedBlueprint = data;
    return data;
  }

  function renderNineBlocks(data) {
    const box = $('skillBlueprintOutput');
    if (!box) return;
    const blocks = data?.blueprint?.blocks || [];
    box.innerHTML = blocks
      .map(
        (b) =>
          `<div class="panel-card" style="padding:10px 12px;margin:0;">
            <strong style="font-size:12.5px;">${escapeHtml(b.title)}</strong>
            <p class="panel-sub" style="margin:3px 0 4px;">${escapeHtml(b.purpose || '')}</p>
            <div style="font-size:12px;white-space:pre-wrap;color:var(--ink-primary);">${escapeHtml(String(b.content || '').slice(0, 320))}</div>
          </div>`
      )
      .join('');
  }

  function renderAntiGhosting(data) {
    const box = $('skillBlueprintOutput');
    if (!box) return;
    const ag = data?.antiGhosting;
    if (!ag) return;
    box.innerHTML =
      `<div class="panel-card" style="padding:10px 12px;margin:0;">
        <strong style="font-size:12.5px;">${escapeHtml(ag.title)}</strong>
        <p class="panel-sub" style="margin-top:4px;">${escapeHtml(ag.ethicalGuardrail)}</p>
      </div>` +
      (ag.steps || [])
        .map(
          (s) =>
            `<div class="panel-card" style="padding:10px 12px;margin:0;">
              <strong style="font-size:12px;">Paso ${s.step} · ${escapeHtml(s.label)} (${escapeHtml(s.timing)})</strong>
              <p class="panel-sub" style="margin:4px 0;">${escapeHtml(s.description)}</p>
              <div style="font-size:12px;color:var(--ink-primary);background:var(--bg-muted,#f4f7fb);padding:6px 8px;border-radius:6px;">${escapeHtml(s.template)}</div>
            </div>`
        )
        .join('');
  }

  const btnBlocks = $('btnLoadNineBlocks');
  if (btnBlocks) {
    btnBlocks.addEventListener('click', async () => {
      try {
        const data = cachedBlueprint || (await fetchBlueprint());
        renderNineBlocks(data);
      } catch (err) {
        if (typeof showToast === 'function') showToast(err.message, 'error');
      }
    });
  }

  const btnGhost = $('btnShowAntiGhosting');
  if (btnGhost) {
    btnGhost.addEventListener('click', async () => {
      try {
        const data = cachedBlueprint || (await fetchBlueprint());
        renderAntiGhosting(data);
      } catch (err) {
        if (typeof showToast === 'function') showToast(err.message, 'error');
      }
    });
  }

  const btnGhl = $('btnCopyGhlPrompt');
  if (btnGhl) {
    btnGhl.addEventListener('click', async () => {
      try {
        const res = await fetch('/api/skills/export-ghl', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'Error exportando GHL');
        const ghl = data.ghl;
        const formatted = `=== PERSONALITY ===\n${ghl.personality}\n\n=== GOAL ===\n${ghl.goal}\n\n=== ADDITIONAL INFORMATION ===\n${ghl.additionalInformation}`;
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(formatted);
        const box = $('skillBlueprintOutput');
        if (box) {
          box.innerHTML = `<div class="panel-card" style="padding:10px 12px;margin:0;">
            <strong style="font-size:12.5px;">Exportado para GoHighLevel (3 campos copiados al portapapeles)</strong>
            <p class="panel-sub">Espera sugerida: ${ghl.recommendedWaitSeconds}s · Capacidades: ${escapeHtml((ghl.recommendedCapabilities || []).join(', '))}</p>
            <pre style="font-size:11.5px;white-space:pre-wrap;margin:6px 0 0;">${escapeHtml(formatted.slice(0, 1400))}</pre>
          </div>`;
        }
        if (typeof showToast === 'function') showToast('Formato GoHighLevel (3 campos) copiado.', 'success');
      } catch (err) {
        if (typeof showToast === 'function') showToast(err.message, 'error');
      }
    });
  }

  const btnDemoHtml = $('btnExportDemoHtml');
  if (btnDemoHtml) {
    btnDemoHtml.addEventListener('click', async () => {
      try {
        const res = await fetch('/api/skills/export-demo-html', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo exportar la demo');
        const blob = new Blob([data.html], { type: 'text/html;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = data.filename || 'demo-whatsapp-iphone.html';
        a.click();
        URL.revokeObjectURL(url);
        if (typeof showToast === 'function') showToast('Demo HTML descargada (lista para subir a Netlify sin claves).', 'success');
      } catch (err) {
        if (typeof showToast === 'function') showToast(err.message, 'error');
      }
    });
  }

  const btnResearch = $('btnRunBusinessResearch');
  const btnImport = $('btnImportResearchFaqs');
  if (btnResearch) {
    btnResearch.addEventListener('click', async () => {
      const url = $('skillResearchUrl')?.value?.trim() || '';
      const rawText = $('skillResearchText')?.value?.trim() || '';
      const status = $('skillResearchStatus');
      const out = $('skillResearchOutput');
      if (!url && !rawText) {
        if (status) status.textContent = 'Ingresa una URL o texto del negocio.';
        return;
      }
      if (status) status.textContent = 'Investigando negocio...';
      btnResearch.disabled = true;
      try {
        const res = await fetch('/api/skills/research-business', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url, rawText })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo investigar');
        lastResearchPayload = { url, rawText };
        const r = data.research;
        if (status) status.textContent = `Listo (${r.mode}) · ${(r.demoBuildSpec?.faqs || []).length} FAQs detectadas.`;
        if (btnImport) btnImport.classList.remove('hidden');
        if (out) {
          out.innerHTML = `
            <div class="panel-card" style="padding:10px 12px;margin:0;">
              <strong style="font-size:12.5px;">${escapeHtml(r.businessName)} · CTA detectado</strong>
              <p class="panel-sub" style="margin:4px 0;">${escapeHtml(r.demoBuildSpec?.mainCta || '')}</p>
              <strong style="font-size:12px;">Pregunta de compromiso (24h antes):</strong>
              <p style="font-size:12px;margin:3px 0 6px;">${escapeHtml(r.commitmentQuestion || '')}</p>
              <strong style="font-size:12px;">Top FAQs extraídas:</strong>
              <ul style="margin:4px 0 0 16px;font-size:12px;">
                ${(r.demoBuildSpec?.faqs || []).map((f) => `<li><strong>${escapeHtml(f.question)}</strong>: ${escapeHtml(f.answer)}</li>`).join('')}
              </ul>
            </div>`;
        }
      } catch (err) {
        if (status) status.textContent = err.message;
      } finally {
        btnResearch.disabled = false;
      }
    });
  }

  if (btnImport) {
    btnImport.addEventListener('click', async () => {
      if (!lastResearchPayload) return;
      btnImport.disabled = true;
      try {
        const res = await fetch('/api/skills/research-business', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...lastResearchPayload, applyFaqs: true })
        });
        const data = await res.json();
        if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudieron importar las FAQs');
        if (typeof fetchConfig === 'function') await fetchConfig();
        if (typeof showToast === 'function') {
          showToast(`Se importaron ${data.importedFaqs} FAQs nuevas al entrenamiento del bot.`, 'success');
        }
      } catch (err) {
        if (typeof showToast === 'function') showToast(err.message, 'error');
      } finally {
        btnImport.disabled = false;
      }
    });
  }
})();
