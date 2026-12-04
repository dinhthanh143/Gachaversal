const { Raids } = require("../db");

const MAX_ENTRIES = 5;
const REGEN_TIME_MS = 5 * 60 * 1000;

// In-memory per-player lock to prevent overlapping raid battle simulations
const activeRaidBattlers = new Set();

function acquirePlayerRaidLock(userId) {
  if (activeRaidBattlers.has(userId)) return false;
  activeRaidBattlers.add(userId);
  return true;
}

function releasePlayerRaidLock(userId) {
  activeRaidBattlers.delete(userId);
}

/**
 * Computes regenerated entries and updated lastRegen timestamp without mutating input.
 */
function computeRegenState(entriesLeft, lastRegen, now = new Date()) {
  if (entriesLeft >= MAX_ENTRIES) {
    return { entriesLeft: MAX_ENTRIES, lastRegen, changed: false };
  }

  const baseRegen = lastRegen ? new Date(lastRegen) : now;
  const timePassed = now.getTime() - baseRegen.getTime();
  if (timePassed < REGEN_TIME_MS) {
    return { entriesLeft, lastRegen: baseRegen, changed: false };
  }

  const amount = Math.floor(timePassed / REGEN_TIME_MS);
  if (amount <= 0) {
    return { entriesLeft, lastRegen: baseRegen, changed: false };
  }

  const newEntries = Math.min(MAX_ENTRIES, entriesLeft + amount);
  const newLastRegen =
    newEntries === MAX_ENTRIES
      ? now
      : new Date(now.getTime() - (timePassed % REGEN_TIME_MS));

  return { entriesLeft: newEntries, lastRegen: newLastRegen, changed: true };
}

/**
 * Atomically syncs due entry regeneration for a single participant.
 */
async function syncUserRaidEntries(raidId, userId) {
  const raid = await Raids.findOne({ raidId });
  if (!raid) return null;

  const participant = raid.participants.find((p) => p.userId === userId);
  if (!participant) return { raid, participant: null };

  const now = new Date();
  const regen = computeRegenState(participant.entriesLeft, participant.lastRegen, now);
  if (!regen.changed) return { raid, participant };

  const delta = regen.entriesLeft - participant.entriesLeft;
  const updatedRaid = await Raids.findOneAndUpdate(
    {
      raidId,
      participants: {
        $elemMatch: { userId, entriesLeft: participant.entriesLeft },
      },
    },
    {
      $inc: { "participants.$.entriesLeft": delta },
      $set: { "participants.$.lastRegen": regen.lastRegen },
    },
    { new: true }
  );

  const finalRaid = updatedRaid || (await Raids.findOne({ raidId }));
  const finalParticipant = finalRaid
    ? finalRaid.participants.find((p) => p.userId === userId)
    : null;
  return { raid: finalRaid, participant: finalParticipant };
}

/**
 * Atomically reserves raid entries before running the battle simulation.
 * Resets lastRegen to `now` when transitioning from MAX_ENTRIES to < MAX_ENTRIES
 * so stale timestamps cannot trigger instant full refills.
 */
async function reserveRaidEntries(raidId, userId, requestedEntries) {
  const synced = await syncUserRaidEntries(raidId, userId);
  if (!synced || !synced.raid) {
    return { ok: false, reason: "RAID_NOT_FOUND" };
  }
  const { raid, participant } = synced;
  if (!raid.started) {
    return { ok: false, reason: "RAID_NOT_STARTED" };
  }
  if (raid.isDefeated || raid.currentHp <= 0) {
    return { ok: false, reason: "RAID_DEFEATED" };
  }
  if (!participant) {
    return { ok: false, reason: "NOT_PARTICIPANT" };
  }
  if (participant.entriesLeft <= 0) {
    return { ok: false, reason: "NO_ENTRIES", entriesLeft: 0 };
  }

  let entriesToUse = requestedEntries;
  if (requestedEntries === "all") {
    entriesToUse = participant.entriesLeft;
  }
  entriesToUse = Math.min(Math.max(1, entriesToUse), MAX_ENTRIES);

  if (entriesToUse > participant.entriesLeft) {
    return {
      ok: false,
      reason: "INSUFFICIENT_ENTRIES",
      entriesLeft: participant.entriesLeft,
    };
  }

  const now = new Date();
  const isAtMax = participant.entriesLeft >= MAX_ENTRIES;
  const updateOp = {
    $inc: {
      "participants.$.entriesLeft": -entriesToUse,
      "participants.$.attempts": entriesToUse,
    },
    $set: {
      "participants.$.lastAttack": now,
    },
  };

  // Start the regen clock fresh when leaving MAX_ENTRIES
  if (isAtMax) {
    updateOp.$set["participants.$.lastRegen"] = now;
  }

  const filter = {
    raidId,
    started: true,
    isDefeated: false,
    participants: {
      $elemMatch: {
        userId,
        entriesLeft: isAtMax ? MAX_ENTRIES : { $gte: entriesToUse, $lt: MAX_ENTRIES },
      },
    },
  };

  const reservedRaid = await Raids.findOneAndUpdate(filter, updateOp, { new: true });
  if (!reservedRaid) {
    return { ok: false, reason: "RESERVE_CONFLICT" };
  }

  const updatedParticipant = reservedRaid.participants.find(
    (p) => p.userId === userId
  );
  return {
    ok: true,
    raid: reservedRaid,
    participant: updatedParticipant,
    entriesUsed: entriesToUse,
  };
}

