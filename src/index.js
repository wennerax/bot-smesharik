require('dotenv').config();

const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  GatewayIntentBits,
  GuildMemberFlags,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const { handleHelpInteraction } = require('./help');
const { handleSettingsInteraction } = require('./settings');
const { addRows, addSeparator, addText, createPanel } = require('./ui');
const { registerGuildCommands } = require('./register-commands');
const { hasReachedTenure, normalizeMilestone } = require('./tenure');
const { join: joinVoice, leave: leaveVoice, speak: speakVoice, joinStay: joinStayVoice } = require('./voice');
const {
  checkForGithubReleases,
  getSelectedGithubReleaseSource,
  postLatestGithubRelease,
  startGithubReleaseWatcher,
} = require('./github-releases');
const {
  debugChannel,
  flushActiveSessions,
  formatMs,
  getChannelTop,
  getGuildVoiceData,
  initVoiceTime,
  saveVoiceTime,
  setChannelTime,
} = require('./voice-time');

const CONFIG_PATH = path.join(__dirname, '..', 'data', 'config.json');
const PAGE_SIZE = 1000;
const PARALLEL_ROLE_UPDATES = 5;
const SERVICE_SCAN_INTERVAL = 6 * 60 * 60 * 1000;
let config = {};
let configWrite = Promise.resolve();
let serviceSweepInProgress = false;
const pendingBulkActions = new Map();
const activeBulkGuilds = new Set();

async function loadConfig() {
  try {
    config = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    config = {};
  }
}

function saveConfig() {
  configWrite = configWrite.then(async () => {
    await fs.mkdir(path.dirname(CONFIG_PATH), { recursive: true });
    await fs.writeFile(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  });
  return configWrite;
}

function getGuildConfig(guildId) {
  config[guildId] ??= {};
  return config[guildId];
}

function isAdministrator(interaction) {
  return interaction.memberPermissions?.has(PermissionFlagsBits.Administrator) ?? false;
}

function botCanManageRoles(guild) {
  return guild.members.me?.permissions.has(PermissionFlagsBits.ManageRoles) ?? false;
}

function roleIsManageable(guild, role) {
  return role && role.guild.id === guild.id && role.editable;
}

async function replyError(interaction, message) {
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content: message });
  } else {
    await interaction.reply({ content: message, flags: MessageFlags.Ephemeral });
  }
}

async function* listGuildMembers(guild) {
  let after;
  while (true) {
    const page = await guild.members.list({
      limit: PAGE_SIZE,
      ...(after ? { after } : {}),
    });
    if (page.size === 0) return;
    yield* page.values();
    if (page.size < PAGE_SIZE) return;
    after = page.last().id;
  }
}

async function addRoleToMembers(interaction, role, limit = Infinity) {
  const guildId = interaction.guildId;
  if (activeBulkGuilds.has(guildId)) {
    return replyError(interaction, 'РќР° СЌС‚РѕРј СЃРµСЂРІРµСЂРµ СѓР¶Рµ РІС‹РїРѕР»РЅСЏРµС‚СЃСЏ РјР°СЃСЃРѕРІР°СЏ РІС‹РґР°С‡Р° СЂРѕР»РµР№.');
  }
  activeBulkGuilds.add(guildId);

  let added = 0;
  let failed = 0;
  let inspected = 0;
  let batch = [];

  const updateBatch = async () => {
    const results = await Promise.all(batch.map(async (member) => {
      try {
        await member.roles.add(role, 'Role assigned by server management command');
        return true;
      } catch (error) {
        console.warn(`Could not add role ${role.id} to member ${member.id}:`, error.message);
        return false;
      }
    }));
    added += results.filter(Boolean).length;
    failed += results.length - results.filter(Boolean).length;
    batch = [];
  };

  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    for await (const member of listGuildMembers(interaction.guild)) {
      if (inspected >= limit) break;
      if (member.user.bot || member.roles.cache.has(role.id)) continue;
      inspected += 1;
      if (!member.manageable) {
        failed += 1;
        continue;
      }
      batch.push(member);
      if (batch.length >= PARALLEL_ROLE_UPDATES) await updateBatch();
    }
    if (batch.length) await updateBatch();

    await interaction.editReply(
      `Р“РѕС‚РѕРІРѕ. Р’С‹РґР°РЅР° СЂРѕР»СЊ ${role} СѓС‡Р°СЃС‚РЅРёРєР°Рј: ${added}. РќРµ СѓРґР°Р»РѕСЃСЊ: ${failed}.`,
    );
  } finally {
    activeBulkGuilds.delete(guildId);
  }
}

