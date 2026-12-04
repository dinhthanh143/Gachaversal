// src/Banners/gachaSlash.js
//
// Slash-command version of the banners/pull system.
// Differences from the original prefix-command flow (banners.js + pullSystem.js):
//   - No currency check — every pull is free/unlimited.
//   - Nothing is written to UserContainer, Inventory, or Cards. This is
//     display-only: pity/guaranteed state lives in memory for the duration
//     of one /gacha session (resets every time the command is run again).

const { Index, SBanner } = require("../db");
const { getRarityStars } = require("../functions");
const { getFeaturedBanner } = require("./bannerUtils");
const { calculateStats } = require("./pullSystem"); // pure helper, safe to reuse
const {
  generateTenPullImage,
  generateSinglePullImage,
} = require("./canvasUtils");
const {
  SlashCommandBuilder,
  ApplicationIntegrationType,
  InteractionContextType,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  AttachmentBuilder,
  ComponentType,
} = require("discord.js");

const PITY_CAP = 60;
const RATES = { 6: 0.005, 5: 0.025, 4: 0.17, 3: 0.8 };
const RATE_CONFIG = { p6: "0.5%", p5: "2.5%", p4: "17%", p3: "80%" };

const LOADING_IMAGE =
  "https://res.cloudinary.com/pachi/image/upload/v1766588382/loadingGif1-ezgif.com-crop_qniwcq.gif";

const IMAGES = {
  WUWA: "https://res.cloudinary.com/pachi/image/upload/v1766547601/wuwa_banner_d9spqp.jpg",
  ZZZ: "https://res.cloudinary.com/pachi/image/upload/v1766547600/zzz_banner_wuv8sz.png",
  STANDARD:
    "https://res.cloudinary.com/pachi/image/upload/v1766547600/banner_01_pebjwl.png",
  GENERIC:
    "https://res.cloudinary.com/pachi/image/upload/v1766548888/genericBg_khyk8b.png",
  GENSHIN:
    "https://res.cloudinary.com/pachi/image/upload/v1766937166/Genshin-Impact-Fontaine-nhan-vat-1-1536x864_ckcrik.png",
  HSR: "https://res.cloudinary.com/pachi/image/upload/v1766937262/thumb-1280x720-37_msjqzl.png",
  ARKNIGHTS:
    "https://res.cloudinary.com/pachi/image/upload/v1766937573/wallpapersden.com_hd-rpg-arknights-girls-cool-art_1920x1080_xxq9cf.jpg",
};

const ICONS = {
  STANDARD: "🎫",
  WUWA: "<:wuwaPull:1453226896329412770>",
  ZZZ: "<:zzzPull:1453233952151310478>",
  GENSHIN: "<:genshinPull:1453234890416984207>",
  HSR: "<:hsrPull:1453226721632587849>",
  ARKNIGHTS: "<:permit:1454862332374155366>",
};

const BANNER_NAMES = {
  STANDARD: "Standard Banner",
  WUWA: "Wuthering Waves",
  ZZZ: "Zenless Zone Zero",
  FEATURED: "Featured Banner",
  GENSHIN: "Genshin Impact",
  HSR: "Honkai Star Rail",
  ARKNIGHTS: "Arknights",
};

// key -> view config, used to render each non-featured banner screen generically
const BANNER_VIEWS = {
  standard: {
    type: "STANDARD",
    color: "#FF4500",
    image: IMAGES.STANDARD,
    icon: ICONS.STANDARD,
    franchiseFilter: null,
    blurb: "Permanent Pool. All non-limited characters.",
  },
  wuwa: {
    type: "WUWA",
    color: "#00d9ff",
    image: IMAGES.WUWA,
    icon: ICONS.WUWA,
    franchiseFilter: "Wuthering Waves",
    blurb: "Tune the frequencies.",
  },
  zzz: {
    type: "ZZZ",
    color: "#dfff00",
    image: IMAGES.ZZZ,
    icon: ICONS.ZZZ,
    franchiseFilter: "Zenless Zone Zero",
    blurb: "Signal Search.",
  },
  genshin: {
    type: "GENSHIN",
    color: "#e0b0ff",
    image: IMAGES.GENSHIN,
    icon: ICONS.GENSHIN,
    franchiseFilter: "Genshin Impact",
    blurb: "Ad Astra Abyssosque.",
  },
  hsr: {
    type: "HSR",
    color: "#708090",
    image: IMAGES.HSR,
    icon: ICONS.HSR,
    franchiseFilter: "Honkai Star Rail",
    blurb: "Journey to the stars.",
  },
  arknights: {
    type: "ARKNIGHTS",
    color: "#1f1f1f",
    image: IMAGES.ARKNIGHTS,
    icon: ICONS.ARKNIGHTS,
    franchiseFilter: "Arknights",
    blurb: "Recruit Operators.",
  },
};

