'use strict';

const $ = selector => document.querySelector(selector);
$('#extension-version').textContent = 'v' + chrome.runtime.getManifest().version;
const status = $('#status');
const switches = [...document.querySelectorAll('.settings-list [role="switch"]')];
const activitySections = [...document.querySelectorAll('[data-activity-key]')];
const activityKeys = activitySections.flatMap(section => [section.dataset.activityKey, section.dataset.mixedKey]);
const model = ZFFollowStorage;
const { element, mount } = ZFGroupManager;
const backupStatus = $('#backup-status');
const importButton = $('#apply-import');
let pendingImport;
let loadRevision = 0;
let importRevision = 0;
let managedOwner = '';
let managerOwner = '';
let disposeManager;

function activityInputs(section, layer) {
  const selector = layer === 'mixed'
    ? '[data-layer="mixed"] input[type="checkbox"]'
    : '[data-layer="supported"] input[type="checkbox"]';
  return [...section.querySelectorAll(selector)];
}

function selectedValues(inputs) {
  return inputs.filter(input => input.checked).map(input => input.value);
}

function setActivitySection(section, supportedValue, mixedValue) {
  const supported = ZFActivityScope.normalizeSupported(supportedValue);
  const allSupported = ZFActivityScope.allSupported().every(id => supported.includes(id));
  const mixed = allSupported ? ZFActivityScope.normalizeMixed(mixedValue, supported) : [];
  for (const input of activityInputs(section, 'supported')) input.checked = supported.includes(input.value);
  for (const input of activityInputs(section, 'mixed')) {
    input.checked = allSupported && mixed.includes(input.value);
    input.disabled = !allSupported;
  }
  section.querySelector('[data-layer="mixed"]').classList.toggle('is-disabled', !allSupported);
  section.dataset.supported = JSON.stringify(supported);
  section.dataset.mixed = JSON.stringify(mixed);
}

async function readActivitySection(section) {
  const values = await chrome.storage.local.get([section.dataset.activityKey, section.dataset.mixedKey]);
  const supportedRaw = values[section.dataset.activityKey];
  const mixedRaw = Object.hasOwn(values, section.dataset.mixedKey) ? values[section.dataset.mixedKey] : supportedRaw;
  setActivitySection(section, supportedRaw, mixedRaw);
}

async function saveActivitySection(section) {
  const supportedInputs = activityInputs(section, 'supported');
  const mixedInputs = activityInputs(section, 'mixed');
  const supported = selectedValues(supportedInputs);
  if (!supported.length) {
    setActivitySection(section, JSON.parse(section.dataset.supported || '[]'), JSON.parse(section.dataset.mixed || '[]'));
    status.textContent = '至少保留一种动态';
    return;
  }
  const allSupported = ZFActivityScope.allSupported().every(id => supported.includes(id));
  const previousSupported = new Set(JSON.parse(section.dataset.supported || '[]'));
  const wasAllSupported = ZFActivityScope.allSupported().every(id => previousSupported.has(id));
  let mixed = allSupported ? selectedValues(mixedInputs) : [];
  if (allSupported && !wasAllSupported && !mixed.length) mixed = ZFActivityScope.allMixed();
  const storedSupported = section.dataset.supported;
  const previousMixed = section.dataset.mixed;
  for (const input of [...supportedInputs, ...mixedInputs]) input.disabled = true;
  status.textContent = '';
  try {
    await chrome.storage.local.set({
      [section.dataset.activityKey]: supported,
      [section.dataset.mixedKey]: mixed
    });
    setActivitySection(section, supported, mixed);
  } catch {
    setActivitySection(section, JSON.parse(storedSupported || '[]'), JSON.parse(previousMixed || '[]'));
    status.textContent = '保存失败，请重试';
  } finally {
    for (const input of supportedInputs) input.disabled = false;
    for (const input of mixedInputs) input.disabled = !allSupported;
  }
}

