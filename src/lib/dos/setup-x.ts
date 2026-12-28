/** Settings for DOSBox-X as a program of its own. */
import type { Disk, Setup } from './setup';

export interface XSetup {
  readonly id: string;
  readonly name: string;
  /** The folder that is C:, on this computer; {{files}} for the files kept here; or nothing. */
  readonly folder: string;
  readonly run: string;
  readonly disks: readonly Disk[];
  readonly boot: '' | 'a' | 'c';
  readonly machine: string;
  readonly cpu: string;
  readonly cycles: string;
  readonly memory: number;
  readonly sound: string;
  readonly gus: boolean;
  /** A 3dfx card. */
  readonly voodoo: boolean;
  /** Windows 9x is on the hard disk. */
  readonly windows: boolean;
  readonly output: 'opengl' | 'surface' | 'ttf';
  readonly full: boolean;
  readonly aspect: boolean;
  readonly extra: string;
}
export const newXSetup = (id: string, name: string, more: Partial<XSetup> = {}): XSetup => ({
  id,
  name,
  folder: '',
  run: '',
  disks: [],
  boot: '',
  machine: 'svga_s3',
  cpu: 'auto',
  cycles: 'auto',
  memory: 16,
  sound: 'sb16',
  gus: false,
  voodoo: false,
  windows: false,
  output: 'opengl',
  full: false,
  aspect: true,
  extra: '',
  ...more,
});
export const X_MACHINES: readonly (readonly [string, string])[] = [
  ['svga_s3', 'Super VGA, S3'],
  ['svga_s3trio64', 'Super VGA, S3 Trio64'],
  ['svga_et4000', 'Super VGA, Tseng ET4000'],
  ['vgaonly', 'VGA'],
  ['mcga', 'MCGA'],
  ['ega', 'EGA, 16 colours'],
  ['cga', 'CGA, 4 colours'],
  ['cga_mono', 'CGA, one colour'],
  ['hercules', 'Hercules'],
  ['tandy', 'Tandy'],
  ['pcjr', 'PCjr'],
  ['amstrad', 'Amstrad PC'],
  ['pc98', 'NEC PC-98'],
];
export const X_CPUS: readonly (readonly [string, string])[] = [
  ['auto', 'As the program needs'],
  ['8086', '8086'],
  ['286', '286'],
  ['386', '386'],
  ['486', '486'],
  ['pentium', 'Pentium'],
  ['pentium_mmx', 'Pentium MMX'],
];
const quoted = (p: string) => `"${p.replace(/"/g, '')}"`;
export function xConf(s: XSetup): string {
  const cycles = /^\d+$/.test(s.cycles) ? `fixed ${s.cycles}` : s.cycles;
  const from = s.disks.find((d) => d.drive === s.boot);
  const lines = [
    ...(s.folder ? [`mount c ${quoted(s.folder)}`] : []),
    ...s.disks.filter((d) => !(d.drive === 'c' && s.folder)).map((d) => `imgmount ${d.drive} ${quoted(d.path)} -t ${d.kind === 'cd' ? 'iso' : d.kind === 'floppy' ? 'floppy' : 'hdd'}`),
  ];
  return [
    '# Written by Benchtop; change the setup there.',
    '[sdl]',
    `fullscreen=${s.full}`,
    `output=${s.output}`,
    'autolock=true',
    '[dosbox]',
    `title=${s.name.replace(/[\r\n]/g, ' ')}`,
    `machine=${s.machine}`,
    `memsize=${s.memory}`,
    'quit warning=auto',
    'startbanner=false',
    '[cpu]',
    `cputype=${s.cpu}`,
    `cycles=${cycles}`,
    '[render]',
    `aspect=${s.aspect}`,
    '[sblaster]',
    `sbtype=${s.sound}`,
    '[gus]',
    `gus=${s.gus}`,
    '[voodoo]',
    `voodoo_card=${s.voodoo ? 'auto' : 'false'}`,
    ...(s.windows ? ['[dos]', 'ver=7.1', 'hard drive data rate limit=0', '[ide, primary]', 'int13fakeio=true', 'int13fakev86io=true'] : []),
    ...(s.extra.trim() ? [s.extra.trim()] : []),
    '[autoexec]',
    '@echo off',
    ...lines,
    ...(from
      ? [`boot ${from.drive}:`]
      : [...(lines.length ? [s.folder || s.disks.some((d) => d.drive === 'c') ? 'c:' : `${s.disks[0].drive}:`] : []), 'cls', ...s.run.split(/\r?\n/).filter((l) => l.trim())]),
    '',
  ].join('\n');
}
/** The same program as in the DOS Player, in the words of this one. */
export function toX(id: string, name: string, s: Setup): XSetup {
  return newXSetup(id, name, {
    folder: '{{files}}',
    run: s.run,
    disks: s.disks.map((d) => ({ ...d, path: `{{files}}/${d.path}` })),
    boot: s.boot,
    machine: s.machine,
    cycles: s.cycles,
    memory: s.memory,
    sound: s.sound,
    extra: s.extra,
  });
}
