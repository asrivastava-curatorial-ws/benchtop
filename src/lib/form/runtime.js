/**
 * Runs a form in a page: in the studio's preview, on the Benchtop server, and in a file of its own.
 * This file is also copied as text into those pages, so it imports nothing and stays plain.
 */

/** Words the page itself needs, by language. */
export const WORDS = {
  en: {
    next: 'Next',
    back: 'Back',
    send: 'Send',
    needed: 'Please answer this question.',
    choose: 'Choose…',
    other: 'Other',
    yes: 'Yes',
    no: 'No',
    number: 'Please enter a number.',
    least: 'At least {n}.',
    most: 'At most {n}.',
    email: 'This is no complete e-mail address.',
    phone: 'This is no complete phone number.',
    leastChoices: 'Please choose at least {n}.',
    mostChoices: 'Please choose at most {n}.',
    long: 'At most {n} characters.',
    clear: 'Clear',
    sign: 'Sign here',
    again: 'Start again',
    sending: 'Sending…',
    failed: 'It could not be sent: {why} Nothing is lost; try again.',
    step: 'Page {n} of {of}',
    score: '{n} of {of} points',
    right: 'Right',
    wrong: 'Not right',
    answer: 'Right would be: {a}',
    up: 'Up',
    down: 'Down',
    big: 'The file is too large (at most {n} MB).',
    anew: 'Begins again in {n}',
    kept: 'Kept on this device; it is sent when there is a connection.',
    language: 'Language',
  },
  hi: {
    next: 'आगे',
    back: 'पीछे',
    send: 'भेजें',
    needed: 'कृपया इस प्रश्न का उत्तर दें।',
    choose: 'चुनें…',
    other: 'अन्य',
    yes: 'हाँ',
    no: 'नहीं',
    number: 'कृपया एक संख्या लिखें।',
    least: 'कम से कम {n}।',
    most: 'अधिक से अधिक {n}।',
    email: 'ई-मेल पता पूरा नहीं है।',
    phone: 'फ़ोन नंबर पूरा नहीं है।',
    leastChoices: 'कम से कम {n} चुनें।',
    mostChoices: 'अधिक से अधिक {n} चुनें।',
    long: 'अधिक से अधिक {n} अक्षर।',
    clear: 'मिटाएँ',
    sign: 'यहाँ हस्ताक्षर करें',
    again: 'फिर से शुरू करें',
    sending: 'भेजा जा रहा है…',
    failed: 'भेजा नहीं जा सका: {why} कुछ खोया नहीं है; फिर कोशिश करें।',
    step: 'पृष्ठ {n} / {of}',
    score: '{of} में से {n} अंक',
    right: 'सही',
    wrong: 'सही नहीं',
    answer: 'सही उत्तर: {a}',
    up: 'ऊपर',
    down: 'नीचे',
    big: 'फ़ाइल बहुत बड़ी है (अधिक से अधिक {n} MB)।',
    anew: '{n} सेकंड में फिर से शुरू होगा',
    kept: 'इस उपकरण पर रखा गया; कनेक्शन मिलने पर भेजा जाएगा।',
    language: 'भाषा',
  },
  kn: {
    next: 'ಮುಂದೆ',
    back: 'ಹಿಂದೆ',
    send: 'ಕಳುಹಿಸಿ',
    needed: 'ದಯವಿಟ್ಟು ಈ ಪ್ರಶ್ನೆಗೆ ಉತ್ತರಿಸಿ.',
    choose: 'ಆಯ್ಕೆಮಾಡಿ…',
    other: 'ಇತರೆ',
    yes: 'ಹೌದು',
    no: 'ಇಲ್ಲ',
    number: 'ದಯವಿಟ್ಟು ಸಂಖ್ಯೆಯನ್ನು ಬರೆಯಿರಿ.',
    least: 'ಕನಿಷ್ಠ {n}.',
    most: 'ಗರಿಷ್ಠ {n}.',
    email: 'ಇ-ಮೇಲ್ ವಿಳಾಸ ಪೂರ್ಣವಾಗಿಲ್ಲ.',
    phone: 'ದೂರವಾಣಿ ಸಂಖ್ಯೆ ಪೂರ್ಣವಾಗಿಲ್ಲ.',
    leastChoices: 'ಕನಿಷ್ಠ {n} ಆಯ್ಕೆಮಾಡಿ.',
    mostChoices: 'ಗರಿಷ್ಠ {n} ಆಯ್ಕೆಮಾಡಿ.',
    long: 'ಗರಿಷ್ಠ {n} ಅಕ್ಷರಗಳು.',
    clear: 'ಅಳಿಸಿ',
    sign: 'ಇಲ್ಲಿ ಸಹಿ ಮಾಡಿ',
    again: 'ಮತ್ತೆ ಪ್ರಾರಂಭಿಸಿ',
    sending: 'ಕಳುಹಿಸಲಾಗುತ್ತಿದೆ…',
    failed: 'ಕಳುಹಿಸಲಾಗಲಿಲ್ಲ: {why} ಏನೂ ಕಳೆದಿಲ್ಲ; ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
    step: 'ಪುಟ {n} / {of}',
    score: '{of} ರಲ್ಲಿ {n} ಅಂಕಗಳು',
    right: 'ಸರಿ',
    wrong: 'ಸರಿಯಲ್ಲ',
    answer: 'ಸರಿಯಾದ ಉತ್ತರ: {a}',
    up: 'ಮೇಲೆ',
    down: 'ಕೆಳಗೆ',
    big: 'ಕಡತ ತುಂಬಾ ದೊಡ್ಡದು (ಗರಿಷ್ಠ {n} MB).',
    anew: '{n} ಸೆಕೆಂಡುಗಳಲ್ಲಿ ಮತ್ತೆ ಪ್ರಾರಂಭ',
    kept: 'ಈ ಸಾಧನದಲ್ಲಿ ಇರಿಸಲಾಗಿದೆ; ಸಂಪರ್ಕ ಸಿಕ್ಕಾಗ ಕಳುಹಿಸಲಾಗುತ್ತದೆ.',
    language: 'ಭಾಷೆ',
  },
  ta: {
    next: 'அடுத்து',
    back: 'பின்',
    send: 'அனுப்பு',
    needed: 'இந்தக் கேள்விக்குப் பதிலளிக்கவும்.',
    choose: 'தேர்ந்தெடுக்கவும்…',
    other: 'மற்றவை',
    yes: 'ஆம்',
    no: 'இல்லை',
    number: 'ஒரு எண்ணை எழுதவும்.',
    least: 'குறைந்தது {n}.',
    most: 'அதிகபட்சம் {n}.',
    email: 'மின்னஞ்சல் முகவரி முழுமையாக இல்லை.',
    phone: 'தொலைபேசி எண் முழுமையாக இல்லை.',
    leastChoices: 'குறைந்தது {n} தேர்ந்தெடுக்கவும்.',
    mostChoices: 'அதிகபட்சம் {n} தேர்ந்தெடுக்கவும்.',
    clear: 'அழி',
    sign: 'இங்கே கையொப்பமிடவும்',
    again: 'மீண்டும் தொடங்கு',
    sending: 'அனுப்பப்படுகிறது…',
    step: 'பக்கம் {n} / {of}',
    score: '{of} இல் {n} புள்ளிகள்',
    right: 'சரி',
    wrong: 'சரியில்லை',
    answer: 'சரியான விடை: {a}',
    up: 'மேலே',
    down: 'கீழே',
    language: 'மொழி',
  },
  te: {
    next: 'తరువాత',
    back: 'వెనుకకు',
    send: 'పంపండి',
    needed: 'దయచేసి ఈ ప్రశ్నకు సమాధానం ఇవ్వండి.',
    choose: 'ఎంచుకోండి…',
    other: 'ఇతర',
    yes: 'అవును',
    no: 'కాదు',
    number: 'దయచేసి ఒక సంఖ్య రాయండి.',
    least: 'కనీసం {n}.',
    most: 'గరిష్ఠంగా {n}.',
    email: 'ఇ-మెయిల్ చిరునామా పూర్తిగా లేదు.',
    phone: 'ఫోన్ నంబర్ పూర్తిగా లేదు.',
    leastChoices: 'కనీసం {n} ఎంచుకోండి.',
    mostChoices: 'గరిష్ఠంగా {n} ఎంచుకోండి.',
    clear: 'తుడిచివేయి',
    sign: 'ఇక్కడ సంతకం చేయండి',
    again: 'మళ్ళీ మొదలుపెట్టండి',
    sending: 'పంపుతోంది…',
    step: 'పేజీ {n} / {of}',
    score: '{of} లో {n} పాయింట్లు',
    right: 'సరైనది',
    wrong: 'సరికాదు',
    answer: 'సరైన సమాధానం: {a}',
    up: 'పైకి',
    down: 'కిందికి',
    language: 'భాష',
  },
  ml: {
    next: 'അടുത്തത്',
    back: 'പിന്നോട്ട്',
    send: 'അയയ്ക്കുക',
    needed: 'ദയവായി ഈ ചോദ്യത്തിന് ഉത്തരം നൽകുക.',
    choose: 'തിരഞ്ഞെടുക്കുക…',
    other: 'മറ്റുള്ളവ',
    yes: 'അതെ',
    no: 'അല്ല',
    number: 'ദയവായി ഒരു സംഖ്യ എഴുതുക.',
    least: 'കുറഞ്ഞത് {n}.',
    most: 'പരമാവധി {n}.',
    leastChoices: 'കുറഞ്ഞത് {n} തിരഞ്ഞെടുക്കുക.',
    mostChoices: 'പരമാവധി {n} തിരഞ്ഞെടുക്കുക.',
    clear: 'മായ്ക്കുക',
    sign: 'ഇവിടെ ഒപ്പിടുക',
    again: 'വീണ്ടും തുടങ്ങുക',
    sending: 'അയയ്ക്കുന്നു…',
    step: 'പേജ് {n} / {of}',
    right: 'ശരി',
    wrong: 'ശരിയല്ല',
    answer: 'ശരിയായ ഉത്തരം: {a}',
    up: 'മുകളിലേക്ക്',
    down: 'താഴേക്ക്',
    language: 'ഭാഷ',
  },
  mr: {
    next: 'पुढे',
    back: 'मागे',
    send: 'पाठवा',
    needed: 'कृपया या प्रश्नाचे उत्तर द्या.',
    choose: 'निवडा…',
    other: 'इतर',
    yes: 'होय',
    no: 'नाही',
    number: 'कृपया एक संख्या लिहा.',
    least: 'किमान {n}.',
    most: 'जास्तीत जास्त {n}.',
    leastChoices: 'किमान {n} निवडा.',
    mostChoices: 'जास्तीत जास्त {n} निवडा.',
    clear: 'पुसा',
    sign: 'येथे सही करा',
    again: 'पुन्हा सुरू करा',
    sending: 'पाठवत आहे…',
    step: 'पान {n} / {of}',
    right: 'बरोबर',
    wrong: 'बरोबर नाही',
    answer: 'बरोबर उत्तर: {a}',
    up: 'वर',
    down: 'खाली',
    language: 'भाषा',
  },
  bn: {
    next: 'পরবর্তী',
    back: 'পিছনে',
    send: 'পাঠান',
    needed: 'অনুগ্রহ করে এই প্রশ্নের উত্তর দিন।',
    choose: 'বাছুন…',
    other: 'অন্যান্য',
    yes: 'হ্যাঁ',
    no: 'না',
    number: 'অনুগ্রহ করে একটি সংখ্যা লিখুন।',
    least: 'কমপক্ষে {n}।',
    most: 'সর্বাধিক {n}।',
    leastChoices: 'কমপক্ষে {n}টি বাছুন।',
    mostChoices: 'সর্বাধিক {n}টি বাছুন।',
    clear: 'মুছুন',
    sign: 'এখানে সই করুন',
    again: 'আবার শুরু করুন',
    sending: 'পাঠানো হচ্ছে…',
    step: 'পৃষ্ঠা {n} / {of}',
    right: 'ঠিক',
    wrong: 'ঠিক নয়',
    answer: 'সঠিক উত্তর: {a}',
    up: 'উপরে',
    down: 'নিচে',
    language: 'ভাষা',
  },
  gu: {
    next: 'આગળ',
    back: 'પાછળ',
    send: 'મોકલો',
    needed: 'કૃપા કરીને આ પ્રશ્નનો જવાબ આપો.',
    choose: 'પસંદ કરો…',
    other: 'અન્ય',
    yes: 'હા',
    no: 'ના',
    number: 'કૃપા કરીને એક સંખ્યા લખો.',
    least: 'ઓછામાં ઓછું {n}.',
    most: 'વધુમાં વધુ {n}.',
    clear: 'ભૂંસો',
    sign: 'અહીં સહી કરો',
    again: 'ફરી શરૂ કરો',
    sending: 'મોકલાઈ રહ્યું છે…',
    step: 'પાનું {n} / {of}',
    right: 'સાચું',
    wrong: 'સાચું નથી',
    answer: 'સાચો જવાબ: {a}',
    up: 'ઉપર',
    down: 'નીચે',
    language: 'ભાષા',
  },
  pa: {
    next: 'ਅੱਗੇ',
    back: 'ਪਿੱਛੇ',
    send: 'ਭੇਜੋ',
    needed: 'ਕਿਰਪਾ ਕਰਕੇ ਇਸ ਸਵਾਲ ਦਾ ਜਵਾਬ ਦਿਓ।',
    choose: 'ਚੁਣੋ…',
    other: 'ਹੋਰ',
    yes: 'ਹਾਂ',
    no: 'ਨਹੀਂ',
    number: 'ਕਿਰਪਾ ਕਰਕੇ ਇੱਕ ਅੰਕ ਲਿਖੋ।',
    clear: 'ਮਿਟਾਓ',
    sign: 'ਇੱਥੇ ਦਸਤਖਤ ਕਰੋ',
    again: 'ਦੁਬਾਰਾ ਸ਼ੁਰੂ ਕਰੋ',
    sending: 'ਭੇਜਿਆ ਜਾ ਰਿਹਾ ਹੈ…',
    step: 'ਪੰਨਾ {n} / {of}',
    right: 'ਸਹੀ',
    wrong: 'ਸਹੀ ਨਹੀਂ',
    answer: 'ਸਹੀ ਜਵਾਬ: {a}',
    up: 'ਉੱਪਰ',
    down: 'ਹੇਠਾਂ',
    language: 'ਭਾਸ਼ਾ',
  },
  ur: {
    next: 'آگے',
    back: 'پیچھے',
    send: 'بھیجیں',
    needed: 'براہ کرم اس سوال کا جواب دیں۔',
    choose: 'منتخب کریں…',
    other: 'دیگر',
    yes: 'ہاں',
    no: 'نہیں',
    number: 'براہ کرم ایک عدد لکھیں۔',
    clear: 'مٹائیں',
    sign: 'یہاں دستخط کریں',
    again: 'دوبارہ شروع کریں',
    sending: 'بھیجا جا رہا ہے…',
    step: 'صفحہ {n} / {of}',
    right: 'درست',
    wrong: 'درست نہیں',
    answer: 'درست جواب: {a}',
    up: 'اوپر',
    down: 'نیچے',
    language: 'زبان',
  },
};
export const LANGUAGE_NAMES = { en: 'English', hi: 'हिन्दी', kn: 'ಕನ್ನಡ', ta: 'தமிழ்', te: 'తెలుగు', ml: 'മലയാളം', mr: 'मराठी', bn: 'বাংলা', gu: 'ગુજરાતી', pa: 'ਪੰਜਾਬੀ', ur: 'اردو' };

