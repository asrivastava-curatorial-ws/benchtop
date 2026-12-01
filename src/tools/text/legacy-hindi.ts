import { krutiToUnicode, unicodeToKruti } from '../../lib/krutidev';
import { defineTextTool } from '../types';

export default defineTextTool({
  input: { label: 'Text', sample: 'Hkkjr ds fo|ky;ksa esa foKku laxzgky; dk egRoiw.kZ ;ksxnku gSA', placeholder: 'Paste Kruti Dev text (it looks like Latin letters) or Unicode Hindi' },
  output: { label: 'Converted' },
  options: [
    {
      key: 'direction',
      label: 'Convert',
      type: 'segmented',
      choices: [
        { value: 'auto', label: 'Detect' },
        { value: 'to-unicode', label: 'Kruti Dev → Unicode' },
        { value: 'to-kruti', label: 'Unicode → Kruti Dev' },
      ],
      default: 'auto',
    },
  ],
  run(input, o) {
    const devanagari = (input.match(/[ऀ-ॿ]/g) ?? []).length;
    const latin = (input.match(/[A-Za-z]/g) ?? []).length;
    const toUnicode = o.direction === 'to-unicode' || (o.direction === 'auto' && latin >= devanagari);
    const output = toUnicode ? krutiToUnicode(input) : unicodeToKruti(input);
    return {
      output,
      fields: [{ label: 'Direction', value: toUnicode ? 'Kruti Dev 010 → Unicode' : 'Unicode → Kruti Dev 010' }],
      info: toUnicode
        ? 'Unicode text can be searched, spell-checked and read on any device. Proof-read rare conjuncts.'
        : 'Set the Kruti Dev 010 font on the result to see Hindi; without it the text looks like Latin letters.',
    };
  },
});
