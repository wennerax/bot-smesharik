const { EmbedBuilder } = require('discord.js');

const REPOSITORY = 'Timon2306/mimic-discord';
const DEFAULT_CHANNEL_ID = '1288246331671974001';
const POLL_INTERVAL = 10 * 60 * 1000;
const RELEASES_URL = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=100`;
const USER_AGENT = 'Squad-Smeshariki-Discord-Bot';

let channelCache;
let pollInProgress = false;

function releaseEmbed(release) {
  const releaseName = (release.name || REPOSITORY.split('/')[1])
    .replace(release.tag_name, '')
    .trim() || REPOSITORY.split('/')[1];

  return new EmbedBuilder()
    .setColor(0xf2a343)
    .setAuthor({ name: 'НОВЫЙ РЕЛИЗ' })
    .setTitle(releaseName)
    .setURL(release.html_url)
    .setDescription(`Версия **${release.tag_name}**`);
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

async function fetchPublishedReleases(fetchImpl) {
  const response = await fetchImpl(RELEASES_URL, {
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

async function sendRelease(client, release, channelId) {
  const channel = await getReleaseChannel(client, channelId);
  await channel.send({
    embeds: [releaseEmbed(release)],
    allowedMentions: { parse: [] },
  });
}

async function checkForGithubReleases({
  client,
  config,
  saveConfig,
  fetchImpl = globalThis.fetch,
  channelId = process.env.GITHUB_RELEASE_CHANNEL_ID || DEFAULT_CHANNEL_ID,
}) {
  if (pollInProgress) return { skipped: 'poll already running' };
  pollInProgress = true;

  try {
    const releases = await fetchPublishedReleases(fetchImpl);
    if (releases.length === 0) return { baseline: false, posted: 0 };

    const latest = releases[0];
    const cursor = config.githubReleaseCursor;
    if (!cursor?.releaseId) {
      config.githubReleaseCursor = {
        releaseId: String(latest.id),
        publishedAt: latest.published_at,
      };
      await saveConfig();
      console.info(`[github-releases] Baseline saved: ${REPOSITORY} ${latest.tag_name}`);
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
      await sendRelease(client, release, channelId);
      config.githubReleaseCursor = {
        releaseId: String(release.id),
        publishedAt: release.published_at,
      };
      await saveConfig();
      posted += 1;
      console.info(`[github-releases] Posted ${REPOSITORY} ${release.tag_name} to ${channelId}`);
    }

    return { baseline: false, posted };
  } finally {
    pollInProgress = false;
  }
}

async function postLatestGithubRelease({
  client,
  config,
  saveConfig,
  fetchImpl = globalThis.fetch,
  channelId = process.env.GITHUB_RELEASE_CHANNEL_ID || DEFAULT_CHANNEL_ID,
}) {
  if (pollInProgress) return { skipped: 'release check already running' };
  pollInProgress = true;

  try {
    const [latest] = await fetchPublishedReleases(fetchImpl);
    if (!latest) return { posted: false, reason: 'no published releases found' };

    await sendRelease(client, latest, channelId);
    config.githubReleaseCursor = {
      releaseId: String(latest.id),
      publishedAt: latest.published_at,
    };
    await saveConfig();
    console.info(`[github-releases] Manually posted ${REPOSITORY} ${latest.tag_name} to ${channelId}`);
    return { posted: true, release: latest };
  } finally {
    pollInProgress = false;
  }
}

function startGithubReleaseWatcher(client, config, saveConfig, guildId = process.env.GUILD_ID) {
  const poll = () => {
    if (config[guildId]?.githubReleaseAutoEnabled === false) return;
    void checkForGithubReleases({ client, config, saveConfig }).catch((error) => {
      console.error('[github-releases] Poll failed:', error.message);
    });
  };

  poll();
  const timer = setInterval(poll, POLL_INTERVAL);
  timer.unref?.();
  return timer;
}

module.exports = {
  DEFAULT_CHANNEL_ID,
  POLL_INTERVAL,
  REPOSITORY,
  checkForGithubReleases,
  postLatestGithubRelease,
  startGithubReleaseWatcher,
};