async function requestBulkConfirmation(interaction, role, limit = Infinity) {
  const token = randomUUID();
  pendingBulkActions.set(token, {
    guildId: interaction.guildId,
    userId: interaction.user.id,
    roleId: role.id,
    limit,
  });
  const expiry = setTimeout(() => pendingBulkActions.delete(token), 60_000);
  expiry.unref?.();

  const target = Number.isFinite(limit)
    ? `РґРѕ **${limit}** СѓС‡Р°СЃС‚РЅРёРєРѕРІ Р±РµР· СЌС‚РѕР№ СЂРѕР»Рё`
    : 'РІСЃРµС… СѓС‡Р°СЃС‚РЅРёРєРѕРІ Р±РµР· СЌС‚РѕР№ СЂРѕР»Рё';
  const panel = createPanel(interaction.guild, interaction.guild.name, 'РџРћР”РўР’Р•Р Р–Р”Р•РќРР• Р”Р•Р™РЎРўР’РРЇ');
  addText(panel, `### вљ пёЏ РњР°СЃСЃРѕРІР°СЏ РІС‹РґР°С‡Р° СЂРѕР»Рё\nР‘СѓРґРµС‚ РІС‹РґР°РЅР° СЂРѕР»СЊ ${role} РґР»СЏ ${target}.`);
  addSeparator(panel);
  addRows(panel, [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`bulk:confirm:${token}`)
      .setLabel('РџРѕРґС‚РІРµСЂРґРёС‚СЊ')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`bulk:cancel:${token}`)
      .setLabel('РћС‚РјРµРЅР°')
      .setStyle(ButtonStyle.Secondary),
  )]);
  addText(panel, '-# РџРћР”РўР’Р•Р Р–Р”Р•РќРР• Р”Р•Р™РЎРўР’РЈР•Рў 60 РЎР•РљРЈРќР”');
  return interaction.reply({
    components: [panel],
    flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
  });
}

async function requestVerificationConfirmation(interaction, limit = Infinity) {
  const token = randomUUID();
  pendingBulkActions.set(token, {
    guildId: interaction.guildId,
    userId: interaction.user.id,
    limit,
    verification: true,
  });
  const expiry = setTimeout(() => pendingBulkActions.delete(token), 60_000);
  expiry.unref?.();

  const target = Number.isFinite(limit)
    ? `РґРѕ **${limit}** СѓС‡Р°СЃС‚РЅРёРєРѕРІ`
    : 'РІСЃРµС… СѓС‡Р°СЃС‚РЅРёРєРѕРІ';
  const panel = createPanel(interaction.guild, interaction.guild.name, 'РџРћР”РўР’Р•Р Р–Р”Р•РќРР• РЈР§РђРЎРўРќРРљРћР’');
  addText(panel, `### рџ›ЎпёЏ Р Р°Р·СЂРµС€РёС‚СЊ РґРѕСЃС‚СѓРї\nР”Р»СЏ ${target} Р±СѓРґРµС‚ РІРєР»СЋС‡РµРЅРѕ РёСЃРєР»СЋС‡РµРЅРёРµ РёР· С‚СЂРµР±РѕРІР°РЅРёР№ РїСЂРѕРІРµСЂРєРё Discord.`);
  addSeparator(panel);
  addRows(panel, [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`bulk:confirm:${token}`)
      .setLabel('РџРѕРґС‚РІРµСЂРґРёС‚СЊ')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`bulk:cancel:${token}`)
      .setLabel('РћС‚РјРµРЅР°')
      .setStyle(ButtonStyle.Secondary),
  )]);
  addText(panel, '-# Р”Р•Р™РЎРўР’РР• Р”Р•Р™РЎРўР’РРўР•Р›Р¬РќРћ 60 РЎР•РљРЈРќР”');
  return interaction.reply({
    components: [panel],
    flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
  });
}

async function bypassMemberVerification(member, reason) {
  if (member.flags.has(GuildMemberFlags.BypassesVerification)) return false;
  await member.setFlags(
    member.flags.bitfield | GuildMemberFlags.BypassesVerification,
    reason,
  );
  return true;
}

