const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const LIMA_ZONE = 'America/Lima';
const FOLLOW_UP_ACTIONS = new Set(['intro', 'price', 'samples', 'answer']);
const DATE_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: LIMA_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});
const TIME_FORMAT = new Intl.DateTimeFormat('es-PE', {
  timeZone: LIMA_ZONE, hour: 'numeric', minute: '2-digit', hour12: true
});

export const FOLLOW_UP_VIDEO_TEXT = 'Te dejo un video corto para que veas cómo están organizadas las páginas por dentro. Si quieres revisar el contenido con calma, dime «muestra» y te lo comparto. 🎬';
export const DEFAULT_OUTREACH_CONFIG = {
  followUpVideoEnabled: true,
  groupEnabled: false,
  prospectMapsEnabled: false
};

const OUTREACH_TIME_FIELDS = [
  'marketingConsentAt', 'groupOfferedAt', 'groupAcceptedAt', 'groupDeclinedAt',
  'groupInvitationSentAt', 'groupMembershipConfirmedAt', 'lastHumanInteractionAt', 'reminderProposedAt',
  'reminderRequestedAt', 'reminderConsentedAt', 'prospectMapsOfferSentAt', 'prospectMapsOfferExpiresAt'
];
const OUTREACH_TEXT_FIELDS = [
  'pendingQuestion', 'groupMembership', 'groupMembershipSource', 'reminderDate', 'reminderCustomerMessageId'
];

export function mergeAulaPrimeOutreachState(current = {}, patch = {}) {
  const next = { ...current };
  for (const key of OUTREACH_TIME_FIELDS) {
    if (patch[key] !== undefined) {
      const number = Number(patch[key]);
      next[key] = Number.isFinite(number) ? Math.max(0, number) : 0;
    }
  }
  for (const key of OUTREACH_TEXT_FIELDS) {
    if (typeof patch[key] === 'string') next[key] = patch[key].slice(0, 128);
  }
  return next;
}

export function resolveGroupMembershipConfirmation(chat, { source, now = Date.now() } = {}) {
  if (!chat?.crm?.outreach?.groupInvitationSentAt || chat.crm.outreach.groupInvitationSentAt > now ||
      !['administrador', 'proveedor'].includes(source) ||
      chat.crm.outreach.groupMembership === 'confirmada') return null;
  return { outreach: { groupMembership: 'confirmada', groupMembershipConfirmedAt: now, groupMembershipSource: source } };
}

function normalizeText(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}:]+/gu, ' ').trim();
}

function isAffirmative(text) {
  return /^(si(?: quiero| deseo| por favor| gracias)?|claro|dale|de acuerdo|esta bien|ok(?:ey)?|por favor|acepto)$/.test(text);
}

function latestCustomerMessageId(chat) {
  return chat?.crm?.lastIncomingMessageId ||
    (chat?.messages || []).findLast((message) => !message.fromMe)?.id || '';
}

function lastCustomerEventAt(chat) {
  return Math.max(
    Number(chat?.crm?.lastIncomingEventAt) || 0,
    Number(chat?.crm?.lastCustomerMsgAt) || 0,
    Number(chat?.crm?.followUpBlockedByEventAt) || 0
  );
}

export function canSendAulaPrimeOutreach(chat, { now = Date.now(), purpose, config, transport } = {}) {
  if (!config?.botEnabled || !chat || chat.isGroup || chat.aiPaused || chat.crm?.manualExclusion ||
      chat.crm?.supportOpen || chat.crm?.followUpOptOut) return false;
  const customerAt = lastCustomerEventAt(chat);
  if (!customerAt || customerAt > now || now - customerAt >= DAY) return false;
  if (purpose === 'maps') {
    const consentAt = Number(chat.crm?.outreach?.marketingConsentAt) || 0;
    if (!consentAt || consentAt > now) return false;
  }
  return transport?.allowsBusinessInitiatedMessage
    ? transport.allowsBusinessInitiatedMessage({ jid: chat.jid, purpose, now }) === true
    : Boolean(transport);
}

function selectedProspect(chat, config) {
  const outreach = config?.salesPlaybook?.outreach;
  if (!chat || (outreach?.prospectMapsEnabled !== true && process.env.AULA_PRIME_PROSPECT_MAPAS_ENABLED !== 'true')) return false;
  const configured = outreach?.prospectMapsEligibleJids;
  const selected = Array.isArray(configured) ? configured : String(process.env.AULA_PRIME_PROSPECT_MAPAS_JIDS || '').split(',');
  return selected.some((item) => {
    const jid = String(item).trim();
    return jid && (jid === chat.jid || jid === chat.altJid);
  });
}

