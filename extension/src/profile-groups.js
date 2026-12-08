(() => {
  'use strict';

  const storage = ZFFollowStorage;
  const data = ZhihuFollowData;
  const manager = ZFGroupManager;
  const profilePath = /^\/people\/([^/]+)(?:\/|$)/;
  const listPath = /^\/people\/([^/]+)\/(following|followers|columns|following\/columns)\/?$/;
  const followed = /^(?:已关注|互相关注|取消关注)$/;
  const unfollowed = /^(?:加关注|关注(?:他|她|TA)?)$/i;
  const profileLink = 'a[href^="/people/"], a[href^="https://www.zhihu.com/people/"]';
  let enabled = false;
  let automatic = true;
  let owner = '';
  let groups = [];
  let path = '';
  let version = 0;
  let scheduled = false;
  let management;
  let routeAbort;
  let ownerStatus = '';
  let observed = [];
  const views = new Map();
  const pending = new Map();

  function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
  }

  function identity(root, name, key) {
    if (!storage.token(key) || !name) return null;
    return data.profileAccount(key) || {
      key, name, id: '', avatar: ZFRichContent.imageUrl(root.querySelector('img')?.src)
    };
  }

  function state(control) {
    const text = control.textContent.replace(/\s/g, '');
    if (followed.test(text)) return true;
    if (unfollowed.test(text)) return false;
    return null;
  }

  function candidates(key, header, list) {
    const found = new Map();
    const actions = header?.querySelector('.ProfileHeader-buttons, .ProfileHeader-contentFooter');
    if (actions) {
      const control = [...actions.querySelectorAll('button')].find(node => state(node) !== null);
      const name = header.querySelector('.ProfileHeader-name, h1')?.textContent.trim();
      const person = control && identity(header, name, key);
      if (person) found.set(control, person);
    }
    if (!list) return found;
    for (const control of list.querySelectorAll('.List-item button, .ContentItem button, [role="listitem"] button, button.FollowButton')) {
      if (found.has(control) || control.classList.contains('zf-add-to-group') || state(control) === null) continue;
      const row = control.closest('.ContentItem, .List-item, [role="listitem"]');
      if (!row) continue;
      const title = row.querySelector('.ContentItem-title, .UserItem-name, .UserLink');
      const links = title ? title.querySelectorAll(profileLink) : row.querySelectorAll(profileLink);
      for (const link of links) {
        const target = /^\/people\/([^/]+)\/?$/.exec(link.pathname)?.[1];
        const person = identity(row, link.textContent.trim(), target);
        if (person) {
          found.set(control, person);
          break;
        }
      }
      if (!found.has(control) && title) {
        for (const link of row.querySelectorAll(profileLink)) {
          const target = /^\/people\/([^/]+)\/?$/.exec(link.pathname)?.[1];
          const person = identity(row, link.textContent.trim(), target);
          if (person) { found.set(control, person); break; }
        }
      }
    }
    return found;
  }

  function memberships(person) {
    return groups.filter(group => group.members.some(member => storage.sameAccount(person, member)));
  }

  function removeView(view) {
    view.dialog?.close();
    view.button.remove();
  }

  function dialog(title) {
    const modal = manager.element('dialog', '', 'zf-group-dialog');
    modal.setAttribute('aria-label', title);
    const heading = manager.element('div', '', 'zf-group-heading');
    const close = manager.button('关闭', () => modal.close());
    heading.append(manager.element('strong', title), close);
    const body = manager.element('div');
    modal.append(heading, body);
    modal.addEventListener('close', () => modal.remove(), { once: true });
    document.body.append(modal);
    modal.showModal();
    return { modal, body };
  }

  function openMembership(view) {
    if (view.dialog || !owner) return;
    const account = owner;
    const { modal, body } = dialog('管理「' + view.person.name + '」的分组');
    view.dialog = modal;
    const rows = manager.element('div', '', 'zf-group-choices');
    const status = manager.element('p');
    status.setAttribute('role', 'status');
    let disposeManager;
    const create = manager.button('创建分组', () => {
      view.refresh = undefined;
      disposeManager = manager.mount(body, {
        owner: account, initiallyCreating: true, initialMember: view.person, onCreated: () => modal.close()
      });
    }, 'zf-manager-primary');
    view.refresh = () => {
      const previous = new Map([...rows.children].map(child => [child.dataset.group, child]));
      for (const group of groups) {
        let label = previous.get(group.id);
        if (!label) {
          label = manager.element('label');
          label.dataset.group = group.id;
          const toggle = manager.element('input');
          toggle.type = 'checkbox';
          toggle.addEventListener('change', async () => {
            const checked = toggle.checked;
            toggle.disabled = true;
            setText(status, '');
            try {
              await storage.write('membership', { owner: account, id: group.id, person: view.person, enabled: checked });
            } catch (error) {
              toggle.checked = memberships(view.person).some(row => row.id === group.id);
              setText(status, error.message);
            } finally { toggle.disabled = false; }
          });
          label.append(toggle, manager.portrait(group), manager.element('span'));
          rows.append(label);
        }
        label.querySelector('input').checked = group.members.some(person => storage.sameAccount(person, view.person));
        setText(label.lastElementChild, group.name);
        previous.delete(group.id);
      }
      for (const label of previous.values()) label.remove();
      if (!groups.length) setText(status, '还没有关注分组');
      else if (status.textContent === '还没有关注分组') setText(status, '');
    };
    view.refresh();
    body.append(rows, create, status);
    modal.addEventListener('close', () => {
      disposeManager?.();
      view.refresh = undefined;
      view.dialog = null;
    }, { once: true });
  }

  async function followingAccounts(account, signal) {
    const people = new Map();
    const current = await data.roster(signal, page => {
      for (const person of page) people.set(person.key, person);
    });
    if (current !== account) throw new Error('当前知乎账号已变更，请刷新页面');
    return [...people.values()];
  }

  async function findUnfollowed(account, people, signal) {
    const following = await followingAccounts(account, signal);
    const keys = new Set(following.map(person => person.key));
    const ids = new Set(following.map(person => person.id).filter(Boolean));
    return people.filter(person => !keys.has(person.key) && !ids.has(person.id));
  }

  function followingTabs(scope, profile) {
    const prefix = '/people/' + profile;
    return [...scope.querySelectorAll('.SubTabs, .Tabs, [role="tablist"]')].find(bar => {
      const paths = new Set([...bar.querySelectorAll('a[href]')].map(link => link.pathname.replace(/\/$/, '')));
      return paths.has(prefix + '/following') && paths.has(prefix + '/followers');
    }) || null;
  }

  function removeManagement() {
    if (!management) return;
    hideManagement(management);
    management.bar.removeEventListener('click', management.switchAway, true);
    management.item.remove();
    management = null;
  }

  function hideManagement(entry) {
    if (!entry.panel) return;
    entry.dispose?.();
    entry.dispose = null;
    entry.host.classList.remove('zf-group-view');
    entry.header.classList.remove('zf-group-header');
    entry.item.classList.remove('is-active');
    entry.control.setAttribute('aria-pressed', 'false');
    entry.panel.remove();
    entry.panel = null;
    entry.status = '';
  }

  function renderManagement(entry) {
    if (!entry.panel || entry.dispose) return;
    if (owner !== entry.profile) {
      const message = ownerStatus || '正在确认知乎账号…';
      if (entry.status === message) return;
      entry.status = message;
      entry.panel.textContent = message;
      if (ownerStatus) {
        const retry = manager.button('重试', () => {
          ownerStatus = '';
          renderManagement(entry);
          resolveOwner(routeAbort.signal);
        }, 'Button Button--blue');
        entry.panel.append(' ', retry);
      }
      return;
    }
    const current = owner;
    entry.dispose = manager.mount(entry.panel, {
      owner: current,
      verify: (people, signal) => findUnfollowed(current, people, signal),
      loadFollowing: signal => followingAccounts(current, signal)
    });
  }

  function showManagement(entry) {
    if (entry.panel) return;
    const panel = entry.panel = manager.element('section', '', 'zf-inline-manager');
    panel.id = 'zf-inline-manager';
    panel.setAttribute('aria-label', '分组管理');
    entry.header.after(panel);
    entry.host.classList.add('zf-group-view');
    entry.header.classList.add('zf-group-header');
    entry.item.classList.add('is-active');
    entry.control.setAttribute('aria-pressed', 'true');
    renderManagement(entry);
  }

  function syncManagement(list, scope, header) {
    const profile = list?.[1];
    const bar = scope && (!owner || owner === profile) ? followingTabs(scope, profile) : null;
    const earlyOwn = bar && [...bar.querySelectorAll('a')].some(link => link.textContent.trim() === '我关注的人')
      && ([...bar.querySelectorAll('a')].some(link => link.textContent.trim() === '关注我的人')
        || [...(header?.querySelectorAll('button, a') || [])].some(item => item.textContent.trim() === '编辑个人资料'));
    if (management && management.item.parentElement === bar) {
      renderManagement(management);
      return;
    }
    removeManagement();
    if (!bar || (!owner && !earlyOwn)) return;
    const listHeader = bar.closest('.List-header') || bar;
    const host = listHeader.parentElement;
    if (!host || host === document.body) return;
    const followers = '/people/' + profile + '/followers';
    const items = [...bar.children];
    const index = items.findIndex(item => {
      const link = item.matches('a[href]') ? item : item.querySelector('a[href]');
      return link?.pathname.replace(/\/$/, '') === followers;
    });
    if (index < 0) return;
    const entry = { bar, host, profile, header: listHeader };
    const control = entry.control = manager.button('分组管理', () => showManagement(entry), 'Button Button--plain zf-manage-groups');
    control.setAttribute('aria-pressed', 'false');
    control.setAttribute('aria-controls', 'zf-inline-manager');
    const listItem = ['UL', 'OL'].includes(bar.tagName);
    const style = bar.classList.contains('SubTabs') ? 'SubTabs-item zf-manage-tab' : 'zf-manage-tab';
    const item = entry.item = manager.element(listItem ? 'li' : 'span', '', style);
    item.append(control);
    items[index].after(item);
    entry.switchAway = event => {
      const link = event.target.closest?.('a[href]');
      if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (link.getAttribute('aria-haspopup') || link.textContent.includes('我订阅的专栏')) return;
      const destination = link.pathname.replace(/\/$/, '');
      if (destination === followers || destination === '/people/' + profile + '/following') hideManagement(entry);
    };
    bar.addEventListener('click', entry.switchAway, true);
    management = entry;
  }

  function finish(person, account) {
    storage.write('removeUnfollowed', { owner: account, people: [person], automatic: true }).catch(console.error);
  }

  function updatePending(found) {
    for (const [key, change] of pending) {
      const related = [...found].filter(([, person]) => storage.sameAccount(person, change.person));
      if (related.some(([control]) => state(control) === false) && !related.some(([control]) => state(control) === true)) {
        clearTimeout(change.timer);
        pending.delete(key);
        finish(change.person, change.owner);
      }
    }
  }

  document.addEventListener('click', event => {
    if (!enabled || !automatic || !owner || !profilePath.test(location.pathname)) return;
    const control = event.target.closest?.('button');
    const view = views.get(control);
    if (!view || state(control) !== true || !memberships(view.person).length) return;
    const person = view.person;
    const account = owner;
    clearTimeout(pending.get(person.key)?.timer);
    const signal = routeAbort.signal;
    const timer = setTimeout(async () => {
      pending.delete(person.key);
      if (control.isConnected || signal.aborted || !enabled || !automatic) return;
      try {
        const following = await data.followingStatus(person, signal);
        if (following === false && !signal.aborted) finish(person, account);
      } catch {}
    }, 3000);
    pending.set(person.key, { person, timer, owner: account });
  }, true);

  function syncPage() {
    if (!routeAbort) return;
    const list = listPath.exec(location.pathname);
    const key = profilePath.exec(location.pathname)?.[1];
    const header = document.querySelector('.ProfileHeader');
    const main = list && document.querySelector('#ProfileMain, .ProfileMain, .Profile-mainColumn');
    const scope = main && (main.querySelector('#Profile-following, #Profile-followers, .List') || main);
    observe(header, scope, Boolean(list));
    syncManagement(list, scope, header);
    return { key, header, scope };
  }

  function reconcile() {
    scheduled = false;
    const page = syncPage();
    if (!page?.key || !owner) return;
    const { key, header, scope } = page;
    const found = enabled ? candidates(key, header, scope) : new Map();
    updatePending(found);
    for (const [control, view] of views) {
      if (!found.has(control) || state(control) !== true || view.button.nextElementSibling !== control) {
        removeView(view);
        views.delete(control);
      }
    }
    for (const [control, person] of found) {
      if (state(control) !== true) continue;
      let view = views.get(control);
      if (!view) {
        view = { person };
        view.button = manager.button('', () => openMembership(view), 'Button Button--blue zf-add-to-group');
        view.button.setAttribute('aria-haspopup', 'dialog');
        control.before(view.button);
        views.set(control, view);
      }
      view.person = person;
      const assigned = memberships(person);
      const label = assigned[0]?.name || '添加到分组';
      const title = assigned.length ? '已加入：' + assigned.map(group => group.name).join('、') + '。点击管理分组' : label;
      setText(view.button, label);
      if (view.button.title !== title) view.button.title = title;
      view.button.dataset.member = String(assigned.length > 0);
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(reconcile);
  }

  const observer = new MutationObserver(changes => {
    if (management?.panel && changes.every(change => management.panel.contains(change.target))) return;
    syncPage();
    if (enabled) schedule();
  });

  function observe(header, scope, inList) {
    const roots = [header, scope].filter(Boolean);
    if ((enabled && !header) || (inList && !scope)) {
      const main = document.querySelector('main.App-main, main, #root') || document.body || document.documentElement || document;
      if (!roots.includes(main)) roots.push(main);
    }
    if (observed.length === roots.length && roots.every((root, index) => root === observed[index])) return;
    observer.disconnect();
    observed = roots;
    for (const root of roots) {
      observer.observe(root, { childList: true, subtree: true, characterData: root === header || root === scope });
      for (let parent = root.parentElement; parent && parent !== document.documentElement; parent = parent.parentElement) {
        if (!roots.includes(parent)) observer.observe(parent, { childList: true });
      }
    }
  }

  async function resolveOwner(signal) {
    try {
      const current = data.ownToken() || await data.accountOwner(signal);
      if (signal.aborted) return;
      owner = current;
      ownerStatus = '';
      syncPage();
      const key = storage.groupPrefix + owner;
      const revision = version;
      const values = await chrome.storage.local.get(key);
      if (signal.aborted) return;
      if (revision === version) groups = values[key] || [];
      schedule();
      await chrome.storage.local.set({ [storage.ownerKey]: owner });
    } catch {
      if (signal.aborted || owner) return;
      ownerStatus = '暂时无法确认知乎账号';
      if (management) renderManagement(management);
    }
  }

  function route() {
    const address = location.pathname;
    if (path === address && routeAbort) return;
    path = address;
    observer.disconnect();
    observed = [];
    routeAbort?.abort();
    routeAbort = undefined;
    for (const change of pending.values()) clearTimeout(change.timer);
    pending.clear();
    for (const view of views.values()) removeView(view);
    views.clear();
    removeManagement();
    if ((!enabled && !listPath.test(location.pathname)) || !profilePath.test(location.pathname)) return;
    const signal = (routeAbort = new AbortController()).signal;
    owner = '';
    ownerStatus = '';
    groups = [];
    syncPage();
    resolveOwner(signal);
  }

  let settingChanged = false;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[storage.autoRemoveKey]) automatic = changes[storage.autoRemoveKey].newValue !== false;
    if (changes.followGroups) {
      settingChanged = true;
      enabled = changes.followGroups.newValue === true;
      route();
      schedule();
    }
    const change = changes[storage.groupPrefix + owner];
    if (change) {
      version += 1;
      groups = change.newValue || [];
      for (const view of views.values()) view.refresh?.();
      schedule();
    }
  });
  chrome.storage.local.get(['followGroups', storage.autoRemoveKey]).then(values => {
    if (settingChanged) return;
    enabled = values.followGroups === true;
    automatic = values[storage.autoRemoveKey] !== false;
    route();
    schedule();
  }).catch(() => {});
  window.addEventListener('popstate', route);
  if (window.navigation) window.navigation.addEventListener('currententrychange', route);
  else setInterval(route, 500);
  route();
})();
