'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { EmbedBuilder } = require('discord.js');

const DATA_PATH = path.join(__dirname, '..', 'data', 'voice-time.json');

// Bold unicode digits: 0-9
const BOLD_DIGITS = ['𝟬', '𝟭', '𝟮', '𝟯', '𝟰', '𝟱', '𝟲', '𝟳', '𝟴', '𝟵'];
const BOLD_BAR = '𝗕𝗔𝗥';

function toBoldDigits(str) {
  return String(str).split('').map((ch) =>
    ch >= '0' && ch <= '9' ? BOLD_DIGITS[Number(ch)] : ch,
  ).join('');
}

function extractChannelNumber(channelName) {
  const match = channelName.match(/(\d+)/);
  return match ? match[1] : null;
}

function formatDate(ts) {
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}

function formatDateTime(ts) {
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const HH = String(d.getHours()).padStart(2, '0');
  const MM = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()} ${HH}:${MM}`;
}

function buildRoleName(channelNumber, milestone, rank, achievedAt) {
  const boldNum = toBoldDigits(channelNumber);
  return `[🏆] 🥇WR [${BOLD_BAR} ${boldNum}] ${milestone} часов / ${formatDate(achievedAt)} | #${rank}`;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpColor(c1, c2, t) {
  const r = Math.round(lerp(c1[0], c2[0], t));
  const g = Math.round(lerp(c1[1], c2[1], t));
  const b = Math.round(lerp(c1[2], c2[2], t));
  return (r << 16) | (g << 8) | b;
}

function getMilestoneColor(milestone) {
  const anchors = [
    { h: 0,   color: [205, 127, 50] },   // bronze
    { h: 50,  color: [192, 192, 192] },  // silver
    { h: 100, color: [255, 215, 0] },    // gold
    { h: 200, color: [229, 228, 226] },  // diamond
    { h: 300, color: [224, 17, 95] },    // ruby
    { h: 400, color: [80, 200, 120] },   // emerald
    { h: 500, color: [138, 43, 226] },   // purple
  ];

  if (milestone <= 0) return lerpColor(anchors[0].color, anchors[0].color, 0);
  if (milestone >= anchors[anchors.length - 1].h) {
    return lerpColor(
      anchors[anchors.length - 1].color,
      anchors[anchors.length - 1].color,
      0,
    );
  }

  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (milestone >= a.h && milestone <= b.h) {
      const t = (milestone - a.h) / (b.h - a.h);
      return lerpColor(a.color, b.color, t);
    }
  }

  return 0xFFFFFF;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Data model
//
// voiceData[guildId] = {
//   enabled: bool,
//   trackedChannelIds: [channelId, ...],
//   notificationChannelId: string|null,
//
//   channels: {
//     [channelId]: {
//       totalMs: number,       // accumulated active time (someone present)
//       activeAt: number|null, // timestamp when channel became non-empty; null = empty
//       lastMilestone: number, // last milestone (hours) for which roles were issued
//       milestoneAchievedAt: number|null,
//     }
//   }
// }
// ---------------------------------------------------------------------------

let voiceData = {};
let dataWrite = Promise.resolve();
let voiceTimeInitialized = false;

async function loadVoiceTime() {
  try {
    voiceData = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
    migrateLegacyData();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    voiceData = {};
  }
}

/**
 * Migrate old per-member data format to per-channel format.
 * Old: guildData.members[userId][channelId] = { totalMs, joinedAt, lastMilestone }
 * New: guildData.channels[channelId] = { totalMs, activeAt, lastMilestone }
 *
 * Migration: sum up all member totalMs per channel to get channel totalMs.
 * Take max lastMilestone across members as channel's lastMilestone.
 */
function migrateLegacyData() {
  for (const guildData of Object.values(voiceData)) {
    if (!guildData.members) continue;
    guildData.channels ??= {};

    for (const [userId, channels] of Object.entries(guildData.members)) {
      for (const [channelId, memberData] of Object.entries(channels)) {
        if (!memberData || typeof memberData !== 'object') continue;
        const ch = guildData.channels[channelId] ??= {
          totalMs: 0,
          activeAt: null,
          lastMilestone: 0,
          milestoneAchievedAt: null,
        };
        // Sum individual times — not accurate but gives a floor
        ch.totalMs += memberData.totalMs ?? 0;
        if ((memberData.lastMilestone ?? 0) > ch.lastMilestone) {
          ch.lastMilestone = memberData.lastMilestone;
          ch.milestoneAchievedAt = memberData.milestoneAchievedAt ?? null;
        }
      }
    }

    // Keep members for reference but mark migration done
    delete guildData.members;
    console.log('[voice-time] Migrated legacy member data to channel model');
  }
}

