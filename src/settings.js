const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  UserSelectMenuBuilder,
} = require('discord.js');
const { addRows, addSeparator, addText, createPanel } = require('./ui');

const MAX_SERVICE_MILESTONES = 25;

function roleLabel(guild, roleId) {
  const role = roleId && guild.roles.cache.get(roleId);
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

function viewFor(section, guild, settings) {
  if (section === 'verify') {
    const enabled = Boolean(settings.verifyNewMembers);
    return makePanel(
      guild,
      'ПОДТВЕРЖДЕНИЕ УЧАСТНИКОВ',
      `**Роль подтверждения**\n${roleLabel(guild, settings.verificationRoleId)}\n\n**Новые участники**\nАвтовыдача: ${enabled ? '**ВКЛЮЧЕНА**' : 'выключена'}`,
      [
        roleSelect('settings:verify-role', 'Выбрать роль подтверждения'),
        new ActionRowBuilder().addComponents(
          new UserSelectMenuBuilder()
            .setCustomId('settings:verify-member')
            .setPlaceholder('Выбрать участника для подтверждения')
            .setMinValues(1)
            .setMaxValues(1)
            .setDisabled(!settings.verificationRoleId),
        ),
        new ActionRowBuilder().addComponents(
          button('settings:verify-toggle', enabled ? 'Выключить автовыдачу' : 'Включить автовыдачу', enabled ? ButtonStyle.Danger : ButtonStyle.Success, !settings.verificationRoleId),
          button('settings:verify-all', 'Подтвердить всех', ButtonStyle.Danger, !settings.verificationRoleId),
          button('settings:home', '← Главное меню'),
        ),
        new ActionRowBuilder().addComponents(
          button('settings:verify-toggle', enabled ? 'Отключить авто' : 'Включить авто', enabled ? ButtonStyle.Danger : ButtonStyle.Success, !settings.verificationRoleId),
          button('settings:verify-all', 'Подтвердить всех', ButtonStyle.Danger, !settings.verificationRoleId),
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
      `**Роль для новых участников**\n${roleLabel(guild, settings.autoRoleId)}\n\n**Статус**\n${enabled ? '**АВТОВЫДАЧА ВКЛЮЧЕНА**' : 'Выключена'}`,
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
        new ActionRowBuilder().addComponents(
          button('settings:auto-toggle', enabled ? 'Отключить авто' : 'Включить авто', enabled ? ButtonStyle.Danger : ButtonStyle.Success, !settings.autoRoleId),
          button('settings:auto-fill', 'Выдать всем', ButtonStyle.Danger, !settings.autoRoleId),
          button('settings:home', '⌂ Главная'),
        ),
      ],
    );
  }

  if (section === 'service') {
    const milestones = [...(settings.serviceRoles ?? [])]
      .sort((left, right) => left.days - right.days);
    const description = milestones.length
      ? milestones.map(({ roleId, days }) => `**${days} дн.** — ${roleLabel(guild, roleId)}`).join('\n')
      : 'Пока нет настроенных сроков.';
    return makePanel(
      guild,
      'РОЛИ ЗА ВЫСЛУГУ',
      `${description}\n\n-# Срок считается со дня вступления. Проверка выполняется каждые 6 часов.`,
      [
        new ActionRowBuilder().addComponents(
          button('settings:service-add', '+ Добавить срок', ButtonStyle.Primary, milestones.length >= MAX_SERVICE_MILESTONES),
          button('settings:service-remove', 'Удалить ступень', ButtonStyle.Danger, milestones.length === 0),
        ),
        homeRow(),
      ],
    );
  }

  const serviceCount = (settings.serviceRoles ?? []).length;
  return makePanel(
    guild,
    'ЦЕНТР УПРАВЛЕНИЯ',
    `**Squad Смешарики**\nУправление подтверждением, ролями и наградами за выслугу.\n\n🛡️ Подтверждение: ${roleLabel(guild, settings.verificationRoleId)}\n🎖️ Роль новичкам: ${roleLabel(guild, settings.autoRoleId)}\n⏳ Ступеней выслуги: **${serviceCount}**`,
    [new ActionRowBuilder().addComponents(
      button('settings:open:verify', 'Подтверждение'),
      button('settings:open:roles', 'Автовыдача роли'),
      button('settings:open:service', 'Выслуга'),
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

    if (customId === 'settings:verify-toggle') {
      if (!settings.verificationRoleId) {
        return interaction.reply({ content: 'Сначала выберите роль подтверждения.', ephemeral: true });
      }
      settings.verifyNewMembers = !settings.verifyNewMembers;
      await context.saveConfig();
      return showSettings(interaction, 'verify', context);
    }

    if (customId === 'settings:auto-toggle') {
      if (!settings.autoRoleId) {
        return interaction.reply({ content: 'Сначала выберите роль для новых участников.', ephemeral: true });
      }
      settings.autoRoleEnabled = !settings.autoRoleEnabled;
      await context.saveConfig();
      return showSettings(interaction, 'roles', context);
    }

    if (customId === 'settings:service-add') {
      const modal = new ModalBuilder()
        .setCustomId('settings:service-days')
        .setTitle('Новая ступень выслуги')
        .addLabelComponents(
          new LabelBuilder()
            .setLabel('Срок в днях')
            .setDescription('От 1 до 3650 дней с даты вступления на сервер')
            .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('days')
            .setStyle(TextInputStyle.Short)
            .setMinLength(1)
            .setMaxLength(4)
            .setPlaceholder('365')
            .setRequired(true),
            ),
        );
      return interaction.showModal(modal);
    }

    if (customId === 'settings:service-remove') {
      const milestones = settings.serviceRoles ?? [];
      if (milestones.length === 0) {
        return interaction.reply({ content: 'Нет настроенных ступеней для удаления.', ephemeral: true });
      }
      const menu = new StringSelectMenuBuilder()
        .setCustomId('settings:service-remove-role')
        .setPlaceholder('Выберите ступень для удаления')
        .addOptions(milestones.slice(0, 25).map(({ roleId, days }) => ({
          label: interaction.guild.roles.cache.get(roleId)?.name ?? 'Удалённая роль',
          description: `Выдаётся через ${days} дн.`,
          value: roleId,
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
      const roleId = customId === 'settings:verify-all'
        ? settings.verificationRoleId
        : settings.autoRoleId;
      const role = interaction.guild.roles.cache.get(roleId);
      if (!context.roleIsManageable(interaction.guild, role)) {
        return interaction.reply({ content: 'Сначала выберите доступную боту роль.', ephemeral: true });
      }
      return context.requestBulkConfirmation(interaction, role);
    }
  }

  if (interaction.isRoleSelectMenu()) {
    const role = interaction.guild.roles.cache.get(interaction.values[0]);
    if (!context.roleIsManageable(interaction.guild, role)) {
      return interaction.reply({ content: 'Бот не может управлять этой ролью. Поднимите его роль выше неё.', ephemeral: true });
    }

    if (customId === 'settings:verify-role') {
      settings.verificationRoleId = role.id;
      await context.saveConfig();
      return showSettings(interaction, 'verify', context);
    }

    if (customId === 'settings:auto-role') {
      settings.autoRoleId = role.id;
      await context.saveConfig();
      return showSettings(interaction, 'roles', context);
    }

    const addMatch = customId.match(/^settings:service-role:add:(\d{1,4})$/);
    if (addMatch) {
      const days = Number(addMatch[1]);
      settings.serviceRoles ??= [];
      const existing = settings.serviceRoles.find((milestone) => milestone.roleId === role.id);
      if (existing) existing.days = days;
      else if (settings.serviceRoles.length < MAX_SERVICE_MILESTONES) {
        settings.serviceRoles.push({ roleId: role.id, days });
      } else {
        return interaction.reply({ content: 'Достигнут лимит в 25 ступеней выслуги.', ephemeral: true });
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

  if (interaction.isUserSelectMenu()) {
    const roleId = customId === 'settings:verify-member'
      ? settings.verificationRoleId
      : customId === 'settings:auto-member'
        ? settings.autoRoleId
        : null;
    if (!roleId) return interaction.reply({ content: 'Сначала выберите роль в этом разделе.', ephemeral: true });

    const role = interaction.guild.roles.cache.get(roleId);
    if (!context.roleIsManageable(interaction.guild, role)) {
      return interaction.reply({ content: 'Бот не может управлять этой ролью. Проверьте иерархию ролей.', ephemeral: true });
    }
    const member = await interaction.guild.members.fetch(interaction.values[0]).catch(() => null);
    if (!member) return interaction.reply({ content: 'Участник не найден на сервере.', ephemeral: true });
    if (!member.manageable) {
      return interaction.reply({ content: 'Бот не может управлять этим участником из-за иерархии ролей.', ephemeral: true });
    }
    await member.roles.add(role, 'Role assigned from the server settings panel');
    return interaction.reply({ content: `Роль ${role} выдана участнику ${member.user}.`, ephemeral: true });
  }

  if (interaction.isModalSubmit() && customId === 'settings:service-days') {
    const rawDays = interaction.fields.getTextInputValue('days').trim();
    const days = Number(rawDays);
    if (!/^\d{1,4}$/.test(rawDays) || days < 1 || days > 3650) {
      return interaction.reply({ content: 'Введите целое число дней от 1 до 3650.', ephemeral: true });
    }
    const menu = new RoleSelectMenuBuilder()
      .setCustomId(`settings:service-role:add:${days}`)
      .setPlaceholder('Выберите роль для этой ступени')
      .setMinValues(1)
      .setMaxValues(1);
    const panel = createPanel(interaction.guild, 'Squad Смешарики', 'НОВАЯ СТУПЕНЬ ВЫСЛУГИ');
    addText(panel, `Роль будет выдаваться через **${days} дн.** после вступления.`);
    addSeparator(panel);
    addRows(panel, [new ActionRowBuilder().addComponents(menu)]);
    addText(panel, '-# ВЫБЕРИТЕ РОЛЬ ДЛЯ ЭТОГО СРОКА');
    return interaction.reply({
      components: [panel],
      flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
    });
  }

  return true;
}

module.exports = { handleSettingsInteraction };