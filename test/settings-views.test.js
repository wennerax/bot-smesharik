'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { viewFor } = require('../src/settings.js');
const { DEFAULT_REPOSITORY } = require('../src/github-releases.js');
const {
  flatComponents,
  makeGuild,
  render,
  textOf,
} = require('./helpers.js');

const guild = makeGuild();

function component(data, predicate) {
  return flatComponents(data).find(predicate);
}

function buttonById(data, id) {
  return component(data, (item) => item.type === 2 && item.custom_id === id);
}

describe('settings: сборка экранов', () => {
  it('рендерит каждый раздел и отдаёт непустое тело, а не только заголовок', () => {
    const cases = {
      home: {
        settings: {
          verifyNewMembers: true,
          autoRoleId: 'role-novice',
          serviceRoles: [{ roleId: 'role-veteran', amount: 6, unit: 'months' }],
        },
        body: 'Ступеней выслуги: **1**',
      },
      verify: { settings: { verifyNewMembers: true }, body: 'Автоматическое разрешение: **ВКЛЮЧЕНО**' },
      roles: { settings: { autoRoleId: 'role-novice', autoRoleEnabled: true }, body: 'АВТОВЫДАЧА ВКЛЮЧЕНА' },
      service: {
        settings: { serviceRoles: [{ roleId: 'role-veteran', amount: 6, unit: 'months' }] },
        body: 'Срок считается со дня вступления',
      },
      github: {
        settings: { githubReleaseSources: [{ repository: 'owner/one', channelId: 'channel-a', autoEnabled: true }] },
        body: 'Источник 1 из 1',
      },
    };

    for (const [section, { settings, body }] of Object.entries(cases)) {
      const data = render(viewFor(section, guild, settings));
      const text = textOf(data);
      assert.match(text, new RegExp(body.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `${section}: тело экрана потерялось`);
      assert.match(text, /НАСТРОЙКИ СОХРАНЯЮТСЯ АВТОМАТИЧЕСКИ/, `${section}: подпись потерялась`);
      assert.equal(data.accent_color, 0xf2a343, `${section}: акцент темы`);
    }
  });

  it('показывает заголовок раздела в шапке', () => {
    for (const [section, title] of [
      ['home', 'ЦЕНТР УПРАВЛЕНИЯ'],
      ['verify', 'ПОДТВЕРЖДЕНИЕ УЧАСТНИКОВ'],
      ['roles', 'АВТОВЫДАЧА РОЛИ'],
      ['service', 'РОЛИ ЗА ВЫСЛУГУ'],
      ['github', 'РЕЛИЗЫ GITHUB'],
    ]) {
      assert.match(textOf(render(viewFor(section, guild, {}))), new RegExp(title), `${section}: заголовок`);
    }
  });

  it('рендерит пустые состояния разделов без падения', () => {
    assert.match(textOf(render(viewFor('verify', guild, {}))), /выключено/);
    assert.match(textOf(render(viewFor('roles', guild, {}))), /Не выбрана/);
    assert.match(textOf(render(viewFor('service', guild, {}))), /Пока нет настроенных сроков/);
  });
});

describe('settings: экран релизов GitHub', () => {
  it('переносит старую одиночную настройку в один источник и сохраняет канал', () => {
    const settings = {
      githubRepository: 'Flowseal/zapret-discord-youtube',
      githubReleaseChannelId: 'channel-legacy',
      githubReleaseAutoEnabled: true,
    };
    const text = textOf(render(viewFor('github', guild, settings)));

    assert.equal(settings.githubReleaseSources.length, 1);
    assert.equal(settings.githubReleaseSources[0].repository, 'Flowseal/zapret-discord-youtube');
    assert.equal(settings.githubReleaseSources[0].channelId, 'channel-legacy');
    assert.match(text, /channel-legacy/, 'канал из старой настройки виден на экране');
    assert.match(text, /ВКЛЮЧЕНА/);
  });

  it('восстанавливает стандартный источник вместо падения на пустом списке', () => {
    const settings = { githubReleaseSources: [] };
    const text = textOf(render(viewFor('github', guild, settings)));

    assert.equal(settings.githubReleaseSources.length, 1);
    assert.equal(settings.githubReleaseSources[0].repository, DEFAULT_REPOSITORY);
    assert.match(text, /Не выбран/);
  });

  it('показывает данные выбранного источника, а не первого', () => {
    const settings = {
      githubReleaseSources: [
        { repository: 'owner/one', channelId: 'channel-one', autoEnabled: true },
        { repository: 'owner/two', channelId: 'channel-two', autoEnabled: false },
      ],
      githubReleaseSelectedRepository: 'owner/two',
    };
    const data = render(viewFor('github', guild, settings));
    const text = textOf(data);

    assert.match(text, /owner\/two/);
    assert.match(text, /channel-two/);
    assert.match(text, /Источник 2 из 2/);
    assert.match(text, /ВЫКЛЮЧЕНА/);
    assert.doesNotMatch(text, /channel-one/, 'канал другого источника не подмешивается');
  });

  it('блокирует публикацию и авто для источника без канала', () => {
    const data = render(viewFor('github', guild, {
      githubReleaseSources: [{ repository: 'owner/one', channelId: null, autoEnabled: true }],
    }));

    assert.equal(buttonById(data, 'settings:github-latest').disabled, true);
    assert.equal(buttonById(data, 'settings:github-auto-toggle').disabled, true);
  });

  it('разрешает публикацию, когда канал выбран', () => {
    const data = render(viewFor('github', guild, {
      githubReleaseSources: [{ repository: 'owner/one', channelId: 'channel-a', autoEnabled: true }],
    }));

    assert.equal(buttonById(data, 'settings:github-latest').disabled, false);
    assert.equal(buttonById(data, 'settings:github-auto-toggle').disabled, false);
  });

  it('не даёт удалить последний источник', () => {
    const data = render(viewFor('github', guild, {
      githubReleaseSources: [{ repository: 'owner/one', channelId: 'channel-a' }],
    }));

    assert.equal(buttonById(data, 'settings:github-source-remove').disabled, true);
    assert.equal(buttonById(data, 'settings:github-source-add').disabled, false);
  });

  it('укладывает 20 источников в меню и закрывает добавление', () => {
    const settings = {
      githubReleaseSources: Array.from({ length: 20 }, (_, index) => ({
        repository: `owner/repo-${index + 1}`,
        channelId: index % 2 ? `channel-${index}` : null,
        autoEnabled: index % 3 !== 0,
      })),
    };
    const data = render(viewFor('github', guild, settings));
    const select = component(data, (item) => item.type === 3);

    assert.equal(select.options.length, 20, 'опции селекта совпадают с числом источников');
    assert.equal(select.options[0].value, 'owner/repo-1');
    assert.equal(select.options[1].description, 'Канал настроен, авто включена');
    assert.equal(select.options[0].description, 'Канал не выбран');
    assert.equal(buttonById(data, 'settings:github-source-add').disabled, true);
    assert.equal(buttonById(data, 'settings:github-source-remove').disabled, false);
  });

  it('отмечает выбранный источник в меню', () => {
    const data = render(viewFor('github', guild, {
      githubReleaseSources: [
        { repository: 'owner/one', channelId: 'channel-a' },
        { repository: 'owner/two', channelId: 'channel-b' },
      ],
      githubReleaseSelectedRepository: 'owner/two',
    }));
    const select = component(data, (item) => item.type === 3);

    assert.equal(select.options.find((option) => option.default).value, 'owner/two');
  });
});

describe('settings: разделы выслуги и ролей', () => {
  it('сортирует ступени выслуги по возрастанию срока', () => {
    const data = render(viewFor('service', guild, {
      serviceRoles: [
        { roleId: 'role-veteran', amount: 1, unit: 'years' },
        { roleId: 'role-novice', amount: 30, unit: 'days' },
      ],
    }));
    const text = textOf(data);

    assert.ok(text.indexOf('30 дней') < text.indexOf('1 год'), 'короткий срок идёт первым');
  });

  it('пропускает некорректные ступени выслуги', () => {
    const data = render(viewFor('service', guild, {
      serviceRoles: [{ roleId: 'role-veteran', amount: 0, unit: 'days' }],
    }));

    assert.match(textOf(data), /Пока нет настроенных сроков/);
    assert.equal(buttonById(data, 'settings:service-check').disabled, true);
  });

  it('выключает автовыдачу роли, пока роль не выбрана', () => {
    const data = render(viewFor('roles', guild, {}));
    const toggle = buttonById(data, 'settings:auto-toggle');
    const memberSelect = component(data, (item) => item.type === 5);

    assert.equal(toggle.disabled, true);
    assert.equal(memberSelect.disabled, true);
  });
});
