require('dotenv').config();

const { REST, Routes } = require('discord.js');
const commands = require('./commands');

const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;

if (!DISCORD_TOKEN || !CLIENT_ID || !GUILD_ID) {
  throw new Error('Укажите DISCORD_TOKEN, CLIENT_ID и GUILD_ID сервера Squad Смешарики в файле .env');
}

const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
const route = Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID);

rest.put(route, { body: commands.map((command) => command.toJSON()) })
  .then(() => console.log(`Зарегистрированы серверные команды для ${GUILD_ID}.`))
  .catch((error) => {
    console.error('Не удалось зарегистрировать команды:', error);
    process.exitCode = 1;
  });