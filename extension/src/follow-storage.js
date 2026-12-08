(() => {
  'use strict';

  const groupPrefix = 'zf-follow-groups:';
  const pinPrefix = 'zf-pinned-accounts:';
  const groupPinPrefix = 'zf-pinned-groups:';
  const ownerKey = 'zf-follow-owner';
  const autoRemoveKey = 'zf-auto-remove-unfollowed';
  const format = 'zhihu-follow-list';
  const token = value => typeof value === 'string' && value.length <= 512
    && /^(?:[\w.-]|%[\da-f]{2})+$/i.test(value) && value !== '.' && value !== '..';
  const groupId = value => typeof value === 'string' && /^[\da-f-]{36}$/i.test(value);
  const sameAccount = (a, b) => a.key === b.key || Boolean(a.id && a.id === b.id);

  function requireValid(condition) {
    if (!condition) throw new Error('数据格式无效，请检查备份或输入内容');
  }

  function account(value) {
    requireValid(token(value?.key) && typeof value.name === 'string' && value.name.trim());
    let avatar = '';
    if (typeof value.avatar === 'string' && value.avatar && URL.canParse(value.avatar, 'https://www.zhihu.com')) {
      const url = new URL(value.avatar, 'https://www.zhihu.com');
      if (url.protocol === 'http:') url.protocol = 'https:';
      if (url.protocol === 'https:' && !url.username && !url.password && !url.port
        && (url.hostname === 'pic-private.zhihu.com' || /(^|\.)zhimg\.com$/.test(url.hostname))) avatar = url.href;
    }
    return { key: value.key, name: value.name, avatar, id: typeof value.id === 'string' ? value.id : '' };
  }

  function accounts(rows) {
    requireValid(Array.isArray(rows));
    const keys = new Set();
    const ids = new Set();
    return rows.map(account).filter(person => {
      if (keys.has(person.key) || (person.id && ids.has(person.id))) return false;
      keys.add(person.key);
      if (person.id) ids.add(person.id);
      return true;
    });
  }

  function groupDetails(value) {
    const name = typeof value?.name === 'string' ? value.name.trim() : '';
    const avatar = value?.avatar || '';
    requireValid(name && Array.from(name).length <= 40 && typeof avatar === 'string'
      && avatar.length <= 180000 && (!avatar || /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(avatar)));
    return { name, avatar };
  }

  function groups(value) {
    requireValid(Array.isArray(value));
    const seen = new Set();
    return value.map(row => {
      requireValid(groupId(row?.id) && !seen.has(row.id));
      seen.add(row.id);
      return { id: row.id, ...groupDetails(row), members: accounts(row.members) };
    });
  }

  function backup(storage) {
    const records = Object.create(null);
    for (const [key, value] of Object.entries(storage)) {
      const prefix = [groupPrefix, pinPrefix, groupPinPrefix].find(candidate => key.startsWith(candidate));
      if (!prefix) continue;
      const owner = key.slice(prefix.length);
      requireValid(token(owner) && Array.isArray(value));
      const record = records[owner] ??= { groups: [], pins: [], groupPins: [] };
      record[prefix === groupPrefix ? 'groups' : prefix === pinPrefix ? 'pins' : 'groupPins'] = value;
    }
    return { format, version: 1, accounts: records };
  }

  function importValues(file) {
    requireValid(file?.format === format && file.version === 1 && file.accounts
      && typeof file.accounts === 'object' && !Array.isArray(file.accounts));
    const values = {};
    for (const [owner, record] of Object.entries(file.accounts)) {
      requireValid(token(owner) && record);
      values[groupPrefix + owner] = groups(record.groups);
      values[pinPrefix + owner] = accounts(record.pins);
      values[groupPinPrefix + owner] = accounts(record.groupPins || []);
    }
    return values;
  }

  async function write(operation, payload = {}) {
    const result = await chrome.runtime.sendMessage({ followStorage: operation, ...payload });
    if (!result?.ok) throw new Error(result?.error || '保存失败，请重试');
    return result.value;
  }

  globalThis.ZFFollowStorage = {
    groupPrefix, pinPrefix, groupPinPrefix, ownerKey, autoRemoveKey, token, sameAccount, requireValid,
    account, groupDetails, backup, importValues, write
  };
})();

