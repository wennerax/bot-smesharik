require('dotenv').config();

const { REST, Routes } = require('discord.js');
const commands = require('./commands');

const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;

if (!DISCORD_TOKEN || !CLIENT_ID || !GUILD_ID) {
  throw new Error('Укажите DISCORD_TOKEN, CLIENT_ID и GUILD_ID сервера Squad Смешарики в файле .env');
}

const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
const route = Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID);
const commandNames = new Set(commands.map((command) => command.name));

async function deployCommands() {
  const globalCommands = await rest.get(Routes.applicationCommands(CLIENT_ID));
  const duplicateCommands = globalCommands.filter((command) =>
    commandNames.has(command.name) && (command.type ?? 1) === 1,
  );

  await Promise.all(duplicateCommands.map((command) =>
    rest.delete(Routes.applicationCommand(CLIENT_ID, command.id)),
  ));
  await rest.put(route, { body: commands.map((command) => command.toJSON()) });

  console.log(
    `Зарегистрированы команды для сервера ${GUILD_ID}; удалено старых глобальных копий: ${duplicateCommands.length}.`,
  );
}

deployCommands().catch((error) => {
  console.error('Не удалось зарегистрировать команды:', error);
  process.exitCode = 1;
});