const BORDER_LINE = "**▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬**";
const THIN_LINE = "⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯";

function getRatesText() {
  return (
    `${getRarityStars(6)} **Mythic:** ${RATE_CONFIG.p6}\n` +
    `${getRarityStars(5)} **5-Star:** ${RATE_CONFIG.p5}\n` +
    `${getRarityStars(4)} **4-Star:** ${RATE_CONFIG.p4}\n` +
    `${getRarityStars(3)} **3-Star:** ${RATE_CONFIG.p3}`
  );
}

function determineRarity(currentPity) {
  if (currentPity >= PITY_CAP - 1) return 5;
  const rng = Math.random();
  if (rng < RATES[6]) return 6;
  if (rng < RATES[6] + RATES[5]) return 5;
  if (rng < RATES[6] + RATES[5] + RATES[4]) return 4;
  return 3;
}

// === Slash command definition ===
const gachaCommandData = new SlashCommandBuilder()
  .setName("gacha")
  .setDescription("Open the gacha banners (unlimited, display-only pulls)")
  .setIntegrationTypes(
    ApplicationIntegrationType.GuildInstall,
    ApplicationIntegrationType.UserInstall
  )
  .setContexts(
    InteractionContextType.Guild,
    InteractionContextType.BotDM,
    InteractionContextType.PrivateChannel
  );

