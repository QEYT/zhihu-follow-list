(() => {
  'use strict';

  const data = globalThis.ZhihuFollowData;
  const storage = globalThis.ZFFollowStorage;
  const defaultView = Symbol('default');
  const pageSize = 24;
  const recentLimit = 10;
  const atFollowPage = () => /^\/follow\/?$/.test(location.pathname);
  const dates = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  });
  let session;
  let scheduled = false;

  function node(tag, className, text) {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (text) result.textContent = text;
    return result;
  }

  function button(className, text, action) {
    const result = node('button', className, text);
    result.type = 'button';
    result.addEventListener('click', action);
    return result;
  }

  function portrait(person) {
    const frame = node('span', 'zf-avatar');
    frame.setAttribute('aria-hidden', 'true');
    frame.textContent = Array.from(person.name)[0] || '？';
    if (person.avatar) {
      const img = node('img');
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.remove(), { once: true });
      img.src = person.avatar;
      frame.append(img);
    }
    return frame;
  }

  function profile(person) {
    const link = node('a', '', person.name);
    link.href = '/people/' + person.key;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function mount(quick, feed) {
    const s = {
      quick, feed, view: defaultView, max: pageSize, roster: new Map(),
      profiles: new Map(), actorButtons: new Map(),
      abort: new AbortController(), recent: [], pins: [], full: new Map(),
      recentState: 'idle', allState: 'idle', owner: data.ownToken(),
      groupMode: false, groupsEnabled: false, groups: new Map(), groupFeeds: new Map(),
      groupPins: [], groupPinnedKeys: new Set(),
      singleActivityTypes: ZFActivityScope.allSupported(), groupActivityTypes: ZFActivityScope.allSupported(),
      singleMixedActivityTypes: ZFActivityScope.allMixed(), groupMixedActivityTypes: ZFActivityScope.allMixed()
    };
    s.previewTargets = new Map();
    s.previewObserver = new IntersectionObserver(items => {
      for (const item of items) {
        if (!item.isIntersecting) continue;
        const entry = s.previewTargets.get(item.target);
        if (!entry) continue;
        s.previewTargets.delete(item.target);
        s.previewObserver.unobserve(item.target);
        if (item.target.isConnected) loadAnswerPreview(s, entry);
      }
    }, { rootMargin: '0px 0px 240px 0px' });    const nav = s.nav = node('nav', 'zf-nav');
    nav.setAttribute('aria-label', '关注动态视图');
    const fixed = node('div', 'zf-fixed');
    s.defaults = button('zf-mode', '默认', () => select(s, defaultView));
    const modes = s.modes = node('div', 'zf-view-switch');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', '账号显示方式');
    s.singleMode = viewButton(s, false, '账号动态', 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM2.5 18v-1a4 4 0 0 1 4-4h3a4 4 0 0 1 4 4v1Z', '0 2 16 18');
    s.groupModeButton = viewButton(s, true, '分组动态', 'M7.5 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM2.5 17.5v-1A3.5 3.5 0 0 1 6 13h3a3.5 3.5 0 0 1 3.5 3.5v1ZM13 5.3a2.5 2.5 0 1 1 0 4.4M15 13h1a3.5 3.5 0 0 1 3.5 3.5v1H16', '0 2 22 18');
    modes.append(s.singleMode, s.groupModeButton);
    modes.hidden = true;
    fixed.append(s.defaults);

    const rail = node('div', 'zf-rail');
    s.strip = node('div', 'zf-strip');
    s.strip.id = 'zf-follow-accounts';
    s.strip.setAttribute('role', 'group');
    s.strip.setAttribute('aria-label', '已关注账号');
    s.loadAll = button('zf-load-accounts', '加载全部账号', () => loadRoster(s));
    s.loadAll.hidden = true;
    s.strip.append(s.loadAll);
    s.strip.addEventListener('wheel', event => {
      if (event.ctrlKey || event.deltaX || !event.deltaY) return;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? s.strip.clientWidth : 1);
      const limit = s.strip.scrollWidth - s.strip.clientWidth;
      if (delta < 0 ? s.strip.scrollLeft <= 0 : s.strip.scrollLeft >= limit - 1) return;
      event.preventDefault();
      s.strip.scrollLeft += delta;
    }, { passive: false });
    s.status = node('div', 'zf-account-status');
    s.status.setAttribute('role', 'status');
    s.retry = button('zf-text-button', '重试', () => loadRecent(s));
    s.status.append(s.retry);
    s.prev = button('zf-arrow zf-prev', '‹', () => shift(s, -1));
    s.next = button('zf-arrow zf-next', '›', () => shift(s, 1));
    for (const [arrow, label] of [[s.prev, '向左浏览账号'], [s.next, '向右浏览账号']]) {
      arrow.setAttribute('aria-label', label);
      arrow.setAttribute('aria-controls', s.strip.id);
    }
    s.strip.addEventListener('scroll', () => arrows(s), { passive: true });
    s.resize = new ResizeObserver(() => arrows(s));
    s.resize.observe(s.strip);
    rail.append(s.strip, s.status, s.prev, s.next);
    nav.append(fixed, rail, modes);

    s.panel = node('section', 'zf-panel');
    s.panel.setAttribute('aria-label', '筛选后的关注动态');
    s.articles = node('div', 'zf-articles');
    s.empty = node('div', 'zf-empty');
    s.empty.setAttribute('role', 'status');
    s.footer = node('div', 'zf-footer');
    s.message = node('span', 'zf-message');
    s.message.setAttribute('role', 'status');
    s.more = button('zf-more', '', () => more(s));
    s.openProfile = node('a', 'zf-profile-link', '在知乎打开主页');
    s.openProfile.target = '_blank';
    s.openProfile.rel = 'noopener noreferrer';
    s.footer.append(s.message, s.openProfile, s.more);
    s.panel.append(s.articles, s.empty, s.footer);
    s.bottomObserver = new IntersectionObserver(entries => {
      if (session !== s || !s.autoEnabled || !entries.at(-1)?.isIntersecting) return;
      more(s);
    }, { rootMargin: '0px 0px 100px 0px' });


    feed.before(nav, s.panel);
    return s;
  }

  function shift(s, direction) {
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    s.strip.scrollBy({ left: direction * Math.max(88, s.strip.clientWidth * .75), behavior });
  }

  function arrows(s) {
    const left = s.strip.scrollLeft > 1;
    const right = s.strip.scrollLeft + s.strip.clientWidth < s.strip.scrollWidth - 1;
    s.prev.hidden = !left;
    s.next.hidden = !right;
    s.strip.classList.toggle('zf-can-left', left);
    s.strip.classList.toggle('zf-can-right', right);
  }

  function syncAccounts(s) {
    const active = document.activeElement;
    const available = s.groupMode ? s.groups : s.roster;
    if (s.view !== defaultView && !available.has(s.view)) s.view = defaultView;
    const order = [];
    for (const [key, person] of available) {
      let entry = s.actorButtons.get(key);
      if (!entry) {
        const item = node('div', 'zf-account');
        const control = button('zf-person', '', () => select(s, key));
        const pin = button('zf-pin-account', '', () => togglePin(s, key));
        const svgNamespace = 'http://www.w3.org/2000/svg';
        const icon = document.createElementNS(svgNamespace, 'svg');
        icon.setAttribute('viewBox', '0 0 20 20');
        icon.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(svgNamespace, 'path');
        path.setAttribute('d', 'M7 3h6m-5 0v4l-3 3v2h10v-2l-3-3V3m-2 9v5');
        icon.append(path);
        pin.append(icon);
        item.append(control, pin);
        entry = { item, control, pin, person: null };
        s.actorButtons.set(key, entry);
      }
      if (person !== entry.person) {
        entry.person = person;
        entry.control.replaceChildren(portrait(person), node('span', 'zf-name', person.name));
        entry.control.title = person.name + ' (@' + key + ')';
      }
      if (!entry.control.hasAttribute('aria-pressed')) entry.control.setAttribute('aria-pressed', 'false');
      const pinned = (s.groupMode ? s.groupPinnedKeys : s.pinnedKeys).has(key);
      entry.pin.hidden = false;
      entry.pin.setAttribute('aria-label', '置顶 ' + person.name);
      entry.pin.setAttribute('aria-pressed', String(pinned));
      order.push(entry.item);
    }
    for (const [key, entry] of s.actorButtons) {
      if (!available.has(key)) {
        if (entry.item.contains(active)) s.defaults.focus({ preventScroll: true });
        entry.item.remove();
        s.actorButtons.delete(key);
      }
    }
    order.push(s.loadAll);
    let cursor = s.strip.firstElementChild;
    for (const item of order) {
      if (item !== cursor) {
        if (item.parentElement === s.strip && s.strip.moveBefore) s.strip.moveBefore(item, cursor);
        else s.strip.insertBefore(item, cursor);
      }
      cursor = item.nextElementSibling;
    }
    if (s.strip.contains(active) && document.activeElement !== active) active.focus({ preventScroll: true });
    s.loadAll.disabled = s.allState === 'loading';
    s.loadAll.hidden = s.groupMode || s.recent.length < recentLimit || s.allState === 'complete';
    s.loadAll.textContent = s.allState === 'loading' ? '正在加载全部账号…'
      : s.allState === 'error' ? '重试加载全部账号' : '加载全部账号';
    s.loadAll.title = s.rosterError || '';
    s.status.hidden = s.groupMode ? available.size > 0
      : (s.recentState === 'complete' || s.allState === 'complete') && available.size > 0;
    if (!s.status.hidden) {
      const text = s.groupMode ? '请在扩展设置中创建关注分组'
        : s.allState === 'complete' ? '暂无关注账号'
        : s.recentState === 'loading' ? '正在读取近期账号…'
        : s.recentState === 'error' ? '近期账号读取失败' : '暂无近期账号';
      if (s.accountStatus !== text) {
        s.accountStatus = text;
        s.status.replaceChildren(document.createTextNode(text), s.retry);
      }
    }
    s.retry.hidden = s.groupMode || s.recentState !== 'error' || s.allState === 'complete';
    arrows(s);
  }

  function viewButton(s, group, label, pathData, viewBox) {
    const control = button('zf-view-icon', '', () => {
      if (s.groupMode === group) return;
      s.groupMode = group;
      s.strip.scrollLeft = 0;
      select(s, defaultView);
      syncMode(s);
    });
    const namespace = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(namespace, 'svg');
    const path = document.createElementNS(namespace, 'path');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', pathData);
    svg.append(path);
    control.append(svg);
    control.title = label;
    control.setAttribute('aria-label', label);
    return control;
  }

  function syncMode(s) {
    s.modes.hidden = !s.groupsEnabled;
    s.singleMode.setAttribute('aria-pressed', String(!s.groupMode));
    s.groupModeButton.setAttribute('aria-pressed', String(s.groupMode));
    s.strip.setAttribute('aria-label', s.groupMode ? '关注分组' : '已关注账号');
    s.syncedRoster = null;
    render(s);
  }

  function syncSelection(s) {
    if (s.selectedView === s.view) return;
    const previous = s.actorButtons.get(s.selectedView)?.control;
    const current = s.actorButtons.get(s.view)?.control;
    previous?.setAttribute('aria-pressed', 'false');
    current?.setAttribute('aria-pressed', 'true');
    const native = s.view === defaultView;
    s.defaults.setAttribute('aria-pressed', String(native));
    s.feed.classList.toggle('zf-native-hidden', !native);
    s.panel.hidden = native;
    s.selectedView = s.view;
  }

  function resetAnswerPreviews(s) {
    s.previewObserver?.disconnect();
    s.previewTargets?.clear();
  }

  function loadAnswerPreview(s, entry) {
    if (!entry || entry.type !== 'answer' || entry.excerpt || entry.previewPending || entry.previewTried) return;
    entry.previewPending = true;
    data.answerPreview(entry, s.abort.signal).then(text => {
      if (text) entry.excerpt = text;
      entry.previewTried = true;
    }).catch(() => {
      if (!s.abort.signal.aborted) entry.previewTried = true;
    }).finally(() => {
      entry.previewPending = false;
      if (session !== s) return;
      const card = [...s.articles.children].find(item => item.dataset.entryKey === entry.key);
      card?.remove();
      s.rendered = null;
      render(s);
    });
  }
  function bodyImage(src, alt, className, original = '') {
    const view = button('zf-card-body-image-button', '', () => ZFLightActions.openImage(src, original, '正文图片'));
    view.setAttribute('aria-label', '查看原图：' + alt);
    const image = node('img', className);
    image.alt = alt;
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => {
      view.dataset.failed = 'true';
      view.hidden = true;
    }, { once: true });
    image.src = src;
    view.append(image);
    return view;
  }

  function renderBody(entry, isPin, s) {
    const block = node('div', 'zf-body');
    const excerpt = node('p', 'zf-card-text zf-card-text-preview', entry.excerpt);
    if (entry.excerpt) block.append(excerpt);
    let previewStatus;
    if (entry.type === 'answer' && !entry.excerpt) {
      const text = entry.previewPending ? '正在读取回答摘要…'
        : entry.previewTried ? '回答摘要暂不可用' : '加载回答摘要…';
      previewStatus = node('p', 'zf-card-text zf-card-text-preview zf-answer-preview-status', text);
      block.append(previewStatus);
      if (!entry.previewPending && !entry.previewTried) {
        s.previewTargets.set(previewStatus, entry);
        s.previewObserver.observe(previewStatus);
      }
    }
    const isRemote = ['answer', 'p', 'question'].includes(entry.type);
    const preview = ZFRichContent.imageUrl(entry.previewImage);
    const thumbnail = preview ? bodyImage(preview, '内容配图', 'zf-card-body-preview', entry.previewOriginal) : null;
    if (thumbnail) block.append(thumbnail);
    if (!isRemote && entry.excerpt.length <= 150 && entry.excerpt.split('\n').length <= 3) {
      excerpt.classList.remove('zf-card-text-preview');
      return block;
    }
    let full;
    let expanded = false;
    const content = node('div', 'zf-card-body-full');
    content.id = 'zf-text-' + crypto.randomUUID();
    content.hidden = true;
    block.append(content);
    const status = node('span', 'zf-light-state');
    status.setAttribute('role', 'status');
    const expand = button('zf-light-text-button zf-expand-text', isPin ? '展开想法' : '展开全文', async () => {
      if (expanded) {
        expanded = false;
        excerpt.hidden = false;
        if (previewStatus) previewStatus.hidden = false;
        if (thumbnail) thumbnail.hidden = thumbnail.dataset.failed === 'true';
        content.hidden = true;
        expand.textContent = isPin ? '展开想法' : '展开全文';
        expand.setAttribute('aria-expanded', 'false');
        return;
      }
      expand.disabled = true;
      status.textContent = '';
      try {
        if (!full) {
          full = await ZFLightApi.body(entry);
          content.append(...full.flatMap(part => {
            if (typeof part.text === 'string') return [node('p', 'zf-card-text', part.text)];
            const src = ZFRichContent.imageUrl(part.src);
            return src ? [bodyImage(src, part.alt || '正文配图', 'zf-card-body-image', ZFRichContent.imageUrl(part.original))] : [];
          }));
        }
        expanded = true;
        excerpt.hidden = true;
        if (previewStatus) previewStatus.hidden = true;
        content.hidden = false;
        if (thumbnail && content.querySelector('img')) thumbnail.hidden = true;
        expand.textContent = '收起';
        expand.setAttribute('aria-expanded', 'true');
      } catch (error) {
        status.textContent = isRemote ? error.message + '，可点击标题查看原文' : error.message;
        expand.textContent = '重试展开';
      } finally {
        expand.disabled = false;
      }
    });
    expand.setAttribute('aria-controls', content.id);
    expand.setAttribute('aria-expanded', 'false');
    block.append(expand, status);
    return block;
  }

  function renderCard(entry, member, s) {
    const who = { ...entry.actor, avatar: member?.avatar || entry.actor.avatar };
    const article = node('article', 'zf-card');
    const line = node('div', 'zf-byline');
    const actor = node('span', 'zf-action');
    actor.append(profile(who), document.createTextNode(' ' + entry.action));
    const avatarLink = profile(who);
    avatarLink.className = 'zf-portrait-link';
    avatarLink.setAttribute('aria-label', '打开 ' + who.name + ' 的知乎主页');
    avatarLink.replaceChildren(portrait(who));
    line.append(avatarLink, actor);
    if (entry.time || entry.relative) {
      const time = node('time', 'zf-time', entry.time ? dates.format(entry.time) : entry.relative);
      if (entry.time) time.dateTime = new Date(entry.time).toISOString();
      line.append(time);
    }
    article.append(line);

    const isPin = entry.type === 'pin';
    const original = node('a', isPin && !entry.title ? 'zf-pin-source' : 'zf-title',
      entry.title || (isPin ? '查看原想法' : '查看原文'));
    original.href = entry.url;
    original.target = '_blank';
    original.rel = 'noopener noreferrer';
    if (!isPin || entry.title) article.append(original);
    const types = { answer: '回答', p: '文章', pin: '想法', zvideo: '视频', question: '问题' };
    if (entry.author) article.append(node('div', 'zf-author', (types[entry.type] || '内容') + '作者：' + entry.author));
    if (entry.excerpt || entry.previewImage || ['answer', 'p'].includes(entry.type)) article.append(renderBody(entry, isPin, s));
    if (isPin && !entry.title) article.append(original);
    article.append(ZFLightActions.render(entry));
    return article;
  }

  function render(s) {
    if (session !== s) return;
    if (s.syncedRoster !== s.roster) {
      s.syncedRoster = s.roster;
      syncAccounts(s);
    }
    syncSelection(s);
    const native = s.view === defaultView;
    if (native) {
      watchBottom(s, false);
      return;
    }

    const group = s.groupMode && s.groups.get(s.view);
    const profileState = group ? s.groupFeeds.get(s.view) : s.profiles.get(s.view);
    const rows = [...(profileState?.entries.values() || [])];
    rows.sort((a, b) => b.time - a.time);
    s.empty.hidden = rows.length > 0;
    s.empty.toggleAttribute('data-loading', Boolean(profileState?.loading));
    s.empty.textContent = profileState?.loading ? '正在加载动态…'
      : group && !group.members.length ? '分组暂无成员，请到已关注账号的主页添加'
      : group ? (profileState?.error || profileState?.failed ? '分组动态暂不可用' : '分组暂无可显示的动态') : '主页当前可读取范围内暂无动态';
    const display = rows.slice(0, s.max);
    const stamp = JSON.stringify(display.map(entry => [entry.key, s.roster.get(entry.actor.key)?.avatar]));
    if (stamp !== s.rendered) {
      s.rendered = stamp;
      const past = new Map([...s.articles.children].map(card => [card.dataset.entryKey, card]));
      let cursor = s.articles.firstElementChild;
      for (const entry of display) {
        const card = past.get(entry.key) || renderCard(entry, s.roster.get(entry.actor.key), s);
        card.dataset.entryKey = entry.key;
        past.delete(entry.key);
        if (card !== cursor) {
          if (card.isConnected && s.articles.moveBefore) s.articles.moveBefore(card, cursor);
          else s.articles.insertBefore(card, cursor);
        }
        cursor = card.nextElementSibling;
      }
      for (const card of past.values()) {
        card.remove();
      }
    }
    s.hasLocalMore = rows.length > s.max;
    s.openProfile.href = '/people/' + s.view;
    const selectedIds = group
      ? [...s.groupActivityTypes, ...s.groupMixedActivityTypes]
      : [...s.singleActivityTypes, ...s.singleMixedActivityTypes];
    const selectedLabel = ZFActivityScope.categories.filter(category => selectedIds.includes(category.id));
    const typeLabel = selectedLabel.length === 1 ? selectedLabel[0].label : '所选动态';
    s.message.textContent = profileState?.error
      ? profileState.error + '，请重试'
      : profileState?.failed ? profileState.failed + ' 个账号的动态未完全加载，可重试'
      : profileState?.paused ? (group ? '已暂停扫描部分账号，可继续查找更早的动态。'
        : '连续多页没有' + typeLabel + '，已暂停扫描。可继续查找更早的动态。') : '';
    s.message.hidden = !s.message.textContent;
    s.openProfile.hidden = Boolean(group) || !profileState?.error;
    s.more.disabled = Boolean(profileState?.loading);
    s.more.hidden = Boolean(profileState?.ended && !s.hasLocalMore || profileState?.loading && !rows.length);
    s.footer.hidden = s.message.hidden && s.openProfile.hidden && s.more.hidden;
    s.more.textContent = profileState?.loading ? '加载中…' : profileState?.error || profileState?.failed ? '重试'
      : profileState?.paused ? '继续查找'
      : s.hasLocalMore ? '显示更多' : '加载更多';
    watchBottom(s, rows.length > 0 && Boolean(profileState?.started)
      && !profileState.loading && !profileState.error && !profileState.failed && !profileState.paused
      && (!profileState.ended || s.hasLocalMore));
  }

  function watchBottom(s, enabled) {
    if (s.autoEnabled === enabled) return;
    s.autoEnabled = enabled;
    s.bottomObserver.disconnect();
    if (enabled) s.bottomObserver.observe(s.footer);
  }

  function rebuildRoster(s) {
    if (session !== s) return;
    const fullById = new Map([...s.full.values()].filter(person => person.id).map(person => [person.id, person]));
    const roster = new Map();
    const seenIds = new Set();
    const pinnedKeys = new Set();
    function add(candidate, pinned = false) {
      const verified = fullById.get(candidate.id) || s.full.get(candidate.key);
      if (s.allState === 'complete' && !verified) return;
      const person = verified || candidate;
      if (roster.has(person.key) || (person.id && seenIds.has(person.id))) return;
      roster.set(person.key, person);
      if (person.id) seenIds.add(person.id);
      if (pinned) pinnedKeys.add(person.key);
    }
    for (const person of s.pins) add(person, true);
    const recent = s.allState === 'idle' ? s.recent.slice(0, recentLimit) : s.recent;
    for (const person of recent) add(person);
    for (const person of s.full.values()) add(person);
    s.roster = roster;
    s.pinnedKeys = pinnedKeys;
    render(s);
  }

  async function loadRecent(s) {
    if (s.recentState === 'loading') return;
    s.recentState = 'loading';
    rebuildRoster(s);
    try {
      s.recent = await data.recentAccounts(s.abort.signal);
      s.recentState = 'complete';
    } catch {
      s.recentState = 'error';
    } finally {
      rebuildRoster(s);
    }
  }

  function pinStorageKey(s) {
    return s.owner && storage.pinPrefix + s.owner;
  }

  function groupPinStorageKey(s) {
    return s.owner && storage.groupPinPrefix + s.owner;
  }

  function pinnedGroupKey(pin) {
    if (typeof pin?.id === 'string' && pin.id) return 'group:' + pin.id;
    return typeof pin?.key === 'string' && pin.key.startsWith('group-')
      ? 'group:' + pin.key.slice(6) : '';
  }

  function validPinnedGroup(pin) {
    const key = pinnedGroupKey(pin);
    return Boolean(key && typeof pin.name === 'string' && pin.name.trim());
  }
  function validPinnedAccount(person) {
    return person && typeof person.key === 'string' && /^(?:[\w.-]|%[\da-f]{2})+$/i.test(person.key)
      && person.key !== '.' && person.key !== '..' && typeof person.name === 'string' && person.name.trim();
  }

  function setPins(s, stored) {
    s.pins = (stored || []).filter(validPinnedAccount).map(person => ({
      key: person.key, name: person.name, id: typeof person.id === 'string' ? person.id : '',
      avatar: ZFRichContent.imageUrl(person.avatar)
    }));
    rebuildRoster(s);
  }

  function setGroupPins(s, stored) {
    s.groupPins = (stored || []).filter(validPinnedGroup).map(pin => ({
      key: pin.key, name: pin.name, id: typeof pin.id === 'string' ? pin.id : '', avatar: ''
    }));
    rebuildGroups(s);
  }

  function rebuildGroups(s) {
    const ordered = new Map();
    const pinnedKeys = new Set();
    for (const pin of s.groupPins) {
      const key = pinnedGroupKey(pin);
      const group = s.groups.get(key);
      if (!group || ordered.has(key)) continue;
      ordered.set(key, group);
      pinnedKeys.add(key);
    }
    for (const [key, group] of s.groups) {
      if (!ordered.has(key)) ordered.set(key, group);
    }
    s.groups = ordered;
    s.groupPinnedKeys = pinnedKeys;
    syncMode(s);
  }
  function setGroups(s, values) {
    s.groups = new Map((values || []).map(group => ['group:' + group.id, group]));
    for (const [key, state] of s.groupFeeds) {
      const group = s.groups.get(key);
      if (!group || state.members !== memberStamp(group)) {
        state.abort?.abort();
        s.groupFeeds.delete(key);
      }
    }
    rebuildGroups(s);
    if (s.groupMode && s.groups.has(s.view) && !s.groupFeeds.has(s.view)) {
      s.max = pageSize;
      loadGroup(s, s.view);
    }
  }

  async function restoreStorage(s) {
    try {
      const owner = s.owner || await data.accountOwner(s.abort.signal).catch(() => '');
      if (session !== s) return;
      if (!s.owner) s.owner = owner;
      const pinKey = pinStorageKey(s);
      const groupPinKey = groupPinStorageKey(s);
      const groupKey = storage.groupPrefix + s.owner;
      const values = await chrome.storage.local.get(['followGroups', 'singleActivityTypes', 'singleMixedActivityTypes',
        'groupActivityTypes', 'groupMixedActivityTypes', pinKey || storage.ownerKey, groupPinKey || storage.ownerKey, groupKey]);
      if (session !== s || s.owner !== owner) return;
      s.groupsEnabled = values.followGroups === true;
      const singleScope = normalizeScope(values.singleActivityTypes, values.singleMixedActivityTypes,
        Object.hasOwn(values, 'singleMixedActivityTypes'));
      const groupScope = normalizeScope(values.groupActivityTypes, values.groupMixedActivityTypes,
        Object.hasOwn(values, 'groupMixedActivityTypes'));
      s.singleActivityTypes = singleScope.top;
      s.singleMixedActivityTypes = singleScope.mixed;
      s.groupActivityTypes = groupScope.top;
      s.groupMixedActivityTypes = groupScope.mixed;
      setPins(s, values[pinKey]);
      setGroupPins(s, values[groupPinKey]);
      setGroups(s, values[groupKey]);
      if (owner) await chrome.storage.local.set({ [storage.ownerKey]: owner });
    } catch {}
  }

  async function togglePin(s, key) {
    await s.storageReady;
    const group = s.groupMode ? s.groups.get(key) : null;
    const person = group ? {
      key: 'group-' + group.id, name: group.name, id: group.id, avatar: ''
    } : s.roster.get(key);
    if (!person || session !== s || !s.owner) return;
    const control = s.actorButtons.get(key)?.pin;
    if (!control || control.disabled) return;
    const pinned = group ? s.groupPins.some(pin => pinnedGroupKey(pin) === key)
      : s.pins.some(pin => storage.sameAccount(pin, person));
    control.disabled = true;
    try {
      await storage.write(group ? 'toggleGroupPin' : 'togglePin', { owner: s.owner, person });
      if (!pinned) s.strip.scrollLeft = 0;
    } catch (error) {
      control.title = error.message;
    } finally {
      control.disabled = false;
    }
  }

  async function loadRoster(s) {
    if (s.loadAll.hidden || s.allState === 'loading') return;
    s.allState = 'loading';
    s.rosterError = '';
    rebuildRoster(s);
    const accounts = new Map();
    try {
      const owner = await data.roster(s.abort.signal, page => {
        if (session !== s) return;
        for (const account of page) {
          accounts.set(account.key, account);
          s.full.set(account.key, account);
        }
        rebuildRoster(s);
      });
      if (session !== s) return;
      if (owner && s.owner !== owner) {
        await s.storageReady;
        if (session !== s) return;
        if (s.owner) s.pins = [];
        s.owner = owner;
        s.storageReady = restoreStorage(s);
      }
      await s.storageReady;
      if (session !== s) return;
      s.full = accounts;
      s.allState = 'complete';
      const verifiedIds = new Set([...accounts.values()].map(person => person.id).filter(Boolean));
      if (s.pins.some(person => !accounts.has(person.key) && !verifiedIds.has(person.id))) {
        await storage.write('prunePins', { owner, keys: [...accounts.keys()], ids: [...verifiedIds] }).catch(() => {});
      }
    } catch (error) {
      s.allState = 'error';
      s.rosterError = error.message;
    } finally {
      rebuildRoster(s);
    }
  }

  function normalizeScope(topValue, mixedValue, mixedStored) {
    const top = ZFActivityScope.normalizeSupported(topValue);
    const mixed = ZFActivityScope.normalizeMixed(mixedStored ? mixedValue : topValue, top);
    return { top, mixed };
  }

  function usesMixed(top) {
    return ZFActivityScope.usesMixed(top);
  }

  function activitySources(actors, top, mixed) {
    return mixed
      ? actors.map(actor => ({ actor, kind: '' }))
      : actors.flatMap(actor => ZFActivityScope.normalizeSupported(top).map(kind => ({ actor, kind })));
  }

  function activityFilter(top, bottom, mixed) {
    if (!mixed) return entries => entries;
    return entries => ZFActivityScope.filter(entries, [...top, ...bottom]);
  }

  function activityPage(actor, kind, cursor, signal) {
    return kind
      ? data.typedProfileMore(actor, kind, cursor, signal)
      : data.mixedProfileMore(actor, cursor, signal);
  }

  function newProfileState(s, actor) {
    const mixed = usesMixed(s.singleActivityTypes);
    const feed = ZFGroupFeed.create(
      activitySources([actor], s.singleActivityTypes, mixed),
      activityPage,
      activityFilter(s.singleActivityTypes, s.singleMixedActivityTypes, mixed)
    );
    return { ...feed, started: true, target: s.max };
  }

  function select(s, view) {
    resetAnswerPreviews(s);
    if (s.view === view) return;
    s.groupFeeds.get(s.view)?.abort?.abort();
    s.profiles.get(s.view)?.abort?.abort();
    s.view = view;
    s.max = pageSize;
    if (view === defaultView) {
      render(s);
    } else if (s.groupMode) {
      const state = s.groupFeeds.get(view);
      if (!state || (!state.loading && !state.error && !state.failed && !state.ended && !state.paused
        && state.entries.size < s.max)) loadGroup(s, view);
      else render(s);
    } else {
      const state = s.profiles.get(view);
      if (!state || (!state.loading && !state.error && !state.ended && !state.paused
        && state.entries.size < s.max)) loadProfile(s, view);
      else render(s);
    }
    if (s.nav.getBoundingClientRect().top < 52) s.nav.scrollIntoView({ block: 'start' });
  }

  async function loadProfile(s, key) {
    const actor = s.roster.get(key);
    if (!actor) return;
    let state = s.profiles.get(key);
    if (!state) {
      state = newProfileState(s, actor);
      s.profiles.set(key, state);
    }
    if (state.loading || state.ended) return;
    const abort = state.abort = new AbortController();
    const signal = AbortSignal.any([s.abort.signal, abort.signal]);
    state.target = Math.max(state.target || s.max, s.max);
    state.loading = true;
    state.error = '';
    state.paused = false;
    const active = () => session === s && !s.groupMode && s.view === key && s.profiles.get(key) === state;
    render(s);
    try {
      const result = await state.append(state.target, active, signal);
      state.ended = result.ended;
      state.paused = result.paused;
    } catch (error) {
      if (!signal.aborted) state.error = error.message;
    } finally {
      state.loading = false;
      state.abort = undefined;
      if (active()) {
        s.max = Math.max(s.max, state.target);
        if (abort.signal.aborted && !s.abort.signal.aborted) loadProfile(s, key);
        else render(s);
      }
    }
  }

  function memberStamp(group) {
    return JSON.stringify(group.members.map(person => [person.key, person.id]));
  }

  function newGroupState(s, group) {
    const top = s.groupActivityTypes;
    const extra = s.groupMixedActivityTypes;
    const mixed = top.length > 1;
    const feed = ZFGroupFeed.create(
      activitySources(group.members, top, mixed),
      activityPage,
      activityFilter(top, extra, mixed),
      { allowPartial: true, fallbackKinds: mixed && !extra.length ? top : [] }
    );
    return { ...feed, members: memberStamp(group), started: true, target: s.max };
  }

  async function loadGroup(s, key) {
    const group = s.groups.get(key);
    if (!group) return;
    let state = s.groupFeeds.get(key);
    if (!state) {
      state = newGroupState(s, group);
      s.groupFeeds.set(key, state);
    }
    if (state.loading || state.ended) return;
    const abort = state.abort = new AbortController();
    const signal = AbortSignal.any([s.abort.signal, abort.signal]);
    state.target = Math.max(state.target || s.max, s.max);
    state.loading = true;
    state.error = '';
    state.paused = false;
    const active = () => session === s && s.groupMode && s.view === key && s.groupFeeds.get(key) === state;
    render(s);
    try {
      const result = await state.append(state.target, active, signal);
      state.ended = result.ended;
      state.paused = result.paused;
      state.failed = result.failed;
    } catch (error) {
      if (!signal.aborted) state.error = error.message;
    } finally {
      state.loading = false;
      state.abort = undefined;
      if (active()) {
        s.max = Math.max(s.max, state.target);
        if (abort.signal.aborted && !s.abort.signal.aborted) loadGroup(s, key);
        else render(s);
      }
    }
  }

  function more(s) {
    if (s.view === defaultView) return;
    const state = s.groupMode ? s.groupFeeds.get(s.view) : s.profiles.get(s.view);
    if (state?.loading) return;
    if (s.groupMode && state?.failed) {
      loadGroup(s, s.view);
      return;
    }
    if (s.hasLocalMore) {
      s.max += pageSize;
      render(s);
      return;
    }
    if (state?.ended) return;
    if (state && state.entries.size >= state.target) s.max += pageSize;
    if (s.groupMode) loadGroup(s, s.view);
    else loadProfile(s, s.view);
  }

  function dispose() {
    if (!session) return;
    const s = session;
    session = null;
    s.abort.abort();
    s.resize.disconnect();
    s.bottomObserver.disconnect();
    resetAnswerPreviews(s);
    s.feed.classList.remove('zf-native-hidden');
    for (const element of [s.nav, s.panel]) element.remove();
  }

  function locate() {
    const main = document.querySelector('.Topstory-mainColumn');
    const quick = main?.querySelector('.WriteArea');
    if (!quick || !['提问题', '写回答', '写文章', '发视频'].every(label => quick.textContent.includes(label))) return null;
    const list = main.querySelector('#TopstoryContent, .Topstory-content, .Topstory-follow');
    let feed = list;
    while (feed && feed.parentElement !== quick.parentElement && feed.parentElement !== main) {
      feed = feed.parentElement;
    }
    if (!feed || feed.contains(quick) || feed.parentElement !== quick.parentElement
      || !(quick.compareDocumentPosition(feed) & Node.DOCUMENT_POSITION_FOLLOWING)) return null;
    return { quick, feed };
  }

  function mounted(s) {
    return s.nav.isConnected && s.feed.isConnected && s.quick.isConnected;
  }

  function reconcile() {
    scheduled = false;
    if (!atFollowPage()) {
      dispose();
      return;
    }
    if (session && !mounted(session)) dispose();
    if (!session) {
      const position = locate();
      if (!position) return;
      session = mount(position.quick, position.feed);
      session.storageReady = restoreStorage(session);
      loadRecent(session);
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(reconcile);
  }

  const pageObserver = new MutationObserver(() => {
    if (!session || !mounted(session)) schedule();
  });
  function routeChanged() {
    if (atFollowPage()) pageObserver.observe(document.body, { childList: true, subtree: true });
    else pageObserver.disconnect();
    schedule();
  }
  window.addEventListener('popstate', routeChanged);
  window.addEventListener('hashchange', routeChanged);
  chrome.storage.onChanged.addListener((changes, area) => {
    const s = session;
    if (area !== 'local' || !s) return;
    if (changes.singleActivityTypes || changes.singleMixedActivityTypes) {
      const topValue = changes.singleActivityTypes ? changes.singleActivityTypes.newValue : s.singleActivityTypes;
      const mixedValue = changes.singleMixedActivityTypes
        ? changes.singleMixedActivityTypes.newValue : s.singleMixedActivityTypes;
      const scope = normalizeScope(topValue, mixedValue, true);
      s.singleActivityTypes = scope.top;
      s.singleMixedActivityTypes = scope.mixed;
      for (const state of s.profiles.values()) state.abort?.abort();
      s.profiles.clear();
      s.rendered = null;
      if (!s.groupMode && s.view !== defaultView) {
        s.max = pageSize;
        loadProfile(s, s.view);
      } else render(s);
    }
    if (changes.groupActivityTypes || changes.groupMixedActivityTypes) {
      const topValue = changes.groupActivityTypes ? changes.groupActivityTypes.newValue : s.groupActivityTypes;
      const mixedValue = changes.groupMixedActivityTypes
        ? changes.groupMixedActivityTypes.newValue : s.groupMixedActivityTypes;
      const scope = normalizeScope(topValue, mixedValue, true);
      s.groupActivityTypes = scope.top;
      s.groupMixedActivityTypes = scope.mixed;
      for (const state of s.groupFeeds.values()) state.abort?.abort();
      s.groupFeeds.clear();
      s.rendered = null;
      if (s.groupMode && s.view !== defaultView) {
        s.max = pageSize;
        loadGroup(s, s.view);
      } else render(s);
    }
    if (changes.followGroups) {
      s.groupsEnabled = changes.followGroups.newValue === true;
      if (!s.groupsEnabled && s.groupMode) {
        s.groupMode = false;
        select(s, defaultView);
        for (const state of s.groupFeeds.values()) state.abort?.abort();
        s.groupFeeds.clear();
      }
      syncMode(s);
    }
    const groups = changes[storage.groupPrefix + s.owner];
    if (groups) setGroups(s, groups.newValue);
    const groupPins = changes[groupPinStorageKey(s)];
    if (groupPins) setGroupPins(s, groupPins.newValue);
    const pins = changes[pinStorageKey(s)];
    if (pins) setPins(s, pins.newValue);
  });
  if (window.navigation) window.navigation.addEventListener('currententrychange', routeChanged);
  else {
    let previousPath = location.pathname;
    setInterval(() => {
      if (location.pathname === previousPath) return;
      previousPath = location.pathname;
      routeChanged();
    }, 500);
  }
  routeChanged();
})();


