export function hasActiveProspectMapsOffer(chat, config, now = Date.now()) {
  const offer = chat?.crm?.outreach;
  return selectedProspect(chat, config) && Number(offer?.prospectMapsOfferSentAt) > 0 &&
    Number(offer.prospectMapsOfferSentAt) <= now && Number(offer.prospectMapsOfferExpiresAt) > now;
}

function resolveGroupInvitation(config, now) {
  const outreach = config?.salesPlaybook?.outreach;
  if (outreach?.groupEnabled !== true && process.env.AULA_PRIME_GROUP_ENABLED !== 'true') return '';
  const group = outreach?.group || {};
  const startsOn = String(group.startsOn || process.env.AULA_PRIME_GROUP_STARTS_ON || '');
  const endsOn = String(group.endsOn || process.env.AULA_PRIME_GROUP_ENDS_ON || '');
  const validDecemberDate = (date) => /^\d{4}-12-(?:0[1-9]|[12]\d|3[01])$/.test(date);
  if (!validDecemberDate(startsOn) || !validDecemberDate(endsOn) || startsOn > endsOn ||
      startsOn.slice(0, 4) !== endsOn.slice(0, 4) || endsOn < DATE_FORMAT.format(now)) return '';
  try {
    const value = new URL(group.invitationUrl || process.env.AULA_PRIME_GROUP_INVITATION_URL || '');
    if (value.origin !== 'https://chat.whatsapp.com' || value.username || value.password ||
        !/^\/[A-Za-z0-9_-]{16,64}\/?$/.test(value.pathname)) return '';
    return `${value.origin}${value.pathname}`;
  } catch {
    return '';
  }
}

function reminderTime(text, now) {
  const relative = text.match(/\ben\s+(\d{1,2})\s*(horas?|h|hrs?|minutos?|min)\b/);
  if (relative) {
    const delay = Number(relative[1]) * (relative[2].startsWith('h') ? HOUR : HOUR / 60);
    if (delay >= 5 * HOUR / 60 && delay < DAY) return now + delay;
  }
  const clock = text.match(/\ba\s+las?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a m|p m|de la manana|de la tarde|de la noche)?\b/);
  if (!clock) return 0;
  let hour = Number(clock[1]);
  const minute = Number(clock[2] || 0);
  const meridiem = (clock[3] || '').replace(/\s/g, '');
  if (/^(pm|delatarde|delanoche)$/.test(meridiem) && hour < 12) hour += 12;
  if (/^(am|delamanana)$/.test(meridiem) && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return 0;
  const currentDate = DATE_FORMAT.format(now);
  let candidate = Date.parse(`${currentDate}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00-05:00`);
  if (/\bmanana\b/.test(text) || candidate <= now) candidate += DAY;
  return candidate > now ? candidate : 0;
}

function outreachTurn(kind, text, changes = {}, onSent = {}) {
  return { kind, text, patch: { outreach: changes }, onSentPatch: { outreach: onSent } };
}

