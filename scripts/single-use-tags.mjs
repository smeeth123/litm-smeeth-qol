import { captureForeseeBefore, finalizeForeseeJournal, recordForeseeOperation, configureForeseeOperation, applyForeseeOutcome } from "./foresee-outcome.mjs";
import { applySecondWind, configureSecondWind } from "./second-wind.mjs";
import { sceneTagRecipientsShared } from "./scene-recipients.mjs";
import { applyDominionManual, configureDominionUsage } from "./dominion-improvements.mjs";
import { applyDestinyOperation, configureDestinyOperations, captureDestinyThemes, completeForetold } from "./destiny-improvements.mjs";
import { applyUncannyManual, configureUncannyUsage, applyRepelWitchery, captureUncannyThemes } from "./uncanny-improvements.mjs";
import { applySignatureMove, captureRelicSignatures } from "./relic-improvements.mjs";
import { applyProdigiousAction, captureProdigiousThemes } from "./prodigious-improvements.mjs";
import { applyAppliedExpertise, captureKnowledgeThemes, promptAppliedExpertise } from "./knowledge-improvements.mjs";
import { applyInfluenceAction, captureInfluenceThemes, followMeEnabled, renderInfluencePowerCard } from "./influence-improvements.mjs";
import { applyDutyAction, captureDutyThemes, reconcileDutyReroll } from "./duty-improvements.mjs";
import { applySkillBookkeeping, captureSkillMistakes } from "./skill-improvements.mjs";
import { applyPersonalityAction, invokedThemeSources } from "./personality-improvements.mjs";
import { applyTrustInLegacy, invokedLegacyTags } from "./people-improvements.mjs";
import { applyUsageRefresh, configureUsageRefresh } from "./usage-refresh.mjs";
import { applyLessonsLearned, applyVividMemory, promptVividMemoryForMessage, registerPastSocket } from "./past-improvements.mjs";
import { applyCatchMeWhenIFall, registerDevotionSocket } from "./devotion-improvements.mjs";
import { installHelpRollState, captureHelpBookkeeping, applyHelpBookkeeping, cooperativeHelpingTags } from "./help-bookkeeping.mjs";
import { applyLuckyBastard, applyVirtuoso } from "./lucky-bastard.mjs";
import { applyMonstrosityOperation, configureMonstrosityOperations, captureMonstrosityThemes, applySurgeConsequences } from "./monstrosity-improvements.mjs";
import { revealChallengeEntry, rollSpendingState, spendingFlag, canSpendRollPower, allowedSpendingOptions, REACTION_OPTIONS, promptRollEffect, promptReactionPrevention, applyRollEffect, renderSpendingCard, renderReactionSpending, decoratePendingEffects } from "./effect-spending.mjs";
const MODULE_ID = "litm-smeeth-qol";
const SYSTEM_ID = "mist-engine-fvtt";
const RECORDS = "singleUseTagRecords";
const LEGACY_RECORDS = "singleUseFloatingTags";
export const TAG_ID = "litmQolId";
const PATCHED = Symbol.for(`${MODULE_ID}.singleUseRolls`);
let socket;
let renderNativeCard;
let spendOptions = [];
let operationQueue = Promise.resolve();
const executions = new Map();
const busyMessages = new Set();
const clone = value => foundry.utils.deepClone(value);
const allRecords = actor => clone(actor.getFlag(MODULE_ID, RECORDS) ?? actor.getFlag(MODULE_ID, LEGACY_RECORDS) ?? []);
const recordUpdates = records => ({ [`flags.${MODULE_ID}.${RECORDS}`]: records,
  [`flags.${MODULE_ID}.${LEGACY_RECORDS}`]: records.filter(record => !record.state || record.state === "available") });
export const getSingleUseRecords = actor => allRecords(actor).filter(record => !record.state || record.state === "available");
const owner = (actor, user) => Boolean(user?.isGM || actor?.testUserPermission(user, "OWNER"));
const spent = state => (state.entries ?? []).reduce((total, entry) => total + entry.cost, 0);
export const remainingPower = state => Math.max(0, state.total - spent(state));
const authorId = message => message.author?.id ?? message.user?.id;
const wasInvoked = (actorUuid, id) => [...game.messages].some(message =>
  !message.getFlag(MODULE_ID, "foreseen") && message.getFlag(MODULE_ID, "rollContext")?.singleUse?.some(use => use.actorUuid === actorUuid && use.id === id));

// Token actors include synthetic actors used by unlinked NPC/Challenge tokens.
export function sceneTagRecipients(scene, user = game.user) {
  return sceneTagRecipientsShared(scene, user);
}

export function rollScene(message) {
  const id = message.getFlag(MODULE_ID, "rollContext")?.sceneId ?? message.speaker.scene
    ?? globalThis.canvas?.scene?.id ?? game.scenes?.active?.id;
  return game.scenes?.get(id);
}

export function extendSingleUseSchema() {
  if (game.system.id !== SYSTEM_ID) return;
  for (const Model of new Set([...Object.values(CONFIG.Actor.dataModels), CONFIG.Item?.dataModels?.["scene-data"]].filter(Boolean))) {
    const entry = Model.schema.fields.floatingTagsAndStatuses?.element;
    if (entry && !entry.fields[TAG_ID]) {
      entry.extendFields({ [TAG_ID]: new foundry.data.fields.StringField({ required: false, blank: true, initial: "" }) });
    }
  }
}
Hooks.once("init", extendSingleUseSchema);
Hooks.once("setup", extendSingleUseSchema);

