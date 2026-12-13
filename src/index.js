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
const { join: joinVoice, leave: leaveVoice, speak: speakVoice } = require('./voice');
const {
  checkForGithubReleases,
  getSelectedGithubReleaseSource,
  postLatestGithubRelease,
  startGithubReleaseWatcher,
} = require('./github-releases');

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
    return replyError(interaction, 'На этом сервере уже выполняется массовая выдача ролей.');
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
      `Готово. Выдана роль ${role} участникам: ${added}. Не удалось: ${failed}.`,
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
    ? `до **${limit}** участников без этой роли`
    : 'всех участников без этой роли';
  const panel = createPanel(interaction.guild, interaction.guild.name, 'ПОДТВЕРЖДЕНИЕ ДЕЙСТВИЯ');
  addText(panel, `### ⚠️ Массовая выдача роли\nБудет выдана роль ${role} для ${target}.`);
  addSeparator(panel);
  addRows(panel, [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`bulk:confirm:${token}`)
      .setLabel('Подтвердить')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`bulk:cancel:${token}`)
      .setLabel('Отмена')
      .setStyle(ButtonStyle.Secondary),
  )]);
  addText(panel, '-# ПОДТВЕРЖДЕНИЕ ДЕЙСТВУЕТ 60 СЕКУНД');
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
    ? `до **${limit}** участников`
    : 'всех участников';
  const panel = createPanel(interaction.guild, interaction.guild.name, 'ПОДТВЕРЖДЕНИЕ УЧАСТНИКОВ');
  addText(panel, `### 🛡️ Разрешить доступ\nДля ${target} будет включено исключение из требований проверки Discord.`);
  addSeparator(panel);
  addRows(panel, [new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`bulk:confirm:${token}`)
      .setLabel('Подтвердить')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`bulk:cancel:${token}`)
      .setLabel('Отмена')
      .setStyle(ButtonStyle.Secondary),
  )]);
  addText(panel, '-# ДЕЙСТВИЕ ДЕЙСТВИТЕЛЬНО 60 СЕКУНД');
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
    return replyError(interaction, 'На этом сервере уже выполняется массовое действие.');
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
      `Готово. Исключение из требований проверки включено для участников: ${confirmed}. Не удалось: ${failed}.`,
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
    return replyError(interaction, 'Это подтверждение устарело или принадлежит другому участнику.');
  }
  pendingBulkActions.delete(token);

  if (action === 'cancel') {
    return interaction.update({ content: 'Массовая выдача отменена.', embeds: [], components: [] });
  }

  if (pending.verification) {
    if (!botCanManageRoles(interaction.guild)) {
      return replyError(interaction, 'Боту нужно разрешение «Управлять ролями» для изменения флага проверки.');
    }
    return bypassVerificationForMembers(interaction, pending.limit);
  }

  const role = interaction.guild.roles.cache.get(pending.roleId);
  if (!roleIsManageable(interaction.guild, role) || !botCanManageRoles(interaction.guild)) {
    return replyError(interaction, 'Роль больше недоступна боту. Проверьте права и иерархию ролей.');
  }
  return addRoleToMembers(interaction, role, pending.limit);
}