async function bypassVerificationForMembers(interaction, limit = Infinity) {
  const guildId = interaction.guildId;
  if (activeBulkGuilds.has(guildId)) {
    return replyError(interaction, 'РќР° СЌС‚РѕРј СЃРµСЂРІРµСЂРµ СѓР¶Рµ РІС‹РїРѕР»РЅСЏРµС‚СЃСЏ РјР°СЃСЃРѕРІРѕРµ РґРµР№СЃС‚РІРёРµ.');
  }
  activeBulkGuilds.add(guildId);

  let confirmed = 0;
  let failed = 0;
  let inspected = 0;
  let batch = [];

  const updateBatch = async () => {
    const results = await Promise.all(batch.map(async (member) => {
      try {
        await bypassMemberVerification(member, 'Member verification bypass approved by server administrator');
        return true;
      } catch (error) {
        console.warn(`Could not bypass verification for ${member.id}:`, error.message);
        return false;
      }
    }));
    confirmed += results.filter(Boolean).length;
    failed += results.filter((result) => !result).length;
    batch = [];
  };

  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    for await (const member of listGuildMembers(interaction.guild)) {
      if (inspected >= limit) break;
      if (member.user.bot || member.flags.has(GuildMemberFlags.BypassesVerification)) continue;
      inspected += 1;
      if (!member.manageable) {
        failed += 1;
        continue;
      }
      batch.push(member);
      if (batch.length >= PARALLEL_ROLE_UPDATES) await updateBatch();
    }
    if (batch.length) await updateBatch();

    await interaction.editReply(
      `Р“РѕС‚РѕРІРѕ. РСЃРєР»СЋС‡РµРЅРёРµ РёР· С‚СЂРµР±РѕРІР°РЅРёР№ РїСЂРѕРІРµСЂРєРё РІРєР»СЋС‡РµРЅРѕ РґР»СЏ СѓС‡Р°СЃС‚РЅРёРєРѕРІ: ${confirmed}. РќРµ СѓРґР°Р»РѕСЃСЊ: ${failed}.`,
    );
  } finally {
    activeBulkGuilds.delete(guildId);
  }
}

async function handleBulkConfirmation(interaction) {
  const match = interaction.customId.match(/^bulk:(confirm|cancel):([\da-f-]+)$/i);
  if (!match) return false;

  const [, action, token] = match;
  const pending = pendingBulkActions.get(token);
  if (!pending || pending.guildId !== interaction.guildId || pending.userId !== interaction.user.id) {
    return replyError(interaction, 'Р­С‚Рѕ РїРѕРґС‚РІРµСЂР¶РґРµРЅРёРµ СѓСЃС‚Р°СЂРµР»Рѕ РёР»Рё РїСЂРёРЅР°РґР»РµР¶РёС‚ РґСЂСѓРіРѕРјСѓ СѓС‡Р°СЃС‚РЅРёРєСѓ.');
  }
  pendingBulkActions.delete(token);

  if (action === 'cancel') {
    return interaction.update({ content: 'РњР°СЃСЃРѕРІР°СЏ РІС‹РґР°С‡Р° РѕС‚РјРµРЅРµРЅР°.', embeds: [], components: [] });
  }

  if (pending.verification) {
    if (!botCanManageRoles(interaction.guild)) {
      return replyError(interaction, 'Р‘РѕС‚Сѓ РЅСѓР¶РЅРѕ СЂР°Р·СЂРµС€РµРЅРёРµ В«РЈРїСЂР°РІР»СЏС‚СЊ СЂРѕР»СЏРјРёВ» РґР»СЏ РёР·РјРµРЅРµРЅРёСЏ С„Р»Р°РіР° РїСЂРѕРІРµСЂРєРё.');
    }
    return bypassVerificationForMembers(interaction, pending.limit);
  }

  const role = interaction.guild.roles.cache.get(pending.roleId);
  if (!roleIsManageable(interaction.guild, role) || !botCanManageRoles(interaction.guild)) {
    return replyError(interaction, 'Р РѕР»СЊ Р±РѕР»СЊС€Рµ РЅРµРґРѕСЃС‚СѓРїРЅР° Р±РѕС‚Сѓ. РџСЂРѕРІРµСЂСЊС‚Рµ РїСЂР°РІР° Рё РёРµСЂР°СЂС…РёСЋ СЂРѕР»РµР№.');
  }
  return addRoleToMembers(interaction, role, pending.limit);
}

