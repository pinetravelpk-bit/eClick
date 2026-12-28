import type { AgentConfig, ToolId } from '../agents';
import { todayInZone, zonedTimeToUtc } from '../time';
import type { ToolProposal } from '../tools/registry';

/**
 * Rule-based proposer. It reads a customer message and proposes at most one operation per tool,
 * using patterns only (email, phone, date and a few intent phrases). It is deliberately not a
 * language model: its output is predictable and testable, and it runs in both the offline and the
 * Ollama modes. A proposal is only a suggestion — the tool registry validates it, the employee's
 * configuration must allow it, and its approval rule decides whether a person has to agree first.
 *
 * The phrases cover English, Roman Urdu ("kal shaam 5 baje appointment chahiye") and Urdu script
 * ("کل شام 5 بجے کی اپائنٹمنٹ چاہیے"). \b only knows Latin letters, so Urdu-script patterns use
 * letter look-arounds instead.
 */
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const PHONE = /(?:\+?\d[\d\s().-]{6,}\d)/;
// The lead-in is case-insensitive; the name itself must be capitalised so "I am looking for…" is not a name.
const NAME = /\b(?:[Mm]y name is|[Ii] am|[Ii]'m|[Tt]his is|[Nn]ame\s*[:-])\s*([A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+){0,2})/u;
// "mera naam Ali Khan hai" / "میرا نام علی خان ہے": the name sits between the lead-in and the verb, in any letter case.
const NAME_ROMAN = /\bmera (?:pura |poora )?naa?m\s+([\p{L}'-]+(?:\s+[\p{L}'-]+){0,2}?)\s+(?:hai|hain|hy|he)\b/iu;
const NAME_URDU = /میرا نام\s+([\p{L}]+(?:\s+[\p{L}]+){0,2}?)\s+(?:ہے|ہیں)/u;
const HANDOVER =
  /\b(?:talk|speak|chat|connect)\b[^.?!]{0,30}\b(?:human|person|someone|agent|representative|operator|manager|staff)\b|\b(?:human|real person|live agent|operator)\b[^.?!]{0,20}\bplease\b|\bcall me back\b|\bhuman\b.*\bhelp\b/i;
const HANDOVER_ROMAN =
  /\b(?:insaa?n|aadmi|banday?|bande|agent|staff|numaa?ind[ae]y?|kisi|manager|operator|team)\s+se\s+baa?t\b|\b(?:call\s*back|wapas call|mujh?e call)\b[^.?!]{0,15}\bkar/i;
const HANDOVER_URDU = /(?:انسان|آدمی|بندے|عملے|نمائندے|کسی|مینیجر|منیجر|ایجنٹ|ٹیم)\s+سے\s+بات|(?:مجھے|واپس)\s+کال/u;
const APPOINTMENT = /\b(?:appointment|book(?:ing)?|schedule|meeting|consultation|viewing|visit|reserve|reservation)\b/i;
const APPOINTMENT_ROMAN = /\b(?:mulaa?qaa?t|(?:time|waqt|slot)\s+(?:chahiye|chahie|chaiye|lena|dedo|de do|dein)|book\s+kar)/i;
const APPOINTMENT_URDU = /اپائنٹمنٹ|اپوائنٹمنٹ|ملاقات|بکنگ|بک\s+کر|وقت\s+(?:چاہیے|چاہئے|لینا)/u;

const MORNING = 'subah|suba|صبح';
const LATER = 'dopahar|dopehar|dupehar|sham|shaam|raat|دوپہر|شام|رات';
const DAY_WORD = /(?<![\p{L}])(aaj|aj|kal|parson|parso|آج|کل|پرسوں)(?![\p{L}])/iu;
const BAJE = new RegExp(`(?:(${MORNING}|${LATER})\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s*(?:baje|bajay|bjy|بجے)(?:\\s+(${MORNING}|${LATER}))?`, 'iu');
const CLOCK = /(?<!\d)(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i;

export type DateParse = { startsAt: Date } | null;

/** Understands "2027-01-15 14:30", "15/01/2027 2:30pm", and "today|tomorrow at 3pm" in the org timezone. */
export function parseDateTime(input: string, timeZone: string, now = new Date()): DateParse {
  // Urdu and Arabic digits read the same as 0-9.
  const text = input.replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0)).replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660));
  const time = (hour: string, minute: string | undefined, meridiem: string | undefined) => {
    let h = Number(hour);
    const m = Number(minute ?? 0);
    const mer = meridiem?.toLowerCase();
    if (mer === 'pm' && h < 12) h += 12;
    if (mer === 'am' && h === 12) h = 0;
    return h <= 23 && m <= 59 ? { h, m } : null;
  };

  const iso = /(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]|\s+at\s+)(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (iso) {
    const t = time(iso[4], iso[5], iso[6]);
    if (t) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]), t.h, t.m, timeZone);
  }
  const dmy = /(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?:,?\s+(?:at\s+)?)(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (dmy) {
    const t = time(dmy[4], dmy[5], dmy[6]);
    if (t) return valid(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]), t.h, t.m, timeZone);
  }
  const relative = /\b(today|tomorrow)\b(?:\s+at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (relative) {
    const t = time(relative[2], relative[3], relative[4]);
    if (t) {
      const base = todayInZone(timeZone, now);
      const shifted = new Date(Date.UTC(base.year, base.month - 1, base.day + (relative[1].toLowerCase() === 'tomorrow' ? 1 : 0)));
      return valid(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate(), t.h, t.m, timeZone);
    }
  }
  // "aaj", "kal", "parson" with "5 baje" or "5pm". When asking for a time, "kal" means tomorrow.
  const day = DAY_WORD.exec(text)?.[1].toLowerCase();
  if (day) {
    const offset = day === 'aaj' || day === 'aj' || day === 'آج' ? 0 : day === 'kal' || day === 'کل' ? 1 : 2;
    const baje = BAJE.exec(text);
    const clock = baje ? null : CLOCK.exec(text);
    let t: { h: number; m: number } | null = null;
    if (baje) {
      const part = (baje[1] ?? baje[4] ?? '').toLowerCase();
      let hour = Number(baje[2]);
      const minute = Number(baje[3] ?? 0);
      if (hour >= 1 && hour <= 12 && minute <= 59) {
        if (new RegExp(`^(?:${MORNING})$`, 'u').test(part)) hour = hour === 12 ? 0 : hour;
        else if (part) hour = hour === 12 ? 12 : hour + 12;
        // No part of the day was named: 1 to 7 is taken as afternoon, as people mean it in business hours.
        // The reply states the time back and a team member confirms it, so a wrong guess gets corrected.
        else if (hour <= 7) hour += 12;
        t = { h: hour, m: minute };
      }
    } else if (clock) t = time(clock[1], clock[2], clock[3]);
    if (t) {
      const base = todayInZone(timeZone, now);
      const shifted = new Date(Date.UTC(base.year, base.month - 1, base.day + offset));
      return valid(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate(), t.h, t.m, timeZone);
    }
  }
  return null;
}

