const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  NoSubscriberBehavior,
  getVoiceConnection,
} = require('@discordjs/voice');

const connections = new Map();

const https = require('node:https');
const { execSync } = require('node:child_process');

function ensurePiper() {
  const { bin } = piperPaths();
  if (fs.existsSync(bin)) return bin;
  const dir = path.dirname(path.dirname(bin));
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  const tarPath = path.join(os.tmpdir(), 'piper.tar.gz');
  // download
  execSync(`curl -fsSL -o ${tarPath} https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz`, { stdio: 'inherit' });
  execSync(`tar -xzf ${tarPath} -C ${dir}`, { stdio: 'inherit' });
  try { fs.chmodSync(bin, 0o755); } catch {}
  return bin;
}
function piperPaths() {
  return {
    bin: process.env.PIPER_BINARY || '/app/piper/piper/piper',
    model: process.env.PIPER_MODEL || '/app/models/mari-russian-ru-medium.onnx',
  };
}

function synthesize(text) {
  return new Promise((resolve, reject) => {
    const { bin, model } = piperPaths();
    ensurePiper();
    try { fs.chmodSync(bin, 0o755); } catch {}
    const out = path.join(os.tmpdir(), `tts-${Date.now()}.wav`);
    const proc = spawn(bin, ['--model', model, '--output_file', out], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code !== 0) return reject(new Error(`piper exited ${code}: ${err}`));
      resolve(out);
    });
    proc.stdin.write(text);
    proc.stdin.end();
  });
}

async function speak(guildId, text) {
  const conn = connections.get(guildId);
  if (!conn) return;
  const file = await synthesize(text);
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