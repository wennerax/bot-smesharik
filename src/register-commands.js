const { REST, Routes } = require('discord.js');
const commands = require('./commands');

async function registerGuildCommands({ token, clientId, guildId }) {
  if (!token || !clientId || !guildId) {
    throw new Error('Укажите DISCORD_TOKEN, CLIENT_ID и GUILD_ID сервера Squad Смешарики.');
  }

  const rest = new REST({ version: '10' }).setToken(token);
  const globalCommands = await rest.get(Routes.applicationCommands(clientId));
  const commandNames = new Set(commands.map((command) => command.name));
  const duplicateCommands = globalCommands.filter((command) =>
    commandNames.has(command.name) && (command.type ?? 1) === 1,
  );

  await Promise.all(duplicateCommands.map((command) =>
    rest.delete(Routes.applicationCommand(clientId, command.id)),
  ));
  await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
    body: commands.map((command) => command.toJSON()),
  });

  console.log(
    `Зарегистрированы команды для сервера ${guildId}; удалено старых глобальных копий: ${duplicateCommands.length}.`,
  );
}

module.exports = { registerGuildCommands };