async function handleVerify(interaction) {
  const subcommand = interaction.options.getSubcommand();
  const guildConfig = getGuildConfig(interaction.guildId);

  if (subcommand === 'auto') {
    guildConfig.verifyNewMembers = interaction.options.getBoolean('enabled');
    await saveConfig();
    const state = guildConfig.verifyNewMembers ? 'РІРєР»СЋС‡РµРЅРѕ' : 'РІС‹РєР»СЋС‡РµРЅРѕ';
    return interaction.reply({ content: `РђРІС‚РѕРјР°С‚РёС‡РµСЃРєРѕРµ СЂР°Р·СЂРµС€РµРЅРёРµ РЅРѕРІС‹Рј СѓС‡Р°СЃС‚РЅРёРєР°Рј ${state}.`, flags: MessageFlags.Ephemeral });
  }

  if (!botCanManageRoles(interaction.guild)) {
    return replyError(interaction, 'Р‘РѕС‚Сѓ РЅСѓР¶РЅРѕ СЂР°Р·СЂРµС€РµРЅРёРµ В«РЈРїСЂР°РІР»СЏС‚СЊ СЂРѕР»СЏРјРёВ».');
  }

  if (subcommand === 'member') {
    const user = interaction.options.getUser('user');
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) return replyError(interaction, 'РЈС‡Р°СЃС‚РЅРёРє РЅРµ РЅР°Р№РґРµРЅ РЅР° СЌС‚РѕРј СЃРµСЂРІРµСЂРµ.');
    if (!member.manageable) return replyError(interaction, 'Р‘РѕС‚ РЅРµ РјРѕР¶РµС‚ СѓРїСЂР°РІР»СЏС‚СЊ СЌС‚РёРј СѓС‡Р°СЃС‚РЅРёРєРѕРј РёР·-Р·Р° РёРµСЂР°СЂС…РёРё СЂРѕР»РµР№.');
    if (member.user.bot) return replyError(interaction, 'РќРµР»СЊР·СЏ РїРѕРґС‚РІРµСЂР¶РґР°С‚СЊ Р±РѕС‚РѕРІ СЌС‚РѕР№ РєРѕРјР°РЅРґРѕР№.');
    if (!await bypassMemberVerification(member, 'Verification bypass approved by server administrator')) {
      return interaction.reply({ content: `Р”Р»СЏ СѓС‡Р°СЃС‚РЅРёРєР° ${user} РёСЃРєР»СЋС‡РµРЅРёРµ РёР· РїСЂРѕРІРµСЂРєРё СѓР¶Рµ РІРєР»СЋС‡РµРЅРѕ.`, flags: MessageFlags.Ephemeral });
    }
    return interaction.reply({ content: `Р”Р»СЏ СѓС‡Р°СЃС‚РЅРёРєР° ${user} РІРєР»СЋС‡РµРЅРѕ РёСЃРєР»СЋС‡РµРЅРёРµ РёР· С‚СЂРµР±РѕРІР°РЅРёР№ РїСЂРѕРІРµСЂРєРё Discord.`, flags: MessageFlags.Ephemeral });
  }

  const count = subcommand === 'batch'
    ? interaction.options.getInteger('count')
    : Infinity;
  await requestVerificationConfirmation(interaction, count);
}

async function handleRole(interaction) {
  const subcommand = interaction.options.getSubcommand();
  const guildConfig = getGuildConfig(interaction.guildId);

  if (subcommand === 'auto') {
    const role = interaction.options.getRole('role');
    if (!roleIsManageable(interaction.guild, role)) {
      return replyError(interaction, 'Р‘РѕС‚ РЅРµ РјРѕР¶РµС‚ СѓРїСЂР°РІР»СЏС‚СЊ СЌС‚РѕР№ СЂРѕР»СЊСЋ. РџРѕРґРЅРёРјРёС‚Рµ РµРіРѕ СЂРѕР»СЊ РІС‹С€Рµ РЅРµС‘.');
    }
    guildConfig.autoRoleId = role.id;
    guildConfig.autoRoleEnabled = interaction.options.getBoolean('enabled');
    await saveConfig();
    const state = guildConfig.autoRoleEnabled ? 'РІРєР»СЋС‡РµРЅР°' : 'РІС‹РєР»СЋС‡РµРЅР°';
    return interaction.reply({ content: `РђРІС‚РѕРІС‹РґР°С‡Р° СЂРѕР»Рё ${role} ${state}.`, flags: MessageFlags.Ephemeral });
  }

  const role = interaction.options.getRole('role');
  if (!roleIsManageable(interaction.guild, role)) {
    return replyError(interaction, 'Р‘РѕС‚ РЅРµ РјРѕР¶РµС‚ СѓРїСЂР°РІР»СЏС‚СЊ СЌС‚РѕР№ СЂРѕР»СЊСЋ. РџРѕРґРЅРёРјРёС‚Рµ РµРіРѕ СЂРѕР»СЊ РІС‹С€Рµ РЅРµС‘.');
  }
  if (!botCanManageRoles(interaction.guild)) {
    return replyError(interaction, 'Р‘РѕС‚Сѓ РЅСѓР¶РЅРѕ СЂР°Р·СЂРµС€РµРЅРёРµ В«РЈРїСЂР°РІР»СЏС‚СЊ СЂРѕР»СЏРјРёВ».');
  }

  if (subcommand === 'give') {
    const user = interaction.options.getUser('user');
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) return replyError(interaction, 'РЈС‡Р°СЃС‚РЅРёРє РЅРµ РЅР°Р№РґРµРЅ РЅР° СЌС‚РѕРј СЃРµСЂРІРµСЂРµ.');
    if (!member.manageable) return replyError(interaction, 'Р‘РѕС‚ РЅРµ РјРѕР¶РµС‚ СѓРїСЂР°РІР»СЏС‚СЊ СЌС‚РёРј СѓС‡Р°СЃС‚РЅРёРєРѕРј РёР·-Р·Р° РёРµСЂР°СЂС…РёРё СЂРѕР»РµР№.');
    await member.roles.add(role, 'Role assigned by server moderator');
    return interaction.reply({ content: `Р РѕР»СЊ ${role} РІС‹РґР°РЅР° СѓС‡Р°СЃС‚РЅРёРєСѓ ${user}.`, flags: MessageFlags.Ephemeral });
  }

  await requestBulkConfirmation(interaction, role);
}

