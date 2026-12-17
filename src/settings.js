const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} = require('discord.js');
const {
  DEFAULT_RELEASES_URL,
  DEFAULT_REPOSITORY,
  MAX_TRACKED_REPOSITORIES,
  ensureGithubReleaseSources,
  getSelectedGithubReleaseSource,
  parseGitHubReleasesUrl,
} = require('./github-releases');
const {
  MAX_TENURE,
  approximateDays,
  formatTenure,
  normalizeMilestone,
} = require('./tenure');
const {
  getGuildVoiceData,
  recalcRanks,
  checkActiveMilestones,
  fullRescan,
} = require('./voice-time');
const { addRows, addSeparator, addText, createPanel } = require('./ui');

const MAX_SERVICE_MILESTONES = 25;

function roleLabel(guild, roleId) {
  const role = roleId ? guild.roles.cache.get(roleId) : null;
  return role ? `${role}` : 'Не выбрана';
}

function makePanel(guild, title, description, rows = []) {
  const panel = createPanel(guild, 'Squad Смешарики', title);
  addText(panel, description);
  if (rows.length) {
    addSeparator(panel);
    addRows(panel, rows);
  }
  addText(panel, '-# НАСТРОЙКИ СОХРАНЯЮТСЯ АВТОМАТИЧЕСКИ');
  return { components: [panel] };
}

function button(customId, label, style = ButtonStyle.Secondary, disabled = false) {
  return new ButtonBuilder()
    .setCustomId(customId)
    .setLabel(label)
    .setStyle(style)
    .setDisabled(disabled);
}

function roleSelect(customId, placeholder) {
  return new ActionRowBuilder().addComponents(
    new RoleSelectMenuBuilder()
      .setCustomId(customId)
      .setPlaceholder(placeholder)
      .setMinValues(1)
      .setMaxValues(1),
  );
}

function homeRow() {
  return new ActionRowBuilder().addComponents(
    button('settings:home', '← Главное меню'),
  );
}

function githubSourceDescription(source) {
  if (!source.channelId) return 'Канал не выбран';
  return `Канал настроен, авто ${source.autoEnabled === false ? 'выключена' : 'включена'}`;
}