export async function migrateLegacyTags(actor, { resolve = false } = {}) {
  const records = allRecords(actor);
  const tags = clone(actor.system.floatingTagsAndStatuses ?? []);
  const before = JSON.stringify(tags);
  let changed = false;
  for (const record of records.filter(record => !record.schemaVersion)) {
    const matches = tags.map((tag, index) => ({ tag, index }))
      .filter(({ tag }) => !tag.isStatus && !tag[TAG_ID] && tag.name === record.name);
    if (!matches.length) {
      Object.assign(record, { schemaVersion: 2, state: "missing" });
      changed = true;
      continue;
    }
    let index = matches.length === 1 ? matches[0].index : null;
    if (index === null && matches.length && resolve) {
      const result = await foundry.applications.api.DialogV2.prompt({
        window: { title: `Identify single-use tag — ${actor.name}` },
        content: `<p>Which existing entry is the single-use tag <strong>${foundry.utils.escapeHTML(record.name)}</strong>?</p>
          <select name="index">${matches.map(({ tag, index }) => `<option value="${index}">Entry ${index + 1}${tag.selected ? " (selected)" : ""}</option>`).join("")}</select>`,
        ok: { label: "Identify Tag", callback: (_event, button) => button.form.elements.index.value }, rejectClose: false
      });
      if (result !== null && result !== undefined) index = Number(result);
    }
    if (index === null) continue; // Never guess which duplicate is disposable.
    tags[index][TAG_ID] = record.id;
    tags[index].toBurn = false;
    Object.assign(record, { schemaVersion: 2, state: "available" });
    changed = true;
  }
  if (changed) {
    if (JSON.stringify(actor.system.floatingTagsAndStatuses ?? []) !== before) throw new Error("The tag list changed. Identify the legacy tag again.");
    await actor.update({ "system.floatingTagsAndStatuses": tags, ...recordUpdates(records) });
  }
  return records;
}

export function recordForTag(actor, index) {
  const tag = actor.system.floatingTagsAndStatuses?.[index];
  return tag?.[TAG_ID] ? getSingleUseRecords(actor).find(record => record.id === tag[TAG_ID]) ?? null : null;
}

export function decorateSingleUseTags(actor, root) {
  if (!actor || !root) return;
  for (const entry of root.querySelectorAll(".floating-tag-and-status-entry[data-index]")) {
    if (actor.documentName === "Item" && entry.dataset.actorId) continue;
    const record = recordForTag(actor, Number(entry.dataset.index));
    if (!record) continue;
    entry.classList.add("litm-qol-single-use-floating-tag");
    const selectable = entry.querySelector(".fts-selectable");
    if (selectable) selectable.dataset.tooltip = "Single-use: removed after a completed roll invokes it. Cannot be burned.";
  }
  const unresolved = getSingleUseRecords(actor).some(record => !record.schemaVersion);
  const container = root.querySelector(".floating-tags-and-status-entries");
  if (unresolved && container && owner(actor, game.user) && !root.querySelector(".litm-qol-resolve-single-use")) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "litm-qol-resolve-single-use";
    button.textContent = "Identify legacy single-use tags";
    button.addEventListener("click", () => migrateLegacyTags(actor, { resolve: true }).catch(reportError));
    container.before(button);
  }
}

async function updateActorRecord(actor, id, state, { messageUuid } = {}) {
  const records = allRecords(actor);
  const record = records.find(record => record.id === id);
  if (!record) throw new Error("The single-use tag record could not be found.");
  if (record.state === "consumed") return false;
  record.state = state;
  if (messageUuid) record.consumedBy = messageUuid;
  const tags = clone(actor.system.floatingTagsAndStatuses ?? []).filter(tag => tag[TAG_ID] !== id);
  await actor.update({ "system.floatingTagsAndStatuses": tags, ...recordUpdates(records) });
  return true;
}

