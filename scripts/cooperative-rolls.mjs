import { contributionBurnPower } from "./personality-improvements.mjs";
import { themeTitle } from "./theme-title.mjs";
import { importSystemModule } from "./system-imports.mjs";
import { recordForTag } from "./single-use-tags.mjs";
const MODULE_ID = "litm-smeeth-qol";
let helpSocket = null;
let nativeCollaboration = null;
export const canBurnContribution = tag => Boolean(tag && !tag.singleUse && ["themebook", "backpack"].includes(tag.source));

export function getAvailablePowerTags(actor) {
  if (!actor) return [];
  const native = nativeCollaboration?.contributableTags(actor);
  if (nativeCollaboration?.BURNABLE_SOURCES instanceof Set && native && native.every(entry => entry && typeof entry === "object" && entry.source)) {
    return native.flatMap(entry => {
      const source = ({ powertag: "themebook", "floating-tag": "floating", "fellowship-relationship": "relationship" })[entry.source] ?? entry.source;
      const singleUseRecord = source === "floating" ? recordForTag(actor, entry.index) : null;
      if (source === "floating" && actor.system.floatingTagsAndStatuses[entry.index]?.litmQolId && !singleUseRecord) return [];
      const tag = { id: source === "relationship" ? `relationship:${entry.index}` : source === "floating" ? `floating:${entry.index}` : `${source}:${entry.docId}:${entry.index}`,
        name: entry.name, actorId: actor.id, actorName: actor.name, source, index: entry.index,
        itemId: ["themebook", "backpack", "rote"].includes(source) ? entry.docId : undefined,
        singleUse: Boolean(singleUseRecord), singleUseRecordId: singleUseRecord?.id ?? null,
        ...(source === "relationship" ? { companion: actor.system.fellowships[entry.index]?.companion ?? "" } : {}) };
      tag.canBurn = entry.burnable && canBurnContribution(tag);
      return [tag];
    }).sort((a, b) => a.name.localeCompare(b.name));
  }
  const tags = [];

  for (const item of actor.items ?? []) {
    if (item.type === "themebook") {
      for (const [index, tag] of (item.system.powertags ?? []).entries()) {
        if (!tag?.name?.trim() || tag.burned || tag.planned || tag.expired) continue;
        tags.push({
          id: `themebook:${item.id}:${index}`,
          name: tag.name.trim(),
          actorId: actor.id,
          actorName: actor.name,
          source: "themebook",
          itemId: item.id,
          index
        });
      }
    }

    if (item.type === "backpack") {
      for (const [index, tag] of (item.system.items ?? []).entries()) {
        if (!tag?.name?.trim() || tag.burned || tag.planned || tag.expired) continue;
        tags.push({
          id: `backpack:${item.id}:${index}`,
          name: tag.name.trim(),
          actorId: actor.id,
          actorName: actor.name,
          source: "backpack",
          itemId: item.id,
          index
        });
      }
    }
  }

  for (const [index, tag] of (actor.system.floatingTagsAndStatuses ?? []).entries()) {
    if (!tag?.name?.trim() || tag.isStatus || tag.positive === false || tag.burned) continue;

    const name = tag.name.trim();
    const singleUseRecord = recordForTag(actor, index);
    if (tag.litmQolId && !singleUseRecord) continue;

    tags.push({
      id: `floating:${index}`,
      name,
      actorId: actor.id,
      actorName: actor.name,
      source: "floating",
      index,
      singleUse: Boolean(singleUseRecord),
      singleUseRecordId: singleUseRecord?.id ?? null
    });
  }

  for (const [index, entry] of (actor.system.fellowships ?? []).entries()) {
    if (!entry.relationshipTag?.trim() || entry.scratched) continue;
    tags.push({ id: `relationship:${index}`, name: entry.relationshipTag.trim(), actorId: actor.id,
      actorName: actor.name, source: "relationship", index, companion: entry.companion ?? "", canBurn: false });
  }
  for (const item of actor.items ?? []) {
    if (item.type === "rote" && item.name?.trim()) tags.push({ id: `rote:${item.id}:0`, name: item.name.trim(), actorId: actor.id, actorName: actor.name, source: "rote", itemId: item.id, index: 0, canBurn: false });
  }
  return tags.map(tag => ({ ...tag, canBurn: canBurnContribution(tag) })).sort((a, b) => a.name.localeCompare(b.name));
}

