'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { MessageFlags } = require('discord.js');

const { handleSettingsInteraction } = require('../src/settings.js');
const {
  makeContext,
  makeInteraction,
  render,
  textOf,
  tick,
} = require('./helpers.js');

function twoSources(selected = 'owner/two') {
  return {
    githubReleaseSources: [
      { repository: 'owner/one', channelId: 'channel-one', autoEnabled: true },
      { repository: 'owner/two', channelId: 'channel-two', autoEnabled: true },
    ],
    githubReleaseSelectedRepository: selected,
  };
}

describe('settings: открытие панели', () => {
  it('отвечает на команду /settings эфемерной панелью', async () => {
    const context = makeContext({ verifyNewMembers: true });
    const { interaction, state } = makeInteraction({ kind: 'command', commandName: 'settings' });

    await handleSettingsInteraction(interaction, context);

    assert.equal(state.replied.flags, MessageFlags.Ephemeral | MessageFlags.IsComponentsV2);
    assert.match(textOf(render(state.replied)), /ЦЕНТР УПРАВЛЕНИЯ/);
  });

  it('игнорирует чужие customId', async () => {
    const { interaction } = makeInteraction({ kind: 'button', customId: 'help:page:1' });

    const handled = await handleSettingsInteraction(interaction, makeContext({}));

    assert.equal(handled, false);
  });

  it('открывает раздел релизов из главного меню', async () => {
    const context = makeContext({
      githubRepository: 'Timon2306/mimic-discord',
      githubReleaseChannelId: 'channel-legacy',
    });
    const { interaction, state } = makeInteraction({ kind: 'button', customId: 'settings:open:github' });

    await handleSettingsInteraction(interaction, context);

    assert.match(textOf(render(state.updated)), /channel-legacy/);
  });
});

describe('settings: форма источника', () => {
  it('открывает пустое поле при добавлении репозитория', async () => {
    const context = makeContext({
      githubReleaseSources: [{ repository: 'owner/one', channelId: 'channel-one' }],
    });
    const { interaction, state } = makeInteraction({ kind: 'button', customId: 'settings:github-source-add' });

    await handleSettingsInteraction(interaction, context);

    assert.equal(state.modalJson.custom_id, 'settings:github-source-add-modal');
    assert.doesNotMatch(JSON.stringify(state.modalJson), /"value"/, 'новое поле не должно быть заполнено');
  });

  it('подставляет текущий URL при редактировании', async () => {
    const context = makeContext({
      githubReleaseSources: [{ repository: 'owner/one', channelId: 'channel-one' }],
    });
    const { interaction, state } = makeInteraction({ kind: 'button', customId: 'settings:github-source-edit' });

    await handleSettingsInteraction(interaction, context);

    assert.equal(state.modalJson.custom_id, 'settings:github-source-edit-modal');
    assert.match(JSON.stringify(state.modalJson), /https:\/\/github\.com\/owner\/one\/releases/);
  });

  it('не открывает форму, когда достигнут лимит источников', async () => {
    const context = makeContext({
      githubReleaseSources: Array.from({ length: 20 }, (_, index) => ({
        repository: `owner/repo-${index}`,
        channelId: 'channel-a',
      })),
    });
    const { interaction, state } = makeInteraction({ kind: 'button', customId: 'settings:github-source-add' });

    await handleSettingsInteraction(interaction, context);

    assert.equal(state.modal, null);
    assert.match(state.replied.content, /20/);
  });
});

