# Gachaversal

A feature-rich Discord TCG / Gacha RPG bot built with **Node.js**, **Discord.js**, and **MongoDB**.

## Features

- **Gacha & Banner System:** Multi-banner character pulls with pity tracking, guaranteed mechanics, and custom Canvas-rendered pull/card visuals.
- **Turn-Based Combat & Dungeons:** Team building, elemental/type multipliers, passive & active character skills, status effects, stamina regeneration, and progressive dungeon floors.
- **Asynchronous Co-op Raids:** Shared-HP boss lobbies (up to 5 players) where each participant simulates battles independently and deals soft-capped damage to a shared MongoDB boss state. Uses atomic `$inc` and `findOneAndUpdate` operations for entry reservation, damage application, and single-winner killing-blow rewards.
- **Player-to-Player Trading:** Interactive trade sessions for cards, items, and gold, executed inside MongoDB ACID transactions (`session.withTransaction`) to ensure asset consistency.
- **Progression & Economy:** Card leveling, ascension, inventory & shop system, daily/weekly/hourly rewards, and quest tracking.

## Tech Stack

- **Runtime:** Node.js
- **Discord Integration:** `discord.js` v14
- **Database:** MongoDB with `mongoose`
- **Image Rendering:** `canvas`, `canvacord`

## Project Structure

```text
src/
├── Banners/        # Gacha banners, pull logic, and card canvas rendering
├── characters/     # Character definitions and ascension
├── combat/         # Turn-based battle engine, skills, and status effects
├── commands/       # Prefix/slash commands and registry
├── dungeon/        # Dungeon progression and encounters
├── items/          # Consumables and item usage
├── quest/          # Quest tracking and rewards
├── raid/           # Async co-op raid lobby, battle simulation, and atomic updates
├── shop/           # In-game shop and purchases
├── trade/          # Transactional player-to-player trading
├── utils/          # Active state locks, admin guards, and raid expiry sweeper
├── db.js           # Mongoose schemas and models
└── index.js        # Bot entry point
```

## Getting Started

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables**
   Create a `.env` file based on `.env.example` with your Discord bot token and MongoDB connection string (`MONGO_URL`).

3. **Run the bot**
   ```bash
   npm start
   ```
