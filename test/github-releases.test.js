'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_REPOSITORY,
  checkForGithubReleases,
  ensureGithubReleaseSources,
  getGithubReleaseSettings,
  getSelectedGithubReleaseSource,
  parseGitHubReleasesUrl,
  postLatestGithubRelease,
  startGithubReleaseWatcher,
} = require('../src/github-releases.js');
const {
  fakeRelease,
  fakeReleasesResponse,
  makeRecordingClient,
  nextChannelId,
  tick,
} = require('./helpers.js');

const GUILD_ID = 'guild-1';
const ZAPRET = 'Flowseal/zapret-discord-youtube';

function settle(ms = 40) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postLatest(repository, release, overrides = {}) {
  const { client, sent } = makeRecordingClient();
  const config = { [GUILD_ID]: {} };

  const result = await postLatestGithubRelease({
    client,
    config,
    saveConfig: async () => {},
    fetchImpl: fakeReleasesResponse([release]),
    guildId: GUILD_ID,
    repository,
    channelId: nextChannelId(),
    ...overrides,
  });

  assert.equal(result.posted, true, 'релиз должен отправиться');
  return sent.at(-1);
}

describe('github-releases: разбор ссылки', () => {
  it('принимает страницу Releases публичного репозитория', () => {
    assert.equal(parseGitHubReleasesUrl('https://github.com/Flowseal/zapret-discord-youtube/releases'), ZAPRET);
    assert.equal(parseGitHubReleasesUrl('https://github.com/Flowseal/zapret-discord-youtube/releases/'), ZAPRET);
    assert.equal(parseGitHubReleasesUrl('https://github.com/owner/repo/releases/tag/v1.0.0'), 'owner/repo');
    assert.equal(parseGitHubReleasesUrl('  https://github.com/owner/repo.git/releases  '), 'owner/repo');
  });

  it('отклоняет всё, что не ведёт на страницу releases', () => {
    assert.equal(parseGitHubReleasesUrl('https://gitlab.com/owner/repo/releases'), null);
    assert.equal(parseGitHubReleasesUrl('http://github.com/owner/repo/releases'), null);
    assert.equal(parseGitHubReleasesUrl('https://github.com/owner/repo'), null);
    assert.equal(parseGitHubReleasesUrl('https://github.com/owner/repo/issues'), null);
    assert.equal(parseGitHubReleasesUrl('не ссылка'), null);
    assert.equal(parseGitHubReleasesUrl(''), null);
  });
});

describe('github-releases: список источников', () => {
  it('переносит старую одиночную настройку в один источник', () => {
    const config = {
      githubRepository: ZAPRET,
      githubReleaseChannelId: 'channel-legacy',
      githubReleaseAutoEnabled: false,
    };

    const sources = ensureGithubReleaseSources(config);

    assert.equal(sources.length, 1);
    assert.deepEqual(sources[0], {
      repository: ZAPRET,
      channelId: 'channel-legacy',
      autoEnabled: false,
    });
  });

  it('восстанавливает стандартный источник из пустого списка', () => {
    const config = { githubReleaseSources: [] };

    const sources = ensureGithubReleaseSources(config);

    assert.equal(sources.length, 1);
    assert.equal(sources[0].repository, DEFAULT_REPOSITORY);
    assert.equal(sources[0].channelId, null);
    assert.equal(sources[0].autoEnabled, true);
  });

  it('не перезаписывает уже настроенные источники', () => {
    const existing = [{ repository: 'owner/one', channelId: 'channel-a', autoEnabled: true }];
    const config = { githubReleaseSources: existing };

    assert.equal(ensureGithubReleaseSources(config), existing, 'тот же массив, без копирования');
  });

  it('выбирает отмеченный источник и падает на первый', () => {
    const config = {
      githubReleaseSources: [
        { repository: 'owner/one', channelId: 'channel-a' },
        { repository: 'owner/two', channelId: 'channel-b' },
      ],
    };

    assert.equal(getSelectedGithubReleaseSource(config).repository, 'owner/one');

    config.githubReleaseSelectedRepository = 'owner/two';
    assert.equal(getSelectedGithubReleaseSource(config).repository, 'owner/two');

    config.githubReleaseSelectedRepository = 'owner/removed';
    assert.equal(getSelectedGithubReleaseSource(config).repository, 'owner/one', 'удалённый выбор откатывается');
  });

  it('отдаёт настройки выбранного источника наружу', () => {
    const config = {
      [GUILD_ID]: {
        githubReleaseSources: [
          { repository: 'owner/one', channelId: 'channel-a', autoEnabled: true },
          { repository: 'owner/two', channelId: 'channel-b', autoEnabled: false },
        ],
        githubReleaseSelectedRepository: 'owner/two',
      },
    };

    assert.deepEqual(getGithubReleaseSettings(config, GUILD_ID), {
      repository: 'owner/two',
      channelId: 'channel-b',
      autoEnabled: false,
    });
  });
});

