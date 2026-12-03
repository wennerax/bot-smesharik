const { EmbedBuilder } = require('discord.js');

const DEFAULT_REPOSITORY = 'Timon2306/mimic-discord';
const DEFAULT_RELEASES_URL = `https://github.com/${DEFAULT_REPOSITORY}/releases`;
const POLL_INTERVAL = 10 * 60 * 1000;
const MAX_TRACKED_REPOSITORIES = 20;
const USER_AGENT = 'Squad-Smeshariki-Discord-Bot';

let channelCache;
const activePolls = new Set();

function repositoryDisplayName(repository) {
  const name = String(repository ?? '').split('/')[1];
  return name || 'GitHub';
}

function releaseTitle(release, repository) {
  const tag = (release.tag_name ?? '').trim();
  const rawName = (release.name ?? '').trim();
  const withoutTag = (tag ? rawName.replace(tag, '') : rawName).trim();

  if (!withoutTag || /^v?[\s.]*$/i.test(withoutTag)) {
    return repositoryDisplayName(repository);
  }
  return withoutTag;
}

function releaseEmbed(release, repository) {
  return new EmbedBuilder()
    .setColor(0xf2a343)
    .setAuthor({ name: 'НОВЫЙ РЕЛИЗ' })
    .setTitle(releaseTitle(release, repository))
    .setURL(release.html_url)
    .setDescription(`Версия **${release.tag_name}**`);
}

function parseGitHubReleasesUrl(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com') return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length < 3 || parts[2] !== 'releases') return null;

  const [owner, repository] = parts;
  if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repository)) return null;
  return `${owner}/${repository.replace(/\.git$/i, '')}`;
}

function ensureGithubReleaseSources(guildConfig) {
  if (!Array.isArray(guildConfig.githubReleaseSources) || guildConfig.githubReleaseSources.length === 0) {
    guildConfig.githubReleaseSources = [{
      repository: guildConfig.githubRepository || DEFAULT_REPOSITORY,
      channelId: guildConfig.githubReleaseChannelId || null,
      autoEnabled: guildConfig.githubReleaseAutoEnabled !== false,
    }];
  }
  return guildConfig.githubReleaseSources;
}

function getSelectedGithubReleaseSource(guildConfig) {
  const sources = ensureGithubReleaseSources(guildConfig);
  return sources.find((source) => source.repository === guildConfig.githubReleaseSelectedRepository)
    || sources[0]
    || null;
}

function getGithubReleaseSettings(config, guildId) {
  const guildConfig = config[guildId] ?? (config[guildId] = {});
  const source = getSelectedGithubReleaseSource(guildConfig);
  return {
    repository: source?.repository || DEFAULT_REPOSITORY,
    channelId: source?.channelId || null,
    autoEnabled: source?.autoEnabled !== false,
  };
}

function getReleaseCursor(config, guildId, repository) {
  return config[guildId]?.githubReleaseCursors?.[repository];
}

function setReleaseCursor(config, guildId, repository, release) {
  const guildConfig = config[guildId] ?? (config[guildId] = {});
  guildConfig.githubReleaseCursors ??= {};
  guildConfig.githubReleaseCursors[repository] = {
    releaseId: String(release.id),
    publishedAt: release.published_at,
  };
}

function apiReleasesUrl(repository) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    throw new Error('Invalid GitHub repository identifier');
  }
  return `https://api.github.com/repos/${repository}/releases?per_page=100`;
}

async function getReleaseChannel(client, channelId) {
  if (channelCache?.id === channelId) return channelCache;

  const channel = await client.channels.fetch(channelId);
  if (!channel || typeof channel.send !== 'function') {
    throw new Error(`Discord channel ${channelId} is unavailable or cannot receive messages`);
  }
  channelCache = channel;
  return channel;
}

async function fetchPublishedReleases(fetchImpl, repository) {
  const response = await fetchImpl(apiReleasesUrl(repository), {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': USER_AGENT,
      'X-GitHub-Api-Version': '2022-11-28',
    },
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`GitHub API returned ${response.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`);
  }

  const data = await response.json();
  if (!Array.isArray(data)) throw new Error('GitHub API returned an invalid releases list');

  return data
    .filter((release) => !release.draft && release.published_at && release.html_url)
    .sort((left, right) => Date.parse(right.published_at) - Date.parse(left.published_at));
}

