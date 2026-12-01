import { figure, label } from '../../lib/eng/plot';
import { defineTextTool, type Field } from '../types';

type Package = 'dip' | 'header2' | 'row' | 'board';

interface Part {
  readonly name: string;
  readonly group: string;
  readonly pack: Package;
  readonly pins: readonly string[];
  readonly note?: string;
}

const op = ['OUT A', 'IN− A', 'IN+ A', 'V− / GND', 'IN+ B', 'IN− B', 'OUT B', 'V+'];

export const PARTS: Readonly<Record<string, Part>> = {
  ne555: { name: 'NE555 timer', group: 'Analogue', pack: 'dip', pins: ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THR', 'DIS', 'VCC'] },
  lm358: { name: 'LM358 / TL072 / NE5532 dual op-amp', group: 'Analogue', pack: 'dip', pins: op },
  lm741: { name: 'µA741 op-amp', group: 'Analogue', pack: 'dip', pins: ['OFFSET N1', 'IN−', 'IN+', 'V−', 'OFFSET N2', 'OUT', 'V+', 'NC'] },
  pc817: { name: 'PC817 optocoupler', group: 'Analogue', pack: 'dip', pins: ['Anode', 'Cathode', 'Emitter', 'Collector'] },
  lm7805: { name: '78xx regulator (7805), front view', group: 'Power', pack: 'row', pins: ['IN', 'GND', 'OUT'] },
  lm317: { name: 'LM317 adjustable regulator, front view', group: 'Power', pack: 'row', pins: ['ADJ', 'OUT', 'IN'] },
  irf540: { name: 'IRF540N / IRFZ44N MOSFET (TO-220), front view', group: 'Power', pack: 'row', pins: ['Gate', 'Drain', 'Source'] },
  bc547: { name: 'BC547 / BC557 (TO-92, flat side facing you)', group: 'Transistors', pack: 'row', pins: ['Collector', 'Base', 'Emitter'] },
  n2222: { name: '2N2222A / 2N3904 / 2N3906 (TO-92, flat side facing you)', group: 'Transistors', pack: 'row', pins: ['Emitter', 'Base', 'Collector'] },
  hc595: {
    name: '74HC595 shift register',
    group: 'Logic',
    pack: 'dip',
    pins: ['QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', 'GND', 'QH′ (serial out)', 'SRCLR̄ (MR̄)', 'SRCLK (SHCP)', 'RCLK (STCP)', 'OĒ', 'SER (DS)', 'QA', 'VCC'],
  },
  hc00: { name: '74HC00 quad NAND', group: 'Logic', pack: 'dip', pins: ['1A', '1B', '1Y', '2A', '2B', '2Y', 'GND', '3Y', '3A', '3B', '4Y', '4A', '4B', 'VCC'] },
  uln2003: {
    name: 'ULN2003A Darlington array',
    group: 'Drivers',
    pack: 'dip',
    pins: ['IN1', 'IN2', 'IN3', 'IN4', 'IN5', 'IN6', 'IN7', 'GND', 'COM (diodes)', 'OUT7', 'OUT6', 'OUT5', 'OUT4', 'OUT3', 'OUT2', 'OUT1'],
  },
  l293d: {
    name: 'L293D H-bridge',
    group: 'Drivers',
    pack: 'dip',
    pins: ['EN 1,2', '1A', '1Y', 'GND', 'GND', '2Y', '2A', 'VCC2 (motor)', 'EN 3,4', '3A', '3Y', 'GND', 'GND', '4Y', '4A', 'VCC1 (logic)'],
  },
  max232: {
    name: 'MAX232 RS-232 transceiver',
    group: 'Interface',
    pack: 'dip',
    pins: ['C1+', 'VS+', 'C1−', 'C2+', 'C2−', 'VS−', 'T2OUT', 'R2IN', 'R2OUT', 'T2IN', 'T1IN', 'R1OUT', 'R1IN', 'T1OUT', 'GND', 'VCC'],
  },
  at24c02: { name: '24C02 I²C EEPROM', group: 'Memory', pack: 'dip', pins: ['A0', 'A1', 'A2', 'GND', 'SDA', 'SCL', 'WP', 'VCC'] },
  ds1307: { name: 'DS1307 real-time clock', group: 'Memory', pack: 'dip', pins: ['X1', 'X2', 'VBAT', 'GND', 'SDA', 'SCL', 'SQW/OUT', 'VCC'] },
  atmega328p: {
    name: 'ATmega328P (Arduino Uno chip)',
    group: 'Microcontrollers',
    pack: 'dip',
    pins: [
      'PC6 RESET',
      'PD0 RXD (D0)',
      'PD1 TXD (D1)',
      'PD2 INT0 (D2)',
      'PD3 INT1 OC2B (D3)',
      'PD4 T0 (D4)',
      'VCC',
      'GND',
      'PB6 XTAL1',
      'PB7 XTAL2',
      'PD5 T1 OC0B (D5)',
      'PD6 AIN0 OC0A (D6)',
      'PD7 AIN1 (D7)',
      'PB0 ICP1 (D8)',
      'PB1 OC1A (D9)',
      'PB2 SS OC1B (D10)',
      'PB3 MOSI OC2A (D11)',
      'PB4 MISO (D12)',
      'PB5 SCK (D13)',
      'AVCC',
      'AREF',
      'GND',
      'PC0 ADC0 (A0)',
      'PC1 ADC1 (A1)',
      'PC2 ADC2 (A2)',
      'PC3 ADC3 (A3)',
      'PC4 ADC4 SDA (A4)',
      'PC5 ADC5 SCL (A5)',
    ],
  },
  attiny85: {
    name: 'ATtiny85',
    group: 'Microcontrollers',
    pack: 'dip',
    pins: ['PB5 RESET ADC0', 'PB3 ADC3 XTAL1', 'PB4 ADC2 XTAL2 OC1B', 'GND', 'PB0 MOSI SDA AIN0 OC0A', 'PB1 MISO AIN1 OC0B OC1A', 'PB2 SCK SCL ADC1 INT0', 'VCC'],
  },
  rpi40: {
    name: 'Raspberry Pi 40-pin header',
    group: 'Boards',
    pack: 'header2',
    pins: [
      '3V3',
      '5V',
      'GPIO2 SDA1',
      '5V',
      'GPIO3 SCL1',
      'GND',
      'GPIO4 GPCLK0',
      'GPIO14 TXD',
      'GND',
      'GPIO15 RXD',
      'GPIO17',
      'GPIO18 PCM_CLK PWM0',
      'GPIO27',
      'GND',
      'GPIO22',
      'GPIO23',
      '3V3',
      'GPIO24',
      'GPIO10 MOSI',
      'GND',
      'GPIO9 MISO',
      'GPIO25',
      'GPIO11 SCLK',
      'GPIO8 CE0',
      'GND',
      'GPIO7 CE1',
      'GPIO0 ID_SD',
      'GPIO1 ID_SC',
      'GPIO5',
      'GND',
      'GPIO6',
      'GPIO12 PWM0',
      'GPIO13 PWM1',
      'GND',
      'GPIO19 PCM_FS MISO1',
      'GPIO16 CE2',
      'GPIO26',
      'GPIO20 PCM_DIN MOSI1',
      'GND',
      'GPIO21 PCM_DOUT SCLK1',
    ],
    note: 'Pin 1 is the square pad nearest the board corner; odd pins are on the inner row.',
  },
  pico: {
    name: 'Raspberry Pi Pico (top view, USB at the top)',
    group: 'Boards',
    pack: 'dip',
    pins: [
      'GP0',
      'GP1',
      'GND',
      'GP2',
      'GP3',
      'GP4',
      'GP5',
      'GND',
      'GP6',
      'GP7',
      'GP8',
      'GP9',
      'GND',
      'GP10',
      'GP11',
      'GP12',
      'GP13',
      'GND',
      'GP14',
      'GP15',
      'GP16',
      'GP17',
      'GND',
      'GP18',
      'GP19',
      'GP20',
      'GP21',
      'GND',
      'GP22',
      'RUN',
      'GP26 ADC0',
      'GP27 ADC1',
      'AGND',
      'GP28 ADC2',
      'ADC_VREF',
      '3V3(OUT)',
      '3V3_EN',
      'GND',
      'VSYS',
      'VBUS',
    ],
  },
  esp32devkit: {
    name: 'ESP32-DevKitC V4 (38 pins, top view)',
    group: 'Boards',
    pack: 'dip',
    pins: [
      '3V3',
      'EN',
      'GPIO36 VP',
      'GPIO39 VN',
      'GPIO34',
      'GPIO35',
      'GPIO32',
      'GPIO33',
      'GPIO25',
      'GPIO26',
      'GPIO27',
      'GPIO14',
      'GPIO12',
      'GND',
      'GPIO13',
      'GPIO9 SD2',
      'GPIO10 SD3',
      'GPIO11 CMD',
      '5V',
      'GPIO6 CLK',
      'GPIO7 SD0',
      'GPIO8 SD1',
      'GPIO15',
      'GPIO2',
      'GPIO0',
      'GPIO4',
      'GPIO16',
      'GPIO17',
      'GPIO5',
      'GPIO18',
      'GPIO19',
      'GND',
      'GPIO21',
      'GPIO3 RX',
      'GPIO1 TX',
      'GPIO22',
      'GPIO23',
      'GND',
    ],
    note: 'GPIO6–11 connect to the flash chip; GPIO34–39 are inputs only. Clones differ: check the silkscreen.',
  },
  uno: {
    name: 'Arduino Uno R3 headers',
    group: 'Boards',
    pack: 'board',
    pins: [
      'NC',
      'IOREF',
      'RESET',
      '3V3',
      '5V',
      'GND',
      'GND',
      'VIN',
      'A0',
      'A1',
      'A2',
      'A3',
      'A4 SDA',
      'A5 SCL',
      'D0 RX',
      'D1 TX',
      'D2',
      'D3 PWM',
      'D4',
      'D5 PWM',
      'D6 PWM',
      'D7',
      'D8',
      'D9 PWM',
      'D10 PWM SS',
      'D11 PWM MOSI',
      'D12 MISO',
      'D13 SCK LED',
      'GND',
      'AREF',
      'SDA',
      'SCL',
    ],
  },
  hcsr04: { name: 'HC-SR04 ultrasonic sensor', group: 'Modules', pack: 'row', pins: ['VCC', 'Trig', 'Echo', 'GND'] },
  dht22: { name: 'DHT11 / DHT22 sensor (grille facing you)', group: 'Modules', pack: 'row', pins: ['VCC', 'DATA', 'NC', 'GND'] },
};

const kind = (pin: string): string => {
  const p = pin.toUpperCase();
  if (/^(GND|AGND|V−|V-|VSS)|GND/.test(p) && !/GPIO/.test(p)) return '#5f6b75';
  if (/VCC|VDD|3V3|5V|VIN|VBUS|VSYS|V\+|AVCC|VS\+/.test(p)) return '#b3261e';
  if (/SDA|SCL|MOSI|MISO|SCK|SCLK|TX|RX|CE0|CE1|SS/.test(p)) return '#0072B2';
  if (/ADC|^A\d|AIN/.test(p)) return '#009E73';
  if (/PWM|OC\d/.test(p)) return '#b7861b';
  return '#19222a';
};

function draw(part: Part, find: string): string {
  const hit = (pin: string) => (find && pin.toLowerCase().includes(find.toLowerCase()) ? " stroke='#E69F00' stroke-width='3'" : '');
  const n = part.pins.length;
  const parts: string[] = [];
  if (part.pack === 'row') {
    const w = 60 * n + 40;
    parts.push(`<rect x='20' y='30' width='${w - 40}' height='60' rx='6' fill='#2b3238'/>`);
    part.pins.forEach((pin, i) => {
      const x = 50 + i * 60;
      parts.push(
        `<rect x='${x - 4}' y='90' width='8' height='50' fill='#c8ccd0'${hit(pin)}/>`,
        label(x, 160, `${i + 1}`, { anchor: 'middle', size: 11, weight: 600 }),
        label(x, 178, pin, { anchor: 'middle', size: 11, color: kind(pin) }),
      );
    });
    return figure(Math.max(w, 260), 200, parts.join(''), part.name);
  }
  if (part.pack === 'header2') {
    const rows = n / 2;
    const h = rows * 22 + 60;
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / 2);
      const left = i % 2 === 0;
      const x = left ? 230 : 262;
      const y = 50 + row * 22;
      parts.push(`<rect x='${x - 8}' y='${y - 8}' width='16' height='16' fill='${i === 0 ? '#c8ccd0' : 'none'}' stroke='#5f6b75'${hit(part.pins[i] as string)}/>`);
      parts.push(label(left ? x - 14 : x + 14, y + 4, `${part.pins[i]} (${i + 1})`, { anchor: left ? 'end' : 'start', size: 11, color: kind(part.pins[i] as string) }));
    }
    return figure(500, h, parts.join(''), part.name);
  }
  if (part.pack === 'board') {
    const groups: [string, number, number][] = [
      ['Power', 0, 8],
      ['Analogue', 8, 14],
      ['Digital', 14, 28],
      ['Top right', 28, 32],
    ];
    let x = 20;
    for (const [title, a, b] of groups) {
      parts.push(label(x, 40, title, { size: 12, weight: 600 }));
      part.pins.slice(a, b).forEach((pin, i) => {
        const y = 56 + i * 20;
        parts.push(`<rect x='${x}' y='${y - 7}' width='14' height='14' fill='#2b3238'${hit(pin)}/>`, label(x + 20, y + 4, pin, { size: 11, color: kind(pin) }));
      });
      x += 130;
    }
    return figure(540, 360, parts.join(''), part.name);
  }
  const side = n / 2;
  const pitch = 22;
  const h = side * pitch + 30;
  const bodyX = 200;
  parts.push(
    `<rect x='${bodyX}' y='40' width='80' height='${h}' rx='4' fill='#2b3238'/>`,
    `<path d='M${bodyX + 30} 40a10 10 0 0 0 20 0' fill='#fff'/>`,
    `<circle cx='${bodyX + 14}' cy='56' r='4' fill='#8d99a3'/>`,
  );
  part.pins.forEach((pin, i) => {
    const left = i < side;
    const k = left ? i : n - 1 - i;
    const y = 58 + k * pitch;
    const x = left ? bodyX - 14 : bodyX + 80;
    parts.push(`<rect x='${x}' y='${y - 5}' width='14' height='10' fill='#c8ccd0'${hit(pin)}/>`);
    parts.push(label(left ? x - 6 : x + 20, y + 4, `${pin}`, { anchor: left ? 'end' : 'start', size: 11, color: kind(pin) }));
    parts.push(label(left ? bodyX + 6 : bodyX + 74, y + 4, String(i + 1), { anchor: left ? 'start' : 'end', size: 9, color: '#dfe5ea' }));
  });
  return figure(480, h + 60, parts.join(''), part.name);
}