function githubView(guild, settings) {
  const sources = ensureGithubReleaseSources(settings);
  const selected = getSelectedGithubReleaseSource(settings);
  settings.githubReleaseSelectedRepository ??= selected.repository;

  const index = sources.indexOf(selected);
  const repository = selected.repository;
  const channelId = selected.channelId;
  const autoEnabled = Boolean(channelId) && selected.autoEnabled !== false;
  const releasesUrl = repository === DEFAULT_REPOSITORY
    ? DEFAULT_RELEASES_URL
    : `https://github.com/${repository}/releases`;

  const sourceMenu = new StringSelectMenuBuilder()
    .setCustomId('settings:github-source-select')
    .setPlaceholder('Выбрать репозиторий')
    .addOptions(sources.slice(0, MAX_TRACKED_REPOSITORIES).map((source) => ({
      label: source.repository,
      description: githubSourceDescription(source),
      value: source.repository,
      default: source.repository === repository,
    })));

  return makePanel(
    guild,
    'РЕЛИЗЫ GITHUB',
    `**Источник ${index + 1} из ${sources.length}**
${repository}
${releasesUrl}

**Канал публикации**
${channelId ? `<#${channelId}>` : 'Не выбран — выберите ниже'}
**Автопубликация**
${autoEnabled ? 'ВКЛЮЧЕНА' : 'ВЫКЛЮЧЕНА'}`,
    [
      new ActionRowBuilder().addComponents(sourceMenu),
      new ActionRowBuilder().addComponents(
        button('settings:github-source-edit', 'Изменить Releases URL'),
        button('settings:github-source-add', '+ Добавить', ButtonStyle.Success, sources.length >= MAX_TRACKED_REPOSITORIES),
        button('settings:github-source-remove', 'Удалить', ButtonStyle.Danger, sources.length <= 1),
      ),
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('settings:github-channel')
          .setPlaceholder('Выбрать канал для постов')
          .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setMinValues(1)
          .setMaxValues(1),
      ),
      new ActionRowBuilder().addComponents(
        button('settings:github-latest', 'Отправить последний релиз', ButtonStyle.Primary, !channelId),
        button('settings:github-auto-toggle', autoEnabled ? 'Выключить авто' : 'Включить авто', autoEnabled ? ButtonStyle.Danger : ButtonStyle.Success, !channelId),
        button('settings:home', '⌂ Главная'),
      ),
    ],
  );
}

function viewFor(section, guild, settings) {
  if (section === 'verify') {
    const enabled = Boolean(settings.verifyNewMembers);
    return makePanel(
      guild,
      'ПОДТВЕРЖДЕНИЕ УЧАСТНИКОВ',
      `**Новые участники**
Автоматическое разрешение: ${enabled ? '**ВКЛЮЧЕНО**' : 'выключено'}

При подтверждении бот включает исключение из требований проверки Discord, не выдавая роль.`,
      [
        new ActionRowBuilder().addComponents(
          new UserSelectMenuBuilder()
            .setCustomId('settings:verify-member')
            .setPlaceholder('Выбрать участника для подтверждения')
            .setMinValues(1)
            .setMaxValues(1),
        ),
        new ActionRowBuilder().addComponents(
          button('settings:verify-toggle', enabled ? 'Выключить авто' : 'Включить авто', enabled ? ButtonStyle.Danger : ButtonStyle.Success),
          button('settings:verify-all', 'Подтвердить всех', ButtonStyle.Danger),
          button('settings:home', '⌂ Главная'),
        ),
      ],
    );
  }

  if (section === 'roles') {
    const enabled = Boolean(settings.autoRoleEnabled);
    return makePanel(
      guild,
      'АВТОВЫДАЧА РОЛИ',
      `**Роль для новых участников**
${roleLabel(guild, settings.autoRoleId)}

**Статус**
${enabled ? '**АВТОВЫДАЧА ВКЛЮЧЕНА**' : 'Выключена'}`,
      [
        roleSelect('settings:auto-role', 'Выбрать роль для новых участников'),
        new ActionRowBuilder().addComponents(
          new UserSelectMenuBuilder()
            .setCustomId('settings:auto-member')
            .setPlaceholder('Выбрать участника для выдачи роли')
            .setMinValues(1)
            .setMaxValues(1)
            .setDisabled(!settings.autoRoleId),
        ),
        new ActionRowBuilder().addComponents(
          button('settings:auto-toggle', enabled ? 'Выключить автовыдачу' : 'Включить автовыдачу', enabled ? ButtonStyle.Danger : ButtonStyle.Success, !settings.autoRoleId),
          button('settings:auto-fill', 'Выдать всем без роли', ButtonStyle.Danger, !settings.autoRoleId),
          button('settings:home', '← Главное меню'),
        ),
      ],
    );
  }

  if (section === 'service') {
    const milestones = [...(settings.serviceRoles ?? [])]
      .map(normalizeMilestone)
      .filter(Boolean)
      .sort((left, right) => approximateDays(left) - approximateDays(right));
    const autoEnabled = settings.serviceRolesEnabled !== false;
    const description = milestones.length
      ? `${milestones.map((milestone) => `**${formatTenure(milestone)}** — ${roleLabel(guild, milestone.roleId)}`).join('\n')}

**Автовыдача за выслугу:** ${autoEnabled ? 'ВКЛЮЧЕНА' : 'ВЫКЛЮЧЕНА'}`
      : 'Пока нет настроенных сроков.';
    return makePanel(
      guild,
      'РОЛИ ЗА ВЫСЛУГУ',
      `${description}

-# Срок считается со дня вступления. Проверка выполняется каждые 6 часов.`,
      [
        new ActionRowBuilder().addComponents(
          button('settings:service-add', '+ Добавить срок', ButtonStyle.Primary, milestones.length >= MAX_SERVICE_MILESTONES),
          button('settings:service-remove', 'Удалить ступень', ButtonStyle.Danger, milestones.length === 0),
          button('settings:service-auto-toggle', autoEnabled ? 'Выключить авто' : 'Включить авто', autoEnabled ? ButtonStyle.Danger : ButtonStyle.Success, milestones.length === 0),
          button('settings:service-check', 'Проверить сейчас', ButtonStyle.Primary, milestones.length === 0),
        ),
        homeRow(),
      ],
    );
  }

  if (section === 'github') {
    return githubView(guild, settings);
  }

  if (section === 'voicetime') {
    const vtData = getGuildVoiceData(guild.id);
    const enabled = Boolean(vtData.enabled);
    const trackedIds = vtData.trackedChannelIds ?? [];
    const notifId = vtData.notificationChannelId;

    const channelLines = trackedIds.length
      ? trackedIds.map((id) => `<#${id}>`).join('\n')
      : 'Нет отслеживаемых каналов';

    const rows = [
      new ActionRowBuilder().addComponents(
        button('settings:voicetime-toggle', enabled ? 'Выключить отслеживание' : 'Включить отслеживание', enabled ? ButtonStyle.Danger : ButtonStyle.Success),
        button('settings:voicetime-award', '🏆 Выдать роли', ButtonStyle.Primary),
        button('settings:voicetime-recalc', '🔄 Пересчитать ранги', ButtonStyle.Secondary),
        button('settings:home', '⌂ Главная'),
      ),
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('settings:voicetime-add-channel')
          .setPlaceholder('+ Добавить канал для отслеживания')
          .setChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
          .setMinValues(1)
          .setMaxValues(1),
      ),
      new ActionRowBuilder().addComponents(
        new ChannelSelectMenuBuilder()
          .setCustomId('settings:voicetime-notif-channel')
          .setPlaceholder('Канал для уведомлений (только текстовые)')
          .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
          .setMinValues(1)
          .setMaxValues(1),
      ),
    ];

    if (trackedIds.length > 0) {
      const removeMenu = new StringSelectMenuBuilder()
        .setCustomId('settings:voicetime-remove-channel')
        .setPlaceholder('Удалить канал из отслеживаемых')
        .addOptions(trackedIds.slice(0, 25).map((id) => ({
          label: guild.channels?.cache?.get(id)?.name ?? id,
          value: id,
        })));
      rows.splice(3, 0, new ActionRowBuilder().addComponents(removeMenu));
    }

    return makePanel(
      guild,
      'ВРЕМЯ В ВОЙСЕ',
      `**Отслеживание времени в каналах**
Статус: ${enabled ? '**ВКЛЮЧЕНО**' : 'выключено'}

**Отслеживаемые каналы**
${channelLines}

**Канал для уведомлений**
${notifId ? `<#${notifId}>` : 'Не выбран — уведомления отключены'}`,
      rows,
    );
  }

  const serviceCount = (settings.serviceRoles ?? []).length;
  const vtData = getGuildVoiceData(guild.id);
  const vtEnabled = Boolean(vtData.enabled);
  const vtChannelCount = (vtData.trackedChannelIds ?? []).length;
  return makePanel(
    guild,
    'ЦЕНТР УПРАВЛЕНИЯ',
    `**Squad Смешарики**
Управление подтверждением доступа, ролями и наградами за выслугу.

🛡️ Авторазрешение новичкам: ${settings.verifyNewMembers ? 'включено' : 'выключено'}
🎖️ Роль новичкам: ${roleLabel(guild, settings.autoRoleId)}
⏳ Ступеней выслуги: **${serviceCount}**
🎙️ Время в войсе: ${vtEnabled ? `включено (каналов: ${vtChannelCount})` : 'выключено'}`,
    [new ActionRowBuilder().addComponents(
      button('settings:open:verify', 'Подтверждение'),
      button('settings:open:roles', 'Автовыдача роли'),
      button('settings:open:service', 'Выслуга'),
      button('settings:open:github', 'Релизы GitHub'),
      button('settings:open:voicetime', 'Время в войсе'),
    )],
  );
}

