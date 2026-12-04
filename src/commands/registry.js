// src/commands/registry.js
// Single source of truth: command name -> handler + permission level.
// The dispatcher in index.js applies account-check/cooldown/stamina and the
// admin gate uniformly based on what's declared here — no more scattered
// per-command `if (!isAdmin(...))` calls, no more commands that silently
// skip the global pre-processing because they weren't listed somewhere else.
//
// Shape of each entry:
//   name          - primary command word, without prefix, lowercase
//   aliases       - optional array of additional trigger words
//   handler       - async (message, args) => void
//   adminOnly     - if true, silently no-ops for non-admins
//   skipPreamble  - if true, skips account-exists check + stamina/quest hook
//                   (only account creation and help need this)

const { id } = require("./id");
const { createAccount } = require("./create");
const { hourly, daily, weekly } = require("./hourly_daily_weekly");
const { cards, inv, fav } = require("./inv_cards");
const { view } = require("./viewCard");
const { gold, pity, gem } = require("./currency");
const { stam, guaranteed } = require("./stam");
const { help } = require("./help");
const { indexCard } = require("./indexCard");
const { infoCard } = require("./infoCard");
const { profile } = require("./profile");
const { select } = require("./select");
const { sellCard } = require("./sellCard");
const { banners } = require("../Banners/banners");
const { shop } = require("../shop/shop");
const { buy } = require("../shop/buy");
const {
  dungeonHub,
  areaDetails,
  stageDetails,
  nextStage,
} = require("../dungeon/dungeon");
const { startBattle, skipBattle } = require("../combat/battleManager");
const { useitem } = require("../items/useItem");
const { ascension } = require("../characters/ascension");
const { team } = require("../raid/playerTeam");
const { teamset, teamremove, teamReset } = require("../raid/selectTeam");
const { createRaid } = require("../raid/createRaid");
const { createMegaCard } = require("../raid/raidManager");
const { questEmbed } = require("../quest/questEmbed");
const {
  raidLobby,
  joinRaid,
  leaveRaid,
  kickPlayer,
  raidStart,
  raidEntries,
} = require("../raid/raidLobby");
const { startRaidBattle } = require("../raid/raidBattle");
const {
  initiateTrade,
  cancelTrade,
  confirmTrade,
  addCardToTrade,
  addItemToTrade,
  addGoldToTrade,
  resetTradeOffer,
} = require("../trade/tradeManager");
const { getLevel } = require("../levelSystem");
const { logAdminAction } = require("../utils/adminGuard");
const admin = require("./adminTools");

async function raidRouter(message, args) {
  const sub = args[1] ? args[1].toLowerCase() : "";
  switch (sub) {
    case "lobby": return raidLobby(message);
    case "join": return joinRaid(message);
    case "leave": return leaveRaid(message);
    case "kick": return kickPlayer(message);
    case "start": return raidStart(message);
    case "entry":
    case "e": return raidEntries(message);
    case "battle":
    case "bt": return startRaidBattle(message);
    default:
      return message.reply(
        "⚠️ Invalid Raid Command.\nUsage: `!raid join [id]`, `!raid lobby`, `!raid leave`"
      );
  }
}

async function levelCommand(message) {
  const info = await getLevel(message.author.id);
  if (!info) return message.reply("You don't exist yet. Use !create");
  message.reply(`Level: **${info.level}**\nXP: **${info.currentXp}/${info.nextLevelXp}**`);
}

async function guaranteedCommand(message) {
  await guaranteed(message);
  await logAdminAction(message.author.id, "gua", "Modified own guaranteed pity");
}