async function applySpend(payload, user) {
  const message = await fromUuid(payload.messageUuid);
  if (!message || !(user?.isGM || authorId(message) === user?.id)) throw new Error("You cannot change this roll's spending.");
  const state = clone(rollSpendingState(message));
  if (!state) throw new Error("This roll has no Power tracker.");
  const save = async next => {
    const content = await renderSpendingCard(message, next, renderNativeCard, spendOptions);
    await message.update({ content, [spendingFlag(next)]: next });
  };
  const selectedEntry = state.entries?.find(entry => entry.id === payload.entryId);
  if (payload.action === "retryEffect" || (payload.action === "undo" && selectedEntry?.qolEffect)
      || (payload.action === "spend" && ["tag", "status"].includes(payload.optionId))) {
    return applyRollEffect(payload, user, message, state, save);
  }
  if (payload.action === "spend" && !canSpendRollPower(state)) throw new Error("This roll has no Power to spend.");
  state.entries ??= [];
  let actor = ChatMessage.getSpeakerActor(message.speaker);
  // The author can direct their effect to another visible character through
  // the GM. Ownership is still required when no GM is available to write it.
  const canAllocateTag = target => target && (owner(target, user) || (game.user.isGM
    && authorId(message) === user?.id && (target.type === "scene-data"
      || target.testUserPermission(user, "LIMITED")
      || sceneTagRecipients(rollScene(message), user).some(actor => actor.uuid === target.uuid))));
  let createdId;
  let createdOnChallenge;
  let removed;
  if (payload.action === "pushLuck") {
    if (state.reaction || state.consequenceResult !== 1) throw new Error("Push Your Luck requires a 10+ Detailed result.");
    if (state.pushYourLuck) return false;
    state.total += 1;
    state.numPowerTags = state.total;
    state.pushYourLuck = { id: foundry.utils.randomID(), userId: user.id, at: Date.now() };
  } else if (payload.action === "undoPushLuck") {
    if (!state.pushYourLuck) return false;
    if (payload.grantId && payload.grantId !== String(state.pushYourLuck.id ?? state.pushYourLuck.at)) return false;
    if (remainingPower(state) < 1) throw new Error("Undo at least 1 Power of spending before removing Push Your Luck.");
    state.total -= 1;
    state.numPowerTags = state.total;
    state.pushYourLuck = null;
  } else if (payload.action === "undo") {
    const index = state.entries.findIndex((entry, index) => entry.id ? entry.id === payload.entryId : index === payload.index && JSON.stringify(entry) === payload.fingerprint);
    const entry = state.entries[index];
    if (!entry) throw new Error("This spending entry changed. Refresh the card and try again.");
    if (entry.qolSingleUseId) {
      actor = entry.actorUuid ? await fromUuid(entry.actorUuid) : actor;
      if (!canAllocateTag(actor) && !(actor && game.user.isGM && authorId(message) === user?.id)) throw new Error("You cannot remove this destination’s tag.");
      const record = allRecords(actor).find(record => record.id === entry.qolSingleUseId);
      if (record?.state === "consumed" || wasInvoked(actor.uuid, entry.qolSingleUseId)) throw new Error("This tag has already been used; its Power cannot be refunded.");
      removed = { tag: clone(actor.system.floatingTagsAndStatuses.find(tag => tag[TAG_ID] === entry.qolSingleUseId)), record: clone(record) };
      await updateActorRecord(actor, entry.qolSingleUseId, "undone");
    }
    if (entry.type === "status" && entry.tier > 1) {
      entry.tier -= 1; entry.cost -= 1;
      entry.label = game.i18n.format("MIST_ENGINE.DETAILED_SPEND.StatusEntry", { tier: entry.tier });
    } else state.entries.splice(index, 1);
  } else {
    const option = allowedSpendingOptions(state, spendOptions).find(option => option.id === payload.optionId);
    if (!option || option.cost > remainingPower(state)) throw new Error("There is not enough Power remaining.");
    if (REACTION_OPTIONS.some(entry => entry.id === option.id)) {
      const tiers = option.tiered ? Number(payload.tiers) : 1;
      if (!Number.isInteger(tiers) || tiers < 1 || tiers > 6) throw new Error("Choose between 1 and 6 tiers.");
      const cost = option.cost * tiers;
      if (cost > remainingPower(state)) throw new Error("There is not enough Power remaining.");
      state.entries.push({ id: foundry.utils.randomID(), type: option.id, cost,
        label: `${option.label}${option.tiered ? ` (${tiers} tier${tiers === 1 ? '' : 's'})` : ''}` });
    } else if (option.id === "singleUse") {
      if (remainingPower(state) !== 1 && !followMeEnabled(message)) throw new Error("Create a single-use tag only when exactly 1 Power remains, or use Follow Me!.");
      const name = String(payload.name ?? "").trim();
      if (!name || name.length > 200) throw new Error("Enter a tag name of 1–200 characters.");
      const scene = rollScene(message);
      if (!scene) throw new Error("The roll’s scene is no longer available.");
      if (payload.sceneId) {
        if (payload.sceneId !== scene.id) throw new Error("Choose the roll’s scene as the destination.");
        actor = game.items.find(item => item.type === "scene-data" && item.system.sceneKey === scene.id);
        if (!actor) {
          if (!game.user.isGM) throw new Error("An active Narrator is required to add a scene tag.");
          actor = await Item.create({ name: `Scene Data: ${scene.name}`, type: "scene-data",
            system: { sceneKey: scene.id }, flags: { mistmod: { hidden: true } } });
        }
      } else {
        const recipients = sceneTagRecipients(scene, user);
        const matches = recipients.filter(candidate => payload.recipientActorUuid
          ? candidate.uuid === payload.recipientActorUuid : candidate.id === (payload.recipientActorId ?? actor?.id));
        if (matches.length !== 1) throw new Error("Choose a Hero, NPC, or Challenge in this scene.");
        actor = matches[0];
      }
      if (!actor || !Array.isArray(actor.system.floatingTagsAndStatuses)
          || (actor.type !== "scene-data" && !["character", "litm-character", "litm-npc"].includes(actor.type))) {
        throw new Error("Choose a character or the scene to receive the tag.");
      }
      if (!canAllocateTag(actor)) throw new Error("An active Narrator or ownership of the destination is required to add this tag.");
      createdId = foundry.utils.randomID();
      const records = allRecords(actor);
      records.push({ id: createdId, name, schemaVersion: 2, state: "available", sourceMessage: message.uuid });
      const tags = clone(actor.system.floatingTagsAndStatuses ?? []);
      tags.push({ [TAG_ID]: createdId, ...(actor.type === "litm-npc" ? { litmQolChallengeOverlayId: createdId } : {}), name, value: 0, isStatus: false, burned: false, toBurn: false,
        selected: false, positive: true, markings: Array(6).fill(false), might: 0, mightIcon: "adventure" });
      await actor.update({ "system.floatingTagsAndStatuses": tags, ...recordUpdates(records) });
      if (actor.type === "litm-npc") createdOnChallenge = actor;
      state.entries.push({ id: foundry.utils.randomID(), type: "singleUse", cost: 1,
        label: `Single-use tag: ${name} (${actor.type === "scene-data" ? game.scenes.get(actor.system.sceneKey)?.name ?? "Scene" : actor.name})`, qolSingleUseId: createdId, actorUuid: actor.uuid });
    } else if (option.kind === "status") {
      const last = state.entries.at(-1);
      if (last?.type === "status") { last.tier += 1; last.cost += 1; last.label = game.i18n.format("MIST_ENGINE.DETAILED_SPEND.StatusEntry", { tier: last.tier }); }
      else state.entries.push({ id: foundry.utils.randomID(), type: "status", tier: 1, cost: 1, label: game.i18n.format("MIST_ENGINE.DETAILED_SPEND.StatusEntry", { tier: 1 }) });
    } else state.entries.push({ id: foundry.utils.randomID(), type: option.id, cost: option.cost, label: game.i18n.localize(option.labelKey) });
  }
  try {
    if (createdOnChallenge) await revealChallengeEntry(rollScene(message), createdOnChallenge, createdId);
    await save(state);
  } catch (error) {
    // Actor + chat message cannot be one database transaction. Compensate only
    // this operation's tag if the message write fails, preserving other tags.
    if (createdId) await updateActorRecord(actor, createdId, "aborted");
    if (removed?.record) {
      const records = allRecords(actor).map(record => record.id === removed.record.id ? removed.record : record);
      const tags = clone(actor.system.floatingTagsAndStatuses ?? []);
      if (removed.tag && !tags.some(tag => tag[TAG_ID] === removed.record.id)) tags.push(removed.tag);
      await actor.update({ "system.floatingTagsAndStatuses": tags, ...recordUpdates(records) });
    }
    throw error;
  }
  return payload.action === "spend" && payload.optionId === "discover" ? { discoveredEntryId: state.entries.at(-1)?.id } : true;
}

