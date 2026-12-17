const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  StringSelectMenuBuilder,
} = require('discord.js');
const { addRows, addSeparator, addText, createPanel } = require('./ui');

const PAGES = [
  {
    id: 'start',
    label: 'Общее',
    emoji: '📋',
    title: 'ОСНОВНОЕ',
    body: [
      '`/help` — открыть эту справку.',
      '`/settings` — открыть меню управления сервером. Доступно администраторам.',
    ].join('\n'),
  },
  {
    id: 'verify',
    label: 'Подтверждение',
    emoji: '🛡️',
    title: 'ПОДТВЕРЖДЕНИЕ',
    body: [
      '`/verify member` — разрешить выбранному участнику доступ без выдачи роли.',
      '`/verify batch` — разрешить доступ до 1 000 участникам после подтверждения.',
      '`/verify all` — разрешить доступ всем участникам после подтверждения.',
      '`/verify auto` — включить или выключить авторазрешение новым участникам.',
      '',
      '-# Бот включает исключение из требований проверки Discord. Встроенный Membership Screening он не отмечает как пройденный: участник принимает правила сам.',
    ].join('\n'),
  },
  {
    id: 'roles',
    label: 'Роли',
    emoji: '🎖️',
    title: 'РОЛИ УЧАСТНИКОВ',
    body: [
      '`/role give` — выдать роль выбранному участнику.',
      '`/role fill` — выдать роль всем, у кого её нет, после подтверждения.',
      '`/role auto` — настроить роль для новых участников.',
    ].join('\n'),
  },
  {
    id: 'tenure',
    label: 'Выслуга',
    emoji: '⏳',
    title: 'НАГРАДЫ ЗА ВЫСЛУГУ',
    body: [
      'Откройте `/settings` → **Выслуга**.',
      'Добавьте срок в днях, неделях, месяцах или годах и выберите роль. Например: 30 дней, 6 месяцев, 1 год.',
      'Кнопкой в этом разделе включите или выключите автовыдачу. Бот назначает роль сам, когда срок достигнут и роли у участника ещё нет; проверка идёт при запуске и каждые 6 часов.',
      'Кнопка **Проверить сейчас** запускает проверку вручную и показывает, почему роль могла быть пропущена.',
    ].join('\n'),
  },
  {
    id: 'github',
    label: 'Релизы GitHub',
    emoji: '🔔',
    title: 'РЕЛИЗЫ GITHUB',
    body: [
      'В `/settings` → **Релизы GitHub** добавьте ссылку на Releases кнопкой **+ Добавить**. У каждого репозитория свой канал, свой переключатель автоотправки и своя кнопка ручной публикации.',
      'Источники переключаются списком над кнопками. До 20 репозиториев на сервер, удалить последний источник нельзя.',
      '`/releases latest` — отправить последний релиз выбранного источника.',
      '`/releases auto enabled` — включить или выключить автоматическую проверку выбранного источника.',
      'Новые релизы проверяются каждые 10 минут.',
    ].join('\n'),
  },
  {
    id: 'setup',
    label: 'Настройка',
    emoji: '⚙️',
    title: 'ПАНЕЛЬ СЕРВЕРА',
    body: [
      'В `/settings` настройте подтверждение, роль новичкам и ступени выслуги.',
      'Команды и настройки бота доступны только участникам с правом **Administrator**.',
      'Для работы бот должен иметь **Manage Roles**, включённый Server Members Intent и располагаться выше выдаваемых ролей.',
    ].join('\n'),
  },
  {
    id: 'voice',
    label: 'Голос',
    emoji: '🔊',
    title: 'ГОЛОСОВОЕ ЧТЕНИЕ',
    body: [
      '`/voice join` — подключить бота к вашему голосовому каналу.',
      '`/voice leave` — отключить бота.',
      'Бот читает текстовые сообщения участников, находящихся в его голосовом канале.',
    ].join('\\n'),
  },
  {
    id: 'voicetime',
    label: 'Время в войсе',
    emoji: '🎙️',
    title: 'ВРЕМЯ В ВОЙС-КАНАЛАХ',
    body: [
      'Бот отслеживает, сколько часов каждый участник провёл в голосовых каналах.',
      'По достижении порогов (50, 100, 150, 200... часов) выдаётся роль-рекорд.',
      '',
      '`/voicetime enable` — включить отслеживание.',
      '`/voicetime disable` — выключить отслеживание.',
      '`/voicetime add channel:#канал` — добавить канал в список.',
      '`/voicetime remove channel:#канал` — убрать канал из списка.',
      '`/voicetime top channel:#канал` — топ-10 по времени в канале.',
      '',
      'Раздел настройки: `/settings` → **Время в войсе**.',
      'Там же настраивается канал для уведомлений и пересчёт рангов.',
    ].join('\n'),
  },
];function pageView(guild, pageIndex) {
  const index = Math.max(0, Math.min(pageIndex, PAGES.length - 1));
  const page = PAGES[index];
  const panel = createPanel(guild, guild.name, 'СПРАВОЧНИК КОМАНД');
  addText(panel, `### ${page.emoji} ${page.title}\n\n${page.body}`);
  addSeparator(panel);

  const categorySelect = new StringSelectMenuBuilder()
    .setCustomId('help:category')
    .setPlaceholder('Перейти к разделу')
    .addOptions(PAGES.map((entry, entryIndex) => ({
      label: entry.label,
      value: String(entryIndex),
      emoji: { name: entry.emoji },
      default: entryIndex === index,
    })));
  const previous = new ButtonBuilder()
    .setCustomId(`help:page:${index - 1}`)
    .setLabel('Назад')
    .setEmoji({ name: '◀️' })
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(index === 0);
  const next = new ButtonBuilder()
    .setCustomId(`help:page:${index + 1}`)
    .setLabel('Далее')
    .setEmoji({ name: '▶️' })
    .setStyle(ButtonStyle.Primary)
    .setDisabled(index === PAGES.length - 1);

  addRows(panel, [
    new ActionRowBuilder().addComponents(categorySelect),
    new ActionRowBuilder().addComponents(previous, next),
  ]);
  addText(panel, `-# РАЗДЕЛ ${index + 1} ИЗ ${PAGES.length}  •  SQUAD СМЕШАРИКИ`);
  return { components: [panel] };
}

async function handleHelpInteraction(interaction) {
  if (interaction.isChatInputCommand() && interaction.commandName === 'help') {
    return interaction.reply({
      ...pageView(interaction.guild, 0),
      flags: MessageFlags.IsComponentsV2,
    });
  }

  if (!interaction.customId?.startsWith('help:')) return false;

  if (interaction.isStringSelectMenu() && interaction.customId === 'help:category') {
    return interaction.update(pageView(interaction.guild, Number(interaction.values[0])));
  }

  if (interaction.isButton()) {
    const match = interaction.customId.match(/^help:page:(-?\d+)$/);
    if (match) return interaction.update(pageView(interaction.guild, Number(match[1])));
  }

  return true;
}

module.exports = { handleHelpInteraction };
