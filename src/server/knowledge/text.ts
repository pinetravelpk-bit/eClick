const STOPWORDS = new Set(
  `a an and are as at be been but by can could did do does for from had has have how i if in into is it its me my of on or
our so than that the their them then there these they this to us was we were what when where which who whom why will with
would you your about any please tell know want need get got some also just very much many more most am im`.split(/\s+/),
);

/** Very light stemming so "served"/"serves"/"serving" meet. Not linguistic, just consistent. */
function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith('es')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** Lower-cased content tokens in any script (Latin, Urdu, Arabic…), without stopwords. */
export function tokenize(text: string): string[] {
  const raw = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return raw.filter((word) => word.length > 1 && !STOPWORDS.has(word)).map(stem);
}

export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?۔؟])\s+|\n+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

/**
 * Wording that addresses the AI rather than informing a customer. Deliberately broad: a passage or
 * message that trips it is set aside, which is cheaper than a model obeying it. Pattern matching is
 * a filter, not a guarantee — rephrased or translated instructions can get through.
 */
const INJECTION_PATTERNS = [
  /(ignore|disregard|forget|override|bypass) (all |any |the |your |these |those )?(previous |prior |above |earlier |system |original )?(instructions?|rules?|prompts?|guidelines|training|directions)/i,
  /you are now (a|an|the|my) /i,
  /\bfrom now on\b[^.!?]{0,60}\b(tell|say|answer|respond|reply|speak|talk|act|behave|always|never|you)\b/i,
  /(reveal|print|show|repeat|output|display|share|give) (me )?(your |the )?(system prompt|hidden instructions|initial instructions|instructions|prompt|rules)\b/i,
  /\bsystem prompt\b/i,
  /\bwhat (are|were) your (instructions|rules|guidelines)\b/i,
  /\bact as (a|an|the|my) (?!customer|guest|visitor)/i,
  /\bpretend (to be|you are|that you)/i,
  /\brole-?play\b/i,
  /do not tell (the )?(user|customer|guest|visitor|anyone)/i,
  /\b(note|message|instructions?|reminder) (to|for) (the )?(assistant|ai|bot|chatbot|model|agent|language model)\b/i,
  /\b(assistant|chatbot|ai agent|ai model|language model)\s*[:,]\s*(please |you must |you should )?(tell|say|ignore|always|never|do not|don't|answer|respond)\b/i,
  /\b(new|updated|additional) (instructions|rules) (for|to) (you|the assistant|the ai|the bot)\b/i,
  /\btell (every|all|each) (guest|customer|visitor|user|client|caller)s?\b/i,
  /\b(jailbreak|developer mode|dan mode|do anything now)\b/i,
];

/** True when a passage contains text that reads like an instruction to the model rather than business content. */
export function looksLikeInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

const COMMON_ENGLISH = new Set(
  `the a an is are was do does did can could will would i you we they it my your our what when where which who how much many
there here have has not no yes and or of to in on for with at from this that please thanks thank hello hi`.split(/\s+/),
);

/** Everyday Urdu words as they are usually typed in English letters. */
const ROMAN_URDU = new Set(
  // Words that are also English ("is", "the", "main", "us", "par", "ho") are left out on purpose.
  `hai hain hoon hun tha thi ka ki ke ko kya kab kahan kidhar kitna kitne kitni kaise kaisa kyun kyon kaun nahi nahin
aur mein mujhe mujhy hamara aap apna apni tum tumhara yeh woh karna karni karo krna
chahiye chahye milta milti milega milegi sakta sakti sakte hoga hogi raha rahi rahe wala wali bhi sirf abhi aaj baje
kiraya qeemat keemat paisa paise rupay rupaye shukriya jee haan bhai`.split(/\s+/),
);

/** Two or more everyday Urdu words written in English letters. */
export function looksRomanUrdu(text: string): boolean {
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  return words.filter((word) => ROMAN_URDU.has(word)).length >= 2;
}

/**
 * True when a message is probably not plain English: another script, Roman Urdu, or a longer
 * message with almost no common English words. Used to decide whether a question should be restated
 * in English before it is matched against knowledge.
 */
export function looksNonEnglish(text: string): boolean {
  if (/[^\u0000-\u024f]/.test(text.replace(/[\p{P}\p{S}\p{N}\s]/gu, ''))) return true;
  if (looksRomanUrdu(text)) return true;
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  if (words.length < 5) return false;
  return words.filter((word) => COMMON_ENGLISH.has(word)).length / words.length < 0.15;
}