async function handleGachaCommand(interaction) {
  // In-memory only — never touches UserContainer. Resets every /gacha run.
  let pity = 0;
  let guaranteed = 0;

  function buildMenu() {
    const menuEmbed = new EmbedBuilder()
      .setColor("DarkPurple")
      .setTitle("✨ Banner List ✨")
      .setAuthor({
        name: `Wish ${interaction.user.username} the best of luck!`,
        iconURL: interaction.user.displayAvatarURL({ dynamic: true }),
      })
      .setThumbnail(IMAGES.GENERIC)
      .setDescription(
        `${BORDER_LINE}\n*Unlimited pulls — nothing here is saved to your account.*`
      )
      .addFields(
        {
          name: `⭐ Featured Banner`,
          value: `Limited Time Rate-Up.\n${THIN_LINE}`,
          inline: false,
        },
        {
          name: `${ICONS.STANDARD} Standard Banner`,
          value: `Permanent pool. All characters.\n${THIN_LINE}`,
          inline: false,
        },
        {
          name: `${ICONS.WUWA} Wuthering Waves`,
          value: `Featured Resonator Convene.\n${THIN_LINE}`,
          inline: false,
        },
        {
          name: `${ICONS.ZZZ} Zenless Zone Zero`,
          value: `New Eridu City Fund.\n${THIN_LINE}`,
          inline: false,
        },
        {
          name: `${ICONS.GENSHIN} Genshin Impact`,
          value: `Call upon featured heroes of Teyvat.\n${THIN_LINE}`,
          inline: false,
        },
        {
          name: `${ICONS.HSR} Honkai: Star Rail`,
          value: `Chart your path with Stellar Warp.\n${THIN_LINE}`,
          inline: false,
        },
        {
          name: `${ICONS.ARKNIGHTS} Arknights`,
          value: `Recruit elite Operators.\n${THIN_LINE}`,
          inline: false,
        }
      )
      .setFooter({ text: "Select a banner below." });

    const menuRow1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("view_featured")
        .setLabel("Featured")
        .setEmoji("⭐")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("view_standard")
        .setLabel("Standard")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId("view_wuwa")
        .setLabel("WuWa")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId("view_zzz")
        .setLabel("ZZZ")
        .setStyle(ButtonStyle.Primary)
    );
    const menuRow2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("view_genshin")
        .setLabel("Genshin")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId("view_hsr")
        .setLabel("HSR")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId("view_arknights")
        .setLabel("Arknights")
        .setStyle(ButtonStyle.Primary)
    );

    return { menuEmbed, menuRow1, menuRow2 };
  }

  async function doSinglePull(bannerType) {
    const rarity = determineRarity(pity);
    pity = rarity >= 5 ? 0 : pity + 1;

    const dbFilter =
      bannerType === "STANDARD" ? {} : { franchise: BANNER_NAMES[bannerType] };
    const agg = await Index.aggregate([
      { $match: dbFilter },
      { $sample: { size: 1 } },
    ]);
    const cardData = agg[0];
    if (!cardData) return { name: "Error", rarity: 1, image: null, stats: {} };

    return {
      name: cardData.name,
      rarity,
      image: cardData.image,
      stats: calculateStats(cardData.stats, rarity),
    };
  }

  async function doTenPull(bannerType) {
    const results = [];
    for (let i = 0; i < 10; i++) results.push(await doSinglePull(bannerType));
    return results;
  }

  async function doFeaturedPull(featuredId) {
    const rarity = determineRarity(pity);
    pity = rarity >= 5 ? 0 : pity + 1;

    let cardData = null;
    if (rarity === 6) {
      cardData = await Index.findOne({ pokeId: featuredId });
    } else if (rarity === 5) {
      const isGuaranteed = guaranteed === 1;
      const won5050 = Math.random() < 0.5;
      if (isGuaranteed || won5050) {
        cardData = await Index.findOne({ pokeId: featuredId });
        guaranteed = 0;
      } else {
        const lostAgg = await Index.aggregate([
          { $match: { pokeId: { $ne: featuredId } } },
          { $sample: { size: 1 } },
        ]);
        cardData = lostAgg[0] || (await Index.findOne({ pokeId: featuredId }));
        guaranteed = 1;
      }
    } else {
      const randAgg = await Index.aggregate([{ $sample: { size: 1 } }]);
      cardData = randAgg[0] || (await Index.findOne({ pokeId: featuredId }));
    }

    if (!cardData) return { name: "Error", rarity: 1, image: null, stats: {} };

    return {
      name: cardData.name,
      rarity,
      image: cardData.image,
      stats: calculateStats(cardData.stats, rarity),
    };
  }

  async function doFeaturedMultiPull(featuredId, amount) {
    const results = [];
    for (let i = 0; i < amount; i++)
      results.push(await doFeaturedPull(featuredId));
    return results;
  }

  async function renderPullResult(btnInt, bannerLabel, pulls, backRow) {
    const img =
      pulls.length === 1
        ? await generateSinglePullImage(pulls[0])
        : await generateTenPullImage(pulls);
    const file = new AttachmentBuilder(img, { name: "res.png" });
    const embed = new EmbedBuilder()
      .setColor("#FFD700")
      .setTitle(`✨ Result${pulls.length > 1 ? "s" : ""} (${bannerLabel}) ✨`)
      .setImage("attachment://res.png")
      .setFooter({
        text: `Pity: ${pity}/${PITY_CAP} | Unlimited pulls, nothing saved`,
      });
    await btnInt.editReply({
      content: null,
      embeds: [embed],
      files: [file],
      components: [backRow],
    });
  }

  function pullRow(key) {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`pull_1_${key}`)
        .setLabel("Pull x1")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`pull_10_${key}`)
        .setLabel("Pull x10")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("back_menu")
        .setLabel("Back")
        .setStyle(ButtonStyle.Danger)
    );
  }

  async function renderBannerView(btnInt, key) {
    const cfg = BANNER_VIEWS[key];
    const filter = cfg.franchiseFilter ? { franchise: cfg.franchiseFilter } : {};
    const allCards = await Index.find(filter);

    const embed = new EmbedBuilder()
      .setColor(cfg.color)
      .setTitle(`✨ ${BANNER_NAMES[cfg.type]} ✨`)
      .setThumbnail(interaction.user.displayAvatarURL())
      .setDescription(
        `${BORDER_LINE}\n${cfg.icon} **Unlimited pulls** — display only.\n${cfg.blurb}`
      )
      .setImage(cfg.image)
      .addFields(
        { name: "📊 Drop Rates", value: getRatesText(), inline: true },
        {
          name: "📑 Pool",
          value: `Size: ${allCards.length} characters`,
          inline: true,
        }
      )
      .setFooter({ text: `Pity: ${pity}/${PITY_CAP}` });

    await btnInt.editReply({
      embeds: [embed],
      components: [pullRow(key)],
      files: [],
    });
  }

  async function renderFeaturedView(btnInt) {
    const bannerState = await getFeaturedBanner();
    const featuredId = Number(bannerState.cardId);
    const featuredChar = await Index.findOne({ pokeId: featuredId });

    if (!featuredChar) {
      return btnInt.followUp({
        content: "⚠️ Featured character data is missing.",
        ephemeral: true,
      });
    }

    const now = Date.now();
    const diff = new Date(bannerState.nextReset).getTime() - now;
    const hours = Math.max(0, Math.floor(diff / (1000 * 60 * 60)));
    const mins = Math.max(0, Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)));

    const embed = new EmbedBuilder()
      .setColor("#FFD700")
      .setTitle(`✨ FEATURED BANNER ✨`)
      .setDescription(
        `${BORDER_LINE}\n` +
          `**Featured:** ${featuredChar.name} ${featuredChar.emoji || ""}\n` +
          `**Resets In:** ⏳ ${hours}h ${mins}m\n` +
          `${THIN_LINE}\n` +
          `${ICONS.STANDARD} **Unlimited pulls** — display only.`
      )
      .setImage(featuredChar.image)
      .setThumbnail(interaction.user.displayAvatarURL())
      .addFields(
        { name: "📊 Drop Rates", value: getRatesText(), inline: true },
        {
          name: "🎯 Rate Up",
          value: `**100% Chance** for\n**${featuredChar.name}**\non 5★ on guaranteed!`,
          inline: true,
        }
      )
      .setFooter({
        text: `Pity: ${pity}/${PITY_CAP} | Guaranteed: ${
          guaranteed === 1 ? "Activated" : "Unactivated"
        }`,
      });

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("pull_1_specific")
        .setLabel("Pull x1")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("pull_10_specific")
        .setLabel("Pull x10")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("back_menu")
        .setLabel("Back")
        .setStyle(ButtonStyle.Danger)
    );

    await btnInt.editReply({ embeds: [embed], components: [row], files: [] });
  }

  const { menuEmbed, menuRow1, menuRow2 } = buildMenu();

  await interaction.reply({ embeds: [menuEmbed], components: [menuRow1, menuRow2] });
  const msg = await interaction.fetchReply();

  const collector = msg.createMessageComponentCollector({
    componentType: ComponentType.Button,
    idle: 60000,
  });

  const processing = new Set();

  collector.on("collect", async (btnInt) => {
    if (btnInt.user.id !== interaction.user.id) {
      return btnInt.reply({ content: "Not yours.", ephemeral: true });
    }
    if (processing.has(btnInt.user.id)) return;
    processing.add(btnInt.user.id);

    try {
      try {
        await btnInt.deferUpdate();
      } catch (e) {
        if (e.code === 10062) {
          processing.delete(btnInt.user.id);
          return;
        }
        throw e;
      }

      const id = btnInt.customId;

      if (id === "back_menu") {
        await btnInt.editReply({
          embeds: [menuEmbed],
          components: [menuRow1, menuRow2],
          files: [],
        });
      } else if (id === "view_featured") {
        await renderFeaturedView(btnInt);
      } else if (id.startsWith("view_")) {
        await renderBannerView(btnInt, id.replace("view_", ""));
      } else if (id === "pull_1_specific" || id === "pull_10_specific") {
        const bannerState = await getFeaturedBanner();
        const featuredId = Number(bannerState.cardId);
        const amount = id === "pull_1_specific" ? 1 : 10;
        const pulls =
          amount === 1
            ? [await doFeaturedPull(featuredId)]
            : await doFeaturedMultiPull(featuredId, 10);
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId("pull_1_specific")
            .setLabel("Pull x1")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId("pull_10_specific")
            .setLabel("Pull x10")
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId("back_menu")
            .setLabel("Back")
            .setStyle(ButtonStyle.Secondary)
        );
        await renderPullResult(btnInt, "Featured Banner", pulls, row);
      } else if (id.startsWith("pull_1_") || id.startsWith("pull_10_")) {
        const key = id.replace(/^pull_(1|10)_/, "");
        const cfg = BANNER_VIEWS[key];
        if (!cfg) return;
        const pulls = id.startsWith("pull_1_")
          ? [await doSinglePull(cfg.type)]
          : await doTenPull(cfg.type);
        await renderPullResult(btnInt, BANNER_NAMES[cfg.type], pulls, pullRow(key));
      }
    } catch (err) {
      console.error("Gacha slash button error:", err);
    } finally {
      processing.delete(btnInt.user.id);
    }
  });

  collector.on("end", () => {
    msg.edit({ components: [] }).catch(() => {});
  });
}

module.exports = { gachaCommandData, handleGachaCommand };
