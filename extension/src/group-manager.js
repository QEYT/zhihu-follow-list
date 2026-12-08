(() => {
  'use strict';
  const storage = ZFFollowStorage;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, run, className) {
    const control = element('button', text, className);
    control.type = 'button';
    control.addEventListener('click', run);
    return control;
  }

  function portrait(person) {
    const avatar = element('span', Array.from(person.name)[0], 'zf-manager-avatar');
    avatar.setAttribute('aria-hidden', 'true');
    if (person.avatar) {
      const image = element('img');
      image.alt = '';
      image.addEventListener('error', () => image.remove(), { once: true });
      image.src = person.avatar;
      avatar.append(image);
    }
    return avatar;
  }

  async function imageData(file) {
    if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type) || file.size > 8 * 1024 * 1024) {
      throw new Error('请选择 8 MB 以内的 PNG、JPEG、WebP、GIF 或 AVIF 图片');
    }
    const image = await createImageBitmap(file).catch(() => { throw new Error('无法读取这张图片'); });
    const canvas = element('canvas');
    canvas.width = canvas.height = 128;
    const size = Math.min(image.width, image.height);
    try {
      canvas.getContext('2d').drawImage(image, (image.width - size) / 2, (image.height - size) / 2,
        size, size, 0, 0, 128, 128);
      return canvas.toDataURL('image/png');
    } finally {
      image.close();
    }
  }

  function mount(root, { owner, verify, loadFollowing, initiallyCreating = false, initialMember, onCreated }) {
    const groupKey = storage.groupPrefix + owner;
    const life = new AbortController();
    const content = element('div', '', 'zf-manager-content');
    const status = element('p', '', 'zf-manager-status');
    status.setAttribute('role', 'status');
    root.classList.add('zf-manager');
    root.replaceChildren(content, status);
    let groups = [];
    let screen = initiallyCreating ? 'new' : null;
    let expandedId = null;
    let editingId = null;
    let auto = true;
    let busy = false;
    let cleanupButton;
    let autoInput;
    let followingAccounts;
    let pendingImage;
    let resetAvatar = false;
    let draftName = '';
    let addOpen = false;
    let addQuery = '';
    let version = 0;
    let autoChanged = false;

    async function run(control, action) {
      control.disabled = true;
      status.textContent = '';
      try { await action(); }
      catch (error) { if (!life.signal.aborted) status.textContent = error.message; }
      finally { control.disabled = false; }
    }

    function resetEdit() {
      editingId = null;
      pendingImage = undefined;
      resetAvatar = false;
      draftName = '';
      addOpen = false;
      addQuery = '';
    }

    function navigate(next) {
      screen = next;
      resetEdit();
      status.textContent = '';
      render();
      content.querySelector(next ? 'input, button' : '.zf-manager-new')?.focus();
    }

    function memberRow(person, editing) {
      const row = element('div', '', 'zf-manager-member');
      const link = element('a', '', 'zf-manager-member-link');
      link.href = 'https://www.zhihu.com/people/' + person.key;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.append(portrait(person), element('span', person.name, 'zf-manager-name'));
      row.append(link);
      if (editing) {
        const remove = button('移除', () => run(remove, () => storage.write('membership', {
          owner, id: editingId, person, enabled: false
        })), 'zf-manager-member-remove');
        remove.setAttribute('aria-label', '移出 ' + person.name);
        row.append(remove);
      }
      return row;
    }

    function memberList(group, editing) {
      const list = element('div', '', 'zf-manager-member-list');
      for (const person of group.members) list.append(memberRow(person, editing));
      if (!group.members.length) list.append(element('p', '分组暂无成员', 'zf-manager-note'));
      return list;
    }

    function renderCandidates(group, parent, search) {
      if (!loadFollowing || !addOpen) return;
      const list = element('div', '', 'zf-manager-candidates');
      const keys = new Set(group.members.map(person => person.key));
      const ids = new Set(group.members.map(person => person.id).filter(Boolean));
      const query = addQuery.toLocaleLowerCase();
      const rows = (followingAccounts || []).filter(person => !keys.has(person.key) && !ids.has(person.id)
        && (!query || person.name.toLocaleLowerCase().includes(query))).slice(0, 100);
      for (const person of rows) {
        const row = element('div', '', 'zf-manager-candidate');
        const add = button('加入', () => run(add, async () => {
          await storage.write('membership', { owner, id: group.id, person, enabled: true });
          status.textContent = '已加入 ' + person.name;
        }), 'zf-manager-candidate-add');
        row.append(portrait(person), element('span', person.name, 'zf-manager-name'), add);
        list.append(row);
      }
      if (!rows.length) list.append(element('p', followingAccounts ? '没有可添加的关注账号' : '正在读取关注列表…', 'zf-manager-note'));
      parent.append(list);
    }

    function inlineEditor(group) {
      const section = element('div', '', 'zf-manager-inline-editor');
      const head = element('div', '', 'zf-manager-inline-head');
      const left = element('div', '', 'zf-manager-inline-left');
      const file = element('input');
      file.type = 'file';
      file.accept = 'image/png,image/jpeg,image/webp,image/gif,image/avif';
      file.hidden = true;
      const chooseImage = button('修改分组图片', () => file.click(), 'zf-manager-image');
      file.addEventListener('change', () => {
        pendingImage = file.files[0];
        status.textContent = pendingImage ? '已选择新的分组图片' : '';
      });
      left.append(chooseImage, file);
      if (group.avatar) {
        left.append(button('使用首字', () => {
          pendingImage = undefined;
          resetAvatar = true;
          status.textContent = '保存后使用分组名称首字';
        }, 'zf-manager-reset-image'));
      }
      const name = element('input', '', 'zf-manager-name-input');
      name.value = draftName;
      name.required = true;
      name.maxLength = 40;
      name.setAttribute('aria-label', '分组名称');
      name.addEventListener('input', () => { draftName = name.value; });
      const right = element('div', '', 'zf-manager-inline-actions');
      const save = button('保持', () => run(save, async () => {
        if (!draftName.trim()) throw new Error('请输入分组名称');
        const avatar = pendingImage ? await imageData(pendingImage) : resetAvatar ? '' : group.avatar;
        await storage.write('saveGroup', { owner, id: group.id, details: { name: draftName.trim(), avatar } });
        resetEdit();
        status.textContent = '分组已保存';
        render();
      }), 'zf-manager-primary');
      const cancel = button('取消', () => {
        resetEdit();
        status.textContent = '';
        render();
      });
      right.append(cancel, save);
      head.append(left, name, right);
      section.append(head);

      const members = memberList(group, true);
      section.append(members);
      if (loadFollowing) {
        const add = element('div', '', 'zf-manager-add');
        const toggle = button(addOpen ? '收起添加' : '添加成员', async () => {
          if (addOpen) {
            addOpen = false;
            render();
            return;
          }
          addOpen = true;
          if (!followingAccounts) {
            toggle.disabled = true;
            status.textContent = '正在读取关注列表…';
            try {
              followingAccounts = await loadFollowing(life.signal);
            } catch (error) {
              addOpen = false;
              status.textContent = error.message;
              toggle.disabled = false;
              render();
              return;
            }
          }
          status.textContent = '';
          render();
        }, 'zf-manager-add-toggle');
        add.append(toggle);
        if (addOpen) {
          const search = element('input');
          search.type = 'search';
          search.placeholder = '搜索关注账号';
          search.value = addQuery;
          search.setAttribute('aria-label', '搜索关注账号');
          search.addEventListener('input', () => {
            addQuery = search.value;
            render();
            content.querySelector('.zf-manager-add input[type="search"]')?.focus();
          });
          const panel = element('div', '', 'zf-manager-add-panel');
          panel.append(search);
          renderCandidates(group, panel, search);
          add.append(panel);
        }
        section.append(add);
      }
      const remove = button('删除分组', () => run(remove, async () => {
        if (!confirm('删除“' + group.name + '”及其成员记录？')) return;
        await storage.write('deleteGroup', { owner, id: group.id });
        resetEdit();
        expandedId = null;
        status.textContent = '分组已删除';
        render();
      }), 'zf-manager-danger zf-manager-delete');
      section.append(remove);
      return section;
    }

    function expandedGroup(group) {
      const detail = element('div', '', 'zf-manager-expanded');
      if (editingId === group.id) {
        detail.append(inlineEditor(group));
      } else {
        const head = element('div', '', 'zf-manager-expanded-head');
        const edit = button('编辑', () => {
          editingId = group.id;
          draftName = group.name;
          pendingImage = undefined;
          resetAvatar = false;
          addOpen = false;
          status.textContent = '';
          render();
        }, 'zf-manager-edit');
        edit.setAttribute('aria-label', '编辑分组 ' + group.name);
        head.append(edit);
        detail.append(head, memberList(group, false));
      }
      return detail;
    }

    function home() {
      const actions = element('div', '', 'zf-manager-actions');
      const create = button('创建分组', () => navigate('new'), 'zf-manager-primary zf-manager-new');
      const cleanup = button('一键移除未关注账号', () => run(cleanup, clean), 'zf-manager-clean');
      cleanupButton = cleanup;
      cleanup.disabled = !verify || busy || !groups.some(group => group.members.length);
      create.disabled = busy;
      actions.append(create, cleanup);
      const autoLabel = element('label', '', 'zf-manager-auto');
      autoInput = element('input');
      autoInput.type = 'checkbox';
      autoInput.setAttribute('role', 'switch');
      autoInput.checked = auto;
      autoInput.addEventListener('change', () => run(autoInput, async () => {
        const checked = autoInput.checked;
        try { await chrome.storage.local.set({ [storage.autoRemoveKey]: checked }); }
        catch (error) { autoInput.checked = !checked; throw error; }
      }));
      autoLabel.append(autoInput, element('span', '取关时自动从分组移除'));
      const list = element('div', '', 'zf-manager-list');
      for (const group of groups) {
        const item = element('div', '', 'zf-manager-item');
        const expanded = expandedId === group.id;
        const row = button('', () => {
          expandedId = expanded ? null : group.id;
          if (!expanded) resetEdit();
          status.textContent = '';
          render();
        }, 'zf-manager-group');
        row.disabled = busy;
        row.setAttribute('aria-expanded', String(expanded));
        row.append(portrait(group), element('span', group.name, 'zf-manager-name'),
          element('span', group.members.length + ' 人 ' + (expanded ? '⌃' : '›'), 'zf-manager-count'));
        item.append(row);
        if (expanded) item.append(expandedGroup(group));
        list.append(item);
      }
      if (!groups.length) list.append(element('p', '还没有关注分组'));
      content.append(actions, autoLabel, element('p', '建议每组最多 20 人。', 'zf-manager-note'), list);
    }

    function createGroup() {
      const back = button('‹ 返回分组列表', () => navigate(null), 'zf-manager-back');
      const title = element('h3', '创建分组');
      const form = element('form', '', 'zf-manager-editor');
      const name = element('input');
      name.value = '';
      name.required = true;
      name.maxLength = 40;
      const nameLabel = element('label', '分组名称');
      nameLabel.append(name);
      const file = element('input');
      file.type = 'file';
      file.accept = 'image/png,image/jpeg,image/webp,image/gif,image/avif';
      const fileLabel = element('label', '分组图片');
      fileLabel.append(file);
      const actions = element('div', '', 'zf-manager-actions');
      const save = element('button', initialMember ? '创建并加入' : '创建分组', 'zf-manager-primary');
      save.type = 'submit';
      actions.append(save);
      form.append(nameLabel, fileLabel, actions);
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (save.disabled) return;
        run(save, async () => {
          const avatar = file.files[0] ? await imageData(file.files[0]) : '';
          await storage.write('saveGroup', {
            owner, details: { name: name.value.trim(), avatar }, initialMember
          });
          if (life.signal.aborted) return;
          if (!initialMember && onCreated) onCreated();
          else if (onCreated) onCreated();
          else navigate(null);
        });
      });
      content.append(back, title, form);
    }

    function render() {
      content.replaceChildren();
      if (!groups.some(group => group.id === expandedId)) expandedId = null;
      if (!groups.some(group => group.id === editingId)) resetEdit();
      if (screen === 'new') createGroup();
      else home();
    }

    async function clean() {
      busy = true;
      status.textContent = '正在核对知乎关注列表…';
      const candidates = groups.flatMap(group => group.members);
      render();
      try {
        const unfollowed = await verify(candidates, life.signal);
        if (life.signal.aborted) return;
        const unique = new Map(unfollowed.map(person => [person.id || person.key, person]));
        const count = unique.size ? await storage.write('removeUnfollowed', { owner, people: [...unique.values()] }) : 0;
        status.textContent = count ? '已移除 ' + count + ' 个未关注账号记录' : '暂无未关注账号需要移除';
      } finally {
        busy = false;
        if (!life.signal.aborted) render();
      }
    }

    function changed(changes, area) {
      if (area !== 'local') return;
      if (changes[storage.autoRemoveKey]) {
        autoChanged = true;
        auto = changes[storage.autoRemoveKey].newValue !== false;
        if (autoInput) autoInput.checked = auto;
      }
      if (!changes[groupKey]) return;
      version += 1;
      groups = changes[groupKey].newValue || [];
      render();
      if (verify && cleanupButton) cleanupButton.disabled = busy || !groups.some(item => item.members.length);
    }

    chrome.storage.onChanged.addListener(changed);
    const revision = version;
    chrome.storage.local.get([groupKey, storage.autoRemoveKey]).then(values => {
      if (life.signal.aborted) return;
      if (revision === version) groups = values[groupKey] || [];
      if (!autoChanged) auto = values[storage.autoRemoveKey] !== false;
      render();
    }).catch(() => { status.textContent = '暂时无法读取分组'; });
    return () => {
      life.abort();
      chrome.storage.onChanged.removeListener(changed);
    };
  }

  globalThis.ZFGroupManager = { element, button, portrait, mount };
})();

