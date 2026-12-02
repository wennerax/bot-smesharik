const {
  ContainerBuilder,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
} = require('discord.js');

const THEME = Object.freeze({
  accent: 0xf2a343,
});

function createPanel(guild, title, subtitle) {
  const panel = new ContainerBuilder().setAccentColor(THEME.accent);
  const headerText = new TextDisplayBuilder().setContent(`## 💜 ${title}\n-# ${subtitle}`);
  const icon = guild.iconURL({ extension: 'png', size: 128 });

  if (icon) {
    const header = new SectionBuilder().addTextDisplayComponents(headerText);
    header.setThumbnailAccessory(
      new ThumbnailBuilder().setURL(icon).setDescription(`${guild.name} icon`),
    );
    panel.addSectionComponents(header);
  } else {
    panel.addTextDisplayComponents(headerText);
  }

  panel.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
  return panel;
}

function addText(panel, content) {
  panel.addTextDisplayComponents(new TextDisplayBuilder().setContent(content));
  return panel;
}

function addSeparator(panel) {
  panel.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
  return panel;
}

function addRows(panel, rows) {
  for (const row of rows) panel.addActionRowComponents(row);
  return panel;
}

module.exports = { THEME, addRows, addSeparator, addText, createPanel };
