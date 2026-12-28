import { describe, expect, it } from 'vitest';
import { applyReplacement, checkParams, clientSetups, type LtMatch, megabytes, parseAnswer, serverAddresses, visibleMatches } from '../../src/lib/languagetool';

const match = (offset: number, length: number, rule = 'RULE', extra: Partial<LtMatch> = {}): LtMatch => ({
  message: 'Possible mistake',
  offset,
  length,
  replacements: [],
  rule: { id: rule },
  ...extra,
});

describe('LanguageTool answers', () => {
  it('builds the check request', () => {
    expect(checkParams('Hi', { language: 'en-GB' })).toEqual({ text: 'Hi', language: 'en-GB' });
    expect(checkParams('Hi', { language: 'auto', preferredVariants: ['en-GB', 'de-AT'], motherTongue: 'hi', picky: true, disabledRules: ['A', 'B'] })).toEqual({
      text: 'Hi',
      language: 'auto',
      preferredVariants: 'en-GB,de-AT',
      motherTongue: 'hi',
      level: 'picky',
      disabledRules: 'A,B',
    });
    // Preferred variants only mean something when the language is found out.
    expect(checkParams('Hi', { language: 'en-US', preferredVariants: ['en-GB'] })).not.toHaveProperty('preferredVariants');
  });

  it('reads an answer and refuses what is not one', () => {
    const answer = parseAnswer({
      language: { name: 'English (US)', code: 'en-US' },
      matches: [{ message: 'Typo', offset: 3, length: 2, rule: { id: 'X' } }, { nonsense: true }],
    });
    expect(answer.matches).toHaveLength(1);
    expect(answer.matches[0].replacements).toEqual([]);
    expect(answer.language?.code).toBe('en-US');
    expect(() => parseAnswer({ error: 'nope' })).toThrow(/LanguageTool/);
    expect(() => parseAnswer('<html>')).toThrow();
  });

  it('applies a suggestion and moves the later matches', () => {
    const text = 'This are a eror and an apple.';
    const matches = [match(5, 3, 'AGREEMENT'), match(11, 4, 'SPELL'), match(20, 2, 'AN')];
    const first = applyReplacement(text, matches, 0, 'is');
    expect(first.text).toBe('This is a eror and an apple.');
    expect(first.matches.map((m) => [m.rule.id, m.offset])).toEqual([
      ['SPELL', 10],
      ['AN', 19],
    ]);
    const second = applyReplacement(first.text, first.matches, 0, 'error');
    expect(second.text).toBe('This is a error and an apple.');
    expect(second.matches[0].offset).toBe(20);
    expect(second.text.slice(20, 22)).toBe('an');
  });

  it('drops matches that overlap the replaced text, and counts offsets as JavaScript does', () => {
    const text = 'I 😀 has go.';
    const matches = [match(5, 7, 'WHOLE'), match(9, 2, 'INSIDE')];
    expect(text.slice(5, 8)).toBe('has');
    const fixed = applyReplacement(text, matches, 0, 'have gone.');
    expect(fixed.text).toBe('I 😀 have gone.');
    expect(fixed.matches).toEqual([]);
    expect(applyReplacement(text, matches, 5, 'x').text).toBe(text);
  });

  it('hides misspellings of words in the personal dictionary', () => {
    const text = 'Visvesvaraya museum in Bengaluru.';
    const spelling = { issueType: 'misspelling' };
    const matches = [
      match(0, 12, 'MORFOLOGIK', { rule: { id: 'MORFOLOGIK', ...spelling } }),
      match(13, 6, 'STYLE'),
      match(23, 9, 'TYPO', { rule: { id: 'TYPO', category: { id: 'TYPOS', name: 'Possible Typo' } } }),
    ];
    expect(visibleMatches(text, matches, ['visvesvaraya', 'Bengaluru']).map((m) => m.rule.id)).toEqual(['STYLE']);
    expect(visibleMatches(text, matches, [])).toHaveLength(3);
  });

  it('gives the addresses other programs use', () => {
    expect(serverAddresses(8081, false, '192.168.1.20')).toEqual({ local: 'http://localhost:8081/v2', network: null });
    expect(serverAddresses(8090, true, '192.168.1.20')).toEqual({ local: 'http://localhost:8090/v2', network: 'http://192.168.1.20:8090/v2' });
    expect(serverAddresses(8090, true, null).network).toBeNull();
    const setups = clientSetups('http://192.168.1.20:8081/v2');
    expect(setups.find((s) => s.program === 'LibreOffice')?.how).toContain('http://192.168.1.20:8081/v2');
    expect(setups.find((s) => s.program.startsWith('VS Code'))?.how).toContain('"http://192.168.1.20:8081/"');
    expect(setups.find((s) => s.program === 'Command line')?.how).toContain('http://192.168.1.20:8081/v2/check');
    expect(megabytes(62_000_000)).toBe('62 MB');
    expect(megabytes(1_100_000)).toBe('1.1 MB');
  });
});
