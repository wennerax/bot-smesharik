const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { EdgeTTS } = require('node-edge-tts');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  NoSubscriberBehavior,
  getVoiceConnection,
} = require('@discordjs/voice');

const connections = new Map();

async function ttsToFile(text) {
  const tts = new EdgeTTS({ voice: 'ru-RU-SvetlanaNeural', lang: 'ru-RU' });
  const tmp = path.join(os.tmpdir(), `tts-${Date.now()}.mp3`);
  await tts.ttsPromise(text, tmp);
  return tmp;
}

async function speak(guildId, text) {
  const conn = connections.get(guildId);
  if (!conn) return;
  const file = await ttsToFile(text);
  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
  const resource = createAudioResource(file);
  conn.subscribe(player);
  player.play(resource);
  player.on(AudioPlayerStatus.Idle, () => {
    try { fs.unlinkSync(file); } catch {}
  });
}

function join(channel) {
  const conn = joinVoiceChannel({
    channelId: channel.id,
    guildId: channel.guild.id,
    adapterCreator: channel.guild.voiceAdapterCreator,
  });
  connections.set(channel.guild.id, conn);
  return conn;
}

function leave(guildId) {
  const conn = getVoiceConnection(guildId) || connections.get(guildId);
  if (conn) conn.destroy();
  connections.delete(guildId);
}

module.exports = { join, leave, speak, connections };