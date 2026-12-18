'use strict';

const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  buildRoleName,
  extractChannelNumber,
  getMilestoneColor,
  isVoiceTimeRole,
  toBoldDigits,
  formatMs,
  getChannelData,
  getGuildVoiceData,
  voiceData,
  effectiveMs,
} = require('../src/voice-time');

// isVoiceTimeRole is not exported yet — we'll test via buildRoleName round-trip
// and the exported helpers. We test the internal logic indirectly.

describe('voice-time: extractChannelNumber', () => {
  it('извлекает число из названия канала с эмодзи и текстом', () => {
    assert.equal(extractChannelNumber('〔🍺〕・Бар 351'), '351');
    assert.equal(extractChannelNumber('[⚡] 〔🍺〕・Бар 428'), '428');
    assert.equal(extractChannelNumber('Бар 92'), '92');
    assert.equal(extractChannelNumber('〔🍺〕・Бар 164 |🏆WR: 50 h | #-'), '164');
  });

  it('возвращает null если числа нет', () => {
    assert.equal(extractChannelNumber('Общий'), null);
    assert.equal(extractChannelNumber(''), null);
  });
});

describe('voice-time: toBoldDigits', () => {
  it('переводит цифры в unicode bold', () => {
    assert.equal(toBoldDigits('351'), '𝟯𝟱𝟭');
    assert.equal(toBoldDigits('0'), '𝟬');
    assert.equal(toBoldDigits('1000'), '𝟭𝟬𝟬𝟬');
  });

  it('не трогает нецифровые символы', () => {
    assert.equal(toBoldDigits('BAR'), 'BAR');
    assert.equal(toBoldDigits('50h'), '𝟱𝟬h');
  });
});

describe('voice-time: buildRoleName', () => {
  it('строит название по шаблону', () => {
    const name = buildRoleName('351', 800, 1, new Date('2026-12-08').getTime());
    assert.ok(name.startsWith('[🏆] 🥇WR [𝗕𝗔𝗥 𝟯𝟱𝟭]'), `неожиданное начало: ${name}`);
    assert.ok(name.includes('800 часов'), `нет часов: ${name}`);
    assert.ok(name.includes('08.12.2026'), `нет даты: ${name}`);
    assert.ok(name.includes('| #1'), `нет ранга: ${name}`);
  });

  it('использует жирные цифры в номере бара', () => {
    const name = buildRoleName('428', 50, 3, Date.now());
    assert.ok(name.includes('𝟰𝟮𝟴'), `нет жирных цифр: ${name}`);
  });

  it('разные ранги отражаются в названии', () => {
    const ts = Date.now();
    const r1 = buildRoleName('94', 100, 1, ts);
    const r5 = buildRoleName('94', 100, 5, ts);
    assert.ok(r1.includes('| #1'));
    assert.ok(r5.includes('| #5'));
    assert.notEqual(r1, r5);
  });
});

describe('voice-time: getMilestoneColor', () => {
  it('50ч → серебро', () => assert.equal(getMilestoneColor(50), 0xC0C0C0));
  it('100ч → золото', () => assert.equal(getMilestoneColor(100), 0xFFD700));
  it('150ч → градиент золото→бриллиант', () => assert.equal(getMilestoneColor(150), 0xF2DE71));
  it('200ч → бриллиант', () => assert.equal(getMilestoneColor(200), 0xE5E4E2));
  it('250ч → градиент бриллиант→рубин', () => assert.equal(getMilestoneColor(250), 0xE37BA1));
  it('300ч → рубин', () => assert.equal(getMilestoneColor(300), 0xE0115F));
  it('350ч → градиент рубин→изумруд', () => assert.equal(getMilestoneColor(350), 0x986D6C));
  it('400ч → изумруд', () => assert.equal(getMilestoneColor(400), 0x50C878));
  it('999ч → фиолет (плафон)', () => assert.equal(getMilestoneColor(999), 0x8A2BE2));
});