describe('settings: добавление и переименование источника', () => {
  it('добавляет второй репозиторий и делает его выбранным', async () => {
    const settings = {
      githubReleaseSources: [{ repository: 'Timon2306/mimic-discord', channelId: 'channel-one', autoEnabled: true }],
    };
    const context = makeContext(settings);
    const { interaction, state } = makeInteraction({
      kind: 'modal',
      customId: 'settings:github-source-add-modal',
      fieldValues: { 'repository-url': 'https://github.com/Flowseal/zapret-discord-youtube/releases' },
    });

    await handleSettingsInteraction(interaction, context);

    assert.equal(settings.githubReleaseSources.length, 2);
    assert.equal(settings.githubReleaseSources[1].repository, 'Flowseal/zapret-discord-youtube');
    assert.equal(settings.githubReleaseSources[1].channelId, null, 'новый источник ждёт канал');
    assert.equal(settings.githubReleaseSelectedRepository, 'Flowseal/zapret-discord-youtube');
    assert.equal(context.calls.saved, 1);
    assert.match(textOf(render(state.updated)), /Источник 2 из 2/);
  });

  it('выбирает существующий источник вместо дубликата', async () => {
    const settings = twoSources('owner/one');
    const { interaction } = makeInteraction({
      kind: 'modal',
      customId: 'settings:github-source-add-modal',
      fieldValues: { 'repository-url': 'https://github.com/owner/two/releases' },
    });

    await handleSettingsInteraction(interaction, makeContext(settings));

    assert.equal(settings.githubReleaseSources.length, 2, 'дубликат не появился');
    assert.equal(settings.githubReleaseSelectedRepository, 'owner/two');
  });

  it('отклоняет ссылку не на github.com', async () => {
    const settings = { githubReleaseSources: [{ repository: 'owner/one', channelId: 'channel-one' }] };
    const { interaction, state } = makeInteraction({
      kind: 'modal',
      customId: 'settings:github-source-add-modal',
      fieldValues: { 'repository-url': 'https://gitlab.com/owner/repo/releases' },
    });

    await handleSettingsInteraction(interaction, makeContext(settings));

    assert.equal(settings.githubReleaseSources.length, 1);
    assert.match(state.replied.content, /github\.com/);
  });

  it('переносит имя, канал, флаг и курсор при переименовании', async () => {
    const settings = {
      githubReleaseSources: [
        { repository: 'owner/one', channelId: 'channel-one', autoEnabled: true },
        { repository: 'owner/old', channelId: 'channel-two', autoEnabled: false },
      ],
      githubReleaseCursors: { 'owner/old': { releaseId: '42' } },
      githubReleaseSelectedRepository: 'owner/old',
    };
    const { interaction, state } = makeInteraction({
      kind: 'modal',
      customId: 'settings:github-source-edit-modal',
      fieldValues: { 'repository-url': 'https://github.com/owner/renamed/releases' },
    });

    await handleSettingsInteraction(interaction, makeContext(settings));

    const source = settings.githubReleaseSources[1];
    assert.equal(source.repository, 'owner/renamed');
    assert.equal(source.channelId, 'channel-two', 'канал сохранён');
    assert.equal(source.autoEnabled, false, 'флаг авто сохранён');
    assert.equal(settings.githubReleaseSelectedRepository, 'owner/renamed', 'выбор следует за источником');
    assert.equal(settings.githubReleaseCursors['owner/renamed'].releaseId, '42', 'курсор перенесён');
    assert.equal('owner/old' in settings.githubReleaseCursors, false, 'старый курсор удалён');
    assert.match(textOf(render(state.updated)), /Источник 2 из 2/);
  });

  it('не даёт переименовать источник в уже добавленный репозиторий', async () => {
    const settings = { ...twoSources('owner/two') };
    const { interaction, state } = makeInteraction({
      kind: 'modal',
      customId: 'settings:github-source-edit-modal',
      fieldValues: { 'repository-url': 'https://github.com/owner/one/releases' },
    });

    await handleSettingsInteraction(interaction, makeContext(settings));

    assert.equal(settings.githubReleaseSources[1].repository, 'owner/two');
    assert.match(state.replied.content, /уже добавлен/);
  });
});

describe('settings: управление выбранным источником', () => {
  it('переключает выбор источника', async () => {
    const settings = twoSources('owner/one');
    const { interaction, state } = makeInteraction({
      kind: 'string',
      customId: 'settings:github-source-select',
      values: ['owner/two'],
    });

    await handleSettingsInteraction(interaction, makeContext(settings));

    assert.equal(settings.githubReleaseSelectedRepository, 'owner/two');
    assert.match(textOf(render(state.updated)), /Источник 2 из 2/);
  });

  it('пишет канал именно в выбранный источник', async () => {
    const settings = twoSources();
    const { interaction } = makeInteraction({
      kind: 'channel',
      customId: 'settings:github-channel',
      values: ['channel-new'],
    });

    await handleSettingsInteraction(interaction, makeContext(settings));

    assert.equal(settings.githubReleaseSources[1].channelId, 'channel-new');
    assert.equal(settings.githubReleaseSources[0].channelId, 'channel-one', 'другой источник не тронут');
  });

  it('включает и выключает авто только у выбранного источника', async () => {
    const settings = twoSources();
    const context = makeContext(settings);

    await handleSettingsInteraction(
      makeInteraction({ kind: 'button', customId: 'settings:github-auto-toggle' }).interaction,
      context,
    );
    await tick();

    assert.equal(settings.githubReleaseSources[1].autoEnabled, false);
    assert.equal(settings.githubReleaseSources[0].autoEnabled, true, 'другой источник не тронут');
    assert.equal(context.calls.checks.length, 0, 'выключенный источник не опрашивается');

    await handleSettingsInteraction(
      makeInteraction({ kind: 'button', customId: 'settings:github-auto-toggle' }).interaction,
      context,
    );
    await tick();

    assert.equal(settings.githubReleaseSources[1].autoEnabled, true);
    assert.equal(context.calls.checks.at(-1).repository, 'owner/two');
    assert.equal(context.calls.checks.at(-1).channelId, 'channel-two');
  });

  it('отправляет последний релиз выбранного источника в его канал', async () => {
    const context = makeContext(twoSources());
    const { interaction, state } = makeInteraction({ kind: 'button', customId: 'settings:github-latest' });

    await handleSettingsInteraction(interaction, context);

    assert.equal(context.calls.posts.at(-1).repository, 'owner/two');
    assert.equal(context.calls.posts.at(-1).channelId, 'channel-two');
    assert.match(state.edits.at(-1), /v2\.0\.0/);
  });

  it('просит выбрать канал, если его нет', async () => {
    const context = makeContext({
      githubReleaseSources: [{ repository: 'owner/one', channelId: null, autoEnabled: true }],
    });
    const { interaction, state } = makeInteraction({ kind: 'button', customId: 'settings:github-latest' });

    await handleSettingsInteraction(interaction, context);

    assert.equal(context.calls.posts.length, 0);
    assert.match(state.replied.content, /канал/);
  });
});

