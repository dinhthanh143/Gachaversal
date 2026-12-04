const { UserContainer, Raids, Cards, Index, Inventory } = require("../db");
const { EmbedBuilder, AttachmentBuilder } = require("discord.js");
const { checkPreAttackPassives } = require("../combat/combatHelpers");
const { Skills } = require("../combat/skills/index");
const { generateProgressBar, EMOJIS } = require("../combat/battleManager");
const { applyStartTurnEffects, applyEndTurnEffects } = require("../combat/effects");
const { drawRaidCanvas, getBgPoolSize } = require("./raidCanva");
const { getRarityStars, getNextUid } = require("../functions");
const {
  acquirePlayerRaidLock,
  releasePlayerRaidLock,
  reserveRaidEntries,
  refundRaidEntries,
  applyRaidDamageAtomic,
} = require("./raidAtomic");

const LOADING_GIF = "https://res.cloudinary.com/pachi/image/upload/v1767026500/Screenshot_2025-12-29_234113_t9vs0s.png";
const MAX_TURNS = 20; 

// ✅ ENRAGE CONFIGURATION
const RAGE_START_TURN = 5;    // Phase 1 starts (Base scale)
const RAGE_PHASE_2_TURN = 9;  // Phase 2 starts (Double scale)

// Base Scaling per Rarity (as percentage, e.g., 0.12 = 12%)
const RARITY_SCALING = {
    1: 0.15,
    2: 0.13,
    3: 0.11,
    4: 0.09,
    5: 0.08,
    6: 0.07
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ==========================================
// 🛠️ HELPER FUNCTIONS
// ==========================================

function calculateStats(baseStats, rarity) {
  if (!baseStats) baseStats = { hp: 75, atk: 60, def: 50, speed: 69 };
  return {
    hp: Math.floor(baseStats.hp * (3 + rarity) + rarity * 20 + Math.floor(Math.random() * 20)),
    atk: baseStats.atk + 25 * rarity + Math.floor(Math.random() * 10),
    def: baseStats.def + 20 * rarity + Math.floor(Math.random() * 10),
    speed: baseStats.speed + 7 * rarity + Math.floor(Math.random() * 5),
  };
}

const SOFT_CAP_PCT = { 1: 0.05, 2: 0.045, 3: 0.04, 4: 0.035, 5: 0.033, 6: 0.03 };

function applySoftCap(rawDamage, bossMaxHp, rarity) {
    const pct = SOFT_CAP_PCT[rarity] || 0.03;
    const threshold = bossMaxHp * pct;
    if (rawDamage <= threshold) return Math.floor(rawDamage);
    const excess = rawDamage - threshold;
    return Math.floor(threshold + (excess * 0.3));
}

function getSkillValues(masterData, rarity) {
    if (!masterData.skill || !masterData.skill.values || masterData.skill.values.length === 0) return [1.0];
    const rarityIndex = Math.max(0, rarity - 1);
    return masterData.skill.values.map((valArray) => {
        if (Array.isArray(valArray)) return valArray[rarityIndex] !== undefined ? valArray[rarityIndex] : valArray[valArray.length - 1];
        return valArray;
    });
}

function getSkillSafe(skillName) {
    if (Skills[skillName]) return Skills[skillName];
    if (Skills["Basic Attack"]) return Skills["Basic Attack"];
    return {
        name: "Unknown",
        initialEnergy: 0,
        requiredEnergy: 100,
        execute: (att, def) => ({ damage: 0, log: `${att.name} tried to use ${skillName} but failed!` }),
    };
}

async function createRaidEmbed(author, player, enemy, teamImages, bossImage, currentLog, turn, battleTitle, bgIndex) {
    const buffer = await drawRaidCanvas(teamImages, bossImage, bgIndex);
    const attachment = new AttachmentBuilder(buffer, { name: "raid-battle.png" });

    const pBars = `${generateProgressBar(player.stats.hp, player.maxHp, "hp")}\n${generateProgressBar(player.energy, player.skill.requiredEnergy, "energy")}`;
    const eBars = `${generateProgressBar(enemy.stats.hp, enemy.maxHp, "hp")}\n${generateProgressBar(enemy.energy, enemy.skill.requiredEnergy, "energy")}`;

    const bossHeader = `${enemy.name} ${getRarityStars(enemy.rarity)} ${enemy.type}`;

    const embed = new EmbedBuilder()
        .setColor("#FF4500")
        .setAuthor({ name: author.username, iconURL: author.displayAvatarURL() }) 
        .setTitle(battleTitle)
        .setImage("attachment://raid-battle.png")
        .addFields(
            { name: `${player.name}`, value: pBars, inline: false },
            { name: bossHeader, value: eBars, inline: false },
            { name: `📝 Round ${turn}`, value: currentLog || "...", inline: false }
        )
        .setFooter({ text: `Turn ${turn}/${MAX_TURNS}` });

    return { embed, files: [attachment] };
}

// ==========================================
// 🎁 RAID CLEAR HANDLER
// ==========================================
async function handleRaidClear(client, raid, bossName, bossLevel, bossRarity) {
    console.log(`🎉 Raid ${raid.raidId} Defeated! Processing rewards...`);

    const bossData = await Index.findOne({ pokeId: raid.enemyId });
    if (!bossData) console.error(`❌ Boss ID ${raid.enemyId} not found!`);

    for (const p of raid.participants) {
        try {
            const user = await UserContainer.findOne({ userId: p.userId });
            if (!user) continue;

            let inventory = await Inventory.findOne({ userId: p.userId });
            if (!inventory) inventory = new Inventory({ userId: p.userId, items: [] });

            // Currency (atomic $inc + clear inRaid; fixes user.gems -> user.gem schema mismatch)
            const goldReward = raid.rewards.gold || 0;
            const gemReward = raid.rewards.gem || 0;
            await UserContainer.updateOne(
                { userId: p.userId },
                {
                    $inc: { gold: goldReward, gem: gemReward },
                    $set: { inRaid: null }
                }
            );

            // Tickets
            const ticketReward = raid.rewards.ticket || 0;
            if (ticketReward > 0) {
                const ticketItem = inventory.items.find(i => i.itemId === "ticket");
                if (ticketItem) ticketItem.amount += ticketReward;
                else inventory.items.push({ itemId: "ticket", amount: ticketReward });
            }

            // Items
            let itemsText = "";
            if (raid.rewards.items && raid.rewards.items.length > 0) {
                for (const rItem of raid.rewards.items) {
                    const chance = rItem.chance !== undefined ? rItem.chance : 1.0;
                    const amountToGive = Math.floor(rItem.qty * chance); 
                    if (amountToGive > 0) {
                        const invItem = inventory.items.find(i => i.itemId === rItem.itemId);
                        if (invItem) invItem.amount += amountToGive;
                        else inventory.items.push({ itemId: rItem.itemId, amount: amountToGive });
                        itemsText += `\n+${amountToGive} **${rItem.name}**`;
                    }
                }
            }

            // Cards
            const droppedCards = []; 
            const displayCounts = {}; 

            if (bossData && raid.rewards.cards && raid.rewards.cards.length > 0) {
                for (const drop of raid.rewards.cards) {
                    for (let i = 0; i < drop.qty; i++) {
                        if (Math.random() < drop.chance) {
                            droppedCards.push(drop.rarity);
                            const key = drop.rarity;
                            displayCounts[key] = (displayCounts[key] || 0) + 1;
                        }
                    }
                }
            }

            for (const r of droppedCards) {
                const uniqueStats = calculateStats(bossData.stats, r);
                const nextUid = await getNextUid(p.userId);
                await Cards.create({
                    ownerId: p.userId,
                    uid: nextUid,
                    cardId: bossData.pokeId,
                    stats: uniqueStats,
                    rarity: r,
                    level: 1,
                    xp: 0
                });
            }

            let cardsText = "";
            if (Object.keys(displayCounts).length > 0) {
                for (const [rarity, count] of Object.entries(displayCounts)) {
                    cardsText += `\nx${count} **${bossData.name}** ${getRarityStars(parseInt(rarity))}`;
                }
            } else {
                cardsText = "No cards dropped.";
            }

            await inventory.save();

            const discordUser = await client.users.fetch(p.userId).catch(() => null);
            if (discordUser) {
                const dmEmbed = new EmbedBuilder()
                    .setColor("#FFD700")
                    .setAuthor({ name: `Congrats ${p.username}!`, iconURL: discordUser.displayAvatarURL() })
                    .setTitle(`🏆 Raid Completed: ${bossName}`)
                    .setDescription(`You helped defeat the **Lv.${bossLevel} ${bossName}**!\nYour rewards:`)
                    .addFields(
                        { name: "📊 Raid Info", value: `**Level:** ${bossLevel}\n**Stars:** ${getRarityStars(bossRarity)}`, inline: false },
                        { name: "💰 Currency", value: `+${goldReward.toLocaleString()} Gold\n+${gemReward} Gems\n+${ticketReward} Tickets`, inline: true },
                        { name: "🎒 Items", value: itemsText || "None", inline: true },
                        { name: "🎴 Card Drops", value: cardsText, inline: false }
                    )
                    .setFooter({ text: "Thank you for playing!" });

                await discordUser.send({ embeds: [dmEmbed] }).catch(() => {});
            }

        } catch (e) {
            console.error(`Reward error for ${p.userId}:`, e);
        }
    }

    await Raids.deleteOne({ _id: raid._id });
    console.log(`🗑️ Raid ${raid.raidId} deleted.`);
}

// ==========================================
// ⚔️ RAID BATTLE MAIN FUNCTION
// ==========================================
async function startRaidBattle(message) {
    const userId = message.author.id;

    if (!acquirePlayerRaidLock(userId)) {
        return message.reply("⚠️ You already have a Raid battle in progress!");
    }

    let reservedEntries = 0;
    let reservedRaidId = null;
    let damageApplied = false;

    try {
        // Validation
        const user = await UserContainer.findOne({ userId });
        if (!user || !user.inRaid) return message.reply("⚠️ You are not in a Raid Lobby!");

        // Input Parsing
        const args = message.content.toLowerCase().split(" ");
        const inputArg = args[2];
        let requestedEntries = 1;

        if (inputArg === "all") {
            requestedEntries = "all";
        } else if (!isNaN(parseInt(inputArg))) {
            const num = parseInt(inputArg);
            if (num > 0) requestedEntries = num;
        }

        const reservation = await reserveRaidEntries(user.inRaid, userId, requestedEntries);
        if (!reservation.ok) {
            switch (reservation.reason) {
                case "RAID_NOT_FOUND":
                    return message.reply("❌ Raid not found.");
                case "RAID_NOT_STARTED":
                    return message.reply("⏳ The Raid has not started yet!");
                case "RAID_DEFEATED":
                    return message.reply("🏆 This Raid Boss has already been defeated!");
                case "NOT_PARTICIPANT":
                    return message.reply("❌ You are not a participant.");
                case "NO_ENTRIES":
                    return message.reply("⚠️ You have **0 Entries** left! Wait for refill.");
                case "INSUFFICIENT_ENTRIES":
                    return message.reply(`⚠️ You only have **${reservation.entriesLeft}** entries left!`);
                default:
                    return message.reply("⚠️ Could not reserve raid entries. Please try again.");
            }
        }

        const raid = reservation.raid;
        const entriesToUse = reservation.entriesUsed;
        reservedEntries = entriesToUse;
        reservedRaidId = raid.raidId;

        const poolSize = getBgPoolSize();
        const persistentBgIndex = Math.floor(Math.random() * poolSize);

        const loadingEmbed = new EmbedBuilder()
            .setColor("#FF4500")
            .setTitle(`⚔️ Assembling Raid Party (x${entriesToUse})...`)
            .setImage(LOADING_GIF);
        const battleMsg = await message.reply({ embeds: [loadingEmbed] });

        const teamUids = user.team.filter(u => u !== null);
        if (teamUids.length === 0) {
            await refundRaidEntries(reservedRaidId, userId, reservedEntries);
            reservedEntries = 0;
            return battleMsg.edit({ content: "⚠️ Your team is empty!", embeds: [] });
        }

        const cards = await Cards.find({ uid: { $in: teamUids }, ownerId: userId }).populate("masterData");
        
        const megaStats = { hp: 0, atk: 0, def: 0, speed: 0, critRate: 5, critDmg: 150 };
        const activeCycle = [];
        const passiveList = [];
        const teamImages = []; 

        for (const uid of user.team) {
            if (!uid) continue;
            const card = cards.find(c => c.uid === uid);
            if (!card) continue;
            if (card.masterData.image) teamImages.push(card.masterData.image);

            megaStats.hp += card.stats.hp;
            megaStats.atk += card.stats.atk;
            megaStats.def += card.stats.def;
            megaStats.speed += card.stats.speed;
            
            let master = card.masterData;
            if (master && master.skill) {
                const realValues = getSkillValues(master, card.rarity);
                const skillRef = getSkillSafe(master.skill.name);
                
                const skillObj = {
                    name: master.skill.name,
                    values: realValues,
                    initialEnergy: skillRef.initialEnergy || 0,
                    requiredEnergy: skillRef.requiredEnergy || 100
                };

                if (master.skill.name.includes("[PASSIVE]")) passiveList.push(skillObj);
                else activeCycle.push(skillObj);
            }
        }

        if (activeCycle.length === 0) {
            activeCycle.push({ name: "Basic Attack", values: [1.0], requiredEnergy: 100, initialEnergy: 0 });
        }

        const player = {
            name: `${message.author.username}'s Team`, 
            type: "Neutral",
            stats: megaStats,
            maxHp: megaStats.hp,
            energy: activeCycle[0].initialEnergy, 
            skillCycle: activeCycle,
            cycleIndex: 0,
            skill: activeCycle[0], 
            effects: [],
        };

        const bossIndex = await Index.findOne({ pokeId: raid.enemyId });
        const bossValues = getSkillValues(bossIndex, raid.rarity);
        const bossSkillRef = getSkillSafe(bossIndex.skill.name);
        
        const enemy = {
            name: bossIndex.name,
            rarity: raid.rarity,
            type: bossIndex.type,
            image: bossIndex.image,
            stats: { 
                hp: raid.currentHp, 
                atk: raid.stats.atk,
                def: raid.stats.def,
                speed: raid.stats.speed,
                critRate: 5, critDmg: 150
            },
            baseAtk: raid.stats.atk, // Store Base ATK for Rage Calc
            maxHp: raid.stats.hp, 
            energy: bossSkillRef.initialEnergy || 0,
            skill: {
                name: bossIndex.skill.name,
                values: bossValues,
                requiredEnergy: bossSkillRef.requiredEnergy || 100
            },
            effects: [],
        };

        const battleTitle = `⚔️ RAID: ${message.author.username} vs ${enemy.name}`;
        let turn = 1;
        let battleOver = false;

        const updateDisplay = async (text, delay = 1500) => {
             const embedData = await createRaidEmbed(message.author, player, enemy, teamImages, enemy.image, text, turn, battleTitle, persistentBgIndex);
             await battleMsg.edit({ content: null, embeds: [embedData.embed], files: embedData.files });
             await wait(delay);
        };

        await updateDisplay("⚔️ **Raid Battle Started!**", 1500);

        for (const passive of passiveList) {
            const res = getSkillSafe(passive.name).execute(player, enemy, passive.values);
            if (player.effects.length > 0) {
                 const newEffect = player.effects[player.effects.length - 1];
                 if (newEffect.name === passive.name) newEffect.turns = 999;
            }
            await updateDisplay(`🔹 ${res.log}`, 1500);
        }
        if (enemy.skill.name.includes("[PASSIVE]")) {
             const res = getSkillSafe(enemy.skill.name).execute(enemy, player, enemy.skill.values);
             await updateDisplay(`☠️ ${res.log}`, 1500);
        }

        while (!battleOver && turn <= MAX_TURNS) {
            
            // ✅ DAMAGE RAMP LOGIC (FIXED)
            if (turn > RAGE_START_TURN) {
                // 1. Determine Rate based on Phase
                let currentRate = RARITY_SCALING[enemy.rarity] || 0.06;
                if (turn >= RAGE_PHASE_2_TURN) {
                    currentRate *= 2; // Double scaling in Phase 2
                }

                // 2. Additive Boost based on Base ATK
                const boostAmount = Math.floor(enemy.baseAtk * currentRate);
                enemy.stats.atk += boostAmount;
                
                // 3. Calculate Visuals
                const rateDisplay = Math.round(currentRate * 100);
                const totalBoostPercent = Math.floor(((enemy.stats.atk - enemy.baseAtk) / enemy.baseAtk) * 100);
                
                // 4. Log showing BOTH rate and total
                await updateDisplay(`🔥 **${enemy.name}** enrages! (+**${rateDisplay}%** ATK) [Total: **+${totalBoostPercent}%**]`, 1500);
            }

            const first = player.stats.speed >= enemy.stats.speed ? player : enemy;
            const second = first === player ? enemy : player;

            await updateDisplay(`⚡ **${first.name}** is faster!`, 1500);

            const processAction = async (actor, target) => {
                if (target.stats.hp <= 0) return true; 

                const startLogs = applyStartTurnEffects(actor);
                for(const log of startLogs) await updateDisplay(log, 1500);

                const preLog = checkPreAttackPassives(actor);
                if (preLog) await updateDisplay(preLog, 1500);

                const isStunned = actor.effects.some(e => e.stat === "stun");
                if (isStunned) {
                    await updateDisplay(`🚫 **${actor.name}** is Stunned!`, 1500);
                } else {
                    const cost = actor.skill.requiredEnergy;
                    
                    if (actor.energy >= cost) {
                        const hpBefore = target.stats.hp;
                        const res = getSkillSafe(actor.skill.name).execute(actor, target, actor.skill.values);
                        actor.energy -= cost;
                        await updateDisplay(res.log, 2000); 

                        let dmg = hpBefore - target.stats.hp;
                        if (dmg > 0 && target.effects) {
                            const b = target.effects.find(e => e.stat === "storeDmg");
                            if (b) b.extra = (b.extra || 0) + Math.floor(dmg * (b.amount / 100));
                        }

                        if (actor === player) {
                            player.cycleIndex = (player.cycleIndex + 1) % player.skillCycle.length;
                            player.skill = player.skillCycle[player.cycleIndex];
                        }
                    }

                    if (target.stats.hp > 0) {
                        const hpBefore = target.stats.hp;
                        const res = getSkillSafe("Basic Attack").execute(actor, target);
                        
                        actor.energy = Math.min(cost, actor.energy + 25);
                        await updateDisplay(res.log, 1500); 

                        let dmg = hpBefore - target.stats.hp;
                        if (dmg > 0 && target.effects) {
                            const b = target.effects.find(e => e.stat === "storeDmg");
                            if (b) b.extra = (b.extra || 0) + Math.floor(dmg * (b.amount / 100));
                        }
                    }
                }

                const endLogs = applyEndTurnEffects(actor, target);
                for(const log of endLogs) await updateDisplay(log, 1500);

                return target.stats.hp <= 0;
            };

            let isDead = await processAction(first, second);
            if (!isDead) isDead = await processAction(second, first);

            if (isDead) battleOver = true;
            turn++;
        }

        if (!battleOver && turn > MAX_TURNS) {
            battleOver = true;
            await updateDisplay("⌛ **Time Limit Exceeded!**", 1500);
        }

        let rawDamage = Math.max(0, raid.currentHp - enemy.stats.hp);
        const cappedDamage = applySoftCap(rawDamage, raid.stats.hp, raid.rarity);
        const totalDamage = cappedDamage * entriesToUse;

        const { raid: freshRaid, isKill, alreadyDefeated } = await applyRaidDamageAtomic(
            raid.raidId,
            userId,
            totalDamage
        );
        damageApplied = true;

        if (alreadyDefeated || !freshRaid) {
            await refundRaidEntries(reservedRaidId, userId, reservedEntries);
            reservedEntries = 0;
            return message.reply("🏆 The Raid Boss was already defeated by another player! Your entries were refunded.");
        }

        const freshParticipant = freshRaid.participants.find(p => p.userId === userId);
        const killMsg = isKill ? "\n🏆 **YOU LANDED THE KILLING BLOW!** Raid Boss Defeated!" : "";
        const runMsg = entriesToUse > 1 ? `\n🔥 **x${entriesToUse} Entries Used**` : "";

        const resultEmbed = new EmbedBuilder()
            .setAuthor({ name: message.author.username, iconURL: message.author.displayAvatarURL() })
            .setTitle(battleOver && player.stats.hp > 0 ? "🎉 BATTLE VICTORY!" : "💀 BATTLE ENDED")
            .setColor(totalDamage > 0 ? "#00FF00" : "#FF0000")
            .setDescription(`**Congrats ${message.author.username}!**\nYou dealt **${totalDamage.toLocaleString()}** damage to the boss!${runMsg}${killMsg}`)
            .addFields(
                { name: "💀 Boss HP Remaining", value: `${generateProgressBar(freshRaid.currentHp, freshRaid.stats.hp, "hp")} (${freshRaid.currentHp.toLocaleString()})`, inline: false },
                { name: "⚡ Entries Left", value: `${freshParticipant ? freshParticipant.entriesLeft : 0}/5`, inline: true }
            );

        await message.reply({ embeds: [resultEmbed] });

        if (isKill) {
            await handleRaidClear(message.client, freshRaid, enemy.name, raid.level, raid.rarity);
        }

    } catch (err) {
        if (!damageApplied && reservedRaidId && reservedEntries > 0) {
            await refundRaidEntries(reservedRaidId, userId, reservedEntries).catch(() => {});
        }
        console.error(err);
        message.reply("❌ Error during Raid Battle.");
    } finally {
        releasePlayerRaidLock(userId);
    }
}

module.exports = { startRaidBattle };