async function showSettings(interaction, section, context) {
  const settings = context.getGuildConfig(interaction.guildId);
  await interaction.update(viewFor(section, interaction.guild, settings));
}

async function handleSettingsInteraction(interaction, context) {
  if (interaction.isChatInputCommand() && interaction.commandName === 'settings') {
    return interaction.reply({
      ...viewFor('home', interaction.guild, context.getGuildConfig(interaction.guildId)),
      flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
    });
  }

  if (!interaction.customId?.startsWith('settings:')) return false;
  const settings = context.getGuildConfig(interaction.guildId);
  const customId = interaction.customId;

  if (interaction.isButton()) {
    if (customId === 'settings:home') return showSettings(interaction, 'home', context);
    if (customId === 'settings:open:verify') return showSettings(interaction, 'verify', context);
    if (customId === 'settings:open:roles') return showSettings(interaction, 'roles', context);
    if (customId === 'settings:open:service') return showSettings(interaction, 'service', context);
    if (customId === 'settings:open:github') return showSettings(interaction, 'github', context);
    if (customId === 'settings:open:voicetime') return showSettings(interaction, 'voicetime', context);

    if (customId === 'settings:github-source-add' || customId === 'settings:github-source-edit') {
      const editing = customId === 'settings:github-source-edit';
      const selected = editing ? getSelectedGithubReleaseSource(settings) : null;
      const sources = ensureGithubReleaseSources(settings);
      if (!editing && sources.length >= MAX_TRACKED_REPOSITORIES) {
        return interaction.reply({ content: `Можно добавить не более ${MAX_TRACKED_REPOSITORIES} репозиториев на сервер.`, flags: MessageFlags.Ephemeral });
      }

      const repositoryInput = new TextInputBuilder()
        .setCustomId('repository-url')
        .setStyle(TextInputStyle.Short)
        .setMaxLength(200)
        .setPlaceholder('https://github.com/owner/repo/releases')
        .setRequired(true);
      if (selected) repositoryInput.setValue(`https://github.com/${selected.repository}/releases`);

      const modal = new ModalBuilder()
        .setCustomId(editing ? 'settings:github-source-edit-modal' : 'settings:github-source-add-modal')
        .setTitle(editing ? 'Изменить Releases URL' : 'Добавить репозиторий')
        .addLabelComponents(
          new LabelBuilder()
            .setLabel('Ссылка на страницу Releases')
            .setDescription('Вставьте https://github.com/владелец/репозиторий/releases')
            .setTextInputComponent(repositoryInput),
        );
      return interaction.showModal(modal);
    }

    if (customId === 'settings:github-source-remove') {
      const sources = ensureGithubReleaseSources(settings);
      if (sources.length <= 1) {
        return interaction.reply({ content: 'Нельзя удалить последний источник. Добавьте другой репозиторий сначала.', flags: MessageFlags.Ephemeral });
      }
      const selected = getSelectedGithubReleaseSource(settings);
      settings.githubReleaseSources = sources.filter((source) => source.repository !== selected.repository);
      if (settings.githubReleaseCursors) delete settings.githubReleaseCursors[selected.repository];
      settings.githubReleaseSelectedRepository = settings.githubReleaseSources[0].repository;
      await context.saveConfig();
      return showSettings(interaction, 'github', context);
    }

    if (customId === 'settings:github-auto-toggle') {
      const source = getSelectedGithubReleaseSource(settings);
      if (!source.channelId) {
        return interaction.reply({ content: 'Сначала выберите канал для этого репозитория.', flags: MessageFlags.Ephemeral });
      }
      source.autoEnabled = source.autoEnabled === false;
      await context.saveConfig();
      await showSettings(interaction, 'github', context);
      if (source.autoEnabled) {
        void context.checkForGithubReleases({
          client: interaction.client,
          config: context.config,
          saveConfig: context.saveConfig,
          guildId: interaction.guildId,
          repository: source.repository,
          channelId: source.channelId,
        })
          .catch((error) => console.error(`[github-releases] Poll failed for ${source.repository}:`, error.message));
      }
      return;
    }

    if (customId === 'settings:github-latest') {
      const source = getSelectedGithubReleaseSource(settings);
      if (!source.channelId) {
        return interaction.reply({ content: 'Сначала выберите канал для этого репозитория.', flags: MessageFlags.Ephemeral });
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const result = await context.postLatestGithubRelease({
        client: interaction.client,
        config: context.config,
        saveConfig: context.saveConfig,
        guildId: interaction.guildId,
        repository: source.repository,
        channelId: source.channelId,
      });
      if (result.posted) {
        return interaction.editReply(`Последний релиз **${result.release.tag_name}** отправлен в <#${source.channelId}>.`);
      }
      if (result.skipped) return interaction.editReply('Проверка релизов уже выполняется. Попробуйте ещё раз через минуту.');
      return interaction.editReply('Не удалось найти опубликованный релиз для отправки.');
    }

    if (customId === 'settings:verify-toggle') {
      settings.verifyNewMembers = !settings.verifyNewMembers;
      await context.saveConfig();
      return showSettings(interaction, 'verify', context);
    }

    if (customId === 'settings:auto-toggle') {
      if (!settings.autoRoleId) {
        return interaction.reply({ content: 'Сначала выберите роль для новых участников.', flags: MessageFlags.Ephemeral });
      }
      settings.autoRoleEnabled = !settings.autoRoleEnabled;
      await context.saveConfig();
      return showSettings(interaction, 'roles', context);
    }

    if (customId === 'settings:service-auto-toggle') {
      const hasMilestones = (settings.serviceRoles ?? []).some(normalizeMilestone);
      if (!hasMilestones) {
        return interaction.reply({ content: 'Сначала добавьте хотя бы одну ступень выслуги.', flags: MessageFlags.Ephemeral });
      }
      settings.serviceRolesEnabled = settings.serviceRolesEnabled === false;
      await context.saveConfig();
      await showSettings(interaction, 'service', context);
      if (settings.serviceRolesEnabled) {
        void context.runServiceRoleSweep(interaction.client);
      }
      return;
    }

    if (customId === 'settings:service-check') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const summaries = await context.runServiceRoleSweep(interaction.client);
      const summary = summaries?.find((item) => item.guildId === interaction.guildId);
      if (!summary) {
        return interaction.editReply('Проверка уже выполняется или не смогла завершиться. Посмотрите журнал бота.');
      }
      if (summary.reason) {
        return interaction.editReply(`Проверка не выполнена: ${summary.reason}.`);
      }
      return interaction.editReply(
        `Проверка завершена. Участников проверено: ${summary.membersScanned}; ролей выдано: ${summary.assigned}; роль уже была: ${summary.alreadyHasRole}; срок ещё не наступил: ${summary.notDue}; участники выше роли бота: ${summary.unmanageableMembers}; недоступные боту роли: ${summary.unmanageableRoles}; ошибок выдачи: ${summary.failed}.`,
      );
    }

    if (customId === 'settings:service-add') {
      const modal = new ModalBuilder()
        .setCustomId('settings:service-duration')
        .setTitle('Новая ступень выслуги')
        .addLabelComponents(
          new LabelBuilder()
            .setLabel('Количество')
            .setDescription('Укажите длительность выслуги')
            .setTextInputComponent(
              new TextInputBuilder()
                .setCustomId('amount')
                .setStyle(TextInputStyle.Short)
                .setMinLength(1)
                .setMaxLength(5)
                .setPlaceholder('1')
                .setRequired(true),
            ),
          new LabelBuilder()
            .setLabel('Единица времени')
            .setStringSelectMenuComponent(
              new StringSelectMenuBuilder()
                .setCustomId('unit')
                .setPlaceholder('Выберите единицу')
                .addOptions(
                  { label: 'Дни', value: 'days' },
                  { label: 'Недели', value: 'weeks' },
                  { label: 'Месяцы', value: 'months' },
                  { label: 'Годы', value: 'years' },
                ),
            ),
        );
      return interaction.showModal(modal);
    }

    if (customId === 'settings:service-remove') {
      const milestones = settings.serviceRoles ?? [];
      if (milestones.length === 0) {
        return interaction.reply({ content: 'Нет настроенных ступеней для удаления.', flags: MessageFlags.Ephemeral });
      }
      const menu = new StringSelectMenuBuilder()
        .setCustomId('settings:service-remove-role')
        .setPlaceholder('Выберите ступень для удаления')
        .addOptions(milestones.slice(0, 25).map((milestone) => ({
          label: interaction.guild.roles.cache.get(milestone.roleId)?.name ?? 'Удалённая роль',
          description: `Выдаётся через ${formatTenure(milestone)}.`,
          value: milestone.roleId,
        })));
      const panel = createPanel(interaction.guild, 'Squad Смешарики', 'УДАЛЕНИЕ СТУПЕНИ');
      addText(panel, 'Выберите настройку, которую нужно убрать.');
      addSeparator(panel);
      addRows(panel, [new ActionRowBuilder().addComponents(menu), homeRow()]);
      return interaction.update({
        components: [panel],
      });
    }

    if (customId === 'settings:verify-all' || customId === 'settings:auto-fill') {
      if (customId === 'settings:verify-all') {
        return context.requestVerificationConfirmation(interaction);
      }
      const roleId = settings.autoRoleId;
      const role = interaction.guild.roles.cache.get(roleId);
      if (!context.roleIsManageable(interaction.guild, role)) {
        return interaction.reply({ content: 'Сначала выберите доступную боту роль.', flags: MessageFlags.Ephemeral });
      }
      return context.requestBulkConfirmation(interaction, role);
    }

    if (customId === 'settings:voicetime-toggle') {
      const vtData = getGuildVoiceData(interaction.guildId);
      vtData.enabled = !vtData.enabled;
      await context.saveVoiceTime();
      return showSettings(interaction, 'voicetime', context);
    }

    if (customId === 'settings:voicetime-award') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const awarded = await fullRescan(interaction.client, interaction.guildId);
      return interaction.editReply(
        awarded > 0
          ? `✅ Готово! Выдано новых ролей: **${awarded}**. Ранги пересчитаны.`
          : '✅ Готово! Новых рекордов нет — все роли актуальны.',
      );
    }

    if (customId === 'settings:voicetime-recalc') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const vtData = getGuildVoiceData(interaction.guildId);
      const trackedIds = vtData.trackedChannelIds ?? [];
      for (const channelId of trackedIds) {
        await recalcRanks(interaction.client, interaction.guildId, channelId);
      }
      return interaction.editReply(`🔄 Ранги пересчитаны для ${trackedIds.length} канал(ов).`);
    }
  }

  if (interaction.isRoleSelectMenu()) {
    const role = interaction.guild.roles.cache.get(interaction.values[0]);
    if (!context.roleIsManageable(interaction.guild, role)) {
      return interaction.reply({ content: 'Бот не может управлять этой ролью. Поднимите его роль выше неё.', flags: MessageFlags.Ephemeral });
    }

    if (customId === 'settings:auto-role') {
      settings.autoRoleId = role.id;
      await context.saveConfig();
      return showSettings(interaction, 'roles', context);
    }

    const addMatch = customId.match(/^settings:service-role:add:(\d{1,5}):(days|weeks|months|years)$/);
    if (addMatch) {
      const amount = Number(addMatch[1]);
      const unit = addMatch[2];
      settings.serviceRoles ??= [];
      const existing = settings.serviceRoles.find((milestone) => milestone.roleId === role.id);
      if (existing) {
        existing.amount = amount;
        existing.unit = unit;
        delete existing.days;
      }
      else if (settings.serviceRoles.length < MAX_SERVICE_MILESTONES) {
        settings.serviceRoles.push({ roleId: role.id, amount, unit });
      } else {
        return interaction.reply({ content: `Достигнут лимит в ${MAX_SERVICE_MILESTONES} ступеней выслуги.`, flags: MessageFlags.Ephemeral });
      }
      await context.saveConfig();
      return interaction.update(viewFor('service', interaction.guild, settings));
    }
  }

  if (interaction.isStringSelectMenu() && customId === 'settings:service-remove-role') {
    settings.serviceRoles = (settings.serviceRoles ?? [])
      .filter((milestone) => milestone.roleId !== interaction.values[0]);
    await context.saveConfig();
    return interaction.update(viewFor('service', interaction.guild, settings));
  }

  if (interaction.isStringSelectMenu() && customId === 'settings:github-source-select') {
    const sources = ensureGithubReleaseSources(settings);
    const selected = sources.find((source) => source.repository === interaction.values[0]);
    if (!selected) return interaction.reply({ content: 'Источник не найден. Обновите меню.', flags: MessageFlags.Ephemeral });
    settings.githubReleaseSelectedRepository = selected.repository;
    await context.saveConfig();
    return showSettings(interaction, 'github', context);
  }

  if (interaction.isChannelSelectMenu() && customId === 'settings:github-channel') {
    const source = getSelectedGithubReleaseSource(settings);
    source.channelId = interaction.values[0];
    await context.saveConfig();
    return showSettings(interaction, 'github', context);
  }

  if (interaction.isChannelSelectMenu() && customId === 'settings:voicetime-add-channel') {
    const vtData = getGuildVoiceData(interaction.guildId);
    vtData.trackedChannelIds ??= [];
    const channelId = interaction.values[0];
    if (!vtData.trackedChannelIds.includes(channelId)) {
      vtData.trackedChannelIds.push(channelId);
    }
    await context.saveVoiceTime();
    return showSettings(interaction, 'voicetime', context);
  }

  if (interaction.isChannelSelectMenu() && customId === 'settings:voicetime-notif-channel') {
    const vtData = getGuildVoiceData(interaction.guildId);
    vtData.notificationChannelId = interaction.values[0];
    await context.saveVoiceTime();
    return showSettings(interaction, 'voicetime', context);
  }

  if (interaction.isStringSelectMenu() && customId === 'settings:voicetime-remove-channel') {
    const vtData = getGuildVoiceData(interaction.guildId);
    vtData.trackedChannelIds = (vtData.trackedChannelIds ?? []).filter((id) => id !== interaction.values[0]);
    await context.saveVoiceTime();
    return showSettings(interaction, 'voicetime', context);
  }

  if (interaction.isUserSelectMenu()) {
    const member = await interaction.guild.members.fetch(interaction.values[0]).catch(() => null);
    if (!member) return interaction.reply({ content: 'Участник не найден на сервере.', flags: MessageFlags.Ephemeral });
    if (!member.manageable) {
      return interaction.reply({ content: 'Бот не может управлять этим участником из-за иерархии ролей.', flags: MessageFlags.Ephemeral });
    }

    if (customId === 'settings:verify-member') {
      if (member.user.bot) return interaction.reply({ content: 'Нельзя подтверждать ботов этой командой.', flags: MessageFlags.Ephemeral });
      const changed = await context.bypassMemberVerification(member, 'Verification bypass approved by server administrator');
      const result = changed ? 'исключение из требований проверки включено' : 'исключение из требований проверки уже включено';
      return interaction.reply({ content: `Для участника ${member.user} ${result}.`, flags: MessageFlags.Ephemeral });
    }

    const roleId = customId === 'settings:auto-member' ? settings.autoRoleId : null;
    if (!roleId) return interaction.reply({ content: 'Сначала выберите роль в этом разделе.', flags: MessageFlags.Ephemeral });
    const role = interaction.guild.roles.cache.get(roleId);
    if (!context.roleIsManageable(interaction.guild, role)) {
      return interaction.reply({ content: 'Бот не может управлять этой ролью. Проверьте иерархию ролей.', flags: MessageFlags.Ephemeral });
    }
    await member.roles.add(role, 'Role assigned from the server settings panel');
    return interaction.reply({ content: `Роль ${role} выдана участнику ${member.user}.`, flags: MessageFlags.Ephemeral });
  }

  if (interaction.isModalSubmit() && customId === 'settings:service-duration') {
    const rawAmount = interaction.fields.getTextInputValue('amount').trim();
    const amount = Number(rawAmount);
    const unit = interaction.fields.getStringSelectValues('unit')[0];
    if (!/^\d{1,5}$/.test(rawAmount) || !MAX_TENURE[unit] || amount < 1 || amount > MAX_TENURE[unit]) {
      return interaction.reply({ content: 'Укажите допустимое количество для выбранной единицы времени.', flags: MessageFlags.Ephemeral });
    }
    const menu = new RoleSelectMenuBuilder()
      .setCustomId(`settings:service-role:add:${amount}:${unit}`)
      .setPlaceholder('Выберите роль для этой ступени')
      .setMinValues(1)
      .setMaxValues(1);
    const panel = createPanel(interaction.guild, 'Squad Смешарики', 'НОВАЯ СТУПЕНЬ ВЫСЛУГИ');
    addText(panel, `Роль будет выдаваться через **${formatTenure({ roleId: 'pending', amount, unit })}** после вступления.`);
    addSeparator(panel);
    addRows(panel, [new ActionRowBuilder().addComponents(menu)]);
    addText(panel, '-# ВЫБЕРИТЕ РОЛЬ ДЛЯ ЭТОГО СРОКА');
    return interaction.reply({
      components: [panel],
      flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
    });
  }

  if (interaction.isModalSubmit() && (customId === 'settings:github-source-add-modal' || customId === 'settings:github-source-edit-modal')) {
    const editing = customId === 'settings:github-source-edit-modal';
    const repository = parseGitHubReleasesUrl(interaction.fields.getTextInputValue('repository-url'));
    if (!repository) {
      return interaction.reply({
        content: 'Ссылка должна вести на страницу Releases публичного репозитория github.com, например https://github.com/Timon2306/mimic-discord/releases.',
        flags: MessageFlags.Ephemeral,
      });
    }

    const sources = ensureGithubReleaseSources(settings);
    const existing = sources.find((source) => source.repository === repository);
    if (editing) {
      const selected = getSelectedGithubReleaseSource(settings);
      if (existing && existing !== selected) {
        return interaction.reply({ content: 'Этот репозиторий уже добавлен. Выберите его в списке источников.', flags: MessageFlags.Ephemeral });
      }
      const previousRepository = selected.repository;
      selected.repository = repository;
      settings.githubReleaseSelectedRepository = repository;
      if (previousRepository !== repository && settings.githubReleaseCursors?.[previousRepository]) {
        settings.githubReleaseCursors[repository] = settings.githubReleaseCursors[previousRepository];
        delete settings.githubReleaseCursors[previousRepository];
      }
    } else if (existing) {
      settings.githubReleaseSelectedRepository = existing.repository;
    } else {
      if (sources.length >= MAX_TRACKED_REPOSITORIES) {
        return interaction.reply({ content: `Можно добавить не более ${MAX_TRACKED_REPOSITORIES} репозиториев на сервер.`, flags: MessageFlags.Ephemeral });
      }
      sources.push({ repository, channelId: null, autoEnabled: true });
      settings.githubReleaseSelectedRepository = repository;
    }

    await context.saveConfig();
    return interaction.update(viewFor('github', interaction.guild, settings));
  }

  return true;
}

module.exports = { handleSettingsInteraction, viewFor };