async function applyConsumption(payload, user) {
  const message = await fromUuid(payload.messageUuid);
  if (!message || !(user?.isGM || authorId(message) === user?.id)) throw new Error("You cannot consume tags for this roll.");
  const context = message.getFlag(MODULE_ID, "rollContext");
  if (!context) throw new Error("No completed roll context was found.");
  for (const use of context.singleUse ?? []) {
    const actor = await fromUuid(use.actorUuid);
    if (!actor || !(game.user.isGM || owner(actor, game.user))) throw new Error("A tag owner's client or Narrator is required to finish cleanup.");
    const record = allRecords(actor).find(record => record.id === use.id);
    if (!record) throw new Error("A single-use tag record is missing. Ask the Narrator to check it.");
    if (record.state !== "consumed") await updateActorRecord(actor, use.id, "consumed", { messageUuid: message.uuid });
  }
  await applyHelpBookkeeping(message, context);
  await applySurgeConsequences(message, context);
  await applySkillBookkeeping(message, context);
  await reconcileDutyReroll(message);
  await completeForetold(message, user);
  await finalizeForeseeJournal(message);
  await message.update({ [`flags.${MODULE_ID}.singleUseCleanupError`]: false, [`flags.${MODULE_ID}.singleUseCleanupComplete`]: true });
  return true;
}

async function executeSingleUseOperation(payload, user) {
    if (payload.action === "masteryForesee") {
      const message = await fromUuid(payload.messageUuid);
      await executions.get(message?.getFlag(MODULE_ID, "rollContext")?.id)?.done;
      if (!message?.getFlag(MODULE_ID, "singleUseCleanupComplete")) await applyConsumption(payload, user);
      return applyForeseeOutcome(payload, user);
    }
    if (payload.action === "monstrosity" && payload.kind === "trace") return applyMonstrosityOperation(payload, user);
    if (payload.action === "secondWind") return applySecondWind(payload, user);
    if (payload.action === "dominionManual") return applyDominionManual(payload, user);
    if (payload.action === "destiny") return applyDestinyOperation(payload, user);
    if (payload.action === "uncannyManual") return applyUncannyManual(payload, user);
    if (["monstrosity", "dutyImprovement", "influenceImprovement", "appliedExpertise", "prodigiousImprovement", "signatureMove", "repelWitchery"].includes(payload.action)) {
      const message = await fromUuid(payload.messageUuid);
      await executions.get(message?.getFlag(MODULE_ID, "rollContext")?.id)?.done;
      if (payload.action === "monstrosity") return applyMonstrosityOperation(payload, user);
      if (payload.action === "repelWitchery") return applyRepelWitchery(payload, user);
      if (payload.action === "signatureMove") return applySignatureMove(payload, user);
      if (payload.action === "prodigiousImprovement") return applyProdigiousAction(payload, user, renderNativeCard);
      if (payload.action === "appliedExpertise") return applyAppliedExpertise(payload, user);
      return payload.action === "dutyImprovement" ? applyDutyAction(payload, user, renderNativeCard) : applyInfluenceAction(payload, user, renderNativeCard);
    }
    if (payload.action === "refreshUsage") return applyUsageRefresh(payload, user);
    if (payload.action === "deftRemedy") return applyLessonsLearned({ ...payload, feature: "deftRemedy" }, user, renderNativeCard);
    if (payload.action === "lessonsLearned") return applyLessonsLearned(payload, user, renderNativeCard);
    if (payload.action === "vividMemory") return applyVividMemory(payload, user);
    if (["adaptablePersona", "unshakeable"].includes(payload.action)) return applyPersonalityAction(payload, user, renderNativeCard);
    if (payload.action === "trustInLegacy") return applyTrustInLegacy(payload, user, renderNativeCard);
    if (payload.action === "catchMeWhenIFall") return applyCatchMeWhenIFall(payload, user, renderNativeCard);
    if (payload.action === "luckyBastard") return applyLuckyBastard(payload, user, renderNativeCard);
    if (payload.action === "virtuoso") return applyVirtuoso(payload, user, renderNativeCard);
    return payload.action === "consume" ? applyConsumption(payload, user) : applySpend(payload, user);
}
export function runSingleUseOperation(payload, senderId = game.user.id) {
  const operation = operationQueue.then(async () => {
    const user = game.users.get(senderId), message = payload.messageUuid ? await fromUuid(payload.messageUuid) : null;
    if (message?.getFlag(MODULE_ID, "foreseen") && payload.action !== "masteryForesee") {
      if (payload.action === "consume") return true;
      throw new Error("This action was only a prediction and can no longer be changed.");
    }
    const callback = () => executeSingleUseOperation(payload, user);
    return message && payload.action !== "masteryForesee" ? recordForeseeOperation(message, payload, callback) : callback();
  });
  operationQueue = operation.catch(() => {});
  return operation;
}

