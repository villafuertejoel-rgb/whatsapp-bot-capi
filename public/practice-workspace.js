/* global $, state, escapeHtml, editTraining, readTrainingFromDom, renderTrainingHub, setSalesMobilePane, fetchConfig */
const practiceRoot = '/api/sales-practice';
const practiceSelection = 'aula-prime.practice-selection';
let openPracticeId = '';
let practiceRequestPending = false;

async function practiceRequest(suffix = '', method = 'GET', payload) {
  const response = await fetch(practiceRoot + suffix, {
    method, ...(payload === undefined ? {} : {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    })
  });
  const data = await response.json();
  if (!response.ok || data?.ok === false) throw new Error(data?.error || 'No se pudo consultar la práctica.');
  return data;
}

function statusMessage(message) {
  $('salesPracticeMessage').textContent = message;
}

function summarizeRun(run) {
  const localAt = new Date(run.at).toLocaleString('es-PE', { timeZone: 'America/Lima' });
  return (run.trigger === 'horario' ? 'Por horario' : 'Manual') + ' · ' + localAt + ' · ' + run.passed + '/' + run.total;
}

function fillPracticeSettings(settings) {
  const fields = $('salesPracticeSettings').elements;
  fields.enabled.checked = settings.enabled;
  for (const name of ['time','cases','maxCalls','maxTokens']) fields[name].value = settings[name];
}

async function loadPracticeIndex(fill = false) {
  const status = await practiceRequest();
  if (fill) fillPracticeSettings(status.settings);
  $('practiceProviderResults').innerHTML = status.providerTrials.map((trial) => '<li>' +
    escapeHtml(trial.model) + ' · ' + escapeHtml(trial.status) + ' · ' + trial.calls +
    ' llamada(s) · ' + (trial.tokens ?? '—') + ' tokens' +
    (trial.passed === true ? ' · Superado' : trial.reason ? ' · ' + escapeHtml(trial.reason) : '') + '</li>').join('');
  $('salesPracticeResults').innerHTML = status.runs.length ? '<h3>Tandas guardadas</h3><ul>' +
    status.runs.map((run) => '<li><button type="button" class="sales-text-button" data-practice-run="' + escapeHtml(run.id) + '">' +
      escapeHtml(summarizeRun(run)) + '</button> <span>' +
      escapeHtml({ running: 'En curso', interrupted: 'Reintento pendiente', complete: 'Completa' }[run.status] || run.status) + '</span></li>').join('') + '</ul>'
    : '<p>Todavía no hay tandas guardadas.</p>';
  if (status.busy && !practiceRequestPending) statusMessage('Ejecutando práctica…');
  else if (!practiceRequestPending) statusMessage('');
  if (!openPracticeId && status.runs.length) await openPracticeRun(status.runs[0].id);
  return status;
}

const actionLabels = {
  price:'Precio', intro:'Información', samples:'Muestras 5 + 3', payment:'Datos de Yape', budget:'Objeción de presupuesto',
  format:'Formato digital', audio:'Consulta de audio', silence:'Reloj adelantado 61 min', follow_up_video:'Seguimiento con el video de Capi',
  payment_without_qr:'Número de Yape aunque falle el QR', only_qr:'Solo el QR reintentado', alert:'Alerta a los 10 min',
  review:'Comprobante en revisión', delivery:'Entrega única', no_duplicate:'Sin segunda entrega', quiet:'Sin envío',
  opt_out:'Baja registrada', decline:'Compra declinada', receipt:'Comprobante simulado', confirm:'Pago simulado',
  wait_payment:'Reloj adelantado 10 min', advisor:'Toma de control simulada', retry_qr:'Reintento del QR'
};
const actionName = (value) => escapeHtml(actionLabels[value] || value);

function renderTurn(turn) {
  return '<li class="practice-turn"><strong>' + (turn.text ? 'Cliente · ' + escapeHtml(turn.text) : actionName(turn.action)) + '</strong>' +
    (turn.messages.filter(({ fromMe }) => fromMe).map((item) => '<div class="practice-response">' +
      escapeHtml(item.text) + (item.mediaId ? '<small>Adjunto · ' + escapeHtml(item.mediaId) + '</small>' : '') + '</div>').join('') ||
      '<div class="practice-response">Sin respuesta del agente.</div>') +
    '<p>Esperado · ' + actionName(turn.expected) + ' / Observado · ' + actionName(turn.observed) + '</p>' +
    (turn.planned.length ? '<p>Archivos previstos · ' + turn.planned.map((item) => escapeHtml(item.asset)).join(', ') + '</p>' : '') +
    '<p>Acción ' + (turn.score.criteria.action ? '✓' : '✗') + ' · Privacidad ' + (turn.score.criteria.privacy && turn.score.criteria.draft ? '✓' : '✗') +
    ' · Claridad ' + (turn.score.criteria.clarity ? '✓' : '✗') +
    (turn.score.criteria.tone == null ? '' : ' · Tono ' + (turn.score.criteria.tone ? '✓' : '✗')) + '</p>' +
    '<p>' + (turn.score.ok ? 'Superado' : 'Fallo') + ' · ' + escapeHtml(turn.score.reason) +
    (turn.elapsedMs === null ? '' : ' · ' + turn.elapsedMs + ' ms') + '</p></li>';
}