async function load() {
  try {
    const values = await chrome.storage.local.get([
      ...switches.map(input => input.id), ...activityKeys
    ]);
    for (const section of activitySections) {
      const supportedRaw = values[section.dataset.activityKey];
      const mixedRaw = Object.hasOwn(values, section.dataset.mixedKey) ? values[section.dataset.mixedKey] : supportedRaw;
      setActivitySection(section, supportedRaw, mixedRaw);
      section.addEventListener('change', event => {
        if (event.target.matches('input[type="checkbox"]')) saveActivitySection(section);
      });
      section.querySelector('[data-select-all]').addEventListener('click', () => {
        for (const input of activityInputs(section, 'supported')) input.checked = true;
        for (const input of activityInputs(section, 'mixed')) input.checked = true;
        saveActivitySection(section);
      });
    }
    for (const input of switches) {
      input.checked = values[input.id] === true;
      input.disabled = false;
      input.addEventListener('change', async () => {
        const enabled = input.checked;
        input.disabled = true;
        status.textContent = '';
        try {
          await chrome.storage.local.set({ [input.id]: enabled });
        } catch {
          input.checked = !enabled;
          status.textContent = '保存失败，请重试';
        } finally {
          input.disabled = false;
        }
      });
    }
  } catch {
    status.textContent = '设置暂不可用，请重新打开';
  }
}

async function loadFollowing(signal) {
  const people = new Map();
  const owner = await ZhihuFollowData.roster(signal, page => {
    for (const person of page) people.set(person.key, person);
  });
  if (!managedOwner || owner !== managedOwner) throw new Error('当前知乎账号已变更，请重新打开设置');
  return [...people.values()];
}

async function findUnfollowed(people, signal) {
  const following = await loadFollowing(signal);
  const keys = new Set(following.map(person => person.key));
  const ids = new Set(following.map(person => person.id).filter(Boolean));
  return people.filter(person => !keys.has(person.key) && !ids.has(person.id));
}

function updateManager() {
  if (managedOwner === managerOwner) return;
  disposeManager?.();
  managerOwner = managedOwner;
  if (managedOwner) {
    disposeManager = mount($('#group-manager'), {
      owner: managedOwner,
      verify: findUnfollowed,
      loadFollowing
    });
  }
}

async function refreshGroups() {
  try {
    const values = await chrome.storage.local.get(model.ownerKey);
    const stored = values[model.ownerKey];
    managedOwner = model.token(stored) ? stored : '';
    $('#no-owner').hidden = Boolean(managedOwner);
    $('#group-settings').hidden = !managedOwner;
    updateManager();
  } catch {
    $('#group-status').textContent = '暂时无法读取分组，请重新打开设置';
  }
}


$('#export-data').addEventListener('click', async () => {
  try {
    const file = model.backup(await chrome.storage.local.get(null));
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url;
    link.download = 'zhihu-follow-backup.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    backupStatus.textContent = '已生成备份文件';
  } catch (error) {
    backupStatus.textContent = '导出失败：' + error.message;
  }
});

const importFile = $('#import-file');
const chooseImport = $('#choose-import');
chooseImport.addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files[0];
  importFile.value = '';
  if (!file) return;
  const revision = ++importRevision;
  pendingImport = undefined;
  importButton.hidden = true;
  backupStatus.textContent = '正在读取备份…';
  try {
    const backup = JSON.parse(await file.text());
    if (revision !== importRevision) return;
    model.importValues(backup);
    const count = Object.keys(backup.accounts).length;
    if (!count) throw new Error('备份中没有账号数据');
    pendingImport = backup;
    backupStatus.textContent = '已读取 ' + count + ' 个账号的备份';
    importButton.hidden = false;
  } catch (error) {
    if (revision !== importRevision) return;
    backupStatus.textContent = '无法读取备份：' + error.message;
  }
});
importButton.addEventListener('click', async () => {
  if (!pendingImport) return;
  importButton.disabled = true;
  chooseImport.disabled = true;
  try {
    await model.write('import', { file: pendingImport });
    pendingImport = undefined;
    importButton.hidden = true;
    backupStatus.textContent = '导入完成';
  } catch (error) {
    backupStatus.textContent = '导入失败：' + error.message;
  } finally {
    importButton.disabled = false;
    chooseImport.disabled = false;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const input of switches) {
    if (changes[input.id]) input.checked = changes[input.id].newValue === true;
  }
  for (const section of activitySections) {
    if (changes[section.dataset.activityKey] || changes[section.dataset.mixedKey]) {
      readActivitySection(section).catch(() => {});
    }
  }
  if (changes[model.ownerKey]) refreshGroups();
});
load();
refreshGroups();


