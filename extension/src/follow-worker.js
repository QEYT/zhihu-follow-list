'use strict';

importScripts('follow-storage.js');
const model = ZFFollowStorage;
let pending = Promise.resolve();
async function updateGroupPinsForGroup(owner, group, remove) {
  const key = model.groupPinPrefix + owner;
  const pins = (await chrome.storage.local.get(key))[key] || [];
  const next = remove
    ? pins.filter(pin => pin.id !== group.id && pin.key !== 'group-' + group.id)
    : pins.map(pin => pin.id === group.id || pin.key === 'group-' + group.id
      ? { ...pin, name: group.name } : pin);
  const changed = next.length !== pins.length || next.some((pin, index) => pin.name !== pins[index]?.name);
  if (changed) await chrome.storage.local.set({ [key]: next });
}

async function update(message) {
  const { followStorage: operation, owner, id } = message;
  if (operation === 'import') {
    await chrome.storage.local.set(model.importValues(message.file));
    return;
  }
  model.requireValid(model.token(owner));
  if (['togglePin', 'prunePins', 'toggleGroupPin', 'pruneGroupPins'].includes(operation)) {
    const groupOperation = operation === 'toggleGroupPin' || operation === 'pruneGroupPins';
    const key = (groupOperation ? model.groupPinPrefix : model.pinPrefix) + owner;
    const pins = (await chrome.storage.local.get(key))[key] || [];
    if (operation === 'prunePins' || operation === 'pruneGroupPins') {
      const allowed = new Set(message.keys);
      const ids = new Set(message.ids);
      const remaining = pins.filter(pin => allowed.has(pin.key) || ids.has(pin.id));
      if (remaining.length !== pins.length) await chrome.storage.local.set({ [key]: remaining });
    } else {
      const person = model.account(message.person);
      const remaining = pins.filter(pin => !model.sameAccount(pin, person));
      if (pins.length === remaining.length) remaining.unshift(person);
      await chrome.storage.local.set({ [key]: remaining });
    }
    return;
  }
  const key = model.groupPrefix + owner;
  const groups = (await chrome.storage.local.get(key))[key] || [];
  if (operation === 'removeUnfollowed') {
    const preferences = await chrome.storage.local.get(['followGroups', model.autoRemoveKey]);
    if (message.automatic && (preferences[model.autoRemoveKey] === false || preferences.followGroups !== true)) return 0;
    model.requireValid(Array.isArray(message.people));
    const people = message.people.map(model.account);
    const keys = new Set(people.map(person => person.key));
    const ids = new Set(people.map(person => person.id).filter(Boolean));
    let count = 0;
    for (const group of groups) {
      const remaining = group.members.filter(person => !keys.has(person.key) && !ids.has(person.id));
      count += group.members.length - remaining.length;
      group.members = remaining;
    }
    if (count) await chrome.storage.local.set({ [key]: groups });
    return count;
  }
  const group = groups.find(row => row.id === id);
  if (operation === 'saveGroup' && !id) {
    const members = message.initialMember ? [model.account(message.initialMember)] : [];
    groups.push({ id: crypto.randomUUID(), ...model.groupDetails(message.details), members });
  } else {
    if (!group) throw new Error('分组已删除，请刷新后重试');
    switch (operation) {
      case 'saveGroup':
        Object.assign(group, model.groupDetails(message.details));
        await updateGroupPinsForGroup(owner, group, false);
        break;
      case 'deleteGroup':
        groups.splice(groups.indexOf(group), 1);
        await updateGroupPinsForGroup(owner, group, true);
        break;
      case 'membership': {
        const person = model.account(message.person);
        const index = group.members.findIndex(member => model.sameAccount(member, person));
        if (message.enabled) {
          if (index < 0) group.members.push(person);
          else group.members[index] = person;
        } else if (index >= 0) group.members.splice(index, 1);
        break;
      }
      default:
        throw new Error('未知操作');
    }
  }
  await chrome.storage.local.set({ [key]: groups });
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!message?.followStorage || sender.id !== chrome.runtime.id) return;
  const settings = sender.url?.startsWith(chrome.runtime.getURL('settings/'));
  const profile = sender.url?.startsWith('https://www.zhihu.com/people/');
  if (!settings && !['membership', 'togglePin', 'prunePins', 'toggleGroupPin', 'pruneGroupPins'].includes(message.followStorage)
    && !(profile && ['saveGroup', 'deleteGroup', 'removeUnfollowed'].includes(message.followStorage))) return;
  pending = pending.then(() => update(message)).then(
    value => reply({ ok: true, value }), error => reply({ ok: false, error: error.message })
  );
  return true;
});


