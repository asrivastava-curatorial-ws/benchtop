/**
 * Kruti Dev 010 (the legacy Hindi typewriter font that maps Devanagari glyphs onto ASCII
 * keys) to Unicode and back.  The pair table follows the widely used open converters; the
 * glyphs Kruti Dev draws out of order — the "ि" mark before its consonant and the "र्"
 * (reph) after its syllable — are moved into Unicode's logical order and back.
 */

/** [Kruti Dev, Unicode], longest Kruti Dev sequences first so they win. */
const PAIRS: readonly (readonly [string, string])[] = [
  ['ñ', '॰'],
  ['Q+Z', 'QZ+'],
  ['sas', 'सं'],
  ['aa', 'a'],
  [')Z', 'र्द्ध'],
  ['ZZ', 'Z'],
  ['‘', '"'],
  ['’', '"'],
  ['“', "'"],
  ['”', "'"],
  ['å', '०'],
  ['ƒ', '१'],
  ['„', '२'],
  ['…', '३'],
  ['†', '४'],
  ['‡', '५'],
  ['ˆ', '६'],
  ['‰', '७'],
  ['Š', '८'],
  ['‹', '९'],
  ['¶+', 'फ़्'],
  ['d+', 'क़'],
  ['[+k', 'ख़'],
  ['[+', 'ख़्'],
  ['x+', 'ग़'],
  ['T+', 'ज़्'],
  ['t+', 'ज़'],
  ['M+', 'ड़'],
  ['<+', 'ढ़'],
  ['Q+', 'फ़'],
  [';+', 'य़'],
  ['j+', 'ऱ'],
  ['u+', 'ऩ'],
  ['Ùk', 'त्त'],
  ['Ù', 'त्त्'],
  ['ä', 'क्त'],
  ['–', 'दृ'],
  ['—', 'कृ'],
  ['é', 'न्न'],
  ['™', 'न्न्'],
  ['=kk', '=k'],
  ['f=k', 'f='],
  ['à', 'ह्न'],
  ['á', 'ह्य'],
  ['â', 'हृ'],
  ['ã', 'ह्म'],
  ['ºz', 'ह्र'],
  ['º', 'ह्'],
  ['í', 'द्द'],
  ['{k', 'क्ष'],
  ['{', 'क्ष्'],
  ['=', 'त्र'],
  ['«', 'त्र्'],
  ['Nî', 'छ्य'],
  ['Vî', 'ट्य'],
  ['Bî', 'ठ्य'],
  ['Mî', 'ड्य'],
  ['<î', 'ढ्य'],
  ['|', 'द्य'],
  ['K', 'ज्ञ'],
  ['}', 'द्व'],
  ['J', 'श्र'],
  ['Vª', 'ट्र'],
  ['Mª', 'ड्र'],
  ['<ªª', 'ढ्र'],
  ['Nª', 'छ्र'],
  ['Ø', 'क्र'],
  ['Ý', 'फ्र'],
  ['nzZ', 'र्द्र'],
  ['æ', 'द्र'],
  ['ç', 'प्र'],
  ['Á', 'प्र'],
  ['xz', 'ग्र'],
  ['#', 'रु'],
  [':', 'रू'],
  ['v‚', 'ऑ'],
  ['vks', 'ओ'],
  ['vkS', 'औ'],
  ['vk', 'आ'],
  ['v', 'अ'],
  ['b±', 'ईं'],
  ['Ã', 'ई'],
  ['bZ', 'ई'],
  ['b', 'इ'],
  ['m', 'उ'],
  ['Å', 'ऊ'],
  [',s', 'ऐ'],
  [',', 'ए'],
  ['_', 'ऋ'],
  ['ô', 'क्क'],
  ['d', 'क'],
  ['Dk', 'क'],
  ['D', 'क्'],
  ['[k', 'ख'],
  ['[', 'ख्'],
  ['x', 'ग'],
  ['Xk', 'ग'],
  ['X', 'ग्'],
  ['?k', 'घ'],
  ['?', 'घ्'],
  ['³', 'ङ'],
  ['pkS', 'चै'],
  ['p', 'च'],
  ['Pk', 'च'],
  ['P', 'च्'],
  ['N', 'छ'],
  ['t', 'ज'],
  ['Tk', 'ज'],
  ['T', 'ज्'],
  ['>', 'झ'],
  ['÷', 'झ्'],
  ['¥', 'ञ'],
  ['ê', 'ट्ट'],
  ['ë', 'ट्ठ'],
  ['V', 'ट'],
  ['B', 'ठ'],
  ['ì', 'ड्ड'],
  ['ï', 'ड्ढ'],
  ['M', 'ड'],
  ['<', 'ढ'],
  ['.k', 'ण'],
  ['.', 'ण्'],
  ['r', 'त'],
  ['Rk', 'त'],
  ['R', 'त्'],
  ['Fk', 'थ'],
  ['F', 'थ्'],
  [')', 'द्ध'],
  ['n', 'द'],
  ['/k', 'ध'],
  ['èk', 'ध'],
  ['/', 'ध्'],
  ['Ë', 'ध्'],
  ['è', 'ध्'],
  ['u', 'न'],
  ['Uk', 'न'],
  ['U', 'न्'],
  ['i', 'प'],
  ['Ik', 'प'],
  ['I', 'प्'],
  ['Q', 'फ'],
  ['¶', 'फ्'],
  ['c', 'ब'],
  ['Ck', 'ब'],
  ['C', 'ब्'],
  ['Hk', 'भ'],
  ['H', 'भ्'],
  ['e', 'म'],
  ['Ek', 'म'],
  ['E', 'म्'],
  [';', 'य'],
  ['¸', 'य्'],
  ['j', 'र'],
  ['y', 'ल'],
  ['Yk', 'ल'],
  ['Y', 'ल्'],
  ['G', 'ळ'],
  ['o', 'व'],
  ['Ok', 'व'],
  ['O', 'व्'],
  ["'k", 'श'],
  ["'", 'श्'],
  ['"k', 'ष'],
  ['"', 'ष्'],
  ['l', 'स'],
  ['Lk', 'स'],
  ['L', 'स्'],
  ['g', 'ह'],
  ['È', 'ीं'],
  ['z', '्र'],
  ['Ì', 'द्द'],
  ['Í', 'ट्ट'],
  ['Î', 'ट्ठ'],
  ['Ï', 'ड्ड'],
  ['Ñ', 'कृ'],
  ['Ò', 'भ'],
  ['Ó', '्य'],
  ['Ô', 'ड्ढ'],
  ['Ö', 'झ्'],
  ['Ük', 'श'],
  ['Ü', 'श्'],
  ['‚', 'ॉ'],
  ['ks', 'ो'],
  ['kS', 'ौ'],
  ['k', 'ा'],
  ['h', 'ी'],
  ['q', 'ु'],
  ['w', 'ू'],
  ['`', 'ृ'],
  ['s', 'े'],
  ['S', 'ै'],
  ['a', 'ं'],
  ['¡', 'ँ'],
  ['%', 'ः'],
  ['W', 'ॅ'],
  ['•', 'ऽ'],
  ['·', 'ऽ'],
  ['∙', 'ऽ'],
  ['~j', '्र'],
  ['~', '्'],
  ['\\', '?'],
  ['+', '़'],
  ['^', '‘'],
  ['*', '’'],
  ['Þ', '“'],
  ['ß', '”'],
  ['(', ';'],
  ['¼', '('],
  ['½', ')'],
  ['¿', '{'],
  ['À', '}'],
  ['¾', '='],
  ['A', '।'],
  ['-', '.'],
  ['&', '-'],
  ['Œ', '॰'],
  [']', ','],
  ['@', '/'],
];

