const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const { spawn, execSync } = require('node:child_process');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  NoSubscriberBehavior,
  getVoiceConnection,
} = require('@discordjs/voice');

const connections = new Map();

function piperPaths() {
  return {
    bin: process.env.PIPER_BINARY || '/app/piper/piper/piper',
    model: process.env.PIPER_MODEL || '/app/models/mari-russian-ru-medium.onnx',
  };
}

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        file.close();
        try { fs.unlinkSync(dest); } catch {}
        return resolve(downloadFile(res.headers.location, dest));
      }
      if (res.statusCode !== 200) {
        file.close();
        try { fs.unlinkSync(dest); } catch {}
        return reject(new Error(`HTTP ${res.statusCode} для ${url}`));
      }
      res.pipe(file);
      file.on('finish', () => file.close(resolve));
    }).on('error', (e) => { try { fs.unlinkSync(dest); } catch {} reject(e); });
  });
}

async function ensurePiper() {
  const { bin } = piperPaths();
  if (fs.existsSync(bin)) return bin;
  const dir = path.dirname(path.dirname(bin));
  fs.mkdirSync(dir, { recursive: true });
  const tarPath = path.join(os.tmpdir(), 'piper.tar.gz');
  try {
    await downloadFile(
      'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz',
      tarPath,
    );
    execSync(`tar -xzf "${tarPath}" -C "${dir}"`);
    try { fs.unlinkSync(tarPath); } catch {}
  } catch (e) {
    return null;
  }
  let found = bin;
  if (!fs.existsSync(found)) {
    found = findPiperBinary(dir) || found;
  }
  try { fs.chmodSync(found, 0o755); } catch {}
  return fs.existsSync(found) ? found : null;
}

function findPiperBinary(root) {
  for (const entry of fs.readdirSync(root, { recursive: true })) {
    const full = path.join(root, entry);
    try { const st = fs.statSync(full); if (st.isFile() && entry === 'piper' && (st.mode & 0o111)) return full; } catch {}
  }
  return null;
}

async function resolvePiper() {
  const bin = await ensurePiper();
  return bin;
}

function synthesize(text) {
  return new Promise(async (resolve, reject) => {
    const { bin, model } = piperPaths();
    const resolved = await resolvePiper();
    const binary = resolved || bin;
    if (!fs.existsSync(binary)) {
      return reject(new Error(`piper не найден по ${binary}. Положите бинарник в ${bin} или укажите PIPER_BINARY в .env`));
    }
    try { fs.chmodSync(binary, 0o755); } catch {}
    try { execSync(`chmod +x "${binary}"`); } catch {}
    if (!fs.existsSync(model)) {
      return reject(new Error(`модель не найдена: ${model}. Положите mari-russian-ru-medium.onnx по этому пути.`));
    }
    const out = path.join(os.tmpdir(), `tts-${Date.now()}.wav`);
    const proc = spawn(binary, ['--model', model, '--output_file', out], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => reject(new Error(`spawn piper: ${e.message}`)));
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

module.exports = { join, leave, speak, connections, piperPaths };