async function handleReleases(interaction) {
  const subcommand = interaction.options.getSubcommand();
  const guildConfig = getGuildConfig(interaction.guildId);
  const source = getSelectedGithubReleaseSource(guildConfig);

  if (subcommand === 'auto') {
    const enabled = interaction.options.getBoolean('enabled');
    if (enabled && !source.channelId) {
      return replyError(interaction, 'РЎРЅР°С‡Р°Р»Р° РІС‹Р±РµСЂРёС‚Рµ РєР°РЅР°Р» РґР»СЏ С‚РµРєСѓС‰РµРіРѕ РёСЃС‚РѕС‡РЅРёРєР° РІ `/settings` в†’ `Р РµР»РёР·С‹ GitHub`.');
    }
    source.autoEnabled = enabled;
    await saveConfig();
    const state = source.autoEnabled ? 'РІРєР»СЋС‡РµРЅС‹' : 'РІС‹РєР»СЋС‡РµРЅС‹';
    await interaction.reply({
      content: `РђРІС‚РѕРјР°С‚РёС‡РµСЃРєРёРµ СѓРІРµРґРѕРјР»РµРЅРёСЏ РґР»СЏ ${source.repository} ${state}.${source.channelId ? ` РљР°РЅР°Р»: <#${source.channelId}>.` : ''}`,
      flags: MessageFlags.Ephemeral,
    });
    if (source.autoEnabled) {
      void checkForGithubReleases({
        client: interaction.client,
        config,
        saveConfig,
        guildId: interaction.guildId,
        repository: source.repository,
        channelId: source.channelId,
      })
        .catch((error) => console.error(`[github-releases] Poll failed for ${source.repository}:`, error.message));
    }
    return;
  }

  if (!source.channelId) {
    return replyError(interaction, 'РЎРЅР°С‡Р°Р»Р° РІС‹Р±РµСЂРёС‚Рµ РєР°РЅР°Р» РґР»СЏ С‚РµРєСѓС‰РµРіРѕ РёСЃС‚РѕС‡РЅРёРєР° РІ `/settings` в†’ `Р РµР»РёР·С‹ GitHub`.');
  }
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await postLatestGithubRelease({
    client: interaction.client,
    config,
    saveConfig,
    guildId: interaction.guildId,
    repository: source.repository,
    channelId: source.channelId,
  });
  if (result.posted) {
    return interaction.editReply(`РџРѕСЃР»РµРґРЅРёР№ СЂРµР»РёР· **${result.release.tag_name}** РёР· ${source.repository} РѕС‚РїСЂР°РІР»РµРЅ РІ <#${source.channelId}>.`);
  }
  if (result.skipped) return interaction.editReply('РџСЂРѕРІРµСЂРєР° СЂРµР»РёР·РѕРІ СѓР¶Рµ РІС‹РїРѕР»РЅСЏРµС‚СЃСЏ. РџРѕРїСЂРѕР±СѓР№С‚Рµ РµС‰С‘ СЂР°Р· С‡РµСЂРµР· РјРёРЅСѓС‚Сѓ.');
  return interaction.editReply('РќРµ СѓРґР°Р»РѕСЃСЊ РЅР°Р№С‚Рё РѕРїСѓР±Р»РёРєРѕРІР°РЅРЅС‹Р№ СЂРµР»РёР· РґР»СЏ РѕС‚РїСЂР°РІРєРё.');
}

