import { reasonNotRequestable } from '../availability';
import { and, eq } from 'drizzle-orm';
import { resolveChatConfig, type ToolId } from '../agents';
import { audit } from '../audit';
import { addMessage, getConversation, listMessages, type ActionOutcome, type Citation } from '../conversations';
import { getDb, schema } from '../db/client';
import { conflict } from '../errors';
import { retrieve } from '../knowledge';
import { looksNonEnglish } from '../knowledge/text';
import { createTask } from '../tasks';
import { describeProposal, executeTool, parseToolInput, TOOLS, type ToolProposal } from '../tools/registry';
import { assertWithinBudget, recordUsage } from '../usage';
import { proposeTools, looksLikeQuestion } from './intent';
import { getChatProvider, languageOf } from './providers';

/** Who a turn runs for. A signed-in member's session fits; a website visitor has no user. */
export type ChatContext = { orgId: string; plan: string; timezone: string; userId: string | null };

export type ChatRequest = {
  agentId: string;
  message: string;
  conversationId?: string;
  /** sandbox: latest saved config, nothing is written besides the transcript. live: published config, tools run. */
  mode: 'sandbox' | 'live';
  /**
   * Set for the website widget (live mode only). The visitor is anonymous, so answers may only use
   * knowledge marked public, and the conversation is tied to a token held by the visitor's browser.
   */
  widget?: { visitorTokenHash: string };
  /**
   * Set for a messaging channel (live mode only). The customer is identified by the provider (a
   * WhatsApp number), is not signed in, and is answered from public knowledge only.
   */
  external?: { channel: 'whatsapp'; externalId: string; title?: string };
};

export type ChatEvent =
  | { type: 'meta'; conversationId: string; provider: string; mode: 'sandbox' | 'live' }
  | { type: 'delta'; text: string }
  | { type: 'done'; result: ChatResult };

export type ChatResult = {
  conversationId: string;
  messageId: string;
  answer: string;
  mode: string;
  citations: Citation[];
  actions: ActionOutcome[];
  conversationStatus: string;
};

/**
 * One turn of a conversation:
 *   tenant/permission check (router) → pinned configuration → budget → scoped retrieval →
 *   answer → proposed operations → validation + permission + approval rule → execute & verify →
 *   reply that states only what actually happened → audit + usage.
 */