describe('github-releases: заголовок embed', () => {
  it('пишет имя репозитория, когда название релиза совпадает с тегом', async () => {
    const posted = await postLatest(ZAPRET, fakeRelease({ name: '2.0.0', tag_name: '2.0.0' }));

    assert.equal(posted.title, 'zapret-discord-youtube');
    assert.equal(posted.description, 'Версия **2.0.0**');
    assert.equal(posted.embed.author.name, 'НОВЫЙ РЕЛИЗ');
    assert.deepEqual(posted.allowedMentions, { parse: [] });
  });

  it('пишет имя репозитория, когда названия нет', async () => {
    const posted = await postLatest(ZAPRET, fakeRelease({ name: null }));

    assert.equal(posted.title, 'zapret-discord-youtube');
  });

  it('не оставляет огрызок «v» от названия релиза', async () => {
    const posted = await postLatest(ZAPRET, fakeRelease({ name: 'v2.0.0', tag_name: '2.0.0' }));

    assert.equal(posted.title, 'zapret-discord-youtube');
  });

  it('сохраняет осмысленное название релиза', async () => {
    assert.equal((await postLatest(ZAPRET, fakeRelease({ name: 'Hotfix 2.0.0' }))).title, 'Hotfix');
    assert.equal((await postLatest(ZAPRET, fakeRelease({ name: 'Обход блокировок' }))).title, 'Обход блокировок');
  });

  it('подписывает пост каждого источника своим репозиторием', async () => {
    const mimic = await postLatest('Timon2306/mimic-discord', fakeRelease({ tag_name: '1.4.2', name: '1.4.2' }));

    assert.equal(mimic.title, 'mimic-discord');
    assert.equal(mimic.description, 'Версия **1.4.2**');
  });

  it('укладывает длинное имя репозитория в лимит Discord', async () => {
    const posted = await postLatest(`owner/${'a'.repeat(100)}`, fakeRelease({ name: null }));

    assert.equal(posted.title, 'a'.repeat(100));
    assert.ok(posted.title.length <= 256);
  });
});

