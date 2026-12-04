// src/utils/adminGuard.js
// Confirmation + audit logging for admin-gated commands. Kept deliberately
// small: in-memory confirmation window (single-process bot, no need for
// persistence there), persistent audit trail in Mongo (AuditLog).

const { AuditLog } = require("../db");

const CONFIRM_WINDOW_MS = 15 * 1000;
const pendingConfirmations = new Map(); // key: `${userId}:${action}` -> expiresAt

/**
 * Call at the top of a destructive admin command.
 * Returns true if this call is the confirmed second call (proceed).
 * Returns false if it registered a pending confirmation and replied
 * with a warning (caller should just return after this).
 */
async function confirmOrPrompt(message, action, warningText) {
  const userId = message.author.id;
  const key = `${userId}:${action}`;
  const expiresAt = pendingConfirmations.get(key);

  if (expiresAt && Date.now() <= expiresAt) {
    pendingConfirmations.delete(key);
    return true;
  }

  pendingConfirmations.set(key, Date.now() + CONFIRM_WINDOW_MS);
  await message.reply(
    `⚠️ **${warningText}**\nRun the same command again within 15s to confirm.`
  );
  return false;
}

/**
 * Call after a destructive/economy-affecting admin action completes
 * (success or failure) to persist a record of who did what.
 */
async function logAdminAction(actorId, command, details = "") {
  try {
    await AuditLog.create({ actorId, command, details });
  } catch (err) {
    console.error("Audit log write failed:", err);
  }
}

module.exports = { confirmOrPrompt, logAdminAction };