export async function runChat(session: ChatContext, request: ChatRequest, emit: (event: ChatEvent) => void = () => {}): Promise<ChatResult> {
  const { orgId } = session;
  if (request.widget && request.mode !== 'live') throw conflict('The website widget only runs live conversations.');
  const { agent, config, versionId } = await resolveChatConfig(orgId, request.agentId, request.mode);
  await assertWithinBudget(orgId, session.plan);
  if (request.external && request.mode !== 'live') throw conflict('Messaging channels only run live conversations.');
  const channel = request.mode === 'sandbox' ? 'sandbox' : request.widget ? 'widget' : request.external ? request.external.channel : 'internal';

  let conversationId = request.conversationId;
  if (conversationId) {
    const conversation = await getConversation(orgId, conversationId);
    if (conversation.agentId !== agent.id || conversation.channel !== channel) throw conflict('This conversation belongs to a different employee or mode.');
    if (conversation.status === 'human') throw conflict('A team member has taken over this conversation, so the AI employee is paused here.', 'handover_active');
    if (conversation.status === 'closed') throw conflict('This conversation is closed. Start a new one.', 'conversation_closed');
  } else {
    const [conversation] = await getDb()
      .insert(schema.conversations)
      .values({
        orgId,
        agentId: agent.id,
        agentVersionId: versionId,
        channel,
        title: (request.external?.title || request.message).slice(0, 80),
        createdBy: session.userId,
        visitorTokenHash: request.widget?.visitorTokenHash ?? null,
        externalId: request.external?.externalId ?? null,
      })
      .returning();
    conversationId = conversation.id;
  }

  const provider = getChatProvider();
  emit({ type: 'meta', conversationId, provider: provider.id, mode: request.mode });

  const history = (await listMessages(orgId, conversationId))
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => ({ role: message.role as 'user' | 'assistant', content: message.content }));
  await addMessage(orgId, conversationId, { role: 'user', content: request.message, authorId: session.userId });

  // Retrieval is limited to this organization and, if configured, to the sources this employee may use.
  // A follow-up ("and how much is it?") or a message that is not in English matches knowledge poorly as
  // written, so a generative provider may restate it. Both phrasings are searched; the restated one is
  // only a search phrase.
  const refersBack = history.length > 0 && (/\b(it|its|that|this|those|these|them|they|there|one|same|also|too)\b/i.test(request.message) || request.message.trim().split(/\s+/).length <= 4);
  const restated = provider.standaloneQuestion && (refersBack || looksNonEnglish(request.message)) ? await provider.standaloneQuestion(history, request.message) : null;
  const sources = await retrieve(orgId, restated ? [request.message, restated] : request.message, {
    sourceIds: config.knowledgeScope.mode === 'selected' ? config.knowledgeScope.sourceIds : null,
    // An anonymous website visitor is never answered from internal-only knowledge.
    publicOnly: Boolean(request.widget || request.external),
  });
  const { proposals, missing } = proposeTools(request.message, config.tools, session.timezone);

  // When the message only asks for an action ("my email is …, I need a room"), the reply is the action's
  // outcome. Knowledge is quoted alongside it only if the customer also asked a question; otherwise a
  // loosely matching passage would be recited at someone who just left their contact details.
  const answerNeeded = proposals.length === 0 || (sources.length > 0 && looksLikeQuestion(request.message));
  const parts: string[] = [];
  // "action" marks a reply that only reports an action: no model or knowledge was used for its text.
  let generated = { text: '', mode: 'action' as string, grounded: false };
  if (answerNeeded) {
    generated = await provider.generate({ agent: config, question: request.message, history, sources }, (text) => emit({ type: 'delta', text }));
    parts.push(generated.text);
  }

  const actions: ActionOutcome[] = [];
  for (const proposal of proposals) {
    const action = await handleProposal(session, { proposal, agentId: agent.id, conversationId, sandbox: request.mode === 'sandbox', approval: config.tools[proposal.tool].approval });
    actions.push(action);
  }

  // Reports about actions are written in the customer's language, like the answers.
  const detected = languageOf(request.message);
  const language: ReplyLanguage = detected === 'ur' || detected === 'roman' ? detected : 'en';
  const requested = proposals.find((proposal) => proposal.tool === 'request_appointment')?.input as { startsAt?: string } | undefined;
  const when = requested?.startsAt
    ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: session.timezone }).format(new Date(requested.startsAt))
    : '';
  const followUps = [...actions.map((action) => actionSentence(action, config.handoverMessage, language, when)), ...missing.map((item) => missingSentence(item, language))].filter(Boolean);
  if (followUps.length) {
    const extra = (parts.length ? '\n\n' : '') + followUps.join('\n');
    emit({ type: 'delta', text: extra });
    parts.push(followUps.join('\n'));
  }

  const answer = parts.join('\n\n');
  const citations: Citation[] = generated.grounded
    ? sources.map((source) => ({ sourceId: source.sourceId, title: source.title, ordinal: source.ordinal, score: source.score }))
    : [];
  const saved = await addMessage(orgId, conversationId, { role: 'assistant', content: answer, citations, actions, mode: generated.mode });
  await recordUsage({
    orgId,
    agentId: agent.id,
    channel,
    provider: provider.id,
    model: provider.model,
    inputChars: request.message.length + sources.reduce((total, source) => total + source.content.length, 0),
    outputChars: answer.length,
  });

  const [{ status }] = await getDb()
    .select({ status: schema.conversations.status })
    .from(schema.conversations)
    .where(and(eq(schema.conversations.orgId, orgId), eq(schema.conversations.id, conversationId)));

  const result: ChatResult = { conversationId, messageId: saved.id, answer, mode: generated.mode, citations, actions, conversationStatus: status };
  emit({ type: 'done', result });
  return result;
}