async function dispatch(payload) {
  const gm = game.users.activeGM;
  let result;
  if (gm && gm.id !== game.user.id) {
    if (!socket) throw new Error("Socketlib is not ready. Reload the client and try again.");
    result = await socket.executeAsUser("singleUseOperation", gm.id, payload);
  } else result = await runSingleUseOperation(payload);
  // Prompt on the spending client's UI, after releasing the serialized write
  // queue; creating the free tag can then safely use that same queue.
  if (payload.action === "spend" && payload.optionId === "discover" && result?.discoveredEntryId) {
    await promptAppliedExpertise(await fromUuid(payload.messageUuid), useAppliedExpertise, { discoveryId: result.discoveredEntryId });
  }
  return result;
}

configureMonstrosityOperations(payload => dispatch({ ...payload, action: "monstrosity" }));
export const useMonstrosityAction = payload => dispatch({ ...payload, action: "monstrosity" });
configureForeseeOperation(payload => dispatch({ ...payload, action: "masteryForesee" }));
export const useForeseeOutcome = payload => dispatch({ ...payload, action: "masteryForesee" });
configureSecondWind(payload => dispatch({ ...payload, action: "secondWind" }));
configureDominionUsage(payload => dispatch({ ...payload, action: "dominionManual" }));
configureDestinyOperations(payload => dispatch({ ...payload, action: "destiny" }));
export const useNotHowItEnds = payload => dispatch({ ...payload, action: "destiny", kind: "avoid" });
configureUncannyUsage(payload => dispatch({ ...payload, action: "uncannyManual" }));
export const useRepelWitchery = payload => dispatch({ ...payload, action: "repelWitchery" });
export const useSignatureMove = payload => dispatch({ ...payload, action: "signatureMove" });
export const useProdigiousAction = payload => dispatch({ ...payload, action: "prodigiousImprovement" });
export const useAppliedExpertise = payload => dispatch({ ...payload, action: "appliedExpertise" });

export const useInfluenceAction = payload => dispatch({ ...payload, action: "influenceImprovement" });
export const useDutyAction = payload => dispatch({ ...payload, action: "dutyImprovement" });
export const useLuckyBastard = payload => dispatch({ action: "luckyBastard", messageUuid: payload.messageUuid });
configureUsageRefresh(period => dispatch({ action: "refreshUsage", period }));

export const useLessonsLearned = payload => dispatch({ ...payload, action: payload.feature === "deftRemedy" ? "deftRemedy" : "lessonsLearned" });
export const useVividMemory = payload => dispatch({ ...payload, action: "vividMemory" });
export const usePersonalityAction = payload => dispatch({ ...payload, action: payload.feature === "unshakeable" ? "unshakeable" : "adaptablePersona" });
export const useTrustInLegacy = payload => dispatch({ ...payload, action: "trustInLegacy" });
export const useCatchMeWhenIFall = payload => dispatch({ action: "catchMeWhenIFall", messageUuid: payload.messageUuid, themeUuid: payload.themeUuid });
export const useVirtuoso = payload => dispatch({ action: "virtuoso", messageUuid: payload.messageUuid });

function reportError(error) {
  console.error(`${MODULE_ID} | Roll tag operation failed.`, error);
  ui.notifications.error(error.message || "The roll tag operation failed. See the console for details.");
}

