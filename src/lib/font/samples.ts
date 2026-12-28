/** Texts to look at letters in. */
export interface Sample {
  readonly id: string;
  readonly name: string;
  readonly text: string;
}
/** For spacing and distances: every letter between two others that are known. */
export const SPACING: readonly Sample[] = [
  { id: 'words', name: 'Words', text: 'nonnoon hamburgefonts HAMBURGEFONTS' },
  { id: 'capitals', name: 'Capitals between H and O', text: 'HAHBHCHDHEHFHGH OAOBOCODOEOFOGO' },
  { id: 'pairs', name: 'Pairs that need care', text: 'AVAT AW AY LT LY To Ta Te Ty Va Ve We Wa Yo Ya P. T. F, r. y, “A” ‘W’' },
  { id: 'figures', name: 'Figures', text: '0123456789 1170 7.40 2026 ₹ 1,45,000 (11) 1/2' },
];
/** Sentences with all or nearly all letters, and ordinary ones. */
export const TEXTS: readonly Sample[] = [
  { id: 'en', name: 'English', text: 'The quick brown fox jumps over the lazy dog. A museum shows how things work, and lets everybody try them: levers, lenses, engines and the paths of planets.' },
  { id: 'caps', name: 'Capitals and figures', text: 'SPHINX OF BLACK QUARTZ, JUDGE MY VOW 0123456789 & ? ! ( ) “ ” ₹ $ € % @' },
  { id: 'hi', name: 'हिन्दी', text: 'ऋषियों को सताने वाले दुष्ट राक्षसों के राजा रावण का सर्वनाश करने वाले विष्णुवतार भगवान श्रीराम। विज्ञान संग्रहालय में आपका स्वागत है। ०१२३४५६७८९' },
  { id: 'mr', name: 'मराठी', text: 'शाळेत मुलांनी विज्ञानाचे प्रयोग केले आणि ऱ्हस्व-दीर्घ अक्षरे शिकली. ळ, ऱ्या, क्ष, ज्ञ' },
  { id: 'sa', name: 'संस्कृतम्', text: 'सर्वे भवन्तु सुखिनः सर्वे सन्तु निरामयाः। विद्या ददाति विनयम्।' },
  { id: 'kn', name: 'ಕನ್ನಡ', text: 'ವಿಶ್ವೇಶ್ವರಯ್ಯ ಕೈಗಾರಿಕಾ ಮತ್ತು ತಾಂತ್ರಿಕ ವಸ್ತುಸಂಗ್ರಹಾಲಯಕ್ಕೆ ಸ್ವಾಗತ. ೦೧೨೩೪೫೬೭೮೯' },
  { id: 'ta', name: 'தமிழ்', text: 'அருங்காட்சியகத்திற்கு வரவேற்கிறோம். யாதும் ஊரே யாவரும் கேளிர்.' },
  { id: 'te', name: 'తెలుగు', text: 'మ్యూజియంకు స్వాగతం. విజ్ఞానం అందరిదీ.' },
  { id: 'ml', name: 'മലയാളം', text: 'മ്യൂസിയത്തിലേക്ക് സ്വാഗതം. ശാസ്ത്രം എല്ലാവർക്കും.' },
  { id: 'bn', name: 'বাংলা', text: 'বিজ্ঞান সংগ্রহশালায় আপনাকে স্বাগত। ০১২৩৪৫৬৭৮৯' },
  { id: 'as', name: 'অসমীয়া', text: 'বিজ্ঞান সংগ্ৰহালয়লৈ আপোনাক স্বাগতম। ৰ ৱ' },
  { id: 'gu', name: 'ગુજરાતી', text: 'વિજ્ઞાન સંગ્રહાલયમાં આપનું સ્વાગત છે. ૦૧૨૩૪૫૬૭૮૯' },
  { id: 'pa', name: 'ਪੰਜਾਬੀ', text: 'ਵਿਗਿਆਨ ਅਜਾਇਬ ਘਰ ਵਿੱਚ ਜੀ ਆਇਆਂ ਨੂੰ। ੦੧੨੩੪੫੬੭੮੯' },
  { id: 'iast', name: 'Sanskrit in Latin letters', text: 'Viśveśvarayya, Bhāskarācārya, Āryabhaṭa, Ṛgveda, saṃskṛtam, jñāna, kṣetra, Kṛṣṇa, ḍamaru, ṇ ñ ṅ ḷ ḥ' },
  { id: 'de', name: 'Deutsch', text: 'Zwölf Boxkämpfer jagen Viktor quer über den großen Sylter Deich.' },
  { id: 'fr', name: 'Français', text: 'Portez ce vieux whisky au juge blond qui fume. Cœur, naïve, où, garçon, été, août.' },
  { id: 'pl', name: 'Polski, Čeština, Magyar', text: 'Pchnąć w tę łódź jeża lub ośm skrzyń fig. Příliš žluťoučký kůň. Árvíztűrő tükörfúrógép.' },
  { id: 'el', name: 'Ελληνικά', text: 'Ξεσκεπάζω την ψυχοφθόρα βδελυγμία.' },
  { id: 'ru', name: 'Русский', text: 'Съешь же ещё этих мягких французских булок, да выпей чаю.' },
];
/** Those of the texts that a font can show, nearly all of their letters. */
export function fitting(has: (code: number) => boolean): Sample[] {
  return TEXTS.filter((s) => {
    const codes = [...new Set([...s.text].filter((c) => /[\p{L}\p{M}]/u.test(c)))].map((c) => c.codePointAt(0) as number);
    return codes.filter(has).length >= codes.length * 0.9;
  });
}