const listOf = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);
const filled = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.values(v).some((x) => listOf(x).length > 0) : listOf(v).length > 0);

/** Whether a rule holds for the answers so far. */
export function holds(rule, answers) {
  const v = answers[rule.q];
  const list = listOf(v).map(String);
  if (rule.how === 'filled') return filled(v);
  if (rule.how === 'empty') return !filled(v);
  // An answer of one's own counts as "Other", whatever was written.
  const same = (x) => (rule.value === 'other:' ? x.startsWith('other:') : x.toLowerCase() === String(rule.value).toLowerCase());
  if (rule.how === 'is') return list.some(same);
  if (rule.how === 'not') return !list.some(same);
  const [a, b] = [Number(list[0]), Number(rule.value)];
  const comparable = list.length > 0 && !Number.isNaN(a) && !Number.isNaN(b);
  if (rule.how === 'more') return comparable ? a > b : list.length > 0 && list[0] > String(rule.value);
  if (rule.how === 'less') return comparable ? a < b : list.length > 0 && list[0] < String(rule.value);
  return false;
}
/** The questions that are shown with these answers; what is hidden cannot decide about others. */
export function shown(form, answers) {
  const now = {};
  const out = [];
  for (const q of form.items) {
    const rules = q.show ? q.show.rules : [];
    const yes = !rules.length || (q.show.how === 'any' ? rules.some((r) => holds(r, now)) : rules.every((r) => holds(r, now)));
    if (!yes) continue;
    out.push(q);
    if (answers[q.id] !== undefined) now[q.id] = answers[q.id];
  }
  return out;
}
/** What is wrong with an answer: the word's name and the number that goes into it, or null. */
export function wrong(q, v) {
  const list = listOf(v);
  const none = !filled(v);
  if (q.kind === 'note' || q.kind === 'page' || q.kind === 'hidden') return null;
  if (none) return q.required ? ['needed'] : null;
  if (q.required && q.kind === 'grid' && q.rows.some((r) => !listOf(v[r.id]).length)) return ['needed'];
  const [min, max] = [q.min, q.max];
  if (q.kind === 'number') {
    const n = Number(v);
    if (Number.isNaN(n)) return ['number'];
    if (min !== '' && n < Number(min)) return ['least', min];
    if (max !== '' && n > Number(max)) return ['most', max];
  }
  if ((q.kind === 'date' || q.kind === 'time') && min !== '' && v < min) return ['least', min];
  if ((q.kind === 'date' || q.kind === 'time') && max !== '' && v > max) return ['most', max];
  if (q.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return ['email'];
  if (q.kind === 'phone' && !(/^[+\d][\d\s()/.-]*$/.test(v) && v.replace(/\D/g, '').length >= 7)) return ['phone'];
  if (q.kind === 'many' && min !== '' && list.length < Number(min)) return ['leastChoices', min];
  if (q.kind === 'many' && max !== '' && list.length > Number(max)) return ['mostChoices', max];
  if ((q.kind === 'text' || q.kind === 'long') && max !== '' && String(v).length > Number(max)) return ['long', max];
  return null;
}
/** Points of a quiz: got, and possible. */
export function score(form, answers) {
  let got = 0;
  let of = 0;
  const each = {};
  for (const q of shown(form, answers)) {
    if (!q.right.length || !q.points) continue;
    of += q.points;
    const list = listOf(answers[q.id]).map((x) => String(x).trim().toLowerCase());
    const right = q.right.map((x) => String(x).trim().toLowerCase());
    // Choices have to agree as a whole; of written answers one is enough.
    const ok = q.kind === 'many' ? list.length === right.length && right.every((r) => list.includes(r)) : list.length > 0 && right.includes(list[0]);
    each[q.id] = ok;
    if (ok) got += q.points;
  }
  return { got, of, each };
}

export const STYLE = `
:host, .fm { --c: #17694a; --on: #fff; --paper: #f5f6f3; --card: #fff; --ink: #17201b; --soft: #59655e; --line: #c7cfc9; --bad: #b3261e; --tint: color-mix(in srgb, var(--c) 12%, var(--card)); display: block; color: var(--ink); background: var(--paper); font: 17px/1.5 var(--face, system-ui, "Noto Sans", sans-serif); }
.fm.is-dark { --paper: #121614; --card: #1b211e; --ink: #edf2ee; --soft: #a4b0a9; --line: #3a4540; --bad: #ff8f86; --tint: color-mix(in srgb, var(--c) 26%, var(--card)); }
.fm.is-serif { --face: Georgia, "Noto Serif", serif; }
.fm.is-large { font-size: 21px; }
.fm * { box-sizing: border-box; }
.fm { min-height: 100%; }
.fm-in { max-width: 680px; margin: 0 auto; padding: 24px 20px 60px; }
.fm-banner { display: block; width: 100%; max-height: 240px; object-fit: cover; }
.fm-logo { display: block; max-width: 180px; max-height: 80px; margin: 0 0 18px; }
.fm h1 { margin: 0 0 8px; font-size: 1.75em; line-height: 1.2; text-wrap: balance; }
.fm-intro { margin: 0 0 24px; color: var(--soft); white-space: pre-line; }
.fm-top { display: flex; justify-content: flex-end; margin: 0 0 12px; }
.fm-top label { display: flex; gap: 8px; align-items: center; color: var(--soft); font-size: .85em; }
.fm-bar { height: 5px; margin: 0 0 6px; border-radius: 3px; background: var(--line); overflow: hidden; }
.fm-bar span { display: block; height: 100%; background: var(--c); }
.fm-step { margin: 0 0 20px; color: var(--soft); font-size: .82em; }
.fm-q { margin: 0 0 18px; padding: 18px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); }
.fm-q > legend { float: left; width: 100%; padding: 0; }
.fm-q > legend + * { clear: both; }
.fm-q.is-note { border: 0; background: none; padding: 4px 0; }
.fm-title { display: block; margin: 0 0 4px; font-size: 1.1em; font-weight: 600; line-height: 1.35; }
.fm-star { color: var(--bad); }
.fm-help { margin: 0 0 12px; color: var(--soft); font-size: .92em; white-space: pre-line; }
.fm-picture { display: block; max-width: 100%; margin: 0 0 12px; border-radius: 6px; }
.fm-gap { height: 8px; clear: both; }
.fm input:not([type=radio]):not([type=checkbox]):not([type=file]), .fm textarea, .fm select { width: 100%; padding: 11px 12px; border: 1.5px solid var(--line); border-radius: 7px; background: var(--card); color: inherit; font: inherit; }
.fm textarea { min-height: 6em; resize: vertical; }
.fm :focus-visible { outline: 3px solid var(--c); outline-offset: 2px; }
.fm-unit { display: flex; align-items: center; gap: 10px; }
.fm-unit input { max-width: 12em; }
.fm-pick { display: flex; gap: 12px; align-items: center; margin: 0 0 8px; padding: 11px 14px; border: 1.5px solid var(--line); border-radius: 7px; cursor: pointer; }
.fm-pick:has(:checked) { border-color: var(--c); background: var(--tint); }
.fm-pick input { flex: none; width: 1.25em; height: 1.25em; margin: 0; accent-color: var(--c); }
.fm-pick input[type=text] { width: auto; height: auto; flex: 1; padding: 6px 9px !important; }
.fm-two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.fm-two .fm-pick { justify-content: center; margin: 0; font-weight: 600; }
.fm-row { display: flex; gap: 6px; flex-wrap: wrap; }
.fm-row label { position: relative; flex: 1 1 2.6em; min-width: 2.6em; }
.fm-row input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
.fm-row span { display: grid; min-height: 2.8em; place-items: center; border: 1.5px solid var(--line); border-radius: 7px; font-variant-numeric: tabular-nums; }
.fm-row :checked + span { border-color: var(--c); background: var(--c); color: var(--on); font-weight: 700; }
.fm-row :focus-visible + span { outline: 3px solid var(--c); outline-offset: 2px; }
.fm-ends { display: flex; justify-content: space-between; gap: 20px; margin: 6px 0 0; color: var(--soft); font-size: .85em; }
.fm-rate { display: flex; gap: 8px; }
.fm-rate label { position: relative; }
.fm-rate input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; }
.fm-rate svg { display: block; width: 3em; height: 3em; fill: none; stroke: var(--soft); stroke-width: 1.6; }
.fm-rate .is-on svg { stroke: var(--c); fill: var(--c); }
.fm-rate.is-face .is-on svg { fill: var(--tint); stroke-width: 2.2; }
.fm-rate input:focus-visible + svg { outline: 3px solid var(--c); outline-offset: 2px; border-radius: 6px; }
.fm-grid { overflow-x: auto; }
.fm-grid table { width: 100%; border-collapse: collapse; font-size: .92em; }
.fm-grid th { padding: 6px 8px; font-weight: 500; color: var(--soft); text-align: center; }
.fm-grid tbody th { text-align: left; color: var(--ink); }
.fm-grid td { text-align: center; }
.fm-grid tbody tr { border-top: 1px solid var(--line); }
.fm-grid label { display: grid; min-height: 2.8em; place-items: center; cursor: pointer; }
.fm-grid input { width: 1.3em; height: 1.3em; accent-color: var(--c); }
.fm-order { margin: 0; padding: 0; list-style: none; counter-reset: o; }
.fm-order li { display: flex; gap: 8px; align-items: center; margin: 0 0 6px; padding: 6px 6px 6px 14px; border: 1.5px solid var(--line); border-radius: 7px; counter-increment: o; }
.fm-order li::before { content: counter(o); min-width: 1.4em; color: var(--soft); font-weight: 700; }
.fm-order li span { flex: 1; }
.fm button { min-height: 2.6em; padding: 8px 18px; border: 1.5px solid var(--line); border-radius: 7px; background: var(--card); color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
.fm-order button { min-height: 2.2em; padding: 2px 11px; }
.fm button.is-main { border-color: var(--c); background: var(--c); color: var(--on); }
.fm button:disabled { opacity: .45; cursor: default; }
.fm-sign { display: block; width: 100%; height: 170px; border: 1.5px dashed var(--line); border-radius: 7px; background: #fff; touch-action: none; cursor: crosshair; }
.fm-go { display: flex; gap: 12px; margin: 26px 0 0; }
.fm-go .is-main { flex: 1; }
.fm-error { margin: 10px 0 0; color: var(--bad); font-weight: 600; }
.fm-end { padding: 40px 0; text-align: center; }
.fm-end p { white-space: pre-line; }
.fm-score { font-size: 1.6em; font-weight: 700; }
.fm-verdicts { margin: 24px 0; padding: 0; list-style: none; text-align: left; }
.fm-verdicts li { margin: 0 0 10px; padding: 12px 14px; border: 1px solid var(--line); border-left: 6px solid var(--bad); border-radius: 7px; background: var(--card); }
.fm-verdicts .is-right { border-left-color: #1f8a4c; }
.fm-verdicts strong { display: block; }
.fm-only { margin: 0 0 10px; color: var(--soft); font-size: .82em; font-style: italic; }
.fm-break { display: flex; gap: 12px; align-items: center; margin: 26px 0 18px; font-size: 1.1em; font-weight: 600; }
.fm-break::before, .fm-break::after { flex: 1; border-top: 2px dashed var(--line); content: ""; }
.fm-q.is-chosen, .fm-break.is-chosen { outline: 3px solid var(--c); outline-offset: 2px; }
.fm-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 520px) { .fm-rate svg { width: 2.5em; height: 2.5em; } .fm-in { padding: 18px 14px 50px; } }
`;

const FACES = [
  '<circle cx="12" cy="12" r="9"/><path d="M8.5 9.5h.01M15.5 9.5h.01M8 16.5c1-2 2.4-3 4-3s3 1 4 3" stroke-linecap="round"/>',
  '<circle cx="12" cy="12" r="9"/><path d="M8.5 9.5h.01M15.5 9.5h.01M8.5 16c1-1 2.2-1.5 3.5-1.5S14.5 15 15.5 16" stroke-linecap="round"/>',
  '<circle cx="12" cy="12" r="9"/><path d="M8.5 9.5h.01M15.5 9.5h.01M8.5 15h7" stroke-linecap="round"/>',
  '<circle cx="12" cy="12" r="9"/><path d="M8.5 9.5h.01M15.5 9.5h.01M8.5 14c1 1.3 2.2 2 3.5 2s2.5-.7 3.5-2" stroke-linecap="round"/>',
  '<circle cx="12" cy="12" r="9"/><path d="M8.5 9.5h.01M15.5 9.5h.01M7.5 13.5h9c-.6 2.4-2.3 4-4.5 4s-3.9-1.6-4.5-4z" stroke-linecap="round" stroke-linejoin="round"/>',
];
const ICONS = {
  star: '<path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.9l-5.4 3 1.1-6.1L3.2 9.6l6.1-.8z" stroke-linejoin="round"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z" stroke-linejoin="round"/>',
};

/**
 * Puts a form into an element.  `options.send(answers, files, more)` is given what was answered and
 * resolves when it has arrived.  Gives back a way to stop and to look at it.
 */
export function startForm(root, first, options) {
  let form = first;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const o = options || {};
  let lang = o.language && form.languages.includes(o.language) ? o.language : form.languages[0];
  let answers = {};
  let files = {};
  let orders = {};
  let page = 0;
  let begun = Date.now();
  let ended = null;
  let idle = 0;
  let stopped = false;
  const wide = o.wide;

  const word = (key, n, of) => {
    const own = WORDS[lang]?.[key] || WORDS.en[key];
    return own.replace('{n}', n).replace('{of}', of).replace('{why}', n).replace('{a}', n);
  };
  const say = (key, text) => (lang !== form.languages[0] && form.tr[lang]?.[key]) || text;
  const el = (tag, set, ...inside) => {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(set || {})) {
      if (v === false || v === undefined || v === null) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'html') e.innerHTML = v;
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    }
    for (const c of inside.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
    return e;
  };
  const params = o.params || {};
  for (const q of form.items) if (q.kind === 'hidden') answers[q.id] = params[q.name || q.title] || q.min || '';
  if (o.start) answers = { ...answers, ...o.start };

  /** Pages of questions, as far as they are shown now. */
  const pages = () => {
    if (o.edit) return [form.items];
    const list = shown(form, answers).filter((q) => q.kind !== 'hidden');
    if (form.single) return list.filter((q) => q.kind !== 'page').map((q) => [q]);
    const out = [[]];
    for (const q of list) {
      if (q.kind === 'page') out.push([q]);
      else out[out.length - 1].push(q);
    }
    return out.filter((p) => p.some((q) => q.kind !== 'page'));
  };
  const shuffled = (q) => {
    if (!q.shuffle) return q.choices;
    if (!orders[q.id]) {
      const list = [...q.choices];
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      orders[q.id] = list;
    }
    return orders[q.id];
  };

  const draft = o.draft && !form.kiosk ? `benchtop-form-${form.id}` : '';
  const keep = () => {
    if (!draft) return;
    try {
      win.localStorage.setItem(draft, JSON.stringify({ answers, page, lang }));
    } catch (_) {
      /* Private windows keep nothing. */
    }
  };
  if (draft) {
    try {
      const was = JSON.parse(win.localStorage.getItem(draft) || 'null');
      if (was) {
        answers = { ...answers, ...was.answers };
        page = was.page || 0;
        if (form.languages.includes(was.lang)) lang = was.lang;
      }
    } catch (_) {
      /* Nothing was kept. */
    }
  }

  /** An answer has changed: what depends on it is drawn anew, and what one is writing in stays. */
  const set = (q, v, redraw) => {
    const before = shown(form, answers)
      .map((x) => x.id)
      .join();
    if (filled(v) || v === 0) answers[q.id] = v;
    else delete answers[q.id];
    keep();
    if (o.onChange) o.onChange(answers);
    const after = shown(form, answers)
      .map((x) => x.id)
      .join();
    if (redraw || before !== after) draw(q.id);
  };

  const field = (q) => {
    const id = `f-${q.id}`;
    const v = answers[q.id];
    const type = { text: 'text', number: 'text', email: 'email', phone: 'tel', date: 'date', time: 'time' }[q.kind];
    const about = `${id}-help ${id}-error`;
    if (type)
      return el(
        'div',
        { class: 'fm-unit' },
        el('input', {
          id,
          type,
          inputmode: q.kind === 'number' ? 'decimal' : null,
          value: v === undefined ? '' : v,
          min: q.kind === 'date' || q.kind === 'time' ? q.min : null,
          max: q.kind === 'date' || q.kind === 'time' ? q.max : null,
          maxlength: q.kind === 'text' && q.max ? q.max : null,
          autocomplete: { email: 'email', phone: 'tel' }[q.kind] || 'off',
          'aria-describedby': about,
          'aria-labelledby': `${id}-title`,
          oninput: (e) => set(q, q.kind === 'number' ? e.target.value.trim().replace(',', '.') : e.target.value),
        }),
        q.unit ? el('span', {}, say(`${q.id}.unit`, q.unit)) : null,
      );
    if (q.kind === 'long') {
      const t = el('textarea', { id, maxlength: q.max || null, 'aria-describedby': about, 'aria-labelledby': `${id}-title`, oninput: (e) => set(q, e.target.value) });
      t.value = v || '';
      return t;
    }
    if (q.kind === 'agree')
      return el(
        'label',
        { class: 'fm-pick' },
        el('input', { type: 'checkbox', checked: v === 'yes', 'aria-describedby': about, onchange: (e) => set(q, e.target.checked ? 'yes' : undefined) }),
        el('span', {}, say(`${q.id}.title`, q.title), q.required ? el('span', { class: 'fm-star', 'aria-hidden': 'true' }, ' *') : null),
      );
    if (q.kind === 'yesno')
      return el(
        'div',
        { class: 'fm-two' },
        ['yes', 'no'].map((x) => el('label', { class: 'fm-pick' }, el('input', { type: 'radio', name: id, value: x, checked: v === x, onchange: () => set(q, x) }), el('span', {}, word(x)))),
      );
    if (q.kind === 'one' && q.list)
      return el(
        'select',
        { id, 'aria-labelledby': `${id}-title`, onchange: (e) => set(q, e.target.value) },
        el('option', { value: '' }, word('choose')),
        shuffled(q).map((c) => el('option', { value: c.id, selected: v === c.id }, say(`${q.id}.c.${c.id}`, c.text))),
      );
    if (q.kind === 'one' || q.kind === 'many') {
      const many = q.kind === 'many';
      const list = listOf(v);
      const own = list.find((x) => String(x).startsWith('other:'));
      const others = (x) => (many ? [...list.filter((y) => !String(y).startsWith('other:') && y !== x)] : []);
      const box = el(
        'div',
        {},
        shuffled(q).map((c) =>
          el(
            'label',
            { class: 'fm-pick' },
            el('input', {
              type: many ? 'checkbox' : 'radio',
              name: id,
              checked: list.includes(c.id),
              onchange: (e) => {
                if (!many) set(q, c.id, own !== undefined);
                else {
                  const now = listOf(answers[q.id]).filter((y) => y !== c.id);
                  set(q, e.target.checked ? [...now, c.id] : now);
                }
              },
            }),
            el('span', {}, say(`${q.id}.c.${c.id}`, c.text)),
          ),
        ),
      );
      if (q.other) {
        const text = el('input', {
          type: 'text',
          value: own ? own.slice(6) : '',
          'aria-label': word('other'),
          oninput: (e) => {
            tick.checked = true;
            const now = `other:${e.target.value}`;
            set(q, many ? [...listOf(answers[q.id]).filter((y) => !String(y).startsWith('other:')), now] : now);
          },
        });
        const tick = el('input', {
          type: many ? 'checkbox' : 'radio',
          name: id,
          checked: own !== undefined,
          'aria-label': word('other'),
          onchange: (e) => {
            const now = `other:${text.value}`;
            set(q, e.target.checked ? (many ? [...others(), now] : now) : others());
            if (e.target.checked) text.focus();
          },
        });
        box.append(el('div', { class: 'fm-pick' }, tick, el('span', {}, word('other')), text));
      }
      return box;
    }
    if (q.kind === 'stars') {
      const now = Number(v) || 0;
      const box = el('div', { class: `fm-rate${q.icon === 'face' ? ' is-face' : ''}` });
      for (let n = 1; n <= 5; n++) {
        const on = q.icon === 'face' ? now === n : now >= n;
        box.append(
          el(
            'label',
            { class: on ? 'is-on' : '' },
            el('input', { type: 'radio', name: id, checked: now === n, 'aria-label': `${n} / 5`, onchange: () => set(q, String(n), true) }),
            el('svg', { class: 'x' }),
          ),
        );
        const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        svg.innerHTML = q.icon === 'face' ? FACES[n - 1] : ICONS[q.icon] || ICONS.star;
        box.lastChild.replaceChild(svg, box.lastChild.lastChild);
      }
      return box;
    }
    if (q.kind === 'scale') {
      const [a, b] = [Number(q.min || 0), Number(q.max || 10)];
      const row = el('div', { class: 'fm-row' });
      for (let n = a; n <= b; n++)
        row.append(el('label', {}, el('input', { type: 'radio', name: id, checked: String(v) === String(n), 'aria-label': String(n), onchange: () => set(q, String(n)) }), el('span', {}, String(n))));
      return el('div', {}, row, q.low || q.high ? el('div', { class: 'fm-ends' }, el('span', {}, say(`${q.id}.low`, q.low)), el('span', {}, say(`${q.id}.high`, q.high))) : null);
    }
    if (q.kind === 'grid') {
      const now = v || {};
      return el(
        'div',
        { class: 'fm-grid' },
        el(
          'table',
          {},
          el(
            'thead',
            {},
            el(
              'tr',
              {},
              el('td', {}),
              q.choices.map((c) => el('th', { scope: 'col' }, say(`${q.id}.c.${c.id}`, c.text))),
            ),
          ),
          el(
            'tbody',
            {},
            q.rows.map((r) =>
              el(
                'tr',
                {},
                el('th', { scope: 'row' }, say(`${q.id}.r.${r.id}`, r.text)),
                q.choices.map((c) =>
                  el(
                    'td',
                    {},
                    el(
                      'label',
                      {},
                      el('input', {
                        type: q.several ? 'checkbox' : 'radio',
                        name: `${id}-${r.id}`,
                        checked: listOf(now[r.id]).includes(c.id),
                        'aria-label': `${say(`${q.id}.r.${r.id}`, r.text)}: ${say(`${q.id}.c.${c.id}`, c.text)}`,
                        onchange: (e) => {
                          const was = answers[q.id] || {};
                          const list = q.several ? listOf(was[r.id]).filter((x) => x !== c.id) : [];
                          set(q, { ...was, [r.id]: q.several ? (e.target.checked ? [...list, c.id] : list) : c.id });
                        },
                      }),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    }
    if (q.kind === 'order') {
      const now = listOf(v).length ? v : shuffled(q).map((c) => c.id);
      const move = (i, by) => {
        const list = [...now];
        [list[i], list[i + by]] = [list[i + by], list[i]];
        set(q, list, true);
      };
      return el(
        'ol',
        { class: 'fm-order' },
        now.map((c, i) => {
          const text = say(`${q.id}.c.${c}`, (q.choices.find((x) => x.id === c) || { text: '' }).text);
          return el(
            'li',
            {},
            el('span', {}, text),
            el('button', { type: 'button', disabled: i === 0, 'aria-label': `${text}: ${word('up')}`, onclick: () => move(i, -1) }, '↑'),
            el('button', { type: 'button', disabled: i === now.length - 1, 'aria-label': `${text}: ${word('down')}`, onclick: () => move(i, 1) }, '↓'),
          );
        }),
      );
    }
    if (q.kind === 'file') {
      const most = Number(q.max) || 10;
      const name = el('p', { class: 'fm-help' }, files[q.id] ? files[q.id].name : '');
      return el(
        'div',
        {},
        el('input', {
          id,
          type: 'file',
          accept: q.unit || 'image/*',
          'aria-labelledby': `${id}-title`,
          onchange: (e) => {
            const f = e.target.files[0];
            if (!f) return;
            if (f.size > most * 1048576) {
              fail(q, word('big', most));
              e.target.value = '';
              return;
            }
            const r = new win.FileReader();
            r.onload = () => {
              files[q.id] = { field: q.id, name: f.name, type: f.type, data: r.result };
              name.textContent = f.name;
              set(q, f.name);
            };
            r.readAsDataURL(f);
          },
        }),
        name,
      );
    }
    if (q.kind === 'sign') {
      const c = el('canvas', { class: 'fm-sign', width: 900, height: 255, role: 'img', 'aria-label': word('sign') });
      const g = c.getContext('2d');
      if (files[q.id]) {
        const was = new win.Image();
        was.onload = () => g.drawImage(was, 0, 0);
        was.src = files[q.id].data;
      }
      let last = null;
      const at = (e) => {
        const r = c.getBoundingClientRect();
        return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height];
      };
      c.addEventListener('pointerdown', (e) => {
        c.setPointerCapture(e.pointerId);
        last = at(e);
      });
      c.addEventListener('pointermove', (e) => {
        if (!last) return;
        const now = at(e);
        g.lineWidth = 5;
        g.lineCap = 'round';
        g.strokeStyle = '#10151a';
        g.beginPath();
        g.moveTo(last[0], last[1]);
        g.lineTo(now[0], now[1]);
        g.stroke();
        last = now;
      });
      const up = () => {
        if (!last) return;
        last = null;
        files[q.id] = { field: q.id, name: 'signature.png', type: 'image/png', data: c.toDataURL('image/png') };
        set(q, 'signature.png');
      };
      c.addEventListener('pointerup', up);
      c.addEventListener('pointercancel', up);
      return el(
        'div',
        {},
        c,
        el(
          'button',
          {
            type: 'button',
            onclick: () => {
              g.clearRect(0, 0, c.width, c.height);
              delete files[q.id];
              set(q, undefined);
            },
          },
          word('clear'),
        ),
      );
    }
    return null;
  };

  const fail = (q, text) => {
    const e = inside.querySelector(`#f-${q.id}-error`);
    if (e) e.textContent = text;
  };
  const question = (q) => {
    const id = `f-${q.id}`;
    if (q.kind === 'hidden' || q.kind === 'page')
      return el(
        'div',
        { class: q.kind === 'page' ? 'fm-break' : 'fm-q is-note', 'data-q': q.id },
        q.kind === 'page' ? say(`${q.id}.title`, q.title) : `${q.name || q.title || '?'} =`,
        q.kind === 'page' && q.help ? el('p', { class: 'fm-help' }, say(`${q.id}.help`, q.help)) : null,
      );
    const title = q.kind === 'agree' ? null : say(`${q.id}.title`, q.title);
    const help = say(`${q.id}.help`, q.help);
    const group = ['one', 'many', 'yesno', 'stars', 'scale', 'grid', 'order', 'agree'].includes(q.kind) && !(q.kind === 'one' && q.list);
    const head = title
      ? el(group ? 'legend' : 'div', {}, el('span', { class: 'fm-title', id: `${id}-title` }, title, q.required ? el('span', { class: 'fm-star', 'aria-hidden': 'true' }, ' *') : null))
      : null;
    const box = el(
      group ? 'fieldset' : 'div',
      { class: `fm-q${q.kind === 'note' ? ' is-note' : ''}`, 'data-q': q.id, 'aria-describedby': group ? `${id}-help ${id}-error` : null },
      head,
      group ? el('div', { class: 'fm-gap' }) : null,
      o.edit?.(q) ? el('p', { class: 'fm-only' }, o.edit(q)) : null,
      q.picture ? el('img', { class: 'fm-picture', src: q.picture, alt: say(`${q.id}.alt`, q.alt) }) : null,
      el('p', { class: help ? 'fm-help' : 'fm-hidden', id: `${id}-help` }, help),
      field(q),
      q.kind === 'note' ? null : el('p', { class: 'fm-error', id: `${id}-error`, role: 'alert' }),
    );
    return box;
  };

  const inside = el('div');
  const dress = (on) => {
    inside.className = `fm${form.look.dark ? ' is-dark' : ''}${form.look.serif ? ' is-serif' : ''}${form.look.large ? ' is-large' : ''}`;
    inside.style.setProperty('--c', form.look.colour);
    inside.style.setProperty('--on', on || '#fff');
  };
  dress(o.on);
  if (wide) inside.style.minHeight = '100vh';
  root.append(inside);

  const send = async (button) => {
    button.disabled = true;
    const was = button.textContent;
    button.textContent = word('sending');
    const all = shown(form, answers);
    const data = {};
    for (const q of all) if (answers[q.id] !== undefined) data[q.id] = q.kind === 'order' ? listOf(answers[q.id]) : answers[q.id];
    for (const q of all) if (q.kind === 'order' && data[q.id] === undefined) data[q.id] = shuffled(q).map((c) => c.id);
    const own = Object.entries(files)
      .filter(([k]) => data[k] !== undefined)
      .map(([, f]) => f);
    const more = { lang, seconds: Math.round((Date.now() - begun) / 1000) };
    if (form.quiz) {
      const s = score(form, answers);
      more.score = s.got;
      more.of = s.of;
    }
    try {
      const said = o.send ? await o.send(data, own, more) : null;
      ended = { note: said?.kept ? word('kept') : '' };
      if (draft)
        try {
          win.localStorage.removeItem(draft);
        } catch (_) {
          /* Nothing was kept. */
        }
      draw();
    } catch (e) {
      button.disabled = false;
      button.textContent = was;
      const line = inside.querySelector('.fm-failed');
      if (line) line.textContent = word('failed', `${e?.message || e}`);
    }
  };
  const restart = () => {
    answers = {};
    files = {};
    orders = {};
    page = 0;
    ended = null;
    begun = Date.now();
    for (const q of form.items) if (q.kind === 'hidden') answers[q.id] = params[q.name || q.title] || q.min || '';
    if (form.kiosk) lang = form.languages[0];
    draw();
    if (win.scrollTo && wide) win.scrollTo(0, 0);
  };
  const names = (q, ids) => ids.map((x) => (x === 'yes' || x === 'no' ? word(x) : say(`${q.id}.c.${x}`, (q.choices.find((c) => c.id === x) || { text: x }).text))).join(', ');

  /** Draws the page anew; `at` names the question one was in. */
  function draw(at) {
    if (stopped) return;
    const active = at && root.getRootNode().activeElement;
    const place = active && inside.contains(active) ? { q: at, name: active.getAttribute('aria-label') || active.value, type: active.type, from: active.selectionStart } : null;
    drawAll(place);
    if (o.onDraw) o.onDraw(inside);
  }
  function drawAll(place) {
    inside.replaceChildren();
    inside.lang = lang;
    inside.dir = lang === 'ur' ? 'rtl' : 'ltr';
    if (form.look.banner) inside.append(el('img', { class: 'fm-banner', src: form.look.banner, alt: '' }));
    const main = el(wide ? 'main' : 'div', { class: 'fm-in' });
    inside.append(main);
    const list = pages();
    page = Math.max(0, Math.min(page, list.length - 1));
    if (form.languages.length > 1 && !ended)
      main.append(
        el(
          'div',
          { class: 'fm-top' },
          el(
            'label',
            {},
            word('language'),
            el(
              'select',
              {
                onchange: (e) => {
                  lang = e.target.value;
                  keep();
                  draw();
                },
              },
              form.languages.map((l) => el('option', { value: l, selected: l === lang, lang: l }, LANGUAGE_NAMES[l] || l)),
            ),
          ),
        ),
      );
    if (form.look.logo && (page === 0 || ended)) main.append(el('img', { class: 'fm-logo', src: form.look.logo, alt: '' }));
    if (ended) {
      const end = el('div', { class: 'fm-end' }, el('h1', { tabindex: '-1' }, say('thanks', form.thanks)));
      if (ended.note) end.append(el('p', { class: 'fm-help' }, ended.note));
      if (form.quiz) {
        const s = score(form, answers);
        if (s.of) end.append(el('p', { class: 'fm-score' }, word('score', s.got, s.of)));
        if (form.reveal)
          end.append(
            el(
              'ul',
              { class: 'fm-verdicts' },
              shown(form, answers)
                .filter((q) => s.each[q.id] !== undefined)
                .map((q) =>
                  el(
                    'li',
                    { class: s.each[q.id] ? 'is-right' : '' },
                    el('strong', {}, say(`${q.id}.title`, q.title)),
                    s.each[q.id] ? word('right') : `${word('wrong')}. ${word('answer', names(q, q.right))}`,
                  ),
                ),
            ),
          );
      }
      if (form.kiosk || o.again) end.append(el('button', { type: 'button', class: 'is-main', onclick: restart }, word('again')));
      if (form.kiosk) {
        const line = el('p', { class: 'fm-help' });
        end.append(line);
        let left = Math.max(5, Math.min(form.kiosk, 60));
        const tick = () => {
          if (stopped || !ended || !line.isConnected) return;
          if (left <= 0) {
            restart();
            return;
          }
          line.textContent = word('anew', left);
          left--;
          win.setTimeout(tick, 1000);
        };
        tick();
      }
      main.append(end);
      if (wide) end.querySelector('h1').focus();
      return;
    }
    if (page === 0) {
      main.append(el('h1', {}, say('title', form.title)));
      if (form.intro) main.append(el('p', { class: 'fm-intro' }, say('intro', form.intro)));
    }
    if (list.length > 1) {
      const bar = el(
        'div',
        { class: 'fm-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(list.length), 'aria-valuenow': String(page + 1), 'aria-label': word('step', page + 1, list.length) },
        el('span'),
      );
      bar.firstChild.style.width = `${((page + 1) / list.length) * 100}%`;
      main.append(bar, el('p', { class: 'fm-step' }, word('step', page + 1, list.length)));
    }
    const now = list[page] || [];
    const box = el('form', {
      novalidate: true,
      onsubmit: (e) => {
        e.preventDefault();
        let first = null;
        for (const q of list[page] || []) {
          const w = wrong(q, answers[q.id]);
          fail(q, w ? word(w[0], w[1]) : '');
          if (w && !first) first = q;
        }
        if (first) {
          const f = inside.querySelector(`[data-q="${first.id}"]`);
          if (f) {
            const target = f.querySelector('input, textarea, select, button');
            if (target) target.focus();
            f.scrollIntoView({ block: 'center' });
          }
          return;
        }
        if (page < list.length - 1) {
          page++;
          keep();
          draw();
          const head = inside.querySelector('.fm-in');
          if (head) head.scrollIntoView({ block: 'start' });
          const next = inside.querySelector('.fm-q input, .fm-q textarea, .fm-q select');
          if (next && form.single) next.focus({ preventScroll: true });
        } else send(go);
      },
    });
    for (const q of now) {
      if (q.kind === 'page' && !o.edit) {
        if (q.title) box.append(el('h2', { class: 'fm-title' }, say(`${q.id}.title`, q.title)));
        if (q.help) box.append(el('p', { class: 'fm-help' }, say(`${q.id}.help`, q.help)));
      } else box.append(question(q));
    }
    const go = el('button', { type: 'submit', class: 'is-main' }, word(page < list.length - 1 ? 'next' : 'send'));
    box.append(
      el(
        'div',
        { class: 'fm-go' },
        page > 0
          ? el(
              'button',
              {
                type: 'button',
                onclick: () => {
                  page--;
                  draw();
                },
              },
              word('back'),
            )
          : null,
        go,
      ),
      el('p', { class: 'fm-error fm-failed', role: 'alert' }),
    );
    main.append(box);
    if (place) {
      const all = [...inside.querySelectorAll(`[data-q="${place.q}"] input, [data-q="${place.q}"] textarea, [data-q="${place.q}"] select, [data-q="${place.q}"] button`)];
      const same = all.find((x) => x.type === place.type && (x.getAttribute('aria-label') || x.value) === place.name && !x.disabled) || all.find((x) => x.checked) || all.find((x) => !x.disabled);
      if (same) {
        same.focus({ preventScroll: true });
        if (place.from !== null && place.from !== undefined && same.setSelectionRange && /text|tel|email/.test(same.type))
          try {
            same.setSelectionRange(place.from, place.from);
          } catch (_) {
            /* Some kinds of field have no caret. */
          }
      }
    }
  }
  // A tablet in a gallery goes back to the beginning when somebody walks away.
  const alive = () => {
    if (!form.kiosk || stopped) return;
    win.clearTimeout(idle);
    idle = win.setTimeout(
      () => {
        if (!ended && (page > 0 || Object.keys(answers).length)) restart();
      },
      Math.max(30, form.kiosk * 3) * 1000,
    );
  };
  for (const e of ['pointerdown', 'keydown']) inside.addEventListener(e, alive);
  draw();
  return {
    stop() {
      stopped = true;
      win.clearTimeout(idle);
      inside.remove();
    },
    restart,
    /** The form has been changed in the studio: what was answered stays. */
    update(next, on) {
      form = next;
      orders = {};
      if (!form.languages.includes(lang)) lang = form.languages[0];
      dress(on);
      draw();
    },
    get answers() {
      return answers;
    },
    language(l) {
      lang = l;
      draw();
    },
    to(q) {
      const i = pages().findIndex((p) => p.some((x) => x.id === q));
      if (i >= 0) {
        page = i;
        draw();
      }
      const e = inside.querySelector(`[data-q="${q}"]`);
      if (e) e.scrollIntoView({ block: 'nearest' });
      return !!e;
    },
  };
}

/** The page on the server, or a file of its own: sends answers, or keeps them until they can be sent. */
export function standalone(form, how) {
  const key = `benchtop-answers-${form.id}`;
  const read = () => {
    try {
      return JSON.parse(localStorage.getItem(key) || '[]');
    } catch (_) {
      return [];
    }
  };
  const write = (list) => localStorage.setItem(key, JSON.stringify(list));
  const params = Object.fromEntries(new URLSearchParams(location.search));
  const code = params.code || '';
  const post = async (entry) => {
    const r = await fetch('send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: entry.token, code, data: entry.data, files: entry.files }) });
    if (!r.ok) {
      const e = new Error((await r.text()).slice(0, 200));
      e.refused = true;
      throw e;
    }
  };
  const flush = async () => {
    for (const entry of read()) {
      try {
        await post(entry);
        write(read().filter((x) => x.token !== entry.token));
      } catch (_) {
        return;
      }
    }
  };
  const root = document.getElementById('form');
  if (location.hash === '#answers' && !how.server) {
    // Whoever looks after the tablet collects the answers here.
    const list = read();
    root.className = 'fm';
    root.innerHTML =
      '<div class="fm-in"><h1></h1><p class="fm-intro"></p><div class="fm-go"><button class="is-main" type="button">Save the answers</button><button type="button">Delete them from this device</button></div></div>';
    root.querySelector('h1').textContent = form.title;
    root.querySelector('p').textContent = `${list.length} answers are on this device. Save them, and open the file in Benchtop's Form & Survey Studio.`;
    const [save, gone] = root.querySelectorAll('button');
    save.onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify({ benchtop: 'answers', form: form.id, title: form.title, answers: list })], { type: 'application/json' }));
      a.download = `${form.slug || 'answers'}-answers.json`;
      a.click();
    };
    gone.onclick = () => {
      if (gone.textContent !== 'Really delete?') {
        gone.textContent = 'Really delete?';
        return;
      }
      write([]);
      location.reload();
    };
    return;
  }
  startForm(root, form, {
    wide: true,
    params,
    draft: true,
    on: how.on,
    send: async (data, files, more) => {
      const entry = { token: Date.now().toString(36) + Math.random().toString(36).slice(2, 12), at: Date.now(), data: { ...data, _: more }, files };
      if (!how.server) {
        write([...read(), entry]);
        return null;
      }
      try {
        await post(entry);
      } catch (e) {
        if (e.refused) throw e;
        // No connection: it is kept, and sent when there is one.
        write([...read(), entry]);
        return { kept: true };
      }
      return null;
    },
  });
  if (how.server) {
    flush();
    setInterval(flush, 30000);
    addEventListener('online', flush);
  }
}