async function handleVerify(interaction) {
  const subcommand = interaction.options.getSubcommand();
  const guildConfig = getGuildConfig(interaction.guildId);

  if (subcommand === 'auto') {
    guildConfig.verifyNewMembers = interaction.options.getBoolean('enabled');
    await saveConfig();
    const state = guildConfig.verifyNewMembers ? 'включено' : 'выключено';
    return interaction.reply({ content: `Автоматическое разрешение новым участникам ${state}.`, flags: MessageFlags.Ephemeral });
  }

  if (!botCanManageRoles(interaction.guild)) {
    return replyError(interaction, 'Боту нужно разрешение «Управлять ролями» для изменения флага проверки.');
  }

  if (subcommand === 'member') {
    const user = interaction.options.getUser('user');
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) return replyError(interaction, 'Участник не найден на этом сервере.');
    if (!member.manageable) return replyError(interaction, 'Бот не может управлять этим участником из-за иерархии ролей.');
    if (member.user.bot) return replyError(interaction, 'Нельзя подтверждать ботов этой командой.');
    if (!await bypassMemberVerification(member, 'Verification bypass approved by server administrator')) {
      return interaction.reply({ content: `Для участника ${user} исключение из проверки уже включено.`, flags: MessageFlags.Ephemeral });
    }
    return interaction.reply({ content: `Для участника ${user} включено исключение из требований проверки Discord.`, flags: MessageFlags.Ephemeral });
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
      return replyError(interaction, 'Бот не может управлять этой ролью. Поднимите его роль выше неё.');
    }
    guildConfig.autoRoleId = role.id;
    guildConfig.autoRoleEnabled = interaction.options.getBoolean('enabled');
    await saveConfig();
    const state = guildConfig.autoRoleEnabled ? 'включена' : 'выключена';
    return interaction.reply({ content: `Автовыдача роли ${role} ${state}.`, flags: MessageFlags.Ephemeral });
  }

  const role = interaction.options.getRole('role');
  if (!roleIsManageable(interaction.guild, role)) {
    return replyError(interaction, 'Бот не может управлять этой ролью. Поднимите его роль выше неё.');
  }
  if (!botCanManageRoles(interaction.guild)) {
    return replyError(interaction, 'Боту нужно разрешение «Управлять ролями».');
  }

  if (subcommand === 'give') {
    const user = interaction.options.getUser('user');
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);
    if (!member) return replyError(interaction, 'Участник не найден на этом сервере.');
    if (!member.manageable) return replyError(interaction, 'Бот не может управлять этим участником из-за иерархии ролей.');
    await member.roles.add(role, 'Role assigned by server moderator');
    return interaction.reply({ content: `Роль ${role} выдана участнику ${user}.`, flags: MessageFlags.Ephemeral });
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
      return replyError(interaction, 'Сначала выберите канал для текущего источника в `/settings` → `Релизы GitHub`.');
    }
    source.autoEnabled = enabled;
    await saveConfig();
    const state = source.autoEnabled ? 'включены' : 'выключены';
    await interaction.reply({
      content: `Автоматические уведомления для ${source.repository} ${state}.${source.channelId ? ` Канал: <#${source.channelId}>.` : ''}`,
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
    return replyError(interaction, 'Сначала выберите канал для текущего источника в `/settings` → `Релизы GitHub`.');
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
    return interaction.editReply(`Последний релиз **${result.release.tag_name}** из ${source.repository} отправлен в <#${source.channelId}>.`);
  }
  if (result.skipped) return interaction.editReply('Проверка релизов уже выполняется. Попробуйте ещё раз через минуту.');
  return interaction.editReply('Не удалось найти опубликованный релиз для отправки.');
}

async function handleInteraction(interaction) {
  if (!interaction.inGuild()) return;
  if (!isAdministrator(interaction)) {
    return replyError(interaction, 'Команды бота доступны только администраторам сервера.');
  }
  if ((interaction.isChatInputCommand() && interaction.commandName === 'help')
    || interaction.customId?.startsWith('help:')) {
    try {
      return await handleHelpInteraction(interaction);
    } catch (error) {
      console.error(`Help interaction ${interaction.customId ?? 'command'} failed:`, error);
      return replyError(interaction, 'Не удалось открыть справку. Попробуйте ещё раз.');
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
      });
    }
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === 'releases') return await handleReleases(interaction);
    if (interaction.commandName === 'voice') {
      if (interaction.options.getSubcommand() === 'join') {
        const vc = interaction.member.voice.channel;
        if (!vc) return replyError(interaction, 'Зайдите в голосовой канал.');
        joinVoice(vc);
        return interaction.reply({ content: `Подключился к ${vc.name}.`, flags: MessageFlags.Ephemeral });
      }
      leaveVoice(interaction.guildId);
      return interaction.reply({ content: 'Отключился.', flags: MessageFlags.Ephemeral });
    }
    if (interaction.commandName === 'verify') await handleVerify(interaction);
    if (interaction.commandName === 'role') await handleRole(interaction);
  } catch (error) {
    console.error(`Interaction ${interaction.commandName ?? interaction.customId} failed:`, error);
    await replyError(interaction, 'Не удалось выполнить команду. Проверьте права бота и иерархию ролей.');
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
    throw new Error('Укажите DISCORD_TOKEN в файле .env');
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
      console.log(`Бот состоит в целевом сервере: ${targetGuild.name} (${targetGuild.id}).`);
    } else if (targetGuildId) {
      console.warn(`Бот не состоит в сервере ${targetGuildId}. Пригласите bot-user на Squad Смешарики.`);
    }
    void runServiceRoleSweep(client);
    startGithubReleaseWatcher(client, config, saveConfig, targetGuildId);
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
    // only users in the same voice channel the bot is in
    const botChannelId = conn.joinConfig?.channelId;
    if (botChannelId && member.voice.channelId !== botChannelId) return;
    const text = message.content?.trim();
    if (!text) return;
    try { await speakVoice(message.guild.id, text); } catch (e) { console.error(e); }
  });

  await client.login(process.env.DISCORD_TOKEN);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});