export function bindSpending(message, root) {
  const state = rollSpendingState(message);
  if (!state) return;
  renderReactionSpending(message, root, state, spendOptions);
  decoratePendingEffects(state, root);
  const editable = message.isAuthor || game.user.isGM;
  const pushLuck = root.querySelector("[data-push-your-luck]");
  if (pushLuck) pushLuck.disabled = !editable;
  const singleUse = root.querySelector('[data-spend-option="singleUse"]');
  if (singleUse) {
    const follow = followMeEnabled(message);
    singleUse.disabled = !editable || !canSpendRollPower(state) || (follow ? remainingPower(state) < 1 : remainingPower(state) !== 1);
    singleUse.dataset.tooltip = follow ? "Follow Me!: create a single-use story tag for 1 Power. You can repeat this while Power remains."
      : "Create a single-use story tag with your final 1 Power. Removed when invoked; cannot be burned.";
  }
  for (const undo of root.querySelectorAll("[data-spend-undo]")) {
    const entry = state.entries?.[Number(undo.dataset.spendUndo)];
    const actor = entry?.qolSingleUseId ? [...game.actors.values(), ...(game.items?.values() ?? [])].find(actor => actor.uuid === entry.actorUuid) ?? ChatMessage.getSpeakerActor(message.speaker) : null;
    if (actor && allRecords(actor).find(record => record.id === entry.qolSingleUseId)?.state === "consumed") {
      undo.classList.add("litm-qol-undo-unavailable");
      undo.setAttribute("aria-disabled", "true");
      undo.dataset.tooltip = "Already used: this tag's Power cannot be refunded.";
    }
  }
  if (root.dataset.litmQolSpendingBound) return;
  root.dataset.litmQolSpendingBound = "true";
  // Capture before the native individual listeners. All ledger changes take
  // the same serialized route, so simultaneous GM/player clicks cannot lose
  // a single-use allocation or spend its last Power twice.
  root.addEventListener("click", async event => {
    const button = event.target.closest("[data-spend-option], [data-spend-undo], [data-push-your-luck], [data-effect-retry]");
    if (!button || !root.contains(button)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (!editable || button.disabled || button.getAttribute("aria-disabled") === "true" || busyMessages.has(message.uuid)) return;
    busyMessages.add(message.uuid);
    root.classList.add("litm-qol-spending-busy");
    try {
      let payload = { messageUuid: message.uuid };
      if (button.dataset.effectRetry) {
        payload = { ...payload, action: "retryEffect", entryId: button.dataset.effectRetry };
      } else if (button.hasAttribute("data-push-your-luck")) {
        payload.action = button.dataset.pushYourLuck === "undo" ? "undoPushLuck" : "pushLuck";
        if (button.dataset.pushLuckGrant) payload.grantId = button.dataset.pushLuckGrant;
      } else if (button.dataset.spendOption) {
        payload = { ...payload, action: "spend", optionId: button.dataset.spendOption };
        if (["tag", "status"].includes(payload.optionId)) {
          const result = await promptRollEffect(message, payload.optionId);
          if (!result) return;
          Object.assign(payload, result);
        } else if (REACTION_OPTIONS.some(option => option.id === payload.optionId)) {
          const result = await promptReactionPrevention(REACTION_OPTIONS.find(option => option.id === payload.optionId), remainingPower(rollSpendingState(message)));
          if (!result) return;
          Object.assign(payload, result);
        } else if (payload.optionId === "singleUse") {
          let result;
          const scene = rollScene(message);
          const recipients = sceneTagRecipients(scene).filter(actor => owner(actor, game.user) || game.users.activeGM);
          const recipientField = `<label>Add tag to<select name="destination">${scene ? `<option value="scene:${scene.id}" selected>Scene: ${foundry.utils.escapeHTML(scene.name)}</option>` : ""}${recipients.map(actor => `<option value="actor:${actor.uuid}">${foundry.utils.escapeHTML(actor.name)}${actor.isToken ? ` (${foundry.utils.escapeHTML(actor.token?.name ?? "token")})` : ""}</option>`).join("")}</select></label>`;
          if (!recipients.length && !scene) throw new Error("No character or scene is available to receive the tag.");
          try { result = await foundry.applications.api.DialogV2.prompt({
            window: { title: "Create Single-Use Story Tag" }, classes: ["litm-qol-system-dialog"],
            content: `<p>${followMeEnabled(message) ? "Spend 1 Power" : "Spend your final 1 Power"} to create a story tag on this scene or a Hero or Challenge in it. It is removed after its first use and cannot be burned.</p><label>Tag name<input type="text" name="tagName" maxlength="200" autofocus></label>${recipientField}`,
            ok: { label: "Create and Spend 1 Power", callback: (_event, button) => ({ name: button.form.elements.tagName.value, destination: button.form.elements.destination.value }) }, rejectClose: false
          }); } catch { return; }
          if (!String(result?.name ?? "").trim() || !result.destination) return;
          payload.name = result.name;
          const [kind, id] = result.destination.split(":");
          if (kind === "scene") payload.sceneId = id;
          else if (kind === "actor") payload.recipientActorUuid = id;
          else return;
        }
      } else {
        const index = Number(button.dataset.spendUndo);
        const entry = rollSpendingState(message).entries[index];
        if (!entry) return;
        payload = { ...payload, action: "undo", index, entryId: entry.id, fingerprint: JSON.stringify(entry) };
      }
      await dispatch(payload);
    } catch (error) { reportError(error); }
    finally { busyMessages.delete(message.uuid); root.classList.remove("litm-qol-spending-busy"); }
  }, { capture: true });
}

export function installSingleUseRolls(DiceRollApp, options, renderer) {
  spendOptions = options; renderNativeCard = state => renderInfluencePowerCard(state, renderer, options);
  const proto = DiceRollApp.prototype;
  if (proto[PATCHED]) return;
  installHelpRollState(DiceRollApp);
  const originalPrepare = DiceRollApp.getPreparedTagsAndStatusesForRoll;
  DiceRollApp.getPreparedTagsAndStatusesForRoll = function(actor) {
    const result = originalPrepare.call(this, actor);
    for (const tag of result) {
      if (tag.source !== "floating-tag") continue;
      const id = actor.system.floatingTagsAndStatuses[tag.index - 1]?.[TAG_ID];
      if (id && getSingleUseRecords(actor).some(record => record.id === id)) {
        tag.singleUseId = id; tag.toBurn = false;
      }
    }
    return result.filter(tag => {
      if (tag.source !== "floating-tag") return true;
      const id = actor.system.floatingTagsAndStatuses[tag.index - 1]?.[TAG_ID];
      return !id || Boolean(tag.singleUseId);
    });
  };
  for (const [method, field] of [["prepareSceneAndStoryTags", "selectedStoryTags"], ["prepareChallengeTags", "challengeTags"]]) {
    const original = proto[method];
    if (!original) continue;
    proto[method] = function(...args) {
      const result = original.apply(this, args);
      const matched = new Set();
      this[field] = (this[field] ?? []).filter(tag => {
        const candidates = tag.source === "npc" ? sceneTagRecipients(game.scenes?.get(globalThis.canvas?.scene?.id ?? game.scenes?.active?.id))
          .filter(actor => actor.id === tag.actorId && actor.system.floatingTagsAndStatuses?.[tag.index]?.selected
            && actor.system.floatingTagsAndStatuses[tag.index].name === tag.name) : [];
        const npc = candidates.find(actor => !matched.has(`${actor.uuid}:${tag.index}`));
        if (npc) { matched.add(`${npc.uuid}:${tag.index}`); tag.singleUseSourceUuid = npc.uuid; }
        const doc = tag.source === "scene-and-story" ? game.items.get(tag.sceneDataItemId)
          : tag.source === "npc" ? npc ?? game.actors.get(tag.actorId) : null;
        const id = doc?.system.floatingTagsAndStatuses?.[tag.index]?.[TAG_ID];
        if (!id) return true;
        if (!getSingleUseRecords(doc).some(record => record.id === id)) return false;
        tag.singleUseId = id; tag.singleUseSourceUuid = doc.uuid; tag.toBurn = false;
        return true;
      });
      return result;
    };
  }
  const originalReset = proto.resetTags;
  proto.resetTags = function(...args) {
    const promise = this._litmQolGroupRoll ? Promise.resolve() : Promise.resolve(originalReset.apply(this, args));
    if (this._litmQolRollContext) this._litmQolRollContext.resetPromise = promise;
    return promise;
  };
  const originalShow = proto.addShowDicePromise;
  proto.addShowDicePromise = function(promises, roll) {
    const context = this._litmQolRollContext;
    if (context) {
      context.data.roll = { total: roll.total, dice: (roll.terms?.[0]?.results ?? []).map(result => result.result) };
      const render = roll.render;
      roll.render = async function(...args) {
        const html = await render.apply(this, args);
        return `${html}<span hidden class="litm-qol-roll-context" data-context="${foundry.utils.escapeHTML(JSON.stringify(context.data))}"></span>`;
      };
    }
    if (context?.data.rehearsed || context?.data.foretold) return;
    return originalShow.call(this, promises, roll);
  };
  const originalExecute = proto.executeRoll;
  proto.executeRoll = async function(values) {
    if (this._litmQolRollContext) return;
    if (this._litmQolHelpPending) { ui.notifications.warn("Wait for the contribution review or close this roll to cancel it."); return; }
    const applied = DiceRollApp.applyRulesToSelectedTags(this.selectedTags, this.selectedGmTags, this.selectedStoryTags, this.challengeTags);
    const uses = new Map();
    for (const tag of [...applied, ...cooperativeHelpingTags(this)]) {
      const source = tag.singleUseSourceUuid ? await fromUuid(tag.singleUseSourceUuid)
        : tag.source === "scene-and-story" ? game.items.get(tag.sceneDataItemId)
        : tag.source === "npc" ? game.actors.get(tag.actorId) : this.actor;
      const sourceIndex = tag.source === "floating-tag" ? tag.index - 1 : tag.index;
      const id = tag.singleUseId ?? (["floating-tag", "scene-and-story", "npc"].includes(tag.source)
        ? source?.system.floatingTagsAndStatuses?.[sourceIndex]?.[TAG_ID] : null);
      const use = id ? { actorUuid: tag.singleUseSourceUuid ?? source?.uuid, id } : tag.helperTagSingleUse && tag.helperSingleUseRecordId
        ? { actorUuid: game.actors.get(tag.helperActorId)?.uuid, id: tag.helperSingleUseRecordId } : null;
      if (use?.actorUuid) uses.set(`${use.actorUuid}:${use.id}`, use);
      if (use) tag.toBurn = false;
    }
    for (const use of uses.values()) {
      const actor = use.actorUuid === this.actor.uuid ? this.actor : await fromUuid(use.actorUuid);
      const record = actor && getSingleUseRecords(actor).find(record => record.id === use.id);
      if (!record || !actor.system.floatingTagsAndStatuses.some(tag => tag[TAG_ID] === use.id) || wasInvoked(use.actorUuid, use.id)) {
        ui.notifications.warn("A selected single-use tag has already been used. Refresh the selection before rolling again.");
        return;
      }
    }
    let help;
    try { help = captureHelpBookkeeping(this, applied, values); }
    catch (error) { ui.notifications.warn(error.message); return; }
    const foresee = await captureForeseeBefore(this, applied, help, [...uses.values()]);
    let finish;
    const context = { data: { id: foundry.utils.randomID(), rollType: this.rollType, actorId: this.actor.id, actorUuid: this.actor.uuid,
      sceneId: game.items.get(this.selectedStoryTags?.[0]?.sceneDataItemId)?.system.sceneKey ?? globalThis.canvas?.scene?.id ?? game.scenes?.active?.id ?? null, singleUse: [...uses.values()], foresee, foretold: clone(this._litmQolForetoldExecuting ?? null), monstrosityThemes: captureMonstrosityThemes(this, applied), destinyThemes: captureDestinyThemes(this), uncannyThemes: captureUncannyThemes(this, applied), relicSignatures: captureRelicSignatures(this, applied), prodigiousThemes: captureProdigiousThemes(this, applied), knowledgeThemes: captureKnowledgeThemes(this, applied), influenceThemes: captureInfluenceThemes(this, applied), dutyThemes: captureDutyThemes(this, applied), skillMistakes: captureSkillMistakes(this, applied), rehearsed: clone(this._litmQolRehearsedExecuting ?? null), themeSources: invokedThemeSources(this, applied), legacyTags: invokedLegacyTags(this, applied), help, group: clone(this._litmQolGroupRoll ?? null) },
      done: new Promise(resolve => { finish = resolve; }) };
    this._litmQolRollContext = context;
    executions.set(context.data.id, context);
    try { return await originalExecute.call(this, values); }
    finally {
      try { await context.resetPromise; }
      finally { finish(); executions.delete(context.data.id); this._litmQolRollContext = null; }
    }
  };
  Object.defineProperty(proto, PATCHED, { value: true });
}

Hooks.on("preCreateChatMessage", (message, data) => {
  const root = document.createElement("div");
  root.innerHTML = data.content ?? message.content ?? "";
  const marker = root.querySelector(".litm-qol-roll-context[data-context]");
  if (!marker) return;
  const context = JSON.parse(marker.dataset.context);
  marker.remove();
  context.initialOutcome = root.querySelector(".consequence-result-negative") ? -1 : root.querySelector(".consequence-result-neutral") ? 0 : root.querySelector(".consequence-result-positive") ? 1 : null;
  const flags = clone(data.flags ?? message.flags ?? {});
  flags[MODULE_ID] = { ...flags[MODULE_ID], rollContext: context };
  if (flags[SYSTEM_ID]?.detailedSpend?.diceRollHTML) {
    const dice = document.createElement("div");
    dice.innerHTML = flags[SYSTEM_ID].detailedSpend.diceRollHTML;
    dice.querySelectorAll(".litm-qol-roll-context").forEach(marker => marker.remove());
    flags[SYSTEM_ID].detailedSpend.diceRollHTML = dice.innerHTML;
  }
  const update = { flags, content: root.innerHTML };
  if (context.group) update.speaker = { alias: game.i18n.localize("MIST_ENGINE.COLLAB.GroupTitle"), actor: null, token: null, scene: null };
  message.updateSource(update); Object.assign(data, update);
});

async function consumeForMessage(message) {
  const context = message.getFlag(MODULE_ID, "rollContext");
  if (!context || !(context.singleUse?.length || context.help?.burns?.length || context.help?.weaknesses?.length || context.help?.relationships?.length || context.help?.fellowshipTags?.length || context.help?.adversity?.length || context.help?.vividMemory?.length || context.skillMistakes?.length || context.dutyThemes?.length || context.foretold || context.foresee)) return;
  try {
    await executions.get(context.id)?.done;
    await dispatch({ action: "consume", messageUuid: message.uuid });
    await promptVividMemoryForMessage(message, useVividMemory, { automatic: true });
  } catch (error) {
    await message.update({ [`flags.${MODULE_ID}.singleUseCleanupError`]: true }).catch(() => {});
    reportError(error);
  }
}
Hooks.on("createChatMessage", (message, _options, userId) => {
  if (userId === game.user.id) void consumeForMessage(message);
});
Hooks.on("renderChatMessageHTML", (message, root) => {
  if (message.getFlag(MODULE_ID, "singleUseCleanupError") && (message.isAuthor || game.user.isGM)) {
    const button = document.createElement("button"); button.type = "button";
    button.textContent = "Retry roll tag bookkeeping";
    button.addEventListener("click", () => consumeForMessage(message)); root.append(button);
  }
});
function protectSingleUseTags(actor, changes) {
  const tags = changes["system.floatingTagsAndStatuses"] ?? changes.system?.floatingTagsAndStatuses;
  if (Array.isArray(tags)) for (const tag of tags) if (tag[TAG_ID]) tag.toBurn = false;
}
Hooks.on("preUpdateActor", protectSingleUseTags);
Hooks.on("preUpdateItem", protectSingleUseTags);
Hooks.on("renderApplicationV2", (app, html) => {
  if (!app.currentSceneDataItem) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (root) decorateSingleUseTags(app.currentSceneDataItem, root);
});

export function registerSingleUseSocket(api = socketlib) {
  socket = api.registerModule(MODULE_ID);
  registerDevotionSocket(socket);
  registerPastSocket(socket);
  socket.register("singleUseOperation", function(payload) { return runSingleUseOperation(payload, this.socketdata.userId); });
}
Hooks.once("socketlib.ready", () => registerSingleUseSocket());
Hooks.once("ready", async () => {
  for (const actor of game.actors) {
    if (!["character", "litm-character"].includes(actor.type)) continue;
    if ((game.users.activeGM ? game.user.id === game.users.activeGM.id : owner(actor, game.user)) && getSingleUseRecords(actor).some(record => !record.schemaVersion)) {
      try { await migrateLegacyTags(actor); } catch (error) { reportError(error); }
    }
  }
});