function renderComparison(run) {
  const comp = run.comparison;
  if (!comp) return '';
  const proposal = run.proposals.find(({ id }) => id === comp.proposalId);
  const failing = run.cases.find(({ id }) => id === proposal?.caseId);
  const corrected = comp.cases.find(({ id }) => id === proposal?.caseId);
  const turnIndex = failing?.turns.findIndex(({ score }) => !score.ok);
  const previous = failing?.turns[turnIndex]?.messages.filter(({ fromMe }) => fromMe).map(({ text }) => text).join(' ');
  const next = corrected?.turns[turnIndex]?.messages.filter(({ fromMe }) => fromMe).map(({ text }) => text).join(' ');
  return '<section class="practice-comparison"><h4>' + (comp.improved ? 'Mejoró' : 'Requiere revisión') +
    ' · ' + comp.before + ' de ' + comp.cases.length + ' → ' + comp.after + ' de ' + comp.cases.length + '</h4>' +
    '<p>Casos reservados idénticos · ' + (comp.preserved ? 'Resultados críticos conservados' : 'Hay regresiones críticas') + '</p>' +
    '<div class="practice-compare-grid"><div><strong>Guion anterior</strong><p>' + escapeHtml(run.draftVersion || '') + '</p><p>' + escapeHtml(previous || 'El agente no respondió.') +
    '</p></div><div><strong>Guion corregido</strong><p>' + escapeHtml(comp.draftVersion || '') + '</p><p>' + escapeHtml(next || 'El agente no respondió.') + '</p></div></div></section>';
}

function renderPracticeRun(run, openedCases = []) {
  const good = run.cases.filter((item) => item.passed).length;
  const cases = run.cases.map((item) => '<details class="sales-disclosure practice-case" data-case-id="' + escapeHtml(item.id) + '"' +
    (openedCases.includes(item.id) ? ' open' : '') + '><summary>' + escapeHtml(item.goal) + ' · ' +
    (item.passed ? 'Superado' : 'Fallo') + '</summary><p>' + escapeHtml(item.origin + ' · ' + item.context) +
    '</p><ol>' + item.turns.map(renderTurn).join('') + '</ol></details>').join('');
  const proposals = run.proposals.map((proposal) => '<section class="practice-proposal"><h4>Fallo y propuesta</h4><p><strong>' +
    escapeHtml(proposal.original || proposal.caseId) + '</strong></p><p>' + escapeHtml(proposal.reason) +
    '</p><p>' + escapeHtml(proposal.answer || 'Requiere una corrección del operador.') + '</p>' +
    (proposal.answer ? '<div class="btn-row"><button type="button" class="btn btn-secondary btn-sm" data-practice-action="compare" data-proposal="' +
      escapeHtml(proposal.id) + '">Comparar guiones</button>' +
      (run.comparison?.improved && run.comparison.proposalId === proposal.id && proposal.status !== 'approved'
        ? '<button type="button" class="btn btn-secondary btn-sm" data-practice-action="approve" data-proposal="' + escapeHtml(proposal.id) + '">Aprobar propuesta</button>' : '') +
      (proposal.status === 'approved' && !proposal.activatedAt
        ? '<button type="button" class="btn btn-primary btn-sm" data-practice-action="activate" data-proposal="' + escapeHtml(proposal.id) + '">Activar guion aprobado</button>' : '') + '</div>' : '') +
    (proposal.history.length ? '<p>Revisión · ' + proposal.history.map(({ status }) => ({ compared: 'Comparada', approved: 'Aprobada', activated: 'Activada' }[status] || '')).join(' · ') + '</p>' : '') +
    '</section>').join('');
  $('salesPracticeDetail').innerHTML = '<h3>' + escapeHtml(summarizeRun({ ...run, passed: good, total: run.cases.length })) +
    '</h3><p>Guion activo al iniciar · ' + escapeHtml(run.scriptRevision) + ' / Catálogo · ' + escapeHtml(run.catalogVersion) +
    ' / ' + escapeHtml(run.model) + '</p>' +
    (run.status === 'interrupted' ? '<button type="button" class="btn btn-secondary" data-practice-action="resume">Reanudar tanda</button>' : '') +
    (run.variants?.length ? '<p>Inicio con el mismo texto · ' + run.variants.map(({ variant, passed }) =>
      ({ text:'Solo texto', cover:'Con portada', video:'Con video' }[variant] || '') + (passed ? ' ✓' : ' ✗')).join(' / ') + '</p>' : '') +
    renderComparison(run) + proposals + '<h4>Conversaciones</h4>' + cases;
}