async function handleVoicetime(interaction) {
  const subcommand = interaction.options.getSubcommand();
  const guildData = getGuildVoiceData(interaction.guildId);

  if (subcommand === 'enable') {
    guildData.enabled = true;
    await saveVoiceTime();
    return interaction.reply({ content: 'Отслеживание времени в войс-каналах включено.', flags: MessageFlags.Ephemeral });
  }

  if (subcommand === 'disable') {
    guildData.enabled = false;
    await saveVoiceTime();
    return interaction.reply({ content: 'Отслеживание времени в войс-каналах выключено.', flags: MessageFlags.Ephemeral });
  }

  if (subcommand === 'add') {
    const channel = interaction.options.getChannel('channel');
    guildData.trackedChannelIds ??= [];
    if (!guildData.trackedChannelIds.includes(channel.id)) {
      guildData.trackedChannelIds.push(channel.id);
      await saveVoiceTime();
    }
    return interaction.reply({ content: `Канал <#${channel.id}> добавлен в список отслеживаемых.`, flags: MessageFlags.Ephemeral });
  }

  if (subcommand === 'remove') {
    const channel = interaction.options.getChannel('channel');
    guildData.trackedChannelIds = (guildData.trackedChannelIds ?? []).filter((id) => id !== channel.id);
    await saveVoiceTime();
    return interaction.reply({ content: `Канал <#${channel.id}> удалён из списка отслеживаемых.`, flags: MessageFlags.Ephemeral });
  }

  if (subcommand === 'top') {
    const channel = interaction.options.getChannel('channel');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const top = await getChannelTop(interaction.client, interaction.guildId, channel.id, 10);
    if (top.length === 0) {
      return interaction.editReply(`Нет данных о времени в <#${channel.id}>.`);
    }
    const lines = top.map((entry, i) => `**#${i + 1}** <@${entry.userId}> — ${formatMs(entry.totalMs)}`);
    return interaction.editReply(`**Топ-10 по времени в <#${channel.id}>**\n${lines.join('\n')}`);
  }

  if (subcommand === 'debug') {
    const channel = interaction.options.getChannel('channel');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const info = await debugChannel(interaction.client, interaction.guildId, channel.id);
    const text = `**Debug <#${channel.id}>**\n${info}`;
    return interaction.editReply(text.slice(0, 2000));
  }

  if (subcommand === 'settime') {
    const channel = interaction.options.getChannel('channel');
    const hours = interaction.options.getInteger('hours');
    await setChannelTime(interaction.client, interaction.guildId, channel.id, hours);
    return interaction.reply({
      content: `✅ Время канала <#${channel.id}> установлено: **${hours} часов**. Теперь нажми «🏆 Выдать роли» в настройках.`,
      flags: MessageFlags.Ephemeral,
    });
  }
}

async function handleInteraction(interaction) {
  if (!interaction.inGuild()) return;
  if (!isAdministrator(interaction)) {
    return replyError(interaction, 'РљРѕРјР°РЅРґС‹ Р±РѕС‚Р° РґРѕСЃС‚СѓРїРЅС‹ С‚РѕР»СЊРєРѕ Р°РґРјРёРЅРёСЃС‚СЂР°С‚РѕСЂР°Рј СЃРµСЂРІРµСЂР°.');
  }
  if ((interaction.isChatInputCommand() && interaction.commandName === 'help')
    || interaction.customId?.startsWith('help:')) {
    try {
      return await handleHelpInteraction(interaction);
    } catch (error) {
      console.error(`Help interaction ${interaction.customId ?? 'command'} failed:`, error);
      return replyError(interaction, 'РќРµ СѓРґР°Р»РѕСЃСЊ РѕС‚РєСЂС‹С‚СЊ СЃРїСЂР°РІРєСѓ. РџРѕРїСЂРѕР±СѓР№С‚Рµ РµС‰С‘ СЂР°Р·.');
    }
  }

  try {
    if (interaction.isButton() && interaction.customId.startsWith('bulk:')) {
      return await handleBulkConfirmation(interaction);
    }
    if (interaction.isChatInputCommand() && interaction.commandName === 'settings') {
      return await handleSettingsInteraction(interaction, {
        getGuildConfig,
        saveConfig,
        roleIsManageable,
        requestBulkConfirmation,
        requestVerificationConfirmation,
        bypassMemberVerification,
        runServiceRoleSweep,
        config,
        checkForGithubReleases,
        postLatestGithubRelease,
        saveVoiceTime,
      });
    }
    if (interaction.customId?.startsWith('settings:')) {
      return await handleSettingsInteraction(interaction, {
        getGuildConfig,
        saveConfig,
        roleIsManageable,
        requestBulkConfirmation,
        requestVerificationConfirmation,
        bypassMemberVerification,
        runServiceRoleSweep,
        config,
        checkForGithubReleases,
        postLatestGithubRelease,
        saveVoiceTime,
      });
    }
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === 'releases') return await handleReleases(interaction);
    if (interaction.commandName === 'voice') {
      const sub = interaction.options.getSubcommand();
      if (sub === 'join') {
        const vc = interaction.member.voice.channel;
        if (!vc) return replyError(interaction, 'Зайдите в голосовой канал.');
        joinVoice(vc);
        return interaction.reply({ content: `Подключился к **${vc.name}**.`, flags: MessageFlags.Ephemeral });
      }
      if (sub === 'stay') {
        const vc = interaction.member.voice.channel;
        if (!vc) return replyError(interaction, 'Зайдите в голосовой канал.');
        joinStayVoice(vc);
        return interaction.reply({ content: `Буду постоянно в **${vc.name}**. Чтобы выгнать — \`/voice leave\`.`, flags: MessageFlags.Ephemeral });
      }
      if (sub === 'move') {
        const targetChannel = interaction.options.getChannel('channel') || interaction.member.voice.channel;
        if (!targetChannel) return replyError(interaction, 'Укажите канал или зайдите в голосовой канал.');
        if (!targetChannel.isVoiceBased?.()) return replyError(interaction, 'Это не голосовой канал.');
        const { stayChannels } = require('./voice');
        const isStay = stayChannels.has(interaction.guildId);
        if (isStay) {
          joinStayVoice(targetChannel);
        } else {
          joinVoice(targetChannel);
        }
        return interaction.reply({ content: `Перемещён в **${targetChannel.name}**.`, flags: MessageFlags.Ephemeral });
      }
      leaveVoice(interaction.guildId);
      return interaction.reply({ content: 'Отключился.', flags: MessageFlags.Ephemeral });
    }
    if (interaction.commandName === 'verify') await handleVerify(interaction);
    if (interaction.commandName === 'role') await handleRole(interaction);
    if (interaction.commandName === 'voicetime') await handleVoicetime(interaction);
  } catch (error) {
    console.error(`Interaction ${interaction.commandName ?? interaction.customId} failed:`, error);
    await replyError(interaction, 'РќРµ СѓРґР°Р»РѕСЃСЊ РІС‹РїРѕР»РЅРёС‚СЊ РєРѕРјР°РЅРґСѓ. РџСЂРѕРІРµСЂСЊС‚Рµ РїСЂР°РІР° Р±РѕС‚Р° Рё РёРµСЂР°СЂС…РёСЋ СЂРѕР»РµР№.');
  }
}