const CONSONANT = '[\\u0915-\\u0939\\u0958-\\u095F]';
const MATRAS_AND_SIGNS = '[\\u093E-\\u094C\\u0901-\\u0903\\u093C\\u0945]';

function replaceAll(text: string, pairs: readonly (readonly [string, string])[]): string {
  // One pass over the text, trying the longest match at each position.
  const sorted = [...pairs].sort((a, b) => b[0].length - a[0].length);
  const first = new Map<string, (readonly [string, string])[]>();
  for (const p of sorted) first.set(p[0][0] as string, [...(first.get(p[0][0] as string) ?? []), p]);
  let out = '';
  for (let i = 0; i < text.length; ) {
    const hit = first.get(text[i] as string)?.find(([from]) => text.startsWith(from, i));
    if (hit) {
      out += hit[1];
      i += hit[0].length;
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

export function krutiToUnicode(text: string): string {
  let t = replaceAll(text, PAIRS);
  // "ि" (typed as f before its consonant cluster): move it after the cluster.
  t = t.replace(new RegExp(`f((?:${CONSONANT}्)*${CONSONANT}़?)`, 'g'), '$1ि');
  // A stray "f" left over (before a non-consonant) is the same vowel sign.
  t = t.replace(/f/g, 'ि');
  // Reph "Z" follows the syllable in Kruti Dev: move "र्" before the cluster it belongs to.
  t = t.replace(new RegExp(`((?:${CONSONANT}्)*${CONSONANT}़?${MATRAS_AND_SIGNS}*)Z`, 'g'), 'र्$1');
  t = t.replace(/Z/g, 'र्');
  return t.replace(/ाे/g, 'ो').replace(/ाै/g, 'ौ').replace(/अा/g, 'आ').replace(/एे/g, 'ऐ').replace(/आे/g, 'ओ').replace(/आै/g, 'औ');
}

export function unicodeToKruti(text: string): string {
  let t = text.normalize('NFC');
  // Move "ि" in front of its cluster as "f".
  t = t.replace(new RegExp(`((?:${CONSONANT}्)*${CONSONANT}़?)ि`, 'g'), 'f$1');
  // Move reph after its syllable as "Z".
  t = t.replace(new RegExp(`र्((?:${CONSONANT}्)*${CONSONANT}़?${MATRAS_AND_SIGNS}*)`, 'g'), '$1Z');
  // Reverse the table: prefer the forms a Kruti Dev typist would use (full forms before half).
  const reverse = new Map<string, string>();
  // Skip the converters' clean-up pairs and glyphs typists rarely use (प्र is typed iz, सं is la).
  const skip = new Set(['sas', 'aa', 'ZZ', '=kk', 'f=k', 'Q+Z', 'ç', 'Á']);
  for (const [kruti, uni] of PAIRS) if (!reverse.has(uni) && !skip.has(kruti) && !/[a-zA-Z]{2,}|^=k|f=|QZ\+|^a$|^Z$/.test(uni)) reverse.set(uni, kruti);
  // "्र" after most consonants is the separate rakar stroke z (त्र, श्र, द्र and the like keep their own glyphs).
  t = t.replace(/([कखगघचजझणथधनपबभमयलवसह])्र/g, '$1\uE000');
  reverse.set('\uE000', 'z');
  return replaceAll(
    t,
    [...reverse].map(([uni, kruti]) => [uni, kruti] as const),
  );
}