function getAvailableWeaknesses(actor) {
  if (!actor) return [];
  const tags = [];
  for (const item of actor.items ?? []) {
    if (item.type !== "themebook") continue;
    for (const [index, tag] of (item.system.weaknesstags ?? []).entries()) {
      if (!tag?.name?.trim() || tag.planned) continue;
      tags.push({
        id: `${actor.id}:${item.id}:${index}`,
        name: tag.name.trim(),
        actorId: actor.id,
        actorName: actor.name,
        itemId: item.id,
        index
      });
    }
  }
  return tags.sort((a, b) => a.actorName.localeCompare(b.actorName) || a.name.localeCompare(b.name));
}

const clone = value => foundry.utils.deepClone(value);
const esc = value => foundry.utils.escapeHTML(String(value ?? ""));

export function contributionTag(tag, { burn = false, userId = null } = {}) {
  return {
    name: `${tag.name} (from ${tag.actorName})`, originalName: tag.name,
    positive: true, source: "litm-qol-help", isClickable: false,
    helperUserId: userId, helperActorId: tag.actorId, helperTagSource: tag.source,
    helperTagItemId: tag.itemId ?? null, helperTagIndex: tag.index,
    helperCompanion: tag.companion ?? "", helperTagSingleUse: Boolean(tag.singleUse),
    helperSingleUseRecordId: tag.singleUseRecordId ?? null,
    helperContributionBurn: Boolean(burn && canBurnContribution(tag)),
    toBurn: Boolean(burn && canBurnContribution(tag))
  };
}

export function weaknessTag(weakness) {
  return {
    name: `${weakness.name} (from ${weakness.actorName})`, originalName: weakness.name,
    positive: false, weakness: true, source: "litm-qol-help", isClickable: false,
    helperActorId: weakness.actorId, helperThemebookId: weakness.itemId,
    helperWeaknessIndex: weakness.index
  };
}

function weaknessKey(tag) {
  return `${tag.helperActorId}:${tag.helperThemebookId}:${tag.helperWeaknessIndex}`;
}

function nativeContribution(entry) {
  const actor = game.actors.get(entry.helperActorId ?? entry.actorId);
  const source = ({ powertag: "themebook", "floating-tag": "floating", "fellowship-relationship": "relationship" })[entry.source] ?? entry.source;
  return getAvailablePowerTags(actor).find(tag => tag.source === source
    && tag.index === entry.index && tag.name === (entry.tagName ?? entry.name)
    && (!["themebook", "backpack", "rote"].includes(source) || tag.itemId === entry.docId));
}

function weaknessChoices(actorIds, selected = new Set()) {
  return [...new Set(actorIds)].flatMap(id => getAvailableWeaknesses(game.actors.get(id)))
    .map(weakness => `<label class="litm-qol-help-weakness-choice"><input type="checkbox" name="qolWeakness" value="${esc(weakness.id)}" ${selected.has(weakness.id) ? "checked" : ""}><span class="tag negative">${esc(weakness.name)} (${esc(weakness.actorName)})</span></label>`).join("");
}

async function approveNativeHelp(request) {
  if (!game.user.isGM) throw new Error("Only the Narrator can approve Help.");
  const requester = game.users.get(request.requesterUserId);
  const helper = game.users.get(request.offer.byUserId);
  const actor = game.actors.get(request.actorId);
  const tag = nativeContribution(request.offer);
  if (!requester?.active || !helper?.active || helper.isGM || !actor || !tag
      || tag.actorId === actor.id || !actor.testUserPermission(requester, "OWNER")
      || !game.actors.get(tag.actorId)?.testUserPermission(helper, "OWNER")) return null;
  const weaknesses = getAvailableWeaknesses(game.actors.get(tag.actorId));
  const selected = await foundry.applications.api.DialogV2.wait({
    window: { title: `Approve Help for ${actor.name}` },
    classes: ["mist-engine", "litm-qol-system-dialog"],
    content: `<p><span class="tag positive">${esc(tag.name)}</span> from ${esc(tag.actorName)} — +1 Power.</p><fieldset class="litm-qol-help-weaknesses"><legend>Weaknesses</legend>${weaknessChoices([tag.actorId]) || "<p>No available weaknesses.</p>"}</fieldset>`,
    buttons: [
      { action: "approve", label: "Approve", default: true, callback: (_event, button) => [...button.form.querySelectorAll('[name="qolWeakness"]:checked')].map(input => input.value) },
      { action: "decline", label: "Decline", callback: () => null }
    ],
    close: () => null
  });
  if (!Array.isArray(selected)) return null;
  // Sources may change while the Narrator reads the review.
  const fresh = nativeContribution(request.offer);
  if (!fresh) return null;
  return { tag: fresh, weaknesses: weaknesses.filter(weakness => selected.includes(weakness.id)) };
}