export function resolveAulaPrimeOutreachTurn({
  chat, text, config, now = Date.now(), transport, hasOpenPurchase = false, hasPaidBook = false
}) {
  const input = normalizeText(text);
  if (!chat || !input || chat.crm?.followUpOptOut || chat.aiPaused) return null;
  const crm = chat.crm || {};
  const state = crm.outreach || {};
  const pending = state.pendingQuestion || '';
  const affirmative = isAffirmative(input);
  const groupInterest = /\b(curso (?:gratuito |de ingles )?(?:en |de )?diciembre|curso gratis|curso gratuito|grupo (?:de diciembre|de ingles|de aula prime)|enlace (?:al|del) grupo|link (?:al|del) grupo|unirme al grupo|entrar al grupo|inscribirme al curso)\b/.test(input);
  const groupAcceptance = pending === 'group' && (affirmative ||
    /\b(?:pasame|enviame|mandame|dame|quiero) el (?:link|enlace)\b/.test(input));
  const shortNo = /^(no|no gracias|no por ahora)$/.test(input);
  const groupDecline = /\bno (?:quiero|deseo|acepto|me interesa)\b.*\b(?:grupo|curso)\b/.test(input);
  const marketingDecline = /\b(?:no (?:quiero|deseo|acepto)|dejen de (?:enviarme|mandarme))\b.*\b(?:promociones|ofertas|novedades)\b/.test(input);
  const promotionalAsk = /\b(?:quiero|acepto|si|pueden?)\s+(?:que me (?:envien?|manden?)\s+|recibir\s+)?(?:promociones|ofertas)\b/.test(input);
  const educationalAsk = /\b(?:quiero|acepto|si|pueden?)\s+(?:que me (?:envien?|manden?)\s+|recibir\s+)?novedades educativas\b/.test(input);

  if (marketingDecline) {
    return outreachTurn('marketing_declined', 'De acuerdo, he registrado tu preferencia.', { marketingConsentAt: 0 });
  }
  if (groupDecline || (pending === 'group' && shortNo)) {
    return outreachTurn('group_declined', 'De acuerdo. Si luego te interesa el curso, puedes preguntarme por aquí.', {
      pendingQuestion: '', groupDeclinedAt: now
    });
  }
  if (promotionalAsk && !educationalAsk && !groupInterest) {
    return outreachTurn('marketing_consent', 'Gracias. Queda anotado que quieres recibir ofertas de Aula Prime.', { marketingConsentAt: now });
  }
  if (groupInterest || educationalAsk || groupAcceptance) {
    const invitation = resolveGroupInvitation(config, now);
    const consent = promotionalAsk ? { marketingConsentAt: now } : {};
    if (!invitation || !canSendAulaPrimeOutreach(chat, { now, purpose: 'group', config, transport })) {
      return outreachTurn('group_unavailable', groupInterest || groupAcceptance
        ? 'Aún no tengo el grupo de diciembre disponible para compartirte el acceso.'
        : 'Gracias. Queda anotado tu interés en recibir novedades.', { ...consent, pendingQuestion: '' });
    }
    if (groupAcceptance && !state.groupInvitationSentAt) {
      return outreachTurn('group_invitation', `Aquí tienes el enlace para unirte al grupo del curso gratuito de inglés de Aula Prime. ${invitation}`,
        { ...consent, groupAcceptedAt: now }, {
          pendingQuestion: '', groupInvitationSentAt: now, groupMembership: 'desconocida'
        });
    }
    if (state.groupInvitationSentAt) {
      return outreachTurn('group_already_invited', 'Ya tienes el enlace en este chat. El alta queda pendiente de confirmación del grupo.', consent);
    }
    return outreachTurn('group_question', 'En diciembre tendremos un curso gratuito de inglés para quienes se unan al grupo de Aula Prime. Si te interesa, ¿te paso el enlace?',
      consent, { pendingQuestion: 'group', groupOfferedAt: now });
  }

  const explicitReminder = /\b(recuerdame|recordarme|avisame|escribeme|hablame|contactame|puedes escribir(?:me)?|puedes avisar(?:me)?|me escribes manana|me avisas manana)\b/.test(input);
  const heldDate = Number(state.reminderProposedAt) || 0;
  const remindersPending = pending === 'reminder_consent' || pending === 'reminder_time';
  const postponement = /^(?:si )?(?:mejor |hasta |tal vez |de repente )?(?:manana|mas tarde|otro dia|luego)(?:\s|$)/.test(input);
  if (explicitReminder || postponement || (remindersPending && (affirmative || shortNo || /^a las?\b|^en \d/.test(input)))) {
    if (remindersPending && shortNo) {
      return outreachTurn('reminder_declined', 'De acuerdo. Escríbeme cuando quieras retomarlo.', { pendingQuestion: '', reminderProposedAt: 0 });
    }
    const proposed = (pending === 'reminder_consent' && affirmative)
      ? heldDate : reminderTime(pending === 'reminder_time' && state.reminderDate === DATE_FORMAT.format(now + DAY)
        && !/\bmanana\b/.test(input) && !/^en \d/.test(input) ? `manana ${input}` : input, now);
    const reminderDate = proposed ? DATE_FORMAT.format(proposed)
      : /\bmanana\b/.test(input) ? DATE_FORMAT.format(now + DAY) : (state.reminderDate || '');
    const agreed = explicitReminder || (remindersPending && affirmative) ||
      (pending === 'reminder_time' && Number(state.reminderRequestedAt) > 0);
    const patch = { intentStatus: 'espera', stage: crm.stage === 'new' ? 'interested' : crm.stage, followUpScheduledAt: 0 };
    let answer;
    if (!proposed) {
      answer = outreachTurn('reminder_time', agreed
        ? '¿A qué hora te viene bien que te escriba?'
        : 'De acuerdo. Si quieres que te escriba, dime a qué hora te vendría bien.',
      { reminderDate, reminderProposedAt: 0 }, { pendingQuestion: 'reminder_time', reminderRequestedAt: agreed ? now : 0 });
    } else if (!agreed && pending !== 'reminder_time') {
      answer = outreachTurn('reminder_question', `¿Quieres que te escriba a las ${TIME_FORMAT.format(proposed)} (hora de Lima)?`,
        { reminderDate }, { pendingQuestion: 'reminder_consent', reminderProposedAt: proposed });
    } else if (proposed >= lastCustomerEventAt(chat) + DAY || proposed <= now) {
      answer = outreachTurn('reminder_unavailable', 'Escríbeme por aquí a esa hora y retomamos la conversación.',
        { pendingQuestion: '', reminderDate, reminderProposedAt: 0 });
    } else {
      answer = outreachTurn('reminder_agreed', `De acuerdo, te escribo a las ${TIME_FORMAT.format(proposed)} (hora de Lima).`,
        { pendingQuestion: '', reminderDate, reminderProposedAt: 0, reminderConsentedAt: now,
          reminderCustomerMessageId: latestCustomerMessageId(chat) });
      patch.followUpScheduledAt = proposed;
    }
    return { ...answer, patch: { ...patch, ...answer.patch } };
  }

  const prefersAlternative = /\b(?:material|opcion|alternativa) (?:mas )?(?:visual|de repaso|con esquemas)|\b(?:prefiero|busco|quiero|necesito|me interesa) (?:algo (?:de |con )?)?(?:esquemas|repasar|repaso)|\b(?:no me alcanza|excede mi presupuesto|fuera de mi presupuesto|muy caro|algo mas barato)\b/.test(input);
  if (prefersAlternative && !hasOpenPurchase && !hasPaidBook && crm.intentStatus !== 'busca_audio' && selectedProspect(chat, config) &&
      !state.prospectMapsOfferSentAt && canSendAulaPrimeOutreach(chat, { now, purpose: 'alternative', config, transport })) {
    const expiresAt = now + 5 * HOUR;
    return outreachTurn('prospect_maps_offer', `Si prefieres estudiar con esquemas, tengo los Mapas Mentales de Inglés Visual, 301 páginas por S/6. Por esta vez te puedo mantener ese precio durante cinco horas, hasta las ${TIME_FORMAT.format(expiresAt)} (hora de Lima). ¿Quieres ver cómo se ven?`, {}, {
      pendingQuestion: 'prospect_maps_samples', prospectMapsOfferSentAt: now, prospectMapsOfferExpiresAt: expiresAt
    });
  }
  const acceptsMapasSamples = affirmative || /^(?:si )?(?:muestrame|quiero ver|me muestras)(?:\b.*)?$/.test(input);
  if (pending === 'prospect_maps_samples' && acceptsMapasSamples && hasActiveProspectMapsOffer(chat, config, now) &&
      canSendAulaPrimeOutreach(chat, { now, purpose: 'alternative', config, transport })) {
    return {
      ...outreachTurn('prospect_maps_samples', 'Aquí tienes dos páginas reales de los Mapas Mentales de Inglés Visual.', {}, {
        pendingQuestion: ''
      }),
      afterMediaText: '¿Te paso los datos de pago de los mapas?'
    };
  }
  if (pending && !affirmative) {
    return outreachTurn('clear_outreach_question', '', { pendingQuestion: '' });
  }
  return null;
}