async function sendRelease(client, release, channelId, repository) {
  const channel = await getReleaseChannel(client, channelId);
  await channel.send({
    embeds: [releaseEmbed(release, repository)],
    allowedMentions: { parse: [] },
  });
}

async function checkForGithubReleases({
  client,
  config,
  saveConfig,
  fetchImpl = globalThis.fetch,
  guildId = process.env.GUILD_ID,
  repository = getGithubReleaseSettings(config, guildId).repository,
  channelId = getGithubReleaseSettings(config, guildId).channelId,
}) {
  if (!channelId) return { skipped: 'release channel is not configured' };
  const pollKey = `${guildId}:${repository}`;
  if (activePolls.has(pollKey)) return { skipped: 'poll already running' };
  activePolls.add(pollKey);

  try {
    const releases = await fetchPublishedReleases(fetchImpl, repository);
    if (releases.length === 0) return { baseline: false, posted: 0 };

    const latest = releases[0];
    const cursor = getReleaseCursor(config, guildId, repository);
    if (!cursor?.releaseId) {
      setReleaseCursor(config, guildId, repository, latest);
      await saveConfig();
      console.info(`[github-releases] Baseline saved: ${repository} ${latest.tag_name}`);
      return { baseline: true, posted: 0 };
    }

    const cursorIndex = releases.findIndex((release) => String(release.id) === cursor.releaseId);
    const newReleases = cursorIndex >= 0
      ? releases.slice(0, cursorIndex).reverse()
      : releases
        .filter((release) => Date.parse(release.published_at) > Date.parse(cursor.publishedAt || 0))
        .reverse();

    if (newReleases.length === 0) return { baseline: false, posted: 0 };

    let posted = 0;
    for (const release of newReleases) {
      await sendRelease(client, release, channelId, repository);
      setReleaseCursor(config, guildId, repository, release);
      await saveConfig();
      posted += 1;
      console.info(`[github-releases] Posted ${repository} ${release.tag_name} to ${channelId}`);
    }

    return { baseline: false, posted };
  } finally {
    activePolls.delete(pollKey);
  }
}

async function postLatestGithubRelease({
  client,
  config,
  saveConfig,
  fetchImpl = globalThis.fetch,
  guildId = process.env.GUILD_ID,
  repository = getGithubReleaseSettings(config, guildId).repository,
  channelId = getGithubReleaseSettings(config, guildId).channelId,
}) {
  if (!channelId) return { posted: false, reason: 'release channel is not configured' };
  const pollKey = `${guildId}:${repository}`;
  if (activePolls.has(pollKey)) return { skipped: 'release check already running' };
  activePolls.add(pollKey);

  try {
    const [latest] = await fetchPublishedReleases(fetchImpl, repository);
    if (!latest) return { posted: false, reason: 'no published releases found' };

    await sendRelease(client, latest, channelId, repository);
    setReleaseCursor(config, guildId, repository, latest);
    await saveConfig();
    console.info(`[github-releases] Manually posted ${repository} ${latest.tag_name} to ${channelId}`);
    return { posted: true, release: latest };
  } finally {
    activePolls.delete(pollKey);
  }
}

function startGithubReleaseWatcher(client, config, saveConfig, guildId = process.env.GUILD_ID) {
  const poll = () => {
    const guildConfig = config[guildId] ?? {};
    for (const source of ensureGithubReleaseSources(guildConfig)) {
      if (source.autoEnabled === false || !source.channelId) continue;
      void checkForGithubReleases({
        client,
        config,
        saveConfig,
        guildId,
        repository: source.repository,
        channelId: source.channelId,
      }).catch((error) => {
        console.error(`[github-releases] Poll failed for ${source.repository}:`, error.message);
      });
    }
  };

  poll();
  const timer = setInterval(poll, POLL_INTERVAL);
  timer.unref?.();
  return timer;
}

module.exports = {
  DEFAULT_RELEASES_URL,
  DEFAULT_REPOSITORY,
  MAX_TRACKED_REPOSITORIES,
  POLL_INTERVAL,
  checkForGithubReleases,
  ensureGithubReleaseSources,
  getGithubReleaseSettings,
  getSelectedGithubReleaseSource,
  parseGitHubReleasesUrl,
  postLatestGithubRelease,
  startGithubReleaseWatcher,
};
