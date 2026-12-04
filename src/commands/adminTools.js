// src/commands/adminTools.js
// Admin-only command handlers extracted out of index.js. Destructive/bulk
// operations go through confirmOrPrompt (type twice within 15s) and every
// admin action here is recorded via logAdminAction. See Agents.md §5.

const { EmbedBuilder } = require("discord.js");
const {
  UserContainer,
  Inventory,
  Index,
  Cards,
  Raids,
  Mobs,
} = require("../db");
const { wrapSkillDescription, getNextUid } = require("../functions");
const { giveXpAndNotify, addXp } = require("../levelSystem");
const allCharacters = require("../characters/characters");
const { confirmOrPrompt, logAdminAction } = require("../utils/adminGuard");

async function addXpCommand(message, args) {
  const amount = parseInt(args[1]);
  if (isNaN(amount) || amount <= 0) {
    return message.reply("Give a positive XP number.");
  }
  await giveXpAndNotify(message, amount, addXp);
  await logAdminAction(message.author.id, "addxp", `+${amount} xp to self`);
}

async function hackcard(message, args) {
  try {
    const cardId = parseInt(args[1]);
    let rarity = parseInt(args[2]);
    if (isNaN(rarity) || rarity < 1 || rarity > 6) rarity = 4;

    if (isNaN(cardId)) {
      return message.reply("Try giving me a real number, genius.");
    }

    const cardData = await Index.findOne({ pokeId: cardId });
    if (!cardData) {
      return message.reply("That card does not exist in the Pokédex.");
    }

    const userId = message.author.id;
    let user = await UserContainer.findOne({ userId });
    if (!user) {
      user = await UserContainer.create({ userId });
    }

    const baseStats = cardData.stats;
    const uniqueStats = {
      hp: Math.floor(
        baseStats.hp * (1.4 + rarity) +
          rarity * 5 +
          Math.floor(Math.random() * 20)
      ),
      atk: baseStats.atk + 25 * rarity + Math.floor(Math.random() * 10),
      def: baseStats.def + 20 * rarity + Math.floor(Math.random() * 10),
      speed: baseStats.speed + 7 * rarity + Math.floor(Math.random() * 5),
    };
    const nextUid = await getNextUid(userId);
    await Cards.create({
      ownerId: userId,
      uid: nextUid,
      cardId: cardData.pokeId,
      stats: uniqueStats,
      rarity: rarity,
      level: 1,
      xp: 0,
    });

    const embed = new EmbedBuilder()
      .setColor(cardData.cardColor || "#FFFFFF")
      .setTitle(`🎴 Obtained ${cardData.name}!`)
      .setDescription(
        `**Rarity:** ${rarity} ⭐\n` +
          `**HP:** ${uniqueStats.hp} | **ATK:** ${uniqueStats.atk} | **DEF:** ${uniqueStats.def} | **SPD:** ${uniqueStats.speed}`
      )
      .setThumbnail(cardData.image);

    await logAdminAction(userId, "hackcard", `Granted cardId ${cardId} rarity ${rarity} to self`);
    message.reply({ embeds: [embed] });
  } catch (error) {
    console.error(error);
    message.reply("Something exploded inside the code again.");
  }
}

async function deleteAccount(message, args) {
  const targetId = args[1];
  if (!targetId) return message.reply("You need to provide a user ID to delete.");

  if (!(await confirmOrPrompt(message, "delete:" + targetId, `This will permanently delete account **${targetId}**.`))) return;

  try {
    const deletedUser = await UserContainer.findOneAndDelete({ userId: targetId });
    const delInv = await Inventory.findOneAndDelete({ userId: targetId });
    if (!deletedUser) return message.reply("No user found with that ID.");
    if (!delInv) return message.reply("No inv found with that ID.");
    await logAdminAction(message.author.id, "delete", `Deleted account ${targetId}`);
    message.reply(`User with ID **${targetId}** has been deleted.`);
  } catch (err) {
    console.error("Delete error:", err);
    message.reply("Something went wrong while deleting.");
  }
}

async function deletePokeIndex(message, args) {
  const targetId = args[1];
  if (!targetId) return message.reply("You need to provide a Pokemon ID to delete.");

  if (!(await confirmOrPrompt(message, "pd:" + targetId, `This will permanently delete card index entry **${targetId}**.`))) return;

  try {
    const deletedIndex = await Index.findOneAndDelete({ pokeId: targetId });
    if (!deletedIndex) return message.reply("No Pokemon found with that ID.");
    await logAdminAction(message.author.id, "pd", `Deleted index entry ${targetId}`);
    message.reply(`Pokemon with ID **${targetId}** has been deleted.`);
  } catch (err) {
    console.error("Delete error:", err);
    message.reply("Something went wrong while deleting.");
  }
}

// Bulk-delete factory — six commands, same shape: confirm, deleteMany, log, reply.
function bulkDelete(actionName, Model, label) {
  return async (message) => {
    if (!(await confirmOrPrompt(message, actionName, `This will permanently delete ALL ${label}.`))) return;
    const res = await Model.deleteMany({});
    await logAdminAction(message.author.id, actionName, `Deleted ${res.deletedCount} ${label}`);
    message.reply(`Deleted ${res.deletedCount} ${label}.`);
  };
}