async function runServiceRoleSweep(client) {
  if (serviceSweepInProgress) return null;
  serviceSweepInProgress = true;
  const summaries = [];

  try {
    for (const guild of client.guilds.cache.values()) {
      const guildConfig = config[guild.id];
      const summary = {
        guildId: guild.id,
        guildName: guild.name,
        enabled: guildConfig?.serviceRolesEnabled !== false,
        configuredMilestones: 0,
        usableMilestones: 0,
        membersScanned: 0,
        assigned: 0,
        alreadyHasRole: 0,
        notDue: 0,
        unmanageableMembers: 0,
        missingRoles: 0,
        unmanageableRoles: 0,
        failed: 0,
        reason: null,
      };

      if (!summary.enabled) {
        summary.reason = 'automatic assignment is disabled';
        summaries.push(summary);
        console.info('[tenure]', JSON.stringify(summary));
        continue;
      }

      const normalizedMilestones = (guildConfig?.serviceRoles ?? [])
        .map(normalizeMilestone)
        .filter(Boolean);
      summary.configuredMilestones = normalizedMilestones.length;
      const milestones = normalizedMilestones.flatMap((milestone) => {
        const role = guild.roles.cache.get(milestone.roleId);
        if (!role) {
          summary.missingRoles += 1;
          return [];
        }
        if (!roleIsManageable(guild, role)) {
          summary.unmanageableRoles += 1;
          return [];
        }
        return [{ ...milestone, role }];
      });
      summary.usableMilestones = milestones.length;

      if (!botCanManageRoles(guild)) {
        summary.reason = 'bot is missing Manage Roles permission';
        summaries.push(summary);
        console.info('[tenure]', JSON.stringify(summary));
        continue;
      }
      if (milestones.length === 0) {
        summary.reason = 'no usable tenure milestones configured';
        summaries.push(summary);
        console.info('[tenure]', JSON.stringify(summary));
        continue;
      }

      let batch = [];
      const updateBatch = async () => {
        const results = await Promise.all(batch.map(async ({ member, role }) => {
          try {
            await member.roles.add(role, 'Member reached configured server tenure');
            return true;
          } catch (error) {
            console.warn(`Could not assign tenure role ${role.id} to ${member.id}:`, error.message);
            return false;
          }
        }));
        summary.assigned += results.filter(Boolean).length;
        summary.failed += results.filter((result) => !result).length;
        batch = [];
      };

      for await (const member of listGuildMembers(guild)) {
        if (member.user.bot) continue;
        summary.membersScanned += 1;
        if (!member.joinedAt) continue;
        for (const milestone of milestones) {
          const { role } = milestone;
          if (member.roles.cache.has(role.id)) {
            summary.alreadyHasRole += 1;
            continue;
          }
          if (!hasReachedTenure(member.joinedAt, milestone)) {
            summary.notDue += 1;
            continue;
          }
          if (!member.manageable) {
            summary.unmanageableMembers += 1;
            continue;
          }
          batch.push({ member, role });
          if (batch.length >= PARALLEL_ROLE_UPDATES) await updateBatch();
        }
      }
      if (batch.length) await updateBatch();
      summaries.push(summary);
      console.info('[tenure]', JSON.stringify(summary));
    }
  } catch (error) {
    console.error('Tenure role scan failed:', error);
  } finally {
    serviceSweepInProgress = false;
  }
  return summaries;
}