export function registerCooperativeSocket(api = socketlib) {
  helpSocket = api.registerModule(MODULE_ID);
  helpSocket.register("approveNativeHelp", function(request) {
    if (request.requesterUserId !== this.socketdata.userId) throw new Error("The Help requester does not match its sender.");
    return approveNativeHelp(request);
  });
}

Hooks.once("socketlib.ready", () => {
  try {
    registerCooperativeSocket();
    game.modules.get(MODULE_ID).socket = helpSocket;
  } catch (error) {
    console.error(`${MODULE_ID} | Help approval could not be registered.`, error);
  }
});

export function clearCooperativeRoll(app) {
  app.selectedTags = (app.selectedTags ?? []).filter(tag => !["litm-qol-help", "litm-qol-fellowship"].includes(tag.source));
  app._litmQolHelpGeneration = (app._litmQolHelpGeneration ?? 0) + 1;
  app._litmQolHelpPending = false;
  app._litmQolHelpReviews = 0;
  app._litmQolHelpOffers = new Set();
  app._litmQolGroupRoll = null;
  app._litmQolGroupActors = null;
}

export async function reviewNativeHelp(app, offer, addHelpingTag) {
  if (!app.rendered || !app.pendingHelpReqId || app._litmQolGroupRoll || app.pendingRequest || app._litmQolExecutingRoll || app._litmQolRollContext) return;
  if (game.users.get(offer.byUserId)?.isGM) return;
  const reqId = app.pendingHelpReqId;
  const generation = app._litmQolHelpGeneration ?? 0;
  const actorId = app.actor?.id;
  const rollType = app.rollType;
  const key = `${reqId}:${offer.helperActorId}`;
  app._litmQolHelpOffers ??= new Set();
  if (app._litmQolHelpOffers.has(key) || (app.helpingTags ?? []).some(tag => tag.helperActorId === offer.helperActorId)) return;
  if (!helpSocket || !game.users.activeGM) {
    ui.notifications.warn("An active Narrator and Socketlib are required to approve Help.");
    return;
  }
  app._litmQolHelpOffers.add(key);
  app._litmQolHelpReviews = (app._litmQolHelpReviews ?? 0) + 1;
  app._litmQolHelpPending = true;
  app.render();
  try {
    const request = { requesterUserId: game.user.id, actorId, offer: clone(offer) };
    const approval = game.user.isGM ? await approveNativeHelp(request)
      : await helpSocket.executeAsUser("approveNativeHelp", game.users.activeGM.id, request);
    if (!approval || !app.rendered || app.pendingHelpReqId !== reqId
        || (app._litmQolHelpGeneration ?? 0) !== generation || app.actor?.id !== actorId || app.rollType !== rollType || app.pendingRequest || app._litmQolExecutingRoll || app._litmQolRollContext) return;
    const fresh = nativeContribution(offer);
    if (!fresh || fresh.id !== approval.tag.id) return;
    const length = app.helpingTags.length;
    addHelpingTag.call(app, offer);
    // Preserve native Help display/removal and Power counting. The source
    // snapshot is only for completed-roll cleanup and Undo workflows.
    app.helpingTags[length]._litmQolContribution = contributionTag(fresh, { userId: offer.byUserId });
    for (const weakness of approval.weaknesses ?? []) {
      if (weakness.actorId !== fresh.actorId) continue;
      if (!getAvailableWeaknesses(game.actors.get(weakness.actorId)).some(tag => tag.id === weakness.id && tag.name === weakness.name)) continue;
      if (!(app.selectedTags ?? []).some(tag => tag.source === "litm-qol-help" && tag.weakness && weaknessKey(tag) === weakness.id)) app.selectedTags.push(weaknessTag(weakness));
    }
  } catch (error) {
    console.error(`${MODULE_ID} | Help approval failed.`, error);
    ui.notifications.error("Help could not be approved. Request Help again to retry.");
  } finally {
    if ((app._litmQolHelpGeneration ?? 0) === generation) {
      app._litmQolHelpReviews = Math.max(0, (app._litmQolHelpReviews ?? 1) - 1);
      app._litmQolHelpPending = app._litmQolHelpReviews > 0;
      if (app.rendered) app.render();
    }
  }
}