const COMMANDS = [
  { name: "id", handler: (m) => id(m) },
  { name: "create", handler: createAccount, skipAccountCheck: true },
  { name: "help", handler: help, skipAccountCheck: true },

  { name: "level", handler: levelCommand },
  { name: "addxp", handler: admin.addXpCommand, adminOnly: true },

  { name: "hourly", aliases: ["h"], handler: hourly },
  { name: "daily", aliases: ["d"], handler: daily },
  { name: "weekly", handler: weekly },

  { name: "inv", handler: inv },
  { name: "cards", aliases: ["c"], handler: cards },
  { name: "fav", handler: fav },
  { name: "sell", handler: sellCard },
  { name: "sellcard", aliases: ["sc"], handler: (m) => m.reply("Sell card not implemented yet.") },
  { name: "view", handler: view },
  { name: "select", handler: select },
  { name: "index", handler: indexCard },
  { name: "info", handler: infoCard },
  { name: "profile", aliases: ["p"], handler: profile },

  { name: "gold", aliases: ["g"], handler: gold },
  { name: "stam", aliases: ["st"], handler: stam },
  { name: "gem", handler: gem },
  { name: "pity", handler: pity },
  { name: "gua", handler: guaranteedCommand, adminOnly: true },

  { name: "gacha", handler: banners },
  { name: "shop", handler: shop },
  { name: "buy", handler: buy },
  { name: "useitem", handler: useitem },

  { name: "battle", aliases: ["bt"], handler: startBattle },
  { name: "sbt", aliases: ["skipbattle"], handler: (m, args) => skipBattle(m, args[1] || 1) },

  { name: "dungeon", handler: dungeonHub },
  { name: "area", handler: areaDetails },
  { name: "stage", handler: stageDetails },
  {
    name: "next",
    handler: (m, args) => {
      if (args[1] === "stage" || args[1] === "st") return nextStage(m);
    },
  },
  { name: "resetdun", handler: admin.resetDungeonAdmin, adminOnly: true },

  { name: "ascend", aliases: ["as"], handler: ascension },

  { name: "raid", aliases: ["rd"], handler: raidRouter },
  { name: "teamstat", handler: createMegaCard },
  { name: "team", handler: team },
  { name: "resetteam", aliases: ["rt"], handler: teamReset },
  { name: "teamset", aliases: ["ts"], handler: teamset },
  { name: "teamremove", aliases: ["tr"], handler: teamremove },
  { name: "createraid", aliases: ["cr"], handler: createRaid },

  { name: "quest", handler: questEmbed },
  { name: "trade", handler: initiateTrade },
  { name: "addcard", aliases: ["ac"], handler: addCardToTrade },
  { name: "additem", aliases: ["ai"], handler: addItemToTrade },
  { name: "addgold", aliases: ["ag"], handler: addGoldToTrade },
  { name: "tradereset", aliases: ["reset"], handler: resetTradeOffer },
  { name: "tradecancel", aliases: ["cancel"], handler: cancelTrade },
  { name: "tradeconfirm", aliases: ["confirm"], handler: confirmTrade },

  // Admin: destructive / economy-affecting — see src/commands/adminTools.js
  { name: "hackcard", handler: admin.hackcard, adminOnly: true },
  { name: "delete", handler: admin.deleteAccount, adminOnly: true },
  { name: "pd", handler: admin.deletePokeIndex, adminOnly: true },
  { name: "dacc", handler: admin.deleteAllAccounts, adminOnly: true },
  { name: "draid", handler: admin.deleteAllRaids, adminOnly: true },
  { name: "dindex", handler: admin.deleteAllIndex, adminOnly: true },
  { name: "dall", handler: admin.deleteAllCards, adminOnly: true },
  { name: "dinv", handler: admin.deleteAllInventories, adminOnly: true },
  { name: "dmob", handler: admin.deleteAllMobs, adminOnly: true },
  { name: "addindex", handler: admin.addIndexBulk, adminOnly: true },
  { name: "addmob", handler: admin.addMobBulk, adminOnly: true },
  { name: "admingold", handler: admin.adminGold, adminOnly: true },
  { name: "addticket", handler: admin.addTicket, adminOnly: true },
  { name: "adminstam", handler: admin.adminStam, adminOnly: true },
];

// Dropped without replacement, and why:
//  - "!pokeadd", "!dropcard", "!fight" — listed in the old VALID_COMMANDS
//    allowlist but no handler ever existed for them anywhere in index.js.
//    They did nothing before; they do nothing now.
//  - old "!addIndex" (mixed case) in VALID_COMMANDS never matched anything
//    because commandName is always lowercased during parsing — the real,
//    working command was always plain "addindex", which is what's
//    registered above.

function buildCommandMap() {
  const map = new Map();
  for (const cmd of COMMANDS) {
    map.set(cmd.name, cmd);
    (cmd.aliases || []).forEach((alias) => map.set(alias, cmd));
  }
  return map;
}

module.exports = { COMMANDS, buildCommandMap };