async function main() {
  if (!process.env.DISCORD_TOKEN) {
    throw new Error('Укажите DISCORD_TOKEN в .env');
  }

  await registerGuildCommands({
    token: process.env.DISCORD_TOKEN,
    clientId: process.env.CLIENT_ID,
    guildId: process.env.GUILD_ID,
  });
  await loadConfig();

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  });

  client.once('clientReady', () => {
    const targetGuildId = process.env.GUILD_ID;
    const targetGuild = targetGuildId ? client.guilds.cache.get(targetGuildId) : null;
    console.log(`Бот запущен: ${client.user.tag} (PID ${process.pid}); серверов: ${client.guilds.cache.size}`);
    if (targetGuild) {
      console.log(`Бот на сервере: ${targetGuild.name} (${targetGuild.id}).`);
    } else if (targetGuildId) {
      console.warn(`Бот не на сервере ${targetGuildId}.`);
    }
    void runServiceRoleSweep(client);
    startGithubReleaseWatcher(client, config, saveConfig, targetGuildId);
    void initVoiceTime(client).catch((error) => console.error('[voice-time] Init failed:', error));
    const sweepTimer = setInterval(() => void runServiceRoleSweep(client), SERVICE_SCAN_INTERVAL);
    sweepTimer.unref?.();
  });

  client.on('guildMemberAdd', async (member) => {
    const guildConfig = config[member.guild.id];
    if (!guildConfig) return;

    if (guildConfig.verifyNewMembers && botCanManageRoles(member.guild) && member.manageable) {
      try {
        await bypassMemberVerification(member, 'Automatic verification bypass for new member');
      } catch (error) {
        console.warn(`Could not bypass verification for new member ${member.id}:`, error.message);
      }
    }

    const roleIds = new Set();
    if (guildConfig.autoRoleEnabled && guildConfig.autoRoleId) {
      roleIds.add(guildConfig.autoRoleId);
    }

    for (const roleId of roleIds) {
      const role = member.guild.roles.cache.get(roleId);
      if (!roleIsManageable(member.guild, role) || !member.manageable) continue;
      try {
        await member.roles.add(role, 'Automatic role assignment for new member');
      } catch (error) {
        console.warn(`Could not assign automatic role ${roleId} to ${member.id}:`, error.message);
      }
    }
  });

  client.on('interactionCreate', (interaction) => {
    void handleInteraction(interaction).catch((error) => {
      console.error('Interaction handler failed:', error);
    });
  });

  client.on('messageCreate', async (message) => {
    if (message.author.bot || !message.guild) return;
    const conn = require('./voice').connections.get(message.guild.id);
    if (!conn) return;
    const member = message.member;
    if (!member?.voice?.channelId) return;
    const botChannelId = conn.joinConfig?.channelId;
    if (botChannelId && member.voice.channelId !== botChannelId) return;
    // читаем только обычный текст, без ссылок, команд и упоминаний
    let text = message.content?.trim();
    if (!text) return;
    if (text.startsWith('/') || text.startsWith('!') || text.startsWith('.')) return;
    // убираем ссылки и упоминания перед чтением
    text = text
      .replace(/https?:\/\/\S+/gi, 'ссылка')
      .replace(/<@!?\d+>/g, '')
      .replace(/<#\d+>/g, '')
      .replace(/<a?:\w+:\d+>/g, '')
      .trim();
    if (!text) return;
    try { await speakVoice(message.guild.id, text); } catch (e) { console.error('[voice] speak error:', e.message); }
  });

  await client.login(process.env.DISCORD_TOKEN);

  const { piperPaths, resolvePiper } = require('./voice');
  const { bin, model } = piperPaths();
  resolvePiper().then((resolved) => {
    if (!resolved) {
      console.warn(`[voice] piper не найден по ${bin}. Положите бинарник piper в ${bin} или задайте PIPER_BINARY.`);
    } else {
      console.log(`[voice] piper готов: ${resolved}`);
    }
  });
  const fsSync = require('node:fs');
  if (!fsSync.existsSync(model)) {
    console.warn(`[voice] модель не найдена по ${model}. Положите mari-russian-ru-medium.onnx.`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

async function gracefulShutdown(signal) {
  console.log(`[shutdown] Received ${signal}, saving voice time data...`);
  try {
    await flushActiveSessions();
    console.log('[shutdown] Voice time data saved.');
  } catch (error) {
    console.error('[shutdown] Failed to save voice time data:', error.message);
  }
  process.exit(0);
}

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