function valid(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): DateParse {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const startsAt = zonedTimeToUtc(year, month, day, hour, minute, timeZone);
  return Number.isFinite(startsAt.getTime()) ? { startsAt } : null;
}

export type Proposed = {
  proposals: ToolProposal[];
  /** Things the employee should ask for because a tool could not be proposed yet. */
  missing: Array<'appointment_time' | 'contact_details'>;
};

export function proposeTools(message: string, tools: AgentConfig['tools'], timeZone: string, now = new Date()): Proposed {
  const proposals: ToolProposal[] = [];
  const missing: Proposed['missing'] = [];
  const enabled = (tool: ToolId) => tools[tool]?.enabled === true;

  const email = EMAIL.exec(message)?.[0];
  // A date such as 2027-01-15 14:30 also looks like digits; strip dates before looking for a phone number.
  const withoutDates = message.replace(/\d{4}-\d{1,2}-\d{1,2}(?:[ T]\d{1,2}:\d{2})?/g, ' ').replace(/\d{1,2}[/.]\d{1,2}[/.]\d{4}/g, ' ');
  const phoneMatch = PHONE.exec(withoutDates)?.[0];
  const phone = phoneMatch && phoneMatch.replace(/\D/g, '').length >= 7 ? phoneMatch.trim() : undefined;
  const name = (NAME.exec(message) ?? NAME_ROMAN.exec(message) ?? NAME_URDU.exec(message))?.[1]?.trim();
  const wantsAppointment = APPOINTMENT.test(message) || APPOINTMENT_ROMAN.test(message) || APPOINTMENT_URDU.test(message);
  const wantsHuman = HANDOVER.test(message) || HANDOVER_ROMAN.test(message) || HANDOVER_URDU.test(message);

  if (enabled('capture_lead') && (email || phone)) {
    proposals.push({
      tool: 'capture_lead',
      input: { name: name ?? 'Unnamed (from chat)', email, phone, requirement: message.slice(0, 2000) },
    });
  }

  if (enabled('request_appointment') && wantsAppointment) {
    const parsed = parseDateTime(message, timeZone, now);
    if (parsed) {
      proposals.push({
        tool: 'request_appointment',
        input: {
          title: 'Appointment requested in chat',
          person: name ?? email ?? phone ?? 'Chat visitor',
          startsAt: parsed.startsAt.toISOString(),
          durationMinutes: 30,
        },
      });
    } else {
      missing.push('appointment_time');
    }
  }

  if (enabled('request_handover') && wantsHuman) {
    proposals.push({ tool: 'request_handover', input: { reason: 'The customer asked for a person' } });
  }

  return { proposals, missing };
}

const QUESTION_WORD = /^(?:and |so |also |please |ok(?:ay)?,? )?(?:what|when|where|who|whom|whose|which|why|how|do|does|did|is|are|am|was|were|can|could|will|would|should|may|have|has|any)\b/i;

// Urdu puts the question word anywhere in the sentence ("breakfast kab milta hai", "ناشتہ کب ملتا ہے").
const QUESTION_ROMAN = /(?<![\p{L}])(?:kya|kab|kahan|kaha|kaise|kaisay|kese|kitna|kitne|kitni|kaun|konsa|konsi|kyun|kyu)(?![\p{L}])/iu;
const QUESTION_URDU = /(?<![\p{L}])(?:کیا|کب|کہاں|کیسے|کتنا|کتنے|کتنی|کون|کونسا|کونسی|کیوں)(?![\p{L}])/u;

/** True when any sentence of the message asks something (a question mark, or a question word). */
export function looksLikeQuestion(message: string): boolean {
  if (message.includes('?') || message.includes('؟')) return true;
  if (QUESTION_ROMAN.test(message) || QUESTION_URDU.test(message)) return true;
  return message
    .split(/[.!\n]+/)
    .map((sentence) => sentence.trim())
    .some((sentence) => QUESTION_WORD.test(sentence));
}