export async function openGroupRoll(app, DiceRollApp) {
  if (!game.user.isGM || !app.groupId || !app.contributions.length || app._litmQolOpeningGroup) return;
  if (DiceRollApp.instance?.rendered) {
    ui.notifications.warn("Finish or close the current roll dialog before rolling for the group.");
    return;
  }
  const tags = [];
  for (const entry of app.contributions) {
    const tag = nativeContribution(entry);
    if (!tag || (entry.burn && !canBurnContribution(tag))) {
      ui.notifications.warn(`The contribution “${entry.tagName}” changed. Remove it and ask for a new contribution.`);
      return;
    }
    tags.push(contributionTag(tag, { burn: entry.burn, userId: entry.userId }));
  }
  for (const tag of app.selectedFellowshipTags()) tags.push({
    name: `${tag.name} (Fellowship: ${tag.themecardName})`, originalName: tag.name,
    positive: true, source: "litm-qol-fellowship", helperActorId: tag.themecardId,
    helperTagSource: "fellowship-theme", helperTagIndex: tag.index, isClickable: false
  });
  tags.push(...selectedGroupWeaknesses(app).map(weaknessTag));
  const actorIds = [...new Set(app.contributions.map(entry => entry.actorId))];
  const groupId = app.groupId;
  const modifier = app.gmMod || 0;
  app._litmQolOpeningGroup = true;
  app.render();
  try {
    // Use the normal roll engine without opening a second window or replacing
    // the singleton belonging to ordinary sheet rolls.
    const previous = DiceRollApp.instance;
    let roll;
    try { roll = new DiceRollApp({ actor: game.actors.get(actorIds[0]), type: app.rollType ?? "detailed" }); }
    finally { DiceRollApp.instance = previous; }
    roll._litmQolGroupRoll = { id: groupId, actorIds, actorNames: actorIds.map(id => game.actors.get(id)?.name ?? "Hero") };
    roll.selectedTags = tags;
    roll.selectedGmTags = []; roll.selectedStoryTags = []; roll.challengeTags = []; roll.helpingTags = [];
    roll.numModPositive = Math.max(0, modifier); roll.numModNegative = Math.max(0, -modifier); roll.mightScale = 0;
    let completed = false;
    roll.render = () => { app.render(); return roll; };
    roll.close = async () => { completed = true; return roll; };
    await roll.executeRoll({ numModPositive: roll.numModPositive, numModNegative: roll.numModNegative, mightScale: 0 });
    if (!completed) return;
    app.groupId = null;
    game.socket.emit(nativeCollaboration.SOCKET, { action: "groupEnd", groupId });
    nativeCollaboration.closeGroupDialog(groupId);
    await app.close();
    return roll;
  } finally {
    app._litmQolOpeningGroup = false;
    if (app.rendered) app.render();
  }
}

export function renderGroupOptions(app) {
  const container = app.element?.querySelector(".group-action-container");
  if (!container || container.querySelector(".litm-qol-group-options")) return;
  const options = document.createElement("div");
  options.className = "litm-qol-group-options";
  options.innerHTML = '<label>Action<select name="groupRollType"><option value="detailed">Detailed</option><option value="quick">Quick</option></select></label>';
  const type = options.querySelector("select");
  type.value = app.rollType ?? "detailed";
  type.disabled = Boolean(app._litmQolOpeningGroup);
  type.addEventListener("change", () => { app.rollType = type.value; });
  container.prepend(options);
  const roll = container.querySelector('[data-action="groupRoll"]');
  if (roll) roll.disabled = !app.contributions.length || Boolean(app._litmQolOpeningGroup);
}

function groupWeaknesses(app) {
  return [...new Set(app.contributions.map(entry => entry.actorId))]
    .flatMap(id => getAvailableWeaknesses(game.actors.get(id)));
}

export function selectedGroupWeaknesses(app) {
  const available = groupWeaknesses(app);
  app._litmQolGroupWeaknesses ??= new Map();
  for (const [key, selected] of app._litmQolGroupWeaknesses) {
    if (!available.some(tag => tag.id === key && tag.name === selected.name)) app._litmQolGroupWeaknesses.delete(key);
  }
  return [...app._litmQolGroupWeaknesses.values()];
}