function saveVoiceTime() {
  dataWrite = dataWrite.then(async () => {
    await fs.mkdir(path.dirname(DATA_PATH), { recursive: true });
    await fs.writeFile(DATA_PATH, `${JSON.stringify(voiceData, null, 2)}\n`, 'utf8');
  });
  return dataWrite;
}

function getGuildVoiceData(guildId) {
  voiceData[guildId] ??= {
    enabled: false,
    trackedChannelIds: [],
    notificationChannelId: null,
    channels: {},
  };
  return voiceData[guildId];
}

function getChannelData(guildData, channelId) {
  guildData.channels ??= {};
  guildData.channels[channelId] ??= {
    totalMs: 0,
    activeAt: null,
    lastMilestone: 0,
    milestoneAchievedAt: null,
  };
  return guildData.channels[channelId];
}

/** Effective total ms for a channel including current active session */
function effectiveMs(ch) {
  return ch.totalMs + (ch.activeAt ? Date.now() - ch.activeAt : 0);
}

// ---------------------------------------------------------------------------
// Role helpers
// ---------------------------------------------------------------------------

function isVoiceTimeRole(roleName, channelNumber, milestone) {
  const boldNum = toBoldDigits(channelNumber);
  if (roleName.startsWith(`[🏆] 🥇WR [${BOLD_BAR} ${boldNum}]`)
    && roleName.includes(`${milestone} часов`)) return true;
  // legacy plain-text format
  if (/^\[🏆\].*\[BAR\s+/.test(roleName)
    && roleName.includes(channelNumber)
    && roleName.includes(`${milestone} часов`)) return true;
  return false;
}

function findVoiceTimeRoleOnMember(member, channelNumber) {
  const boldNum = toBoldDigits(channelNumber);
  const newPrefix = `[🏆] 🥇WR [${BOLD_BAR} ${boldNum}]`;
  const legacyRe = new RegExp(`^\\[🏆\\].*\\[BAR\\s+${channelNumber}\\]`);
  for (const role of member.roles.cache.values()) {
    if (role.name.startsWith(newPrefix) || legacyRe.test(role.name)) return role;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rank — global across all channels: rank = position by milestone achieved
// (earlier date → lower rank number = better)
// ---------------------------------------------------------------------------

/**
 * Build a global ranking: for each channel, what rank does its milestone have?
 * Rank is determined by milestoneAchievedAt ascending (earlier = #1).
 * Returns Map: channelId → rank (integer, 1-based)
 */
function computeChannelRanks(guildData) {
  const entries = [];
  for (const [channelId, ch] of Object.entries(guildData.channels ?? {})) {
    if (ch.lastMilestone <= 0 || !ch.milestoneAchievedAt) continue;
    entries.push({ channelId, achievedAt: ch.milestoneAchievedAt });
  }
  entries.sort((a, b) => a.achievedAt - b.achievedAt);
  const ranks = new Map();
  for (let i = 0; i < entries.length; i++) {
    ranks.set(entries[i].channelId, i + 1);
  }
  return ranks;
}

// ---------------------------------------------------------------------------
// Milestone check & role award
// ---------------------------------------------------------------------------

/**
 * Check if channel reached a new milestone and award roles to everyone present.
 * Also called manually (fullRescan) for channels with people sitting in them.
 */
async function checkChannelMilestone(client, guildId, channelId) {
  const guildData = getGuildVoiceData(guildId);
  const ch = getChannelData(guildData, channelId);

  const totalHours = effectiveMs(ch) / 3_600_000;
  const milestone = Math.floor(totalHours / 50) * 50;

  if (milestone === 0 || milestone <= ch.lastMilestone) return;

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  const channel = guild.channels.cache.get(channelId);
  if (!channel?.isVoiceBased?.()) return;

  const channelNumber = extractChannelNumber(channel.name);
  if (!channelNumber) return;

  // Who is in the channel right now
  const presentMembers = [...channel.members.values()].filter((m) => !m.user.bot);
  if (presentMembers.length === 0) return;

  const achievedAt = Date.now();

  // Update channel data
  ch.lastMilestone = milestone;
  ch.milestoneAchievedAt = achievedAt;
  await saveVoiceTime();

  // Compute rank for this channel
  const ranks = computeChannelRanks(guildData);
  const rank = ranks.get(channelId) ?? 1;

  const roleName = buildRoleName(channelNumber, milestone, rank, achievedAt);
  const color = getMilestoneColor(milestone);

  // Create the new shared role
  let newRole;
  try {
    newRole = await guild.roles.create({ name: roleName, color, reason: 'Voice time milestone' });
  } catch (error) {
    console.warn(`[voice-time] Could not create role "${roleName}":`, error.message);
    return;
  }

  // Award to everyone present, remove old role
  const mentions = [];
  for (const member of presentMembers) {
    // Remove old voice-time role for this channel if any
    const oldRole = findVoiceTimeRoleOnMember(member, channelNumber);
    if (oldRole && oldRole.id !== newRole.id) {
      try {
        await member.roles.remove(oldRole, 'Upgrading voice time milestone role');
        // Delete only if no one else has it
        const stillUsed = guild.members.cache.some(
          (m) => m.id !== member.id && m.roles.cache.has(oldRole.id),
        );
        if (!stillUsed) await oldRole.delete('Voice time milestone upgraded').catch(() => {});
      } catch (error) {
        console.warn(`[voice-time] Could not remove old role from ${member.id}:`, error.message);
      }
    }
    try {
      await member.roles.add(newRole, 'Voice time milestone achieved');
      mentions.push(`<@${member.id}>`);
    } catch (error) {
      console.warn(`[voice-time] Could not assign role to ${member.id}:`, error.message);
    }
  }

  // Update voice channel name with the new world record (WR)
  await updateChannelName(channel, milestone);

  // Recalculate ranks for all channels (since a new milestone appeared)
  await recalcAllRanks(client, guildId);

  // Notification
  if (mentions.length === 0) return;
  const notifChannelId = guildData.notificationChannelId;
  if (!notifChannelId) return;
  try {
    const notifChannel = await client.channels.fetch(notifChannelId).catch(() => null);
    if (!notifChannel) return;
    const plural = mentions.length > 1;
    const embed = new EmbedBuilder()
      .setColor(color)
      .setTitle(`🏆 Новый рекорд в Баре ${channelNumber}!`)
      .setDescription(
        `${mentions.join(', ')} ${plural ? 'достигли' : 'достиг(ла)'} **${milestone} часов** в <#${channelId}>!\n\n` +
        `🎉 Поздравляем ${mentions.join(', ')}! Выдана роль ${newRole}`,
      )
      .setFooter({ text: formatDateTime(achievedAt) });
    await notifChannel.send({ embeds: [embed] });
  } catch (error) {
    console.warn('[voice-time] Could not send notification:', error.message);
  }
}

/** Update voice channel name: replace 🏆WR: X h with new milestone, or append if missing */
function updateChannelName(channel, milestone) {
  if (!channel?.isVoiceBased?.()) return Promise.resolve();
  const name = channel.name;
  const wrPattern = /🏆WR:\s*\d+\s*h/gi;
  let newName;
  if (wrPattern.test(name)) {
    newName = name.replace(wrPattern, `🏆WR: ${milestone} h`);
  } else {
    newName = `${name} |🏆WR: ${milestone} h`;
  }
  if (newName === name) return Promise.resolve();
  return channel.setName(newName, 'Voice time milestone WR update').catch((error) => {
    console.warn(`[voice-time] Could not rename channel ${channel.id} to "${newName}":`, error.message);
  });
}

// ---------------------------------------------------------------------------
// Rank recalculation — rename all existing WR roles with correct ranks
// ---------------------------------------------------------------------------

async function recalcAllRanks(client, guildId) {
  const guildData = getGuildVoiceData(guildId);
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  const ranks = computeChannelRanks(guildData);

  for (const [channelId, ch] of Object.entries(guildData.channels ?? {})) {
    if (ch.lastMilestone <= 0 || !ch.milestoneAchievedAt) continue;

    const channel = guild.channels.cache.get(channelId);
    if (!channel) continue;
    const channelNumber = extractChannelNumber(channel.name);
    if (!channelNumber) continue;

    const rank = ranks.get(channelId) ?? 1;
    const newName = buildRoleName(channelNumber, ch.lastMilestone, rank, ch.milestoneAchievedAt);
    const color = getMilestoneColor(ch.lastMilestone);

    // Find the existing role in guild
    const boldNum = toBoldDigits(channelNumber);
    const legacyRe = new RegExp(`^\\[🏆\\].*\\[BAR\\s+${channelNumber}\\].*${ch.lastMilestone}\\s*часов`);
    const newPrefix = `[🏆] 🥇WR [${BOLD_BAR} ${boldNum}]`;
    let existingRole = null;
    for (const role of guild.roles.cache.values()) {
      if ((role.name.startsWith(newPrefix) || legacyRe.test(role.name))
        && role.name.includes(`${ch.lastMilestone} часов`)) {
        existingRole = role;
        break;
      }
    }

    if (!existingRole) continue;
    if (existingRole.name === newName && existingRole.color === color) continue;

    try {
      await existingRole.edit({ name: newName, color });
    } catch (error) {
      console.warn(`[voice-time] Could not rename role to "${newName}":`, error.message);
    }
    await sleep(500);
  }
}

// recalcRanks kept as alias for settings button
const recalcRanks = recalcAllRanks;

// ---------------------------------------------------------------------------
// voiceStateUpdate — track when channel becomes active/inactive
// ---------------------------------------------------------------------------

async function handleVoiceStateUpdate(client, oldState, newState) {
  const guildId = (oldState.guild ?? newState.guild)?.id;
  if (!guildId) return;

  const guildData = getGuildVoiceData(guildId);
  if (!guildData.enabled) return;

  const member = newState.member ?? oldState.member;
  if (!member || member.user.bot) return;

  const trackedIds = new Set(guildData.trackedChannelIds ?? []);
  const oldChannelId = oldState.channelId;
  const newChannelId = newState.channelId;

  const wasTracked = oldChannelId && trackedIds.has(oldChannelId);
  const isTracked = newChannelId && trackedIds.has(newChannelId);

  // Helper: count non-bot members in a voice channel
  const countMembers = (channelId) => {
    const ch = client.guilds.cache.get(guildId)?.channels.cache.get(channelId);
    if (!ch?.isVoiceBased?.()) return 0;
    return [...ch.members.values()].filter((m) => !m.user.bot).length;
  };

  if (wasTracked) {
    const ch = getChannelData(guildData, oldChannelId);
    const remaining = countMembers(oldChannelId);

    if (remaining === 0 && ch.activeAt) {
      // Last person left — stop the timer
      ch.totalMs += Date.now() - ch.activeAt;
      ch.activeAt = null;
      await saveVoiceTime();
    }
  }

  if (isTracked) {
    const ch = getChannelData(guildData, newChannelId);
    const present = countMembers(newChannelId);

    if (present >= 1 && !ch.activeAt) {
      // First person arrived — start the timer
      ch.activeAt = Date.now();
      await saveVoiceTime();
    }

    // Check milestone for the channel someone just joined
    await checkChannelMilestone(client, guildId, newChannelId);
  }
}

// ---------------------------------------------------------------------------
// Restore active sessions on startup
// ---------------------------------------------------------------------------

async function restoreActiveSessions(client, guildId) {
  const guildData = getGuildVoiceData(guildId);
  if (!guildData.enabled) return;

  const trackedIds = new Set(guildData.trackedChannelIds ?? []);
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  for (const channel of guild.channels.cache.values()) {
    if (!channel.isVoiceBased?.() || !trackedIds.has(channel.id)) continue;
    const hasMembers = [...channel.members.values()].some((m) => !m.user.bot);
    const ch = getChannelData(guildData, channel.id);
    if (hasMembers && !ch.activeAt) {
      ch.activeAt = Date.now();
    } else if (!hasMembers && ch.activeAt) {
      // Was marked active but channel is now empty (bot restarted while empty)
      ch.totalMs += Date.now() - ch.activeAt;
      ch.activeAt = null;
    }
  }
  await saveVoiceTime();
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

async function initVoiceTime(client) {
  await loadVoiceTime();

  for (const guild of client.guilds.cache.values()) {
    await restoreActiveSessions(client, guild.id);
  }

  if (!voiceTimeInitialized) {
    voiceTimeInitialized = true;

    client.on('voiceStateUpdate', (oldState, newState) => {
      void handleVoiceStateUpdate(client, oldState, newState).catch((error) => {
        console.error('[voice-time] voiceStateUpdate error:', error);
      });
    });

    // Periodic check every minute — catches milestones while people sit without moving
    const timer = setInterval(() => {
      void checkAllActiveMilestones(client).catch((error) => {
        console.error('[voice-time] periodic check error:', error);
      });
    }, 60 * 1000);
    timer.unref?.();
  }
}

async function checkAllActiveMilestones(client) {
  for (const [guildId, guildData] of Object.entries(voiceData)) {
    if (!guildData.enabled) continue;
    for (const channelId of guildData.trackedChannelIds ?? []) {
      await checkChannelMilestone(client, guildId, channelId);
    }
  }
}

// alias for settings button
const checkActiveMilestones = checkAllActiveMilestones;

// ---------------------------------------------------------------------------
// Full rescan — for the "Выдать роли" button
// ---------------------------------------------------------------------------

async function fullRescan(client, guildId) {
  const guildData = getGuildVoiceData(guildId);
  if (!guildData.enabled) return 0;

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return 0;

  let awarded = 0;
  for (const channelId of guildData.trackedChannelIds ?? []) {
    const before = getChannelData(guildData, channelId).lastMilestone;
    await checkChannelMilestone(client, guildId, channelId);
    const after = getChannelData(guildData, channelId).lastMilestone;
    if (after > before) awarded++;
  }

  await recalcAllRanks(client, guildId);
  return awarded;
}

// ---------------------------------------------------------------------------
// Flush on shutdown
// ---------------------------------------------------------------------------

async function flushActiveSessions() {
  const now = Date.now();
  for (const guildData of Object.values(voiceData)) {
    for (const ch of Object.values(guildData.channels ?? {})) {
      if (ch.activeAt) {
        ch.totalMs += now - ch.activeAt;
        ch.activeAt = null;
      }
    }
  }
  await saveVoiceTime();
}

// ---------------------------------------------------------------------------
// Top & debug
// ---------------------------------------------------------------------------

/**
 * Manually set channel accumulated time (admin command).
 * hours can be fractional. Resets activeAt to now if channel is currently active.
 */
async function setChannelTime(client, guildId, channelId, hours) {
  const guildData = getGuildVoiceData(guildId);
  const ch = getChannelData(guildData, channelId);
  ch.totalMs = Math.round(hours * 3_600_000);
  // Keep activeAt if channel is currently active, just reset totalMs base
  if (ch.activeAt) ch.activeAt = Date.now();
  await saveVoiceTime();
  return ch;
}

async function getChannelTop(client, guildId, channelId, limit = 10) {
  const guildData = getGuildVoiceData(guildId);
  const ch = guildData.channels?.[channelId];
  if (!ch) return [];
  return [{ channelId, totalMs: effectiveMs(ch) }].slice(0, limit);
}

async function debugChannel(client, guildId, channelId) {
  const guildData = getGuildVoiceData(guildId);
  const ch = guildData.channels?.[channelId];
  if (!ch) return 'Нет данных по этому каналу.';

  const total = effectiveMs(ch);
  const hours = (total / 3_600_000).toFixed(2);
  const saved = (ch.totalMs / 3_600_000).toFixed(2);
  const session = (((ch.activeAt ? Date.now() - ch.activeAt : 0)) / 3_600_000).toFixed(2);
  const milestone = Math.floor(total / 3_600_000 / 50) * 50;

  return (
    `**Канал <#${channelId}>**\n` +
    `Сохранено: **${saved}ч** | Текущая сессия: **${session}ч** | Итого: **${hours}ч**\n` +
    `lastMilestone: **${ch.lastMilestone}** | Нужен порог: **${milestone}** | activeAt: ${ch.activeAt ? '✅' : '❌'}`
  );
}

function formatMs(ms) {
  const totalMinutes = Math.floor(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}ч ${minutes}м`;
  return `${minutes}м`;
}

module.exports = {
  buildRoleName,
  checkActiveMilestones,
  checkChannelMilestone,
  debugChannel,
  flushActiveSessions,
  fullRescan,
  formatMs,
  getMilestoneColor,
  getChannelTop,
  getChannelData,
  getGuildVoiceData,
  initVoiceTime,
  isVoiceTimeRole,
  loadVoiceTime,
  recalcRanks,
  saveVoiceTime,
  setChannelTime,
  updateChannelName,
  voiceData,
  toBoldDigits,
  extractChannelNumber,
};
