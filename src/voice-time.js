'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { EmbedBuilder } = require('discord.js');

const DATA_PATH = path.join(__dirname, '..', 'data', 'voice-time.json');

// Bold unicode digits: 0-9
const BOLD_DIGITS = ['𝟬', '𝟭', '𝟮', '𝟯', '𝟰', '𝟱', '𝟲', '𝟳', '𝟴', '𝟵'];

// Bold unicode letters for "BAR"
const BOLD_BAR = '𝗕𝗔𝗥';

/** Convert an ASCII digit string to bold unicode digits */
function toBoldDigits(str) {
  return String(str).split('').map((ch) => {
    const d = Number(ch);
    return ch >= '0' && ch <= '9' ? BOLD_DIGITS[d] : ch;
  }).join('');
}

/** Extract the numeric part from a voice channel name, e.g. "[⚡] 〔🍺〕・Бар 351" → "351" */
function extractChannelNumber(channelName) {
  const match = channelName.match(/(\d+)/);
  return match ? match[1] : null;
}

/** Format a date as dd.mm.yyyy */
function formatDate(ts) {
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

/** Format a date+time as dd.mm.yyyy HH:MM */
function formatDateTime(ts) {
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const HH = String(d.getHours()).padStart(2, '0');
  const MM = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${yyyy} ${HH}:${MM}`;
}

/**
 * Build the role name according to the template:
 * [🏆] 🥇WR [𝗕𝗔𝗥 {boldChannelNum}] {milestone} часов / {date} | #{rank}
 */
function buildRoleName(channelNumber, milestone, rank, achievedAt) {
  const boldNum = toBoldDigits(channelNumber);
  const date = formatDate(achievedAt);
  return `[🏆] 🥇WR [${BOLD_BAR} ${boldNum}] ${milestone} часов / ${date} | #${rank}`;
}

/** Map a milestone threshold to a role color */
function getMilestoneColor(milestone) {
  if (milestone <= 50) return 0xCD7F32;
  if (milestone <= 100) return 0xA0A0A0;
  if (milestone <= 150) return 0xFFD700;
  if (milestone <= 200) return 0x00CED1;
  if (milestone <= 250) return 0x9B59B6;
  if (milestone <= 300) return 0xE74C3C;
  if (milestone <= 350) return 0xFF69B4;
  return 0xFFFFFF;
}

// In-memory data: { [guildId]: { enabled, trackedChannelIds, notificationChannelId, members } }
let voiceData = {};
let dataWrite = Promise.resolve();
let voiceTimeInitialized = false;

async function loadVoiceTime() {
  try {
    voiceData = JSON.parse(await fs.readFile(DATA_PATH, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    voiceData = {};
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
    members: {},
  };
  return voiceData[guildId];
}

function getMemberChannelData(guildData, userId, channelId) {
  guildData.members ??= {};
  guildData.members[userId] ??= {};
  guildData.members[userId][channelId] ??= {
    totalMs: 0,
    joinedAt: null,
    lastMilestone: 0,
    milestoneAchievedAt: null,
  };
  return guildData.members[userId][channelId];
}

/** Pause for ms milliseconds (for rate limiting) */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Rank all members in a channel by totalMs descending.
 * Active sessions (joinedAt != null) have their current duration added.
 * Returns a Map: userId → rank (1 = most time)
 */
function computeRanks(guildData, channelId) {
  const members = guildData.members ?? {};
  const now = Date.now();
  const entries = [];
  for (const [userId, channels] of Object.entries(members)) {
    const ch = channels[channelId];
    if (!ch) continue;
    let totalMs = ch.totalMs;
    if (ch.joinedAt) totalMs += now - ch.joinedAt;
    if (totalMs <= 0) continue;
    entries.push({ userId, totalMs });
  }
  entries.sort((a, b) => b.totalMs - a.totalMs);
  const ranks = new Map();
  for (let i = 0; i < entries.length; i++) {
    ranks.set(entries[i].userId, i + 1);
  }
  return ranks;
}

/**
 * Recalculate and rename all milestone roles for a channel.
 * Groups members by lastMilestone and renames each group's shared role.
 */
async function recalcRanks(client, guildId, channelId) {
  const guildData = getGuildVoiceData(guildId);
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  const channel = guild.channels.cache.get(channelId);
  const channelNumber = channel ? extractChannelNumber(channel.name) : channelId;
  if (!channelNumber) return;

  const members = guildData.members ?? {};
  const ranks = computeRanks(guildData, channelId);

  // Group members by lastMilestone
  const groups = new Map(); // milestone → [userId]
  for (const [userId, channels] of Object.entries(members)) {
    const ch = channels[channelId];
    if (!ch || ch.lastMilestone <= 0) continue;
    const group = groups.get(ch.lastMilestone) ?? [];
    group.push(userId);
    groups.set(ch.lastMilestone, group);
  }

  for (const [milestone, userIds] of groups.entries()) {
    // Find rank for this group: take min rank among members with this milestone
    let groupRank = Infinity;
    for (const userId of userIds) {
      const r = ranks.get(userId);
      if (r !== undefined && r < groupRank) groupRank = r;
    }
    if (!Number.isFinite(groupRank)) continue;

    // Find the first member's achievedAt for date in role name
    // Use the earliest milestoneAchievedAt in the group
    let earliestAchievedAt = null;
    for (const userId of userIds) {
      const ch = members[userId]?.[channelId];
      if (!ch) continue;
      if (earliestAchievedAt === null || (ch.milestoneAchievedAt && ch.milestoneAchievedAt < earliestAchievedAt)) {
        earliestAchievedAt = ch.milestoneAchievedAt;
      }
    }
    if (!earliestAchievedAt) earliestAchievedAt = Date.now();

    const newName = buildRoleName(channelNumber, milestone, groupRank, earliestAchievedAt);
    const color = getMilestoneColor(milestone);

    // Find the role: first check members in group, then scan all guild roles for legacy format
    let existingRole = null;
    for (const userId of userIds) {
      const member = guild.members.cache.get(userId);
      if (!member) continue;
      for (const role of member.roles.cache.values()) {
        if (isVoiceTimeRole(role.name, channelNumber, milestone)) {
          existingRole = role;
          break;
        }
      }
      if (existingRole) break;
    }
    // Fallback: scan all guild roles for legacy format
    if (!existingRole) {
      const boldNum = toBoldDigits(channelNumber);
      const legacyPattern = new RegExp(`^\\[🏆\\].*\\[BAR\\s+${channelNumber}\\].*${milestone}\\s*часов`);
      const newPrefix = `[🏆] 🥇WR [${BOLD_BAR} ${boldNum}]`;
      for (const role of guild.roles.cache.values()) {
        if ((role.name.startsWith(newPrefix) || legacyPattern.test(role.name))
          && role.name.includes(`${milestone} часов`)) {
          existingRole = role;
          break;
        }
      }
    }

    if (!existingRole) continue;
    if (existingRole.name === newName && existingRole.color === color) continue;

    try {
      await existingRole.edit({ name: newName, color });
    } catch (error) {
      console.warn(`[voice-time] Could not rename role ${existingRole.id} to "${newName}":`, error.message);
    }
    await sleep(500);
  }
}

/**
 * Check if a role name belongs to voice-time tracking for a given channel+milestone.
 * Matches both the new format (bold unicode) and the legacy plain-text format.
 */
function isVoiceTimeRole(roleName, channelNumber, milestone) {
  const boldNum = toBoldDigits(channelNumber);
  // New format: [🏆] 🥇WR [𝗕𝗔𝗥 351] 800 часов ...
  if (roleName.startsWith(`[🏆] 🥇WR [${BOLD_BAR} ${boldNum}]`)
    && roleName.includes(`${milestone} часов`)) return true;
  // Legacy format: [🏆] 🥉 WR [BAR 351] 800 часов ...
  if (roleName.match(/^\[🏆\].*\[BAR\s+/) && roleName.includes(`${channelNumber}`)
    && roleName.includes(`${milestone} часов`)) return true;
  return false;
}

/**
 * Find the existing voice-time milestone role for a user in a channel at a given milestone.
 */
function findExistingMilestoneRole(member, channelNumber, milestone) {
  for (const role of member.roles.cache.values()) {
    if (isVoiceTimeRole(role.name, channelNumber, milestone)) {
      return role;
    }
  }
  return null;
}

/**
 * Find any voice-time role for a user in a channel (any milestone).
 * Used to find the old role when upgrading to a new milestone.
 */
function findOldMilestoneRole(member, channelNumber) {
  const boldNum = toBoldDigits(channelNumber);
  const newPrefix = `[🏆] 🥇WR [${BOLD_BAR} ${boldNum}]`;
  // Legacy prefix pattern
  const legacyPattern = new RegExp(`^\\[🏆\\].*\\[BAR\\s+${channelNumber}\\]`);
  for (const role of member.roles.cache.values()) {
    if (role.name.startsWith(newPrefix) || legacyPattern.test(role.name)) {
      return role;
    }
  }
  return null;
}

/**
 * Check if a milestone was reached and assign the role.
 */
async function checkMilestone(client, guildId, userId, channelId) {
  const guildData = getGuildVoiceData(guildId);
  const memberData = getMemberChannelData(guildData, userId, channelId);

  // Include active session time in total
  const now = Date.now();
  const effectiveMs = memberData.totalMs + (memberData.joinedAt ? now - memberData.joinedAt : 0);
  const hoursTotal = effectiveMs / 3_600_000;
  const milestone = Math.floor(hoursTotal / 50) * 50;

  if (milestone === 0 || milestone <= memberData.lastMilestone) return;

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member || member.user.bot) return;

  const channel = guild.channels.cache.get(channelId);
  if (!channel) return;
  const channelNumber = extractChannelNumber(channel.name);
  if (!channelNumber) return;

  // Compute rank
  const ranks = computeRanks(guildData, channelId);
  const rank = ranks.get(userId) ?? 1;

  const achievedAt = Date.now();
  const roleName = buildRoleName(channelNumber, milestone, rank, achievedAt);
  const color = getMilestoneColor(milestone);

  // Remove old milestone role if any (before creating new one to avoid orphaned roles)
  const oldRole = findOldMilestoneRole(member, channelNumber);
  if (oldRole) {
    try {
      await member.roles.remove(oldRole, 'Upgrading voice time milestone role');
      await oldRole.delete('Voice time milestone upgraded');
    } catch (error) {
      console.warn(`[voice-time] Could not remove old role ${oldRole.id}:`, error.message);
    }
  }

  // Create new role
  let newRole;
  try {
    newRole = await guild.roles.create({ name: roleName, color, reason: 'Voice time milestone' });
  } catch (error) {
    console.warn(`[voice-time] Could not create role "${roleName}":`, error.message);
    return;
  }

  // Assign new role
  try {
    await member.roles.add(newRole, 'Voice time milestone achieved');
  } catch (error) {
    console.warn(`[voice-time] Could not assign role ${newRole.id} to ${userId}:`, error.message);
    try { await newRole.delete('Failed to assign'); } catch {}
    return;
  }

  // Update data
  memberData.lastMilestone = milestone;
  memberData.milestoneAchievedAt = achievedAt;
  await saveVoiceTime();

  // Send notification
  const notifChannelId = guildData.notificationChannelId;
  if (notifChannelId) {
    try {
      const notifChannel = await client.channels.fetch(notifChannelId).catch(() => null);
      if (notifChannel) {
        const embed = new EmbedBuilder()
          .setColor(color)
          .setTitle(`🏆 Новый рекорд в Баре ${channelNumber}!`)
          .setDescription(
            `<@${userId}> набрал(а) **${milestone} часов** в <#${channelId}>!\n\n🎉 Поздравляем <@${userId}>! Выдана роль ${newRole}`,
          )
          .setFooter({ text: formatDateTime(achievedAt) });
        await notifChannel.send({ embeds: [embed] });
      }
    } catch (error) {
      console.warn(`[voice-time] Could not send notification:`, error.message);
    }
  }

  // Recalculate all ranks for this channel
  await recalcRanks(client, guildId, channelId);
}

/**
 * Handle a voiceStateUpdate event.
 */
async function handleVoiceStateUpdate(client, oldState, newState) {
  const guildId = (oldState.guild ?? newState.guild)?.id;
  if (!guildId) return;

  const guildData = getGuildVoiceData(guildId);
  if (!guildData.enabled) return;

  const member = newState.member ?? oldState.member;
  if (!member || member.user.bot) return;

  const userId = member.id;
  const trackedIds = new Set(guildData.trackedChannelIds ?? []);

  const oldChannelId = oldState.channelId;
  const newChannelId = newState.channelId;

  const wasTracked = oldChannelId && trackedIds.has(oldChannelId);
  const isTracked = newChannelId && trackedIds.has(newChannelId);

  // Handle leaving tracked channel
  if (wasTracked) {
    const data = getMemberChannelData(guildData, userId, oldChannelId);
    if (data.joinedAt) {
      data.totalMs += Date.now() - data.joinedAt;
      data.joinedAt = null;
      await saveVoiceTime();
      await checkMilestone(client, guildId, userId, oldChannelId);
    }
  }

  // Handle entering tracked channel
  if (isTracked && !wasTracked) {
    const data = getMemberChannelData(guildData, userId, newChannelId);
    if (!data.joinedAt) {
      data.joinedAt = Date.now();
      await saveVoiceTime();
    }
  } else if (isTracked && wasTracked && oldChannelId !== newChannelId) {
    // Moved from one tracked channel to another — always set a fresh joinedAt
    const data = getMemberChannelData(guildData, userId, newChannelId);
    data.joinedAt = Date.now();
    await saveVoiceTime();
  }
}

/**
 * Restore joinedAt for all members already in tracked channels at startup.
 */
async function restoreActiveSessions(client, guildId) {
  const guildData = getGuildVoiceData(guildId);
  if (!guildData.enabled) return;

  const trackedIds = new Set(guildData.trackedChannelIds ?? []);
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  for (const channel of guild.channels.cache.values()) {
    if (!channel.isVoiceBased?.() || !trackedIds.has(channel.id)) continue;
    for (const member of channel.members.values()) {
      if (member.user.bot) continue;
      const data = getMemberChannelData(guildData, member.id, channel.id);
      if (!data.joinedAt) {
        data.joinedAt = Date.now();
      }
    }
  }
}

/**
 * Initialize the voice time module: load data and restore sessions.
 */
async function initVoiceTime(client) {
  await loadVoiceTime();

  for (const guild of client.guilds.cache.values()) {
    await restoreActiveSessions(client, guild.id);
  }

  // Guard against double-registration if initVoiceTime is called more than once
  if (!voiceTimeInitialized) {
    voiceTimeInitialized = true;
    client.on('voiceStateUpdate', (oldState, newState) => {
      void handleVoiceStateUpdate(client, oldState, newState).catch((error) => {
        console.error('[voice-time] voiceStateUpdate error:', error);
      });
    });

    // Check active sessions every minute
    const milestoneTimer = setInterval(() => {
      void checkActiveMilestones(client).catch((error) => {
        console.error('[voice-time] periodic milestone check error:', error);
      });
    }, 60 * 1000);
    milestoneTimer.unref?.();
  }
}

/**
 * Check milestones for all members currently active in tracked channels.
 * Called periodically so members who never leave still get their roles.
 */
async function checkActiveMilestones(client) {
  for (const [guildId, guildData] of Object.entries(voiceData)) {
    if (!guildData.enabled) continue;
    const trackedIds = new Set(guildData.trackedChannelIds ?? []);
    const guild = client.guilds.cache.get(guildId);
    if (!guild) continue;

    for (const channelId of trackedIds) {
      const channel = guild.channels.cache.get(channelId);
      if (!channel?.isVoiceBased?.()) continue;

      for (const member of channel.members.values()) {
        if (member.user.bot) continue;
        await checkMilestone(client, guildId, member.id, channelId);
      }
    }
  }
}

/**
 * Full rescan: flush active sessions, check all milestones for everyone in voiceData,
 * then recalc ranks. Used by the "Выдать роли и пересчитать" button.
 */
async function fullRescan(client, guildId) {
  const guildData = getGuildVoiceData(guildId);
  if (!guildData.enabled) return 0;

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return 0;

  const trackedIds = guildData.trackedChannelIds ?? [];
  let awarded = 0;

  for (const channelId of trackedIds) {
    const members = guildData.members ?? {};

    // Check everyone we have data for in this channel
    for (const userId of Object.keys(members)) {
      const before = getMemberChannelData(guildData, userId, channelId).lastMilestone;
      await checkMilestone(client, guildId, userId, channelId);
      const after = getMemberChannelData(guildData, userId, channelId).lastMilestone;
      if (after > before) awarded++;
    }

    // Also check members currently in the channel who may have no data yet
    const channel = guild.channels.cache.get(channelId);
    if (channel?.isVoiceBased?.()) {
      for (const member of channel.members.values()) {
        if (member.user.bot || members[member.id]?.[channelId]) continue;
        const data = getMemberChannelData(guildData, member.id, channelId);
        if (!data.joinedAt) data.joinedAt = Date.now();
        const before = data.lastMilestone;
        await checkMilestone(client, guildId, member.id, channelId);
        if (data.lastMilestone > before) awarded++;
      }
    }

    await recalcRanks(client, guildId, channelId);
  }

  return awarded;
}


async function flushActiveSessions() {
  const now = Date.now();
  for (const [guildId, guildData] of Object.entries(voiceData)) {
    if (!guildData.enabled) continue;
    for (const [userId, channels] of Object.entries(guildData.members ?? {})) {
      for (const [channelId, data] of Object.entries(channels)) {
        if (data.joinedAt) {
          data.totalMs += now - data.joinedAt;
          data.joinedAt = null;
        }
      }
    }
  }
  await saveVoiceTime();
}

/**
 * Handle `/voicetime top` for a channel — returns top-10 by totalMs.
 */
async function getChannelTop(client, guildId, channelId, limit = 10) {
  const guildData = getGuildVoiceData(guildId);
  const members = guildData.members ?? {};

  const now = Date.now();
  const entries = [];

  for (const [userId, channels] of Object.entries(members)) {
    const ch = channels[channelId];
    if (!ch) continue;
    let totalMs = ch.totalMs;
    if (ch.joinedAt) totalMs += now - ch.joinedAt;
    if (totalMs <= 0) continue;
    entries.push({ userId, totalMs });
  }

  entries.sort((a, b) => b.totalMs - a.totalMs);
  return entries.slice(0, limit);
}

/**
 * Debug info for a channel — shows totalMs, joinedAt, lastMilestone for all members.
 */
async function debugChannel(client, guildId, channelId) {
  const guildData = getGuildVoiceData(guildId);
  const members = guildData.members ?? {};
  const now = Date.now();
  const lines = [];

  for (const [userId, channels] of Object.entries(members)) {
    const ch = channels[channelId];
    if (!ch) continue;
    const sessionMs = ch.joinedAt ? now - ch.joinedAt : 0;
    const effectiveMs = ch.totalMs + sessionMs;
    const hours = (effectiveMs / 3_600_000).toFixed(2);
    const savedHours = (ch.totalMs / 3_600_000).toFixed(2);
    const sessionHours = (sessionMs / 3_600_000).toFixed(2);
    const milestone = Math.floor(effectiveMs / 3_600_000 / 50) * 50;
    lines.push(
      `<@${userId}> — сохранено: **${savedHours}ч**, сессия: **${sessionHours}ч**, итого: **${hours}ч**` +
      ` | lastMilestone: **${ch.lastMilestone}**, нужен: **${milestone}**, joinedAt: ${ch.joinedAt ? '✅' : '❌'}`,
    );
  }

  return lines.length ? lines.join('\n') : 'Нет данных по этому каналу.';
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
  checkMilestone,
  debugChannel,
  flushActiveSessions,
  fullRescan,
  formatMs,
  getMilestoneColor,
  getChannelTop,
  getGuildVoiceData,
  initVoiceTime,
  isVoiceTimeRole,
  loadVoiceTime,
  recalcRanks,
  saveVoiceTime,
  voiceData,
  toBoldDigits,
  extractChannelNumber,
};