async function handleProposal(
  session: ChatContext,
  params: { proposal: ToolProposal; agentId: string; conversationId: string; sandbox: boolean; approval: 'auto' | 'required' },
): Promise<ActionOutcome> {
  const { proposal, agentId, conversationId, sandbox, approval } = params;
  const tool = proposal.tool as ToolId;
  const title = TOOLS[tool].title;
  const parsed = parseToolInput(tool, proposal.input);
  if (!parsed.success) return { tool, outcome: 'failed', summary: `${title}: the details were incomplete` };
  const description = describeProposal(tool, parsed.data, session.timezone);

  // An AI employee only takes appointment requests inside the opening hours the organization set.
  if (tool === 'request_appointment') {
    const wanted = parsed.data as { startsAt: string; durationMinutes: number };
    const reason = await reasonNotRequestable(session.orgId, new Date(wanted.startsAt), wanted.durationMinutes);
    if (reason) return { tool, outcome: 'failed', summary: `${title} failed: ${reason}` };
  }

  // Sandbox runs never write records or trigger anything.
  if (sandbox) return { tool, outcome: 'simulated', summary: `Sandbox: would ${approval === 'required' ? 'ask a person to approve' : 'run'} — ${description}` };

  if (approval === 'required') {
    const task = await createTask(getDb(), {
      orgId: session.orgId,
      kind: 'tool_action',
      title: description,
      details: `Proposed by an AI employee during a conversation. Approving runs "${title}".`,
      payload: { tool, input: parsed.data },
      status: 'awaiting_approval',
      agentId,
      conversationId,
    });
    await audit(session.orgId, { type: 'agent', agentId }, 'task.proposed', { type: 'task', id: task.id, summary: title });
    return { tool, outcome: 'awaiting_approval', summary: description, ref: { type: 'task', id: task.id } };
  }

  try {
    const result = await executeTool(
      tool,
      {
        orgId: session.orgId,
        agentId,
        conversationId,
        timezone: session.timezone,
        // One operation per tool per customer message: re-processing the same turn cannot duplicate it.
        idempotencyKey: `chat:${conversationId}:${tool}:${Buffer.from(JSON.stringify(parsed.data)).toString('base64url').slice(0, 64)}`,
        actor: { type: 'agent', agentId },
      },
      parsed.data,
    );
    return { tool, outcome: 'executed', summary: result.summary, ref: result.ref };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'The action failed';
    return { tool, outcome: 'failed', summary: `${title} failed: ${reason}` };
  }
}

type ReplyLanguage = 'en' | 'ur' | 'roman';

const ACTION_TEXT = {
  ur: {
    simLead: 'براہِ راست گفتگو میں یہ تفصیلات ٹیم کے لیے محفوظ ہو جاتیں۔ یہ آزمائشی گفتگو ہے، اس لیے کچھ محفوظ نہیں ہوا۔',
    simAppointment: 'براہِ راست گفتگو میں اپائنٹمنٹ کی یہ درخواست ٹیم کو بھیج دی جاتی۔ یہ آزمائشی گفتگو ہے، اس لیے کچھ درج نہیں ہوا۔',
    simHandover: 'براہِ راست گفتگو میں یہ بات ٹیم کے رکن کے سپرد کر دی جاتی۔ یہ آزمائشی گفتگو ہے، اس لیے کچھ نہیں بدلا۔',
    failedAppointment: 'اس وقت کے لیے اپائنٹمنٹ کی درخواست درج نہیں ہو سکی۔ براہِ کرم اوقاتِ کار کے اندر کوئی اور وقت بتائیں، یا ٹیم کا رکن آپ کی مدد کر سکتا ہے۔',
    failed: 'میں یہ ابھی درج نہیں کر سکا۔ ٹیم کا رکن آپ کی مدد کر سکتا ہے۔',
    freeTimes: 'اگلے دستیاب اوقات: ',
    reviewAppointment: 'میں نے آپ کی اپائنٹمنٹ کی درخواست ٹیم کو بھیج دی ہے۔ یہ ابھی بک نہیں ہوئی — ٹیم کا رکن اسے دیکھے گا۔',
    review: 'میں نے آپ کی تفصیلات جائزے کے لیے ٹیم کو بھیج دی ہیں۔',
    lead: 'میں نے آپ کی تفصیلات محفوظ کر لی ہیں تاکہ ٹیم آپ سے رابطہ کر سکے۔',
    appointment: (when: string) => `میں نے آپ کی اپائنٹمنٹ کی درخواست درج کر لی ہے${when ? ` (${when})` : ''}۔ یہ ابھی پکی بکنگ نہیں — ٹیم کا رکن اس کی تصدیق کرے گا۔`,
    needTime: (example: string) => `اپائنٹمنٹ کی درخواست کے لیے براہِ کرم تاریخ اور وقت بتائیں، مثلاً "کل شام 5 بجے" یا ${example} 14:30۔`,
    needContact: 'براہِ کرم اپنا ای میل یا فون نمبر بتائیں تاکہ ٹیم آپ سے رابطہ کر سکے۔',
  },
  roman: {
    simLead: 'Live guftagu mein yeh tafseelat team ke liye save ho jatin. Yeh test hai, is liye kuch save nahin hua.',
    simAppointment: 'Live guftagu mein appointment ki yeh request team ko bhej di jati. Yeh test hai, is liye kuch darj nahin hua.',
    simHandover: 'Live guftagu mein yeh baat team member ke hawale kar di jati. Yeh test hai, is liye kuch nahin badla.',
    failedAppointment: 'Is waqt ke liye appointment ki request darj nahin ho saki. Barah-e-karam office timings ke andar koi aur waqt batayein, ya team ka koi member aap ki madad kar sakta hai.',
    failed: 'Main yeh abhi darj nahin kar saka. Team ka koi member aap ki madad kar sakta hai.',
    freeTimes: 'Agle dastiyab auqaat: ',
    reviewAppointment: 'Main ne aap ki appointment ki request team ko bhej di hai. Yeh abhi book nahin hui — team ka member isay dekhega.',
    review: 'Main ne aap ki tafseelat review ke liye team ko bhej di hain.',
    lead: 'Main ne aap ki tafseelat save kar li hain taake team aap se rabta kar sake.',
    appointment: (when: string) => `Main ne aap ki appointment ki request darj kar li hai${when ? ` (${when})` : ''}. Yeh abhi pakki booking nahin — team ka member is ki tasdeeq karega.`,
    needTime: (example: string) => `Appointment ki request ke liye barah-e-karam tareekh aur waqt batayein, maslan "kal shaam 5 baje" ya ${example} 14:30.`,
    needContact: 'Barah-e-karam apna email ya phone number batayein taake team aap se rabta kar sake.',
  },
} as const;