export function resolveSilenceFollowUp(chat, orders, config, now) {
  const crm = chat?.crm || {};
  const state = crm.outreach || {};
  if (!['interested', 'quoted'].includes(crm.stage) || crm.followUpSentAt || crm.followUpCount >= 1 ||
      ['soporte', 'soporte_pendiente', 'busca_audio', 'intencion_pago', 'pago_por_conciliar', 'pagado', 'no_comercial', 'baja', 'rechazada', 'cerrado'].includes(crm.intentStatus) ||
      orders.some((order) => ['CONFIRMADO', 'EN_REVISION', 'PENDIENTE'].includes(order.paymentStatus) || order.receiptIds?.length)) return null;
  const custAt = lastCustomerEventAt(chat);
  const customerId = latestCustomerMessageId(chat);
  if (!custAt || custAt <= (Number(state.lastHumanInteractionAt) || 0)) return null;
  if (crm.intentStatus === 'espera') {
    const dueAt = Number(crm.followUpScheduledAt) || 0;
    return dueAt > 0 && now >= dueAt && state.reminderConsentedAt >= custAt &&
      state.reminderCustomerMessageId === customerId
      ? { kind: 'reminder', key: `reminder_${dueAt}`, customerId, customerAt: custAt } : null;
  }
  const messages = chat.messages || [];
  const outbound = messages.findLast((message) => message.fromMe && message.isAi && FOLLOW_UP_ACTIONS.has(message.salesAction));
  const deliveredAt = Number(outbound?.deliveredAt) || 0;
  const delayMs = Math.max(5, Number(config?.salesPlaybook?.autoFollowUp?.delayMinutes) || 60) * HOUR / 60;
  if (!deliveredAt || outbound.timestamp <= custAt || now < deliveredAt + delayMs) return null;
  return { kind: outbound.salesAction, key: `silence_${outbound.id}`, customerId, customerAt: custAt };
}