export function renderGroupWeaknesses(app, root) {
  const container = root.querySelector(".group-action-container");
  if (!game.user.isGM || !container || !app.groupId || root.querySelector(".litm-qol-group-weaknesses")) return;
  const available = groupWeaknesses(app);
  if (!available.length) return;
  const selected = new Set(selectedGroupWeaknesses(app).map(tag => tag.id));
  const section = document.createElement("div");
  section.className = "group-contributions litm-qol-group-weaknesses";
  section.innerHTML = `<label class="resource-label">Weaknesses</label>${available.map(tag => `<div class="tag group-contribution group-fellowship-tag ${selected.has(tag.id) ? "negative selected" : ""}" data-action="groupToggleWeakness" data-key="${esc(tag.id)}"><span class="tag-icon"><i class="fa-solid ${selected.has(tag.id) ? "fa-square-check" : "fa-square"}"></i></span>${esc(tag.name)} (${esc(tag.actorName)})</div>`).join("")}`;
  const modifiers = container.querySelector(".form-group");
  if (modifiers) modifiers.before(section);
  else container.append(section);
}

const INTEGRATED = Symbol.for(`${MODULE_ID}.cooperativeIntegration`);
export function installCooperativeRolls(Collaboration, DiceRollApp, GroupActionApp) {
  nativeCollaboration = Collaboration;
  if (Collaboration[INTEGRATED]) return;
  Object.defineProperty(Collaboration, INTEGRATED, { value: true });
  // Native Help's fallback chooses the first owned Hero, which means any
  // Hero on a GM client. GMs approve contributions; they do not offer them.
  const ownCharacter = Collaboration.ownCharacter;
  Collaboration.ownCharacter = function(...args) {
    return game.user.isGM ? null : ownCharacter.apply(this, args);
  };
  // Native requests, helper dropdowns and group collection stay untouched.
  const request = Collaboration.requestHelp;
  Collaboration.requestHelp = function(app) {
    if (app._litmQolHelpPending || app._litmQolGroupRoll) return;
    if (app.pendingHelpReqId) Collaboration.cancelHelp(app.pendingHelpReqId);
    app._litmQolHelpGeneration = (app._litmQolHelpGeneration ?? 0) + 1;
    app._litmQolHelpOffers = new Set();
    return request.call(this, app);
  };
  const add = DiceRollApp.prototype.addHelpingTag;
  DiceRollApp.prototype.addHelpingTag = function(offer) { return reviewNativeHelp(this, offer, add); };
  const removeHelp = DiceRollApp.DEFAULT_OPTIONS.actions.clickRemoveHelpingTag;
  DiceRollApp.DEFAULT_OPTIONS.actions.clickRemoveHelpingTag = function(event, target) {
    const helperActorId = this.helpingTags[Number(target.dataset.index)]?.helperActorId;
    if (helperActorId) this.selectedTags = this.selectedTags.filter(tag => !(tag.source === "litm-qol-help" && tag.weakness && tag.helperActorId === helperActorId));
    return removeHelp.call(this, event, target);
  };
  const report = Collaboration.reportHelpUsed;
  Collaboration.reportHelpUsed = function(tags) {
    return report.call(this, (tags ?? []).filter(tag => !tag._litmQolContribution));
  };
  const prepare = DiceRollApp.prototype._prepareContext;
  DiceRollApp.prototype._prepareContext = async function(options) {
    const context = await prepare.call(this, options);
    context.canRequestHelp &&= !this._litmQolHelpPending && !this._litmQolGroupRoll;
    return context;
  };
  const rollAction = DiceRollApp.DEFAULT_OPTIONS.actions.clickedRoll;
  DiceRollApp.DEFAULT_OPTIONS.actions.clickedRoll = function(...args) {
    if (this._litmQolHelpPending) { ui.notifications.warn("Wait for the Narrator to review Help before rolling."); return; }
    return rollAction.apply(this, args);
  };
  const configure = DiceRollApp.prototype._configureRenderOptions;
  DiceRollApp.prototype._configureRenderOptions = function(options) {
    const result = configure?.call(this, options);
    if (this._litmQolGroupRoll) {
      options.window ??= {};
      options.window.title = `Acting Together — ${this.rollType === "quick" ? "Quick" : "Detailed"}`;
    }
    return result;
  };
  const deselect = DiceRollApp.DEFAULT_OPTIONS.actions.clickDeselectTag;
  DiceRollApp.DEFAULT_OPTIONS.actions.clickDeselectTag = function(event, target) {
    const index = Number(target.dataset.index);
    const tag = this.selectedTags[index];
    if (["litm-qol-help", "litm-qol-fellowship"].includes(tag?.source)) {
      this.selectedTags.splice(index, 1);
      if (this._litmQolGroupRoll && tag.source === "litm-qol-help" && tag.positive) this.selectedTags = this.selectedTags.filter(other => !(other.weakness && other.helperActorId === tag.helperActorId));
      this.render();
      return;
    }
    return deselect.call(this, event, target);
  };
  GroupActionApp.DEFAULT_OPTIONS.actions.groupRoll = function() { return openGroupRoll(this, DiceRollApp); };
  const receive = GroupActionApp.prototype.receiveContribution;
  GroupActionApp.prototype.receiveContribution = function(...args) {
    if (!this._litmQolOpeningGroup) return receive.apply(this, args);
  };
  for (const action of ["groupRemove", "groupToggleExtra", "groupModMinus", "groupModPlus"]) {
    const original = GroupActionApp.DEFAULT_OPTIONS.actions[action];
    GroupActionApp.DEFAULT_OPTIONS.actions[action] = function(...args) {
      if (!this._litmQolOpeningGroup) return original.apply(this, args);
    };
  }
  const groupStart = GroupActionApp.DEFAULT_OPTIONS.actions.groupStart;
  GroupActionApp.DEFAULT_OPTIONS.actions.groupStart = function(...args) {
    if (this._litmQolOpeningGroup) return;
    this._litmQolGroupWeaknesses = new Map();
    return groupStart.apply(this, args);
  };
  GroupActionApp.DEFAULT_OPTIONS.actions.groupToggleWeakness = function(_event, target) {
    if (!game.user.isGM || this._litmQolOpeningGroup) return;
    selectedGroupWeaknesses(this);
    const key = target.dataset.key;
    if (this._litmQolGroupWeaknesses.has(key)) this._litmQolGroupWeaknesses.delete(key);
    else {
      const weakness = groupWeaknesses(this).find(tag => tag.id === key);
      if (weakness) this._litmQolGroupWeaknesses.set(key, clone(weakness));
    }
    this.render();
  };
  GroupActionApp.prototype.computePower = function() {
    const burn = this.contributions.find(entry => entry.burn);
    const source = burn && nativeContribution(burn);
    return Math.max(1, this.contributions.length + (burn ? (source ? contributionBurnPower(source) : 3) - 1 : 0)
      + this.selectedFellowshipTags().length - selectedGroupWeaknesses(this).length + (this.gmMod || 0));
  };
  const onRender = GroupActionApp.prototype._onRender;
  GroupActionApp.prototype._onRender = function(...args) {
    onRender.apply(this, args);
    renderGroupOptions(this);
    renderGroupWeaknesses(this, this.element);
  };
  Hooks.on("renderApplicationV2", (app, root) => {
    if (!(app instanceof DiceRollApp)) return;
    if (app._litmQolHelpPending && !root.querySelector(".litm-qol-help-review-note")) {
      const note = document.createElement("p"); note.className = "litm-qol-help-review-note";
      note.textContent = "Waiting for the Narrator to review Help…";
      (root.matches?.("form") ? root : root.querySelector("form"))?.prepend(note);
      const button = root.querySelector('[data-action="clickedRoll"]'); if (button) button.disabled = true;
    }
    if (!app._litmQolGroupRoll) return;
    if (!root.querySelector(".litm-qol-group-roll-note")) {
      const note = document.createElement("p"); note.className = "litm-qol-group-roll-note";
      note.textContent = "Acting Together. The outcome affects the entire group.";
      const label = root.querySelector(".selected-tags-container > .resource-label");
      if (label) { label.textContent = "Group contributions:"; label.parentElement.before(note); }
    }
  });
}