/**
 * Refunds reserved entries if the battle aborts before applying damage.
 */
async function refundRaidEntries(raidId, userId, entriesToRefund) {
  if (!entriesToRefund || entriesToRefund <= 0) return null;
  return Raids.findOneAndUpdate(
    { raidId, "participants.userId": userId },
    {
      $inc: {
        "participants.$.entriesLeft": entriesToRefund,
        "participants.$.attempts": -entriesToRefund,
      },
    },
    { new: true }
  );
}

/**
 * Atomically applies boss damage and participant damageDealt via $inc,
 * then claims the killing blow at most once across concurrent attackers.
 */
async function applyRaidDamageAtomic(raidId, userId, totalDamage) {
  const safeDamage = Math.max(0, Math.floor(totalDamage));

  const updatedRaid = await Raids.findOneAndUpdate(
    {
      raidId,
      isDefeated: false,
      "participants.userId": userId,
    },
    {
      $inc: {
        currentHp: -safeDamage,
        "participants.$.damageDealt": safeDamage,
      },
    },
    { new: true }
  );

  if (!updatedRaid) {
    return { raid: null, isKill: false, alreadyDefeated: true };
  }

  let finalRaid = updatedRaid;
  let isKill = false;

  if (updatedRaid.currentHp <= 0) {
    const killClaim = await Raids.findOneAndUpdate(
      { raidId, currentHp: { $lte: 0 }, isDefeated: false },
      { $set: { currentHp: 0, isDefeated: true } },
      { new: true }
    );

    if (killClaim) {
      finalRaid = killClaim;
      isKill = true;
    } else {
      // Another concurrent attacker claimed the killing blow; clamp local view
      finalRaid.currentHp = 0;
      finalRaid.isDefeated = true;
    }
  }

  return { raid: finalRaid, isKill, alreadyDefeated: false };
}

/**
 * Atomically joins a raid lobby if not started, not full, not banned, and not already joined.
 */
async function joinLobbyAtomic(raidId, user, userPower) {
  const now = new Date();
  const updated = await Raids.findOneAndUpdate(
    {
      raidId,
      started: false,
      bannedUsers: { $ne: user.id },
      "participants.userId": { $ne: user.id },
      $expr: { $lt: [{ $size: "$participants" }, "$maxPlayers"] },
    },
    {
      $push: {
        participants: {
          userId: user.id,
          username: user.username,
          isLeader: false,
          entriesLeft: MAX_ENTRIES,
          lastRegen: now,
          powerLevel: userPower || 0,
        },
      },
    },
    { new: true }
  );

  if (!updated) {
    const existing = await Raids.findOne({ raidId });
    if (!existing) throw new Error("Raid not found or expired.");
    if (existing.started) throw new Error("Raid has already started!");
    if (existing.bannedUsers.includes(user.id)) {
      throw new Error("🚫 You have been kicked from this raid and cannot rejoin.");
    }
    if (existing.participants.some((p) => p.userId === user.id)) {
      throw new Error("You are already in this raid.");
    }
    if (existing.participants.length >= existing.maxPlayers) {
      throw new Error("Lobby is full (5/5)!");
    }
    throw new Error("Could not join raid lobby.");
  }

  // Ensure first joiner gets leader role if lobby was empty
  if (updated.participants.length === 1 && !updated.participants[0].isLeader) {
    await Raids.updateOne(
      { raidId, "participants.0.userId": user.id },
      { $set: { "participants.0.isLeader": true } }
    );
  }

  return updated;
}

/**
 * Atomically starts a raid if the caller is the leader and the raid has not started.
 */
async function startRaidAtomic(raidId, userId) {
  return Raids.findOneAndUpdate(
    {
      raidId,
      started: false,
      participants: { $elemMatch: { userId, isLeader: true } },
    },
    {
      $set: {
        started: true,
        createdAt: new Date(),
      },
    },
    { new: true }
  );
}

/**
 * Atomically removes a participant from a raid and promotes a new leader if needed.
 */
async function leaveLobbyAtomic(raidId, userId) {
  const updated = await Raids.findOneAndUpdate(
    { raidId, "participants.userId": userId },
    { $pull: { participants: { userId } } },
    { new: true }
  );
  if (!updated) return null;

  if (
    updated.participants.length > 0 &&
    !updated.participants.some((p) => p.isLeader)
  ) {
    await Raids.updateOne(
      { raidId, "participants.0.userId": updated.participants[0].userId },
      { $set: { "participants.0.isLeader": true } }
    );
  }
  return updated;
}

module.exports = {
  MAX_ENTRIES,
  REGEN_TIME_MS,
  acquirePlayerRaidLock,
  releasePlayerRaidLock,
  computeRegenState,
  syncUserRaidEntries,
  reserveRaidEntries,
  refundRaidEntries,
  applyRaidDamageAtomic,
  joinLobbyAtomic,
  startRaidAtomic,
  leaveLobbyAtomic,
};