describe('voice-time: isVoiceTimeRole', () => {
  it('распознаёт новый формат', () => {
    const name = buildRoleName('351', 800, 1, Date.now());
    assert.equal(isVoiceTimeRole(name, '351', 800), true);
  });

  it('не путает каналы', () => {
    const name = buildRoleName('351', 800, 1, Date.now());
    assert.equal(isVoiceTimeRole(name, '428', 800), false);
  });

  it('не путает пороги', () => {
    const name = buildRoleName('351', 800, 1, Date.now());
    assert.equal(isVoiceTimeRole(name, '351', 50), false);
  });

  it('распознаёт legacy-формат', () => {
    assert.equal(isVoiceTimeRole('[🏆] 🥉 WR [BAR 351] 800 часов / 08.12.2026 | #1', '351', 800), true);
    assert.equal(isVoiceTimeRole('[🏆] 🥉 WR [BAR 94] 100 часов / 01.01.2026 | #5', '94', 100), true);
  });

  it('не срабатывает на случайные роли', () => {
    assert.equal(isVoiceTimeRole('Администратор', '351', 800), false);
    assert.equal(isVoiceTimeRole('SM4R', '94', 100), false);
  });
});

describe('voice-time: formatMs', () => {
  it('форматирует часы и минуты', () => {
    assert.equal(formatMs(3_661_000), '1ч 1м');
    assert.equal(formatMs(3_600_000), '1ч 0м');
    assert.equal(formatMs(100 * 3_600_000), '100ч 0м');
  });

  it('показывает только минуты если меньше часа', () => {
    assert.equal(formatMs(30 * 60_000), '30м');
    assert.equal(formatMs(59 * 60_000), '59м');
  });

  it('округляет вниз до минут', () => {
    // 3_600_000 - 1 = 59м 59с → 59м (меньше часа)
    assert.equal(formatMs(3_600_000 - 1), '59м');
    // 2 * 3_600_000 - 1 = 1ч 59м 59с → 1ч 59м
    assert.equal(formatMs(2 * 3_600_000 - 1), '1ч 59м');
  });
});

describe('voice-time: milestone порог', () => {
  it('порог кратен 50', () => {
    const cases = [
      [0, 0], [49 * 3600000, 0], [50 * 3600000, 50],
      [99 * 3600000, 50], [100 * 3600000, 100],
      [149 * 3600000, 100], [150 * 3600000, 150],
      [800 * 3600000, 800],
    ];
    for (const [ms, expected] of cases) {
      const hours = ms / 3_600_000;
      const milestone = Math.floor(hours / 50) * 50;
      assert.equal(milestone, expected, `${hours}ч → ожидалось ${expected}, получено ${milestone}`);
    }
  });
});

describe('voice-time: модель данных канала', () => {
  beforeEach(() => {
    for (const k of Object.keys(voiceData)) delete voiceData[k];
  });

  it('getChannelData создаёт запись с нулями', () => {
    const gd = getGuildVoiceData('g-test-1');
    const ch = getChannelData(gd, 'ch-test-1');
    assert.equal(ch.totalMs, 0);
    assert.equal(ch.activeAt, null);
    assert.equal(ch.lastMilestone, 0);
  });

  it('учитывает активную сессию при подсчёте effectiveMs', () => {
    const gd = getGuildVoiceData('g-test-2');
    const ch = getChannelData(gd, 'ch-test-2');
    ch.totalMs = 1_000;
    ch.activeAt = Date.now() - 2_000;
    const ems = ch.totalMs + (ch.activeAt ? Date.now() - ch.activeAt : 0);
    assert.ok(ems >= 3_000, `ожидалось >= 3000, получено ${ems}`);
  });

  it('без активной сессии effectiveMs = totalMs', () => {
    const gd = getGuildVoiceData('g-test-3');
    const ch = getChannelData(gd, 'ch-test-3');
    ch.totalMs = 5_000;
    ch.activeAt = null;
    const ems = ch.totalMs + (ch.activeAt ? Date.now() - ch.activeAt : 0);
    assert.equal(ems, 5_000);
  });

  it('milestone считается от времени канала', () => {
    const ms100h = 100 * 3_600_000;
    const milestone = Math.floor(ms100h / 3_600_000 / 50) * 50;
    assert.equal(milestone, 100);
  });
});