Hooks.once("ready", async () => {
  if (game.system.id !== "mist-engine-fvtt") return;
  try {
    const [{ Collaboration }, { DiceRollApp }, { GroupActionApp }, { RollConfirmation }] = await Promise.all([
      importSystemModule("lib/collaboration.mjs"), importSystemModule("apps/dice-roll-app.mjs"),
      importSystemModule("apps/group-action-app.mjs"), importSystemModule("lib/roll-confirmation.mjs")
    ]);
    installCooperativeRolls(Collaboration, DiceRollApp, GroupActionApp);
    installGroupConfirmation(RollConfirmation);
  } catch (error) {
    console.error(`${MODULE_ID} | Native cooperative integration failed.`, error);
    ui.notifications.error("Smeeth's QoL could not integrate native Help and Acting Together. See the console for details.");
  }
});

// Fellowship theme powers are shared resources, not a Hero's one contribution.
export function getFellowshipPowerTags(actorIds) {
  const cards = new Map();
  for (const id of actorIds) {
    const hero = game.actors.get(id);
    const card = game.actors.get(hero?.system.actorSharedSingleThemecardId) ?? hero?.sheet?.getActorFellowshipThemecard?.();
    if (card?.type === "litm-fellowship-themecard") cards.set(card.id, card);
  }
  return [...cards.values()].flatMap(card => (card.system.powertags ?? []).flatMap((tag, index) =>
    tag.name?.trim() && !tag.planned && !tag.burned ? [{ id: `fellowship:${card.id}:${index}`,
      actorId: card.id, actorName: themeTitle(card), index, name: tag.name.trim() }] : []));
}

