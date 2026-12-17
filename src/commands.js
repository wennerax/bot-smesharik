const {
  PermissionFlagsBits,
  SlashCommandBuilder,
} = require('discord.js');

const verifyCommand = new SlashCommandBuilder()
  .setName('verify')
  .setDescription('Разрешить участнику доступ без роли подтверждения')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('member')
      .setDescription('Разрешить выбранному участнику доступ без роли')
      .addUserOption((option) =>
        option.setName('user').setDescription('Участник').setRequired(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('batch')
      .setDescription('Разрешить доступ выбранному количеству участников')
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
    subcommand.setName('all').setDescription('Разрешить доступ всем участникам'),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('auto')
      .setDescription('Автоматически разрешать доступ новым участникам')
      .addBooleanOption((option) =>
        option.setName('enabled').setDescription('Авторазрешение доступа').setRequired(true),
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

const releasesCommand = new SlashCommandBuilder()
  .setName('releases')
  .setDescription('Проверить и настроить уведомления о релизах репозиториев')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((subcommand) =>
    subcommand
      .setName('latest')
      .setDescription('Опубликовать последний релиз выбранного источника'),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName('auto')
      .setDescription('Включить или выключить автоматические уведомления')
      .addBooleanOption((option) =>
        option.setName('enabled').setDescription('Автопубликация новых релизов').setRequired(true),
      ),
  );

const voiceCommand = new SlashCommandBuilder()
  .setName('voice')
  .setDescription('Управление голосовым чтением сообщений')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((s) => s.setName('join').setDescription('Подключить бота к вашему голосовому каналу'))
  .addSubcommand((s) => s.setName('leave').setDescription('Отключить бота от голосового канала'))
  .addSubcommand((s) => s.setName('stay').setDescription('Бот войдёт в ваш войс и будет там постоянно'))
  .addSubcommand((s) =>
    s.setName('move')
      .setDescription('Переместить бота в другой голосовой канал')
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Голосовой канал').setRequired(false),
      ),
  );

const voicetimeCommand = new SlashCommandBuilder()
  .setName('voicetime')
  .setDescription('Управление отслеживанием времени в войс-каналах')
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
  .addSubcommand((s) => s.setName('enable').setDescription('Включить отслеживание времени'))
  .addSubcommand((s) => s.setName('disable').setDescription('Выключить отслеживание времени'))
  .addSubcommand((s) =>
    s.setName('add')
      .setDescription('Добавить канал в список отслеживаемых')
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Голосовой канал').setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s.setName('remove')
      .setDescription('Убрать канал из списка отслеживаемых')
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Голосовой канал').setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s.setName('top')
      .setDescription('Показать топ-10 по времени в канале')
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Голосовой канал').setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s.setName('debug')
      .setDescription('Показать сырые данные по каналу')
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Голосовой канал').setRequired(true),
      ),
  )
  .addSubcommand((s) =>
    s.setName('settime')
      .setDescription('Вручную задать накопленное время канала (для коррекции)')
      .addChannelOption((o) =>
        o.setName('channel').setDescription('Голосовой канал').setRequired(true),
      )
      .addIntegerOption((o) =>
        o.setName('hours').setDescription('Количество часов').setMinValue(0).setMaxValue(100000).setRequired(true),
      ),
  );

module.exports = [helpCommand, releasesCommand, verifyCommand, roleCommand, settingsCommand, voiceCommand, voicetimeCommand];