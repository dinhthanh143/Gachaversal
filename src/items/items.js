module.exports = {
  // cc: {
  //   name: "Characters Chest",
  //   description: "Allows you to participate in raid battles.",
  //   emoji: "<:raid_ticket:1458395626772627643>",
  //   type: "Consumable",
  //   currency: "gold",
  // },

  rt: {
    name: "Raid Ticket",
    description: "Allows you to participate in raid battles.",
    emoji: "<:raid_ticket:1458395626772627643>",
    type: "Consumable",
    price: 25000,
    currency: "gold",
  },
  c5: {
    name: "Premium Character Chest",
    description: "Unlocks a random 5-Star character from the global roster.",
    emoji: "<:chest_5:1457265255553040529>",
    type: "Consumable",
    price: 440,
    currency: "gem",
  },
  b1: {
    name: "Minor Blessing",
    description: "Grants **1,800 XP** for a card.",
    emoji: "✨",
    type: "Consumable",
    price: 500,
    currency: "gold",
    xpAmount: 1800,
  },

  b2: {
    name: "Major Blessing",
    description: "Grants **18,000 XP** for a card.",
    emoji: "🌟",
    type: "Consumable",
    price: 4500,
    currency: "gold",
    xpAmount: 18000,
  },

  b3: {
    name: "Grand Blessing",
    description: "Grants **90,000 XP** for a card.",
    emoji: "💫",
    type: "Consumable",
    price: 20000,
    currency: "gold",
    xpAmount: 90000,
  },

  b4: {
    name: "Divine Blessing",
    description: "Grants **450,000 XP** for a card.",
    emoji: "💠",
    type: "Consumable",
    price: 90000,
    currency: "gold",
    xpAmount: 450000,
  },
  //seals
  s1: {
    name: "Basic Seal",
    description:
      "A basic seal with a low capture chance that improves as the enemy weakens.",
    emoji: "🔘",
    type: "Seal",
    price: 15000,
    currency: "gold",
    chance: 3.0,
    increment: {
      perHpLostPercent: 0.0035, // 0.25 / 100
    },
  },

  s2: {
    name: "Refined Seal",
    description:
      "An improved seal with a higher capture chance as the enemy loses HP.",
    emoji: "🔵",
    type: "Seal",
    price: 22000,
    currency: "gold",
    chance: 4.0,
    increment: {
      perHpLostPercent: 0.0045, // +45% at 100% HP lost
    },
  },

  s3: {
    name: "Resonant Seal",
    description:
      "Gains increased capture chance when matching the opponent's type.",
    emoji: "🟣",
    type: "Seal",
    price: 32000,
    currency: "gold",
    chance: 4.5,
    increment: {
      perHpLostPercent: 0.0045,
    },
    conditions: {
      typeMatchBonus: 0.15, // +15% if same type
    },
  },

  s4: {
    name: "Lucky Seal",
    description:
      "A rare seal that becomes far more effective as the enemy is weakened.",
    emoji: "🍀",
    type: "Seal",
    price: 35000,
    currency: "gold",
    chance: 5.0,
    increment: {
      perHpLostPercent: 0.0075, // +75% at 100%
    },
  },

  s5: {
    name: "Bond Seal",
    description:
      "Capture chance increases with enemy level and remaining endurance.",
    emoji: "🔗",
    type: "Seal",
    price: 55000,
    currency: "gold",
    chance: 4.5,
    increment: {
      perHpLostPercent: 0.005, // +60% at 100%
    },
    scaling: {
      perLevelBonus: 0.005,
    },
  },

  s6: {
    name: "Master Seal",
    description:
      "A legendary seal that guarantees capture regardless of conditions.",
    emoji: "🌟",
    type: "Seal",
    price: 1500000,
    currency: "gold",
    chance: null,
    increment: null,
    conditions: {
      guaranteed: true,
    },
  },

  // --- Gacha Items ---
  ticket: {
    name: "Summon Ticket",
    description: "Used to pull on standard and featured banner.",
    emoji: "🎫",
    type: "Gacha",
    price: 8,
    currency: "gem",
  },
  tide: {
    name: "Radiant Tide",
    description: "Used to convene for Resonators.",
    emoji: "<:wuwaPull:1453226896329412770>",
    type: "Gacha",
    price: 8,
    currency: "gem",
  },
  tape: {
    name: "Encrypted Master Tape",
    description: "Used for Signal Search.",
    emoji: "<:zzzPull:1453233952151310478>",
    type: "Gacha",
    price: 8,
    currency: "gem",
  },
  fate: {
    name: "Intertwined Fate",
    description: "Used to Wish.",
    emoji: "<:genshinPull:1453234890416984207>",
    type: "Gacha",
    price: 8,
    currency: "gem",
  },
  pass: {
    name: "Special Pass",
    description: "Used to Warp.",
    emoji: "<:hsrPull:1453226721632587849>",
    type: "Gacha",
    price: 8,
    currency: "gem",
  },
  permit: {
    name: "Headhunting Permit",
    description: "Used to recuit Operators.",
    emoji: "<:permit:1454862332374155366>",
    type: "Gacha",
    price: 8,
    currency: "gem",
  },
};