describe('github-releases: автоотправка', () => {
  it('первый запуск запоминает релиз без рассылки старых', async () => {
    const { client, sent } = makeRecordingClient();
    const config = { [GUILD_ID]: {} };

    const result = await checkForGithubReleases({
      client,
      config,
      saveConfig: async () => {},
      fetchImpl: fakeReleasesResponse([fakeRelease({ id: 7, tag_name: '2.0.0' })]),
      guildId: GUILD_ID,
      repository: ZAPRET,
      channelId: nextChannelId(),
    });

    assert.equal(result.baseline, true);
    assert.equal(result.posted, 0);
    assert.equal(sent.length, 0, 'старые релизы не отправляются');
    assert.equal(config[GUILD_ID].githubReleaseCursors[ZAPRET].releaseId, '7');
  });

  it('отправляет только новые релизы в хронологическом порядке', async () => {
    const { client, sent } = makeRecordingClient();
    const config = {
      [GUILD_ID]: {
        githubReleaseCursors: { [ZAPRET]: { releaseId: '1', publishedAt: '2026-01-01T00:00:00Z' } },
      },
    };

    const result = await checkForGithubReleases({
      client,
      config,
      saveConfig: async () => {},
      fetchImpl: fakeReleasesResponse([
        fakeRelease({ id: 3, tag_name: '3.0.0', name: '3.0.0', published_at: '2026-03-01T00:00:00Z' }),
        fakeRelease({ id: 2, tag_name: '2.0.0', name: '2.0.0', published_at: '2026-02-01T00:00:00Z' }),
        fakeRelease({ id: 1, tag_name: '1.0.0', name: '1.0.0', published_at: '2026-01-01T00:00:00Z' }),
      ]),
      guildId: GUILD_ID,
      repository: ZAPRET,
      channelId: nextChannelId(),
    });

    assert.equal(result.posted, 2);
    assert.deepEqual(sent.map((item) => item.description), ['Версия **2.0.0**', 'Версия **3.0.0**']);
    assert.deepEqual(sent.map((item) => item.title), ['zapret-discord-youtube', 'zapret-discord-youtube']);
    assert.equal(config[GUILD_ID].githubReleaseCursors[ZAPRET].releaseId, '3');
  });

  it('пропускает черновики и релизы без даты публикации', async () => {
    const { client, sent } = makeRecordingClient();

    const result = await checkForGithubReleases({
      client,
      config: { [GUILD_ID]: {} },
      saveConfig: async () => {},
      fetchImpl: fakeReleasesResponse([
        fakeRelease({ id: 1, draft: true }),
        fakeRelease({ id: 2, published_at: null }),
      ]),
      guildId: GUILD_ID,
      repository: ZAPRET,
      channelId: nextChannelId(),
    });

    assert.equal(result.posted, 0);
    assert.equal(sent.length, 0);
  });

  it('не работает без канала', async () => {
    const { client } = makeRecordingClient();

    const result = await checkForGithubReleases({
      client,
      config: { [GUILD_ID]: {} },
      saveConfig: async () => {},
      fetchImpl: fakeReleasesResponse([fakeRelease()]),
      guildId: GUILD_ID,
      repository: ZAPRET,
      channelId: null,
    });

    assert.match(result.skipped, /channel/);
  });

  it('досылает релизы по дате, если прошлый курсор исчез из списка', async () => {
    const { client, sent } = makeRecordingClient();

    const result = await checkForGithubReleases({
      client,
      config: {
        [GUILD_ID]: {
          githubReleaseCursors: { [ZAPRET]: { releaseId: '404', publishedAt: '2026-01-15T00:00:00Z' } },
        },
      },
      saveConfig: async () => {},
      fetchImpl: fakeReleasesResponse([
        fakeRelease({ id: 9, tag_name: '3.0.0', published_at: '2026-02-01T00:00:00Z' }),
        fakeRelease({ id: 8, tag_name: '2.0.0', published_at: '2026-01-01T00:00:00Z' }),
      ]),
      guildId: GUILD_ID,
      repository: ZAPRET,
      channelId: nextChannelId(),
    });

    assert.equal(result.posted, 1);
    assert.equal(sent[0].description, 'Версия **3.0.0**');
  });
});

describe('github-releases: watcher', () => {
  it('обходит включённые источники и пропускает выключенные и без канала', async () => {
    const { client } = makeRecordingClient();
    const requested = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      requested.push(url);
      return { ok: true, json: async () => [] };
    };

    try {
      const config = {
        [GUILD_ID]: {
          githubReleaseSources: [
            { repository: 'owner/active', channelId: nextChannelId(), autoEnabled: true },
            { repository: 'owner/disabled', channelId: nextChannelId(), autoEnabled: false },
            { repository: 'owner/no-channel', channelId: null, autoEnabled: true },
          ],
        },
      };

      const timer = startGithubReleaseWatcher(client, config, async () => {}, GUILD_ID);
      await settle();
      clearInterval(timer);

      assert.equal(requested.length, 1, 'опрашивается ровно один включённый источник');
      assert.match(requested[0], /repos\/owner\/active\/releases/);
      assert.equal(typeof timer.unref, 'function', 'таймер не держит процесс');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('не падает, если настройки сервера ещё пустые', async () => {
    const { client } = makeRecordingClient();
    const requested = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      requested.push(url);
      return { ok: true, json: async () => [] };
    };

    try {
      const timer = startGithubReleaseWatcher(client, {}, async () => {}, GUILD_ID);
      await settle();
      clearInterval(timer);

      assert.equal(requested.length, 0, 'источник без канала не опрашивается');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('опрашивает каждый источник отдельным запросом', async () => {
    const { client } = makeRecordingClient();
    const requested = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      requested.push(url);
      return { ok: true, json: async () => [] };
    };

    try {
      const config = {
        [GUILD_ID]: {
          githubReleaseSources: [
            { repository: 'owner/one', channelId: nextChannelId(), autoEnabled: true },
            { repository: 'owner/two', channelId: nextChannelId(), autoEnabled: true },
          ],
        },
      };

      const timer = startGithubReleaseWatcher(client, config, async () => {}, GUILD_ID);
      await settle();
      clearInterval(timer);

      assert.equal(requested.length, 2);
      assert.ok(requested.some((url) => url.includes('owner/one')));
      assert.ok(requested.some((url) => url.includes('owner/two')));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