/** What the customer is told. Success is only stated for an executed-and-verified action. */
function actionSentence(action: ActionOutcome, handoverMessage: string, language: ReplyLanguage = 'en', when = ''): string {
  if (language !== 'en') {
    const text = ACTION_TEXT[language];
    if (action.outcome === 'simulated') return action.tool === 'capture_lead' ? text.simLead : action.tool === 'request_appointment' ? text.simAppointment : text.simHandover;
    if (action.outcome === 'failed') {
      if (action.tool !== 'request_appointment') return text.failed;
      // The free times the availability check suggests are worth keeping in any language.
      const free = /The next free times are: (.+?)\.?$/.exec(action.summary)?.[1];
      return free ? `${text.failedAppointment} ${text.freeTimes}${free}` : text.failedAppointment;
    }
    if (action.outcome === 'awaiting_approval') return action.tool === 'request_appointment' ? text.reviewAppointment : text.review;
    if (action.tool === 'capture_lead') return text.lead;
    if (action.tool === 'request_appointment') return text.appointment(when);
    // The handover message is the organization's own wording.
    return action.tool === 'request_handover' ? handoverMessage : action.summary;
  }
  if (action.outcome === 'simulated') {
    if (action.tool === 'capture_lead') return 'In a live conversation I would save these details for the team. This is a sandbox test, so nothing was saved.';
    if (action.tool === 'request_appointment') return 'In a live conversation I would pass this appointment request to the team. This is a sandbox test, so nothing was recorded.';
    return 'In a live conversation I would hand this over to a team member. This is a sandbox test, so nothing changed.';
  }
  if (action.outcome === 'failed') {
    if (action.tool === 'request_appointment') return `I couldn't record that appointment request. ${action.summary.replace(/^.*failed: /, '')}`;
    return "I wasn't able to record that just now. A team member can help.";
  }
  if (action.outcome === 'awaiting_approval') {
    if (action.tool === 'request_appointment') return 'I have passed your appointment request to the team. It is not booked yet — a team member will review it.';
    return 'I have passed your details to the team for review.';
  }
  if (action.tool === 'capture_lead') return 'I have saved your details so the team can follow up.';
  if (action.tool === 'request_appointment') return `${action.summary}. It is a request, not a confirmed booking — a team member will confirm it.`;
  if (action.tool === 'request_handover') return handoverMessage;
  return action.summary;
}

function missingSentence(missing: 'appointment_time' | 'contact_details', language: ReplyLanguage = 'en'): string {
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  if (language !== 'en') return missing === 'appointment_time' ? ACTION_TEXT[language].needTime(tomorrow) : ACTION_TEXT[language].needContact;
  if (missing === 'appointment_time') {
    return `To request an appointment, please tell me the date and time, for example ${tomorrow} 14:30.`;
  }
  return 'Please share an email address or phone number so the team can follow up.';
}
