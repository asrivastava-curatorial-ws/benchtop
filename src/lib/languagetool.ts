/**
 * Working with LanguageTool's answers: the request for /v2/check, applying a suggestion, the
 * person's own dictionary, and how other programs reach the server.
 */

export interface LtMatch {
  message: string;
  shortMessage?: string;
  /** In UTF-16 units, as JavaScript strings count. */
  offset: number;
  length: number;
  replacements: { value: string }[];
  rule: { id: string; description?: string; issueType?: string; category?: { id: string; name: string } };
  context?: { text: string; offset: number; length: number };
}

export interface LtAnswer {
  language?: { name: string; code: string; detectedLanguage?: { name: string; code: string } };
  matches: LtMatch[];
}

export interface CheckOptions {
  /** 'auto' or a code such as 'en-GB'. */
  language: string;
  motherTongue?: string;
  /** For 'auto': the variants to prefer, such as en-GB and de-AT. */
  preferredVariants?: readonly string[];
  picky?: boolean;
  disabledRules?: readonly string[];
}

/** The fields of LanguageTool's /v2/check request. */
export function checkParams(text: string, options: CheckOptions): Record<string, string> {
  const params: Record<string, string> = { text, language: options.language || 'auto' };
  if (options.motherTongue) params.motherTongue = options.motherTongue;
  if (params.language === 'auto' && options.preferredVariants?.length) params.preferredVariants = options.preferredVariants.join(',');
  if (options.picky) params.level = 'picky';
  if (options.disabledRules?.length) params.disabledRules = options.disabledRules.join(',');
  return params;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** LanguageTool's answer, or an error when it is not one. */
export function parseAnswer(value: unknown): LtAnswer {
  if (!isObject(value) || !Array.isArray(value.matches)) throw new Error('The server did not answer like LanguageTool.');
  const matches = value.matches.filter((m): m is LtMatch => isObject(m) && typeof m.offset === 'number' && typeof m.length === 'number' && typeof m.message === 'string' && isObject(m.rule));
  return {
    language: isObject(value.language) ? (value.language as LtAnswer['language']) : undefined,
    matches: matches.map((m) => ({ ...m, replacements: Array.isArray(m.replacements) ? m.replacements : [] })),
  };
}

export function isMisspelling(match: LtMatch): boolean {
  return match.rule.issueType === 'misspelling' || match.rule.category?.id === 'TYPOS';
}

export function matchedText(text: string, match: LtMatch): string {
  return text.slice(match.offset, match.offset + match.length);
}

/** Matches less spelling ones for words in the person's dictionary. */
export function visibleMatches(text: string, matches: readonly LtMatch[], dictionary: readonly string[]): LtMatch[] {
  const words = new Set(dictionary.map((w) => w.toLowerCase()));
  return matches.filter((m) => !(isMisspelling(m) && words.has(matchedText(text, m).toLowerCase())));
}

/**
 * Puts a suggestion in place of one match, moving the later matches by the change in length.
 * Matches that overlap the replaced text are dropped (they no longer apply).
 */
export function applyReplacement(text: string, matches: readonly LtMatch[], index: number, value: string): { text: string; matches: LtMatch[] } {
  const target = matches[index];
  if (!target) return { text, matches: [...matches] };
  const end = target.offset + target.length;
  const delta = value.length - target.length;
  return {
    text: text.slice(0, target.offset) + value + text.slice(end),
    matches: matches.flatMap((m, i) => {
      if (i === index) return [];
      if (m.offset + m.length <= target.offset) return [m];
      if (m.offset >= end) return [{ ...m, offset: m.offset + delta }];
      return [];
    }),
  };
}

/** Where other programs reach the server: this computer, and the network when it is open to it. */
export function serverAddresses(port: number, lan: boolean, lanAddress: string | null): { local: string; network: string | null } {
  return { local: `http://localhost:${port}/v2`, network: lan && lanAddress ? `http://${lanAddress}:${port}/v2` : null };
}

/** How to point other programs at a LanguageTool server (`url` ends in /v2). */
export function clientSetups(url: string): { program: string; how: string }[] {
  const base = url.replace(/\/v2\/?$/, '');
  return [
    { program: 'LibreOffice', how: `Tools ▸ Options ▸ Language Settings ▸ LanguageTool Server: tick Enable LanguageTool and set the base URL to ${url}` },
    { program: 'LanguageTool browser extension', how: `Its settings ▸ Advanced ▸ LanguageTool server ▸ Other server: ${url}` },
    { program: 'VS Code, with LTeX+', how: `In settings.json: "ltex.languageToolHttpServerUri": "${base}/"` },
    { program: 'Obsidian and other editor plugins', how: `Set the plugin's LanguageTool server address to ${base}` },
    { program: 'Command line', how: `curl --data-urlencode "text=This are a test." -d language=auto ${url}/check` },
    { program: 'Benchtop on another computer', how: `LanguageTool Server ▸ Check text ▸ Server: ${base}` },
  ];
}

export function megabytes(bytes: number): string {
  const mb = bytes / 1e6;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