const CONFIRMATION = Symbol.for(`${MODULE_ID}.groupConfirmation`);
export function installGroupConfirmation(RollConfirmation) {
  if (RollConfirmation[CONFIRMATION]) return;
  Object.defineProperty(RollConfirmation, CONFIRMATION, { value: true });
  const groups = new Map();
  const channel = RollConfirmation.SOCKET;
  // The native handler awaits its template before creating the dialog. This
  // listener records group context from the same request before it renders.
  game.socket.on(channel, message => {
    if (message.action === "rollConfirmRequest" && message.snapshot?.qolGroup && game.user === game.users.activeGM) {
      groups.set(message.requestId, { ...message.snapshot.qolGroup, userId: message.userId, rollType: message.rollType });
    } else if (["rollConfirmCancel", "rollConfirmResponse"].includes(message.action)) groups.delete(message.requestId);
  });
  const send = RollConfirmation.sendRequest;
  RollConfirmation.sendRequest = function(app, values) {
    if (!app._litmQolGroupRoll) return send.call(this, app, values);
    const requestId = foundry.utils.randomID();
    // Keep native approval, rejection, cancellation, and frozen tag snapshots.
    // No Hero is the group speaker; actorId is intentionally empty.
    game.socket.emit(channel, { action: "rollConfirmRequest", requestId, userId: game.user.id, actorId: null,
      rollType: app.rollType, snapshot: {
        selectedTags: foundry.utils.deepClone(app.selectedTags), selectedGmTags: foundry.utils.deepClone(app.selectedGmTags),
        selectedStoryTags: foundry.utils.deepClone(app.selectedStoryTags), challengeTags: foundry.utils.deepClone(app.challengeTags),
        numModPositive: values.numModPositive, numModNegative: values.numModNegative, mightScale: values.mightScale,
        power: app.computePowerAmount(), qolGroup: foundry.utils.deepClone(app._litmQolGroupRoll)
      } });
    return requestId;
  };
  Hooks.on("renderApplicationV2", (app, root) => {
    const id = app.id ?? app.options?.id;
    const prefix = "gm-roll-confirm-";
    if (!id?.startsWith(prefix)) return;
    const group = groups.get(id.slice(prefix.length)) ?? app._litmQolConfirmationGroup;
    const header = root.querySelector(".gm-roll-confirm > p");
    if (!group || !header) return;
    app._litmQolConfirmationGroup = group;
    const title = document.createElement("strong");
    title.textContent = `Acting Together — ${group.rollType === "quick" ? "Quick" : "Detailed"}`;
    header.replaceChildren(title, document.createElement("br"), document.createTextNode(
      `Submitted by ${game.users.get(group.userId)?.name ?? "a player"}. The outcome affects the entire group.`));
    const tagsLabel = root.querySelector(".selected-tags-container > .resource-label");
    if (tagsLabel) tagsLabel.textContent = "Group contributions";
    groups.delete(id.slice(prefix.length));
  });
}
