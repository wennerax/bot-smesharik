'use strict';

const assert = require('node:assert/strict');

let channelCounter = 0;

function nextChannelId() {
  channelCounter += 1;
  return `channel-${channelCounter}`;
}

function makeRole(id, name) {
  return {
    id,
    name,
    toString() {
      return `<@&${id}>`;
    },
  };
}

function makeGuild(overrides = {}) {
  const roles = [makeRole('role-novice', 'Новичок'), makeRole('role-veteran', 'Ветеран')];
  const guild = {
    id: 'guild-1',
    name: 'Squad Смешарики',
    iconURL: () => 'https://cdn.discordapp.com/icons/guild-1/hash.png',
    roles: { cache: new Map(roles.map((item) => [item.id, item])) },
    members: {
      fetch: async (id) => ({
        id,
        user: { id, bot: false, toString: () => `<@${id}>` },
        manageable: true,
        flags: { has: () => false },
        roles: { add: async () => {} },
      }),
    },
  };
  return Object.assign(guild, overrides);
}

function makeFields(values) {
  return {
    getTextInputValue: (id) => values[id],
    getStringSelectValues: (id) => values[id],
  };
}

function makeInteraction({
  kind,
  customId = null,
  values = [],
  fieldValues = null,
  commandName = null,
  guild = makeGuild(),
} = {}) {
  const state = {
    updated: null,
    replied: null,
    modal: null,
    modalJson: null,
    deferred: false,
    edits: [],
  };

  const interaction = {
    guild,
    guildId: guild.id,
    client: {},
    user: { id: 'user-1' },
    customId,
    values,
    commandName,
    fields: fieldValues ? makeFields(fieldValues) : null,
    isChatInputCommand: () => kind === 'command',
    isButton: () => kind === 'button',
    isStringSelectMenu: () => kind === 'string',
    isChannelSelectMenu: () => kind === 'channel',
    isRoleSelectMenu: () => kind === 'role',
    isUserSelectMenu: () => kind === 'user',
    isModalSubmit: () => kind === 'modal',
    async update(payload) {
      state.updated = payload;
    },
    async reply(payload) {
      state.replied = payload;
    },
    async showModal(modal) {
      state.modal = modal;
      state.modalJson = modal.toJSON();
    },
    async deferReply() {
      state.deferred = true;
    },
    async editReply(payload) {
      state.edits.push(payload);
    },
  };

  return { interaction, state };
}

function makeContext(initialSettings = {}, overrides = {}) {
  const config = { 'guild-1': initialSettings };
  const calls = { saved: 0, checks: [], posts: [], sweeps: 0 };

  const context = {
    config,
    calls,
    getGuildConfig: (guildId) => config[guildId],
    saveConfig: async () => {
      calls.saved += 1;
    },
    roleIsManageable: (_guild, target) => Boolean(target && target.editable !== false),
    requestBulkConfirmation: async () => {},
    requestVerificationConfirmation: async () => {},
    bypassMemberVerification: async () => true,
    runServiceRoleSweep: async () => {
      calls.sweeps += 1;
      return [];
    },
    checkForGithubReleases: async (args) => {
      calls.checks.push(args);
      return {};
    },
    postLatestGithubRelease: async (args) => {
      calls.posts.push(args);
      return { posted: true, release: { tag_name: 'v2.0.0' } };
    },
  };

  return Object.assign(context, overrides);
}

function makeRecordingClient() {
  const sent = [];
  const client = {
    channels: {
      fetch: async (id) => ({
        id,
        send: async (payload) => {
          const embed = payload.embeds[0].toJSON();
          sent.push({
            channelId: id,
            title: embed.title,
            description: embed.description,
            embed,
            allowedMentions: payload.allowedMentions,
          });
        },
      }),
    },
  };
  return { client, sent };
}

function fakeRelease(overrides = {}) {
  return {
    id: 1,
    tag_name: '2.0.0',
    name: '2.0.0',
    draft: false,
    published_at: '2026-01-01T00:00:00Z',
    html_url: 'https://github.com/Flowseal/zapret-discord-youtube/releases/tag/2.0.0',
    ...overrides,
  };
}

function fakeReleasesResponse(releases) {
  return async () => ({ ok: true, json: async () => releases });
}

function flatComponents(data) {
  const flat = [];
  for (const child of data.components) {
    if (child.type === 1) flat.push(...child.components);
    else flat.push(child);
  }
  return flat;
}

function textOf(data) {
  const parts = [];
  const walk = (nodes) => {
    for (const node of nodes ?? []) {
      if (typeof node.content === 'string') parts.push(node.content);
      if (Array.isArray(node.components)) walk(node.components);
    }
  };
  walk(data.components);
  return parts.join('\n');
}

function render(view) {
  assert.equal(view.components.length, 1, 'экран должен содержать ровно один контейнер');
  const data = view.components[0].toJSON();
  assert.ok(Array.isArray(data.components), 'контейнер сериализуется');
  assert.ok(data.components.length > 0, 'контейнер не должен быть пустым');
  for (const child of data.components) {
    if (child.type === 1) {
      assert.ok(child.components.length <= 5, `в ряду ${child.components.length} элементов, допустимо 5`);
    }
  }
  return data;
}

function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

module.exports = {
  fakeRelease,
  fakeReleasesResponse,
  flatComponents,
  makeContext,
  makeGuild,
  makeInteraction,
  makeRecordingClient,
  nextChannelId,
  render,
  textOf,
  tick,
};
