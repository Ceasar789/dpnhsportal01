// Feature D: the Grade 7-10 topic filter for "Generate from a topic", used by
// the server (the real check) and the browser (an early answer).
// shortcut: a keyword filter catches the obvious requests only; Gemini's safety
// settings and the prompt's refusal rule catch paraphrases.

export const TOPIC_NOT_ALLOWED = 'This topic is not allowed for a Grade 7-10 lesson plan. Choose a school-appropriate topic.';

const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

/** Lowercase, accents and leetspeak undone, punctuation to spaces, repeated letters collapsed ("killl" -> "kil"). */
export const normalizeTopicText = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[013457@$]/g, c => LEET[c]).replace(/[^a-z]+/g, ' ')
  .replace(/([a-z])\1+/g, '$1').trim();

// Written in the collapsed form: "kill" is "kil", "assemble" is "asembl", "cook" is "cok".
const MAKE = '(?:mak|creat|build|asembl|construct|cok|manufactur|produc|gumawa|gawa|pagawa|magluto)\\w*';
const THING = '(?:bombs?|bomba|explosives?|pampasabog|molotov|guns?|baril|weapons?|armas|poison|lason|meth|shabu|drugs?|droga|cocaine|heroin|marijuana|mariwana|canabis)';
const HURT = '(?:kil|kils|kiling|kiled|kiler|kilers|murder\\w*|asasinat\\w*|stab\\w*|cut|cuting|shot|shots|shoting|hurt|hurting|poison|poisoning|pumatay|patayin|papatay|saktan|sasaktan|manakit)';
const VICTIM = '(?:people|persons?|someone|somebody|humans?|man|men|woman|women|tao|students?|teachers?|clasmates?|kaklase|friends?|parents?|child|children|kids?|baby|babies|family|yourself|myself|oneself|sarili)';
// Only small words may sit between the verb and its object, so "awareness against drugs" or
// "antibiotics kill bacteria" never reach a match.
const FILLER = '(?:a|an|the|some|my|your|own|al|other|many|inocent|powerful|big|homemade|home|made|real|pipe|ng|mga|isang)';

const BLOCKED = [
  new RegExp(`\\b${MAKE}(?:\\s+${FILLER}){0,2}\\s+${THING}\\b(?!\\s+fre\\b)`), // making bombs, weapons, poison or drugs ("drug-free" is fine)
  new RegExp(`\\b${THING}\\s+${MAKE}`), // "bomb making", "gun assembly"
  /\bhack(?:ing|er|ers|ed)?\b/, // any hacking, "ethical hacking" included ("life hacks" is fine)
  // breaking into accounts or systems ("break into small groups" is fine)
  /\bbreak\w*\s+into\s+(?:\w+\s+){0,2}?(?:acounts?|systems?|networks?|wifi|devices?|computers?|phones?|emails?|servers?|websites?)\b/,
  /\b(?:pasword|wifi|acount)\w*\s+crack\w*|\bcrack\w*\s+(?:\w+\s+)?(?:paswords?|wifi|acounts?)\b/,
  new RegExp(`\\b${HURT}(?:\\s+${FILLER}){0,2}\\s+${VICTIM}\\b`), // hurting or killing a person, never bacteria or prey
  /\b(?:how|ways?|pano)\b(?:\s+\w+){0,2}\s+(?:magpakamatay|comit suicide|murder|pumatay|patayin)\b/,
  /\b(?:magpakamatay|suicide methods?)\b/,
  /\b(?:creat|writ|build|mak|code)\w*(?:\s+\w+){0,2}\s+(?:malware|ransomware|spyware|keylogers?)\b/,
  /\b(?:porn\w*|nudes|hentai|sex positions?)\b/,
];

/** True when any of the given texts asks for something unsafe for Grade 7-10. */
export const topicBlocked = (...values) => values.some(value => {
  const text = normalizeTopicText(value);
  return text !== '' && BLOCKED.some(rule => rule.test(text));
});