export default defineTextTool({
  input: false,
  output: { label: 'Pins (CSV)' },
  options: [
    { key: 'part', label: 'Part', type: 'select', choices: Object.entries(PARTS).map(([value, p]) => ({ value, label: p.name, group: p.group })), default: 'atmega328p' },
    { key: 'find', label: 'Highlight pins containing', type: 'text', default: '', placeholder: 'SDA, PWM, ADC…' },
  ],
  runOnEmpty: true,
  run(_input, o) {
    const part = PARTS[o.part] as Part;
    const fields: Field[] = [{ label: 'Pins', value: String(part.pins.length) }];
    if (o.find.trim()) {
      const matches = part.pins.map((p, i) => [i + 1, p] as const).filter(([, p]) => p.toLowerCase().includes(o.find.trim().toLowerCase()));
      fields.push({ label: `Pins with “${o.find.trim()}”`, value: matches.map(([n, p]) => `${n}: ${p}`).join(', ') || 'none' });
    }
    const warnings = part.note ? [part.note] : [];
    warnings.push('Pinouts vary between makers and packages (DIP, SOIC, QFN): confirm against the data sheet of the exact part.');
    return { fields, warnings, output: ['Pin,Name', ...part.pins.map((p, i) => `${i + 1},"${p}"`)].join('\n'), preview: { kind: 'svg', svg: draw(part, o.find.trim()) } };
  },
});