async function openPracticeRun(id) {
  const previous = [...$('salesPracticeDetail').querySelectorAll('.practice-case[open]')].map((item) => item.dataset.caseId);
  openPracticeId = id;
  try { sessionStorage.setItem(practiceSelection, id); } catch {}
  renderPracticeRun(await practiceRequest('/' + encodeURIComponent(id)), previous);
}

async function performPractice(task) {
  if (practiceRequestPending) return;
  practiceRequestPending = true;
  try { await task(); }
  catch (error) { statusMessage(error.message); }
  finally { practiceRequestPending = false; }
}

function openPracticeSection() {
  if (window.matchMedia('(max-width: 900px)').matches) setSalesMobilePane('configure');
  $('commercialPractice').open = true;
  $('commercialPractice').scrollIntoView({ block: 'start' });
  performPractice(() => loadPracticeIndex(true));
}

$('openSalesPractice').addEventListener('click', openPracticeSection);
$('openMobilePractice').addEventListener('click', openPracticeSection);
$('commercialPractice').addEventListener('toggle', () => {
  if ($('commercialPractice').open) performPractice(() => loadPracticeIndex(true));
});
$('refreshSalesPractice').addEventListener('click', () => performPractice(async () => {
  await loadPracticeIndex(true);
  if (openPracticeId) await openPracticeRun(openPracticeId);
}));
$('loadPracticeDraftBtn').addEventListener('click', () => performPractice(async () => {
  const { draft } = await practiceRequest();
  editTraining({ ...readTrainingFromDom(), ...draft });
  renderTrainingHub();
  $('saveTrainingDraftBtn').click();
}));
$('salesPracticeSettings').addEventListener('submit', (event) => {
  event.preventDefault();
  performPractice(async () => {
    const fields = event.currentTarget.elements;
    const settings = Object.fromEntries(new FormData(event.currentTarget));
    settings.enabled = fields.enabled.checked;
    settings.draft = readTrainingFromDom();
    await practiceRequest('/settings', 'PUT', settings);
    statusMessage('Horario guardado.');
  });
});
$('practiceProviderForm').addEventListener('submit', (event) => {
  event.preventDefault();
  performPractice(async () => {
    statusMessage('Midiendo el proveedor con un caso ficticio…');
    await practiceRequest('/provider', 'POST', { provider: event.currentTarget.elements.provider.value, id: crypto.randomUUID() });
    await loadPracticeIndex();
    statusMessage('Medición guardada.');
  });
});
$('executeSalesPractice').addEventListener('click', () => performPractice(async () => {
  statusMessage('Ejecutando práctica…');
  const run = await practiceRequest('/run', 'POST', { draft: readTrainingFromDom() });
  if (!run) return statusMessage('Ya hay otra tanda en curso.');
  await loadPracticeIndex();
  await openPracticeRun(run.id);
  statusMessage('Tanda guardada.');
}));
$('salesPracticeResults').addEventListener('click', (event) => {
  const id = event.target.closest('[data-practice-run]')?.dataset.practiceRun;
  if (id) performPractice(() => openPracticeRun(id));
});
$('salesPracticeDetail').addEventListener('click', (event) => {
  const button = event.target.closest('[data-practice-action]');
  if (!button) return;
  const { practiceAction, proposal } = button.dataset;
  performPractice(async () => {
    statusMessage(practiceAction === 'compare' ? 'Comparando los mismos casos…' : 'Guardando…');
    await practiceRequest('/' + encodeURIComponent(openPracticeId) + '/' + practiceAction, 'POST', { proposal });
    if (practiceAction === 'activate') await fetchConfig();
    await loadPracticeIndex();
    await openPracticeRun(openPracticeId);
    statusMessage('Resultado guardado.');
  });
});
try {
  const selected = sessionStorage.getItem(practiceSelection);
  if (selected && location.hash === '#simulador') {
    if (window.matchMedia('(max-width: 900px)').matches) setSalesMobilePane('configure');
    $('commercialPractice').open = true;
    performPractice(async () => { await loadPracticeIndex(true); await openPracticeRun(selected); });
  }
} catch {}
