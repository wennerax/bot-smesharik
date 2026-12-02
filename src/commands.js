const {
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');

const verifyCommand = new SlashCommandBuilder()
  .setName('verify')
  .setDescription('Подтвердить участника выдачей роли')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('set-role')
      .setDescription('Выбрать роль подтвержденного участника')
      .addRoleOption((option) =>
        option.setName('role').setDescription('Роль подтверждения').setRequired(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('member')
      .setDescription('Подтвердить одного участника')
      .addUserOption((option) =>
        option.setName('user').setDescription('Участник').setRequired(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('batch')
      .setDescription('Подтвердить несколько участников без роли')
      .addIntegerOption((option) =>
        option
          .setName('count')
          .setDescription('Максимальное количество участников за запуск (1-1000)')
          .setMinValue(1)
          .setMaxValue(1000)
          .setRequired(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand.setName('all').setDescription('Подтвердить всех участников без роли'),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('auto')
      .setDescription('Включить или выключить подтверждение новых участников')
      .addBooleanOption((option) =>
        option.setName('enabled').setDescription('Автоматически выдавать роль').setRequired(true),
      ),
  );

const roleCommand = new SlashCommandBuilder()
  .setName('role')
  .setDescription('Управление ролями участников')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('give')
      .setDescription('Выдать роль участнику')
      .addUserOption((option) =>
        option.setName('user').setDescription('Участник').setRequired(true),
      )
      .addRoleOption((option) =>
        option.setName('role').setDescription('Роль').setRequired(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('fill')
      .setDescription('Выдать роль всем, у кого её пока нет')
      .addRoleOption((option) =>
        option.setName('role').setDescription('Роль').setRequired(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('auto')
      .setDescription('Настроить роль, выдаваемую новым участникам')
      .addRoleOption((option) =>
        option.setName('role').setDescription('Роль для новых участников').setRequired(true),
      )
      .addBooleanOption((option) =>
        option.setName('enabled').setDescription('Автоматически выдавать роль').setRequired(true),
      ),
  );

const settingsCommand = new SlashCommandBuilder()
  .setName('settings')
  .setDescription('Открыть панель настройки бота')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

const helpCommand = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Открыть справочник команд сервера')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

module.exports = [helpCommand, verifyCommand, roleCommand, settingsCommand];