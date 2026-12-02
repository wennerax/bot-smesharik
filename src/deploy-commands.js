require('dotenv').config();

const { registerGuildCommands } = require('./register-commands');

registerGuildCommands({
  token: process.env.DISCORD_TOKEN,
  clientId: process.env.CLIENT_ID,
  guildId: process.env.GUILD_ID,
}).catch((error) => {
  console.error('Не удалось зарегистрировать команды:', error);
  process.exitCode = 1;
});