describe('settings: удаление источника', () => {
  it('удаляет выбранный источник вместе с курсором и переносит выбор', async () => {
    const settings = {
      ...twoSources('owner/one'),
      githubReleaseCursors: { 'owner/one': { releaseId: '1' }, 'owner/two': { releaseId: '2' } },
    };
    const { interaction } = makeInteraction({ kind: 'button', customId: 'settings:github-source-remove' });

    await handleSettingsInteraction(interaction, makeContext(settings));

    assert.equal(settings.githubReleaseSources.length, 1);
    assert.equal(settings.githubReleaseSources[0].repository, 'owner/two');
    assert.equal(settings.githubReleaseSelectedRepository, 'owner/two');
    assert.equal('owner/one' in settings.githubReleaseCursors, false, 'курсор удалённого источника вычищен');
  });

  it('не удаляет последний источник', async () => {
    const settings = { githubReleaseSources: [{ repository: 'owner/one', channelId: 'channel-one' }] };
    const { interaction, state } = makeInteraction({ kind: 'button', customId: 'settings:github-source-remove' });

    await handleSettingsInteraction(interaction, makeContext(settings));

    assert.equal(settings.githubReleaseSources.length, 1);
    assert.match(state.replied.content, /последний/);
  });
});

describe('settings: прочие разделы', () => {
  it('переключает авторазрешение новичкам', async () => {
    const settings = { verifyNewMembers: false };
    const { interaction, state } = makeInteraction({ kind: 'button', customId: 'settings:verify-toggle' });

    await handleSettingsInteraction(interaction, makeContext(settings));

    assert.equal(settings.verifyNewMembers, true);
    assert.match(textOf(render(state.updated)), /ВКЛЮЧЕНО/);
  });

  it('не включает автовыдачу роли без выбранной роли', async () => {
    const { interaction, state } = makeInteraction({ kind: 'button', customId: 'settings:auto-toggle' });

    await handleSettingsInteraction(interaction, makeContext({}));

    assert.match(state.replied.content, /роль/);
  });

  it('не включает автовыдачу выслуги без ступеней', async () => {
    const { interaction, state } = makeInteraction({ kind: 'button', customId: 'settings:service-auto-toggle' });

    await handleSettingsInteraction(interaction, makeContext({ serviceRoles: [] }));

    assert.match(state.replied.content, /ступень/);
  });

  it('отклоняет ступень выслуги сверх лимита времени', async () => {
    const { interaction, state } = makeInteraction({
      kind: 'modal',
      customId: 'settings:service-duration',
      fieldValues: { amount: '99999', unit: ['days'] },
    });

    await handleSettingsInteraction(interaction, makeContext({}));

    assert.match(state.replied.content, /допустимое количество/);
  });

  it('ограничивает количество ступеней выслуги', async () => {
    const settings = {
      serviceRoles: Array.from({ length: 25 }, (_, index) => ({
        roleId: `role-${index}`,
        amount: index + 1,
        unit: 'days',
      })),
    };
    const { interaction, state } = makeInteraction({
      kind: 'role',
      customId: 'settings:service-role:add:1:days',
      values: ['role-veteran'],
    });

    await handleSettingsInteraction(interaction, makeContext(settings));

    assert.equal(settings.serviceRoles.length, 25);
    assert.match(state.replied.content, /25/);
  });
});
