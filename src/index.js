// index.js
require("dotenv").config();
const express = require("express"); // Added for Uptime
const token = process.env.DISCORD_TOKEN;
const { connectDB, UserContainer } = require("./db");
const { startRaidSweeper } = require("./utils/raidSweeper");
const { trySpawnCard } = require("./defaultEvents/dropEvent");
const { checkAndResetQuests } = require("./quest/questManager");
const { buildCommandMap } = require("./commands/registry");
const { gachaCommandData, handleGachaCommand } = require("./Banners/gachaSlash");

const {
  Client,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
} = require("discord.js");

// --- UPTIME SERVER SETUP ---
const app = express();
const PORT = process.env.PORT || 10000;

app.get("/", (req, res) => {
  res.send("Bot is online and Sweeper is running! 🚀");
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server đang chạy tại port ${PORT}`);
});
// --- END UPTIME SERVER SETUP ---

if (!token) {
  console.error(
    "Error: DISCORD_TOKEN not found. Did you create a .env file and define it?"
  );
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// --- SLASH COMMANDS ---
const slashCommands = [
  gachaCommandData,
];

async function registerSlashCommands(c) {
  const rest = new REST({ version: "10" }).setToken(token);
  const body = slashCommands.map((cmd) => cmd.toJSON());

  try {
    const registered = await rest.put(Routes.applicationCommands(c.user.id), { body });
    console.log("✅ Global slash commands registered:");
    console.log(JSON.stringify(registered, null, 2));
  } catch (err) {
    console.error("❌ Failed to register slash commands:", err);
  }
}

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "gacha") {
    await handleGachaCommand(interaction);
    return;
  }
});
// --- END SLASH COMMANDS ---

client.once(Events.ClientReady, async (c) => {
  console.log(`✅ Ready! Logged in as ${c.user.tag}`);
  await connectDB();
  startRaidSweeper(client);
  await registerSlashCommands(c);
});

// ✅ ADMIN CONFIGURATION
const ADMIN_IDS = ["490338110572331018", "739760362567630959"];
const isAdmin = (id) => ADMIN_IDS.includes(id);

const cooldowns = new Map();
const COOLDOWN_SECONDS = 1;
const prefix = "!";

const commandMap = buildCommandMap();

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;
  trySpawnCard(message);

  if (!message.content.startsWith(prefix)) return;

  const args = message.content.trim().split(/ +/);
  const commandName = args[0].toLowerCase().slice(prefix.length);
  const cmd = commandMap.get(commandName);
  if (!cmd) return;

  const userId = message.author.id;

  // Admin gate — declared per-command in registry.js, checked once, here.
  if (cmd.adminOnly && !isAdmin(userId)) return;

  const isDbConnected = require("mongoose").connection.readyState === 1;

  if (isDbConnected && !cmd.skipAccountCheck) {
    // Global account check
    try {
      const userExists = await UserContainer.exists({ userId });
      if (!userExists) {
        return message.reply("⚠️ You don't have a profile yet. Use `!create` first.");
      }
    } catch (dbErr) {
      console.warn("DB check skipped (offline):", dbErr.message);
    }
  }

  // Cooldown (admins bypass)
  if (!isAdmin(userId)) {
    if (cooldowns.has(userId)) {
      const expirationTime = cooldowns.get(userId) + COOLDOWN_SECONDS * 1000;
      if (Date.now() < expirationTime) {
        return message.reply("✋ **Calm down!** You are typing too fast.");
      }
    }
    cooldowns.set(userId, Date.now());
    setTimeout(() => cooldowns.delete(userId), COOLDOWN_SECONDS * 1000);
  }

  // Global stamina/quest update
  if (isDbConnected) {
    try {
      const user = await UserContainer.findOne({ userId });
      if (user) {
        await checkAndResetQuests(user);
        user.updateStamina();
        await user.save();
      }
    } catch (err) {
      console.error("Global Stamina Update Error:", err.message);
    }
  }

  try {
    await cmd.handler(message, args);
  } catch (err) {
    console.error(`Command "${commandName}" error:`, err);
    message.reply("⚠️ Something went wrong running that command.").catch(() => {});
  }
});

client.login(token).catch((error) => {
  console.error("❌ Failed to log in to Discord:", error.message);
});