const deleteAllAccounts = bulkDelete("dacc", UserContainer, "accounts");
const deleteAllRaids = bulkDelete("draid", Raids, "raids");
const deleteAllIndex = bulkDelete("dindex", Index, "index entries");
const deleteAllCards = bulkDelete("dall", Cards, "cards");
const deleteAllInventories = bulkDelete("dinv", Inventory, "inventories");
const deleteAllMobs = bulkDelete("dmob", Mobs, "mobs");

async function addIndexBulk(message) {
  try {
    const charList = Object.values(allCharacters);
    let added = 0;
    let skipped = 0;
    message.reply(`🔄 Processing ${charList.length} cards...`);

    for (const char of charList) {
      const exists = await Index.findOne({ name: char.name });
      if (exists) {
        skipped++;
      } else {
        char.skill.description = wrapSkillDescription(char.skill.description);
        await Index.create(char);
        added++;
      }
    }
    await logAdminAction(message.author.id, "addindex", `Added ${added}, skipped ${skipped}`);
    message.reply(`**Database Update Complete!**\n✅ **Added:** ${added}\n⏭️ **Skipped:** ${skipped}`);
  } catch (error) {
    console.error(error);
    message.reply("Error updating index: " + error.message);
  }
}

// NOTE: preserved as-is from the original inline block — `mobData` is not
// defined/imported anywhere in this codebase, so this throws a
// ReferenceError if actually invoked. Not fixed here since the intended
// data source is unclear (no mobs data file found under /src). Flagging
// rather than guessing — see chat.
async function addMobBulk(message) {
  try {
    const list = mobData.mobs;
    if (!list || !Array.isArray(list)) return message.reply("❌ Error: Could not find array.");

    let added = 0;
    let skipped = 0;
    message.reply(`🔄 Processing ${list.length} enemies...`);

    for (const mob of list) {
      const exists = await Mobs.findOne({ enemyId: mob.enemyId });
      if (exists) {
        skipped++;
      } else {
        await Mobs.create(mob);
        added++;
      }
    }
    await logAdminAction(message.author.id, "addmob", `Added ${added}, skipped ${skipped}`);
    message.reply(`**Mobs Update Complete!**\n✅ **Added:** ${added}\n⏭️ **Skipped:** ${skipped}`);
  } catch (error) {
    console.error(error);
    message.reply("Error updating mobs: " + error.message);
  }
}

async function adminGold(message, args) {
  const amount = parseInt(args[1]);
  if (isNaN(amount)) return message.reply("Please provide a valid number.");

  try {
    const user = await UserContainer.findOne({ userId: message.author.id });
    if (user) {
      user.gold += amount;
      user.gem += amount;
      await user.save();
      await logAdminAction(message.author.id, "admingold", `+${amount} gold/gem to self`);
      message.reply(`✅ Added **${amount}** gold/gem.`);
    } else {
      message.reply("Create account first.");
    }
  } catch (error) {
    console.error(error);
  }
}

async function resetDungeonAdmin(message) {
  try {
    const user = await UserContainer.findOne({ userId: message.author.id });
    if (user) {
      user.dungeon = { maxArea: 1, maxStage: 1, currentArea: 0, currentStage: 0 };
      await user.save();
      await logAdminAction(message.author.id, "resetdun", "Reset own dungeon progress");
      message.reply("🔄 Dungeon progress reset.");
    }
  } catch (err) {
    console.error(err);
  }
}

async function addTicket(message, args) {
  try {
    const toUser = message.mentions.users.first() || message.author;
    const targetUserId = toUser.id;
    const AMOUNT = parseInt(args[2]) || 10;

    let user = await UserContainer.findOne({ userId: targetUserId });
    if (!user) user = await UserContainer.create({ userId: targetUserId });

    let inv = await Inventory.findOne({ userId: targetUserId });
    if (!inv) inv = await Inventory.create({ userId: targetUserId, items: [] });

    user.gold += 999999999999999999999;
    user.gem += 10000;
    const ITEMS = ["ticket", "tide", "tape", "fate", "pass", "permit"];

    ITEMS.forEach((id) => {
      const item = inv.items.find((i) => i.itemId === id);
      if (item) item.amount += AMOUNT;
      else inv.items.push({ itemId: id, amount: AMOUNT });
    });

    await user.save();
    await inv.save();
    await logAdminAction(message.author.id, "addticket", `+${AMOUNT} tickets/currency to ${targetUserId}`);
    message.reply(`✅ Added tickets & currency to ${toUser.tag}.`);
  } catch (error) {
    console.error(error);
  }
}

async function adminStam(message) {
  const user = await UserContainer.findOne({ userId: message.author.id });
  if (user) {
    user.stam += 100;
    await user.save();
    await logAdminAction(message.author.id, "adminstam", "+100 stam to self");
    message.reply("Stamina added.");
  }
}

module.exports = {
  addXpCommand,
  hackcard,
  deleteAccount,
  deletePokeIndex,
  deleteAllAccounts,
  deleteAllRaids,
  deleteAllIndex,
  deleteAllCards,
  deleteAllInventories,
  deleteAllMobs,
  addIndexBulk,
  addMobBulk,
  adminGold,
  resetDungeonAdmin,
  addTicket,
  adminStam,
};
