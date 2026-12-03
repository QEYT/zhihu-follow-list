(() => {
  'use strict';

  const data = globalThis.ZhihuFollowData;
  const defaultView = Symbol('default');
  const pageSize = 24;
  const recentLimit = 10;
  const cardsSelector = '.TopstoryItem';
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
      feedEntries: new Map(), profiles: new Map(), actorButtons: new Map(), parsed: new WeakSet(),
      abort: new AbortController(), recent: [], pins: [], full: new Map(),
      recentState: 'idle', allState: 'idle', owner: data.ownToken()
    };
    const nav = s.nav = node('nav', 'zf-nav');
    nav.setAttribute('aria-label', '关注动态视图');
    const fixed = node('div', 'zf-fixed');
    s.defaults = button('zf-mode', '默认', () => select(s, defaultView));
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
    nav.append(fixed, rail);

    s.panel = node('section', 'zf-panel');
    s.panel.setAttribute('aria-label', '筛选后的关注动态');
    s.notice = node('div', 'zf-notice');
    s.notice.setAttribute('role', 'status');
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
    s.panel.append(s.notice, s.articles, s.empty, s.footer);
    s.bottomObserver = new IntersectionObserver(entries => {
      if (session !== s || !s.autoEnabled || !entries.at(-1)?.isIntersecting) return;
      more(s);
    }, { rootMargin: '0px 0px 100px 0px' });
    s.feedObserver = new MutationObserver(changes => {
      const cards = new Set();
      for (const mutation of changes) {
        const ancestor = (mutation.target.nodeType === Node.ELEMENT_NODE
          ? mutation.target : mutation.target.parentElement)?.closest(cardsSelector);
        if (ancestor) {
          if (!s.parsed.has(ancestor)) cards.add(ancestor);
          continue;
        }
        for (const child of mutation.addedNodes) {
          if (child.nodeType !== Node.ELEMENT_NODE) continue;
          if (child.matches(cardsSelector)) cards.add(child);
          else for (const card of child.querySelectorAll(cardsSelector)) cards.add(card);
        }
      }
      if (collect(s, cards) && s.profiles.get(s.view)?.error) render(s);
    });
    s.feedObserver.observe(feed, { childList: true, characterData: true, subtree: true });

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
    const available = s.roster;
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
      const pinned = s.pinnedKeys.has(key);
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
    s.loadAll.hidden = s.recent.length < recentLimit || s.allState === 'complete';
    s.loadAll.textContent = s.allState === 'loading' ? '正在加载全部账号…'
      : s.allState === 'error' ? '重试加载全部账号' : '加载全部账号';
    s.loadAll.title = s.rosterError || '';
    s.status.hidden = (s.recentState === 'complete' || s.allState === 'complete') && available.size > 0;
    if (!s.status.hidden) {
      const text = s.allState === 'complete' ? '暂无关注账号'
        : s.recentState === 'loading' ? '正在读取近期账号…'
        : s.recentState === 'error' ? '近期账号读取失败' : '暂无近期账号';
      if (s.accountStatus !== text) {
        s.accountStatus = text;
        s.status.replaceChildren(document.createTextNode(text), s.retry);
      }
    }
    s.retry.hidden = s.recentState !== 'error' || s.allState === 'complete';
    arrows(s);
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

  function renderBody(entry, isPin) {
    const block = node('div', 'zf-body');
    const excerpt = node('p', 'zf-card-text zf-card-text-preview', entry.excerpt);
    if (entry.excerpt) block.append(excerpt);
    const isRemote = ['answer', 'p', 'question'].includes(entry.type);
    const preview = ['answer', 'p'].includes(entry.type) && ZFRichContent.imageUrl(entry.previewImage);
    const thumbnail = preview ? bodyImage(preview, '内容配图', 'zf-card-body-preview') : null;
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

  function renderCard(entry, member) {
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
    if (entry.excerpt || ['answer', 'p'].includes(entry.type)) article.append(renderBody(entry, isPin));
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

    const profileState = s.profiles.get(s.view);
    const fromFollowFeed = Boolean(profileState?.error && !profileState.entries.size);
    const rows = fromFollowFeed
      ? [...(s.feedEntries.get(s.view)?.values() || [])]
      : [...(profileState?.entries.values() || [])];
    rows.sort((a, b) => b.time - a.time);
    s.notice.hidden = !fromFollowFeed;
    s.notice.textContent = fromFollowFeed ? '账号动态暂不可用，仅显示关注流中已加载的动态' : '';
    s.empty.hidden = rows.length > 0;
    s.empty.toggleAttribute('data-loading', Boolean(profileState?.loading));
    s.empty.textContent = profileState?.loading ? '正在加载动态…'
      : fromFollowFeed ? '关注流已加载范围内暂无该账号动态' : '主页当前可读取范围内暂无动态';
    const display = rows.slice(0, s.max);
    const stamp = JSON.stringify(display.map(entry => [entry.key, s.roster.get(entry.actor.key)?.avatar]));
    if (stamp !== s.rendered) {
      s.rendered = stamp;
      const past = new Map([...s.articles.children].map(card => [card.dataset.entryKey, card]));
      let cursor = s.articles.firstElementChild;
      for (const entry of display) {
        const card = past.get(entry.key) || renderCard(entry, s.roster.get(entry.actor.key));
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
    s.message.textContent = profileState?.error && !fromFollowFeed ? '暂时无法加载更多动态' : '';
    s.message.hidden = !s.message.textContent;
    s.openProfile.hidden = !profileState?.error;
    s.more.disabled = Boolean(profileState?.loading);
    s.more.hidden = Boolean(profileState?.ended && !s.hasLocalMore || profileState?.loading && !rows.length);
    s.footer.hidden = s.message.hidden && s.openProfile.hidden && s.more.hidden;
    s.more.textContent = profileState?.loading ? '加载中…' : profileState?.error ? '重试'
      : s.hasLocalMore ? '显示更多' : '加载更多';
    watchBottom(s, rows.length > 0 && Boolean(profileState?.started)
      && !profileState.loading && !profileState.error && (!profileState.ended || s.hasLocalMore));
  }

  function watchBottom(s, enabled) {
    if (s.autoEnabled === enabled) return;
    s.autoEnabled = enabled;
    s.bottomObserver.disconnect();
    if (enabled) s.bottomObserver.observe(s.footer);
  }

  function collect(s, cards) {
    let changed = false;
    for (const element of cards) {
      if (s.parsed.has(element) || !s.feed.contains(element)) continue;
      const entry = data.card(element);
      if (!entry) continue;
      s.parsed.add(element);
      if (entry.actor.key === s.owner) continue;
      let entries = s.feedEntries.get(entry.actor.key);
      if (!entries) s.feedEntries.set(entry.actor.key, entries = new Map());
      if (entries.has(entry.key)) continue;
      entries.set(entry.key, entry);
      if (entry.actor.key === s.view) changed = true;
    }
    return changed;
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
    return s.owner && 'zf-pinned-accounts:' + s.owner;
  }

  function validPinnedAccount(person) {
    return person && typeof person.key === 'string' && /^(?:[\w.-]|%[\da-f]{2})+$/i.test(person.key)
      && person.key !== '.' && person.key !== '..' && typeof person.name === 'string' && person.name.trim();
  }

  async function restorePins(s) {
    const key = pinStorageKey(s);
    if (!key) return;
    try {
      const stored = (await chrome.storage.local.get(key))[key];
      if (session !== s || !Array.isArray(stored)) return;
      const restored = stored.filter(validPinnedAccount).map(person => ({
        key: person.key, name: person.name, id: typeof person.id === 'string' ? person.id : '',
        avatar: ZFRichContent.imageUrl(person.avatar)
      }));
      if (s.pins.length) {
        s.pins.push(...restored.filter(person => !s.pins.some(pinned => sameAccount(pinned, person))));
        savePins(s);
      } else s.pins = restored;
      rebuildRoster(s);
    } catch {}
  }

  function savePins(s) {
    const key = pinStorageKey(s);
    if (key) chrome.storage?.local.set({ [key]: s.pins }).catch(() => {});
  }

  function sameAccount(left, right) {
    return left.key === right.key || Boolean(left.id && left.id === right.id);
  }

  async function togglePin(s, key) {
    await s.pinsReady;
    const person = s.roster.get(key);
    if (!person || session !== s) return;
    const index = s.pins.findIndex(pinned => sameAccount(pinned, person));
    if (index === -1) s.pins.unshift(person);
    else s.pins.splice(index, 1);
    savePins(s);
    rebuildRoster(s);
    if (index === -1) s.strip.scrollLeft = 0;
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
        await s.pinsReady;
        if (session !== s) return;
        if (s.owner) s.pins = [];
        s.owner = owner;
        s.pinsReady = restorePins(s);
      }
      await s.pinsReady;
      if (session !== s) return;
      s.full = accounts;
      s.allState = 'complete';
      const verifiedIds = new Set([...accounts.values()].map(person => person.id).filter(Boolean));
      const pins = s.pins.filter(person => accounts.has(person.key) || verifiedIds.has(person.id));
      if (pins.length !== s.pins.length) {
        s.pins = pins;
        savePins(s);
      }
    } catch (error) {
      s.allState = 'error';
      s.rosterError = error.message;
    } finally {
      rebuildRoster(s);
    }
  }

  function select(s, view) {
    if (s.view === view) return;
    s.view = view;
    s.max = pageSize;
    if (view !== defaultView && !s.profiles.has(view)) loadProfile(s, view);
    else render(s);
    if (s.nav.getBoundingClientRect().top < 52) s.nav.scrollIntoView({ block: 'start' });
  }

  async function loadProfile(s, key) {
    const actor = s.roster.get(key);
    if (!actor) return;
    let state = s.profiles.get(key);
    if (!state) {
      state = { entries: new Map(), cursor: '', started: false, ended: false };
      s.profiles.set(key, state);
    }
    if (state.loading || state.ended) return;
    state.loading = true;
    state.error = '';
    render(s);
    try {
      if (!state.started) {
        const result = await data.profileMore(actor, null, s.abort.signal);
        for (const entry of result.entries) state.entries.set(entry.key, entry);
        state.cursor = result.next;
        state.ended = !result.next;
        state.started = true;
        if (!state.entries.size && state.cursor) await extendProfile(s, actor, state);
      } else {
        await extendProfile(s, actor, state);
        if (s.view === key) s.max += pageSize;
      }
    } catch (error) {
      state.error = error.message;
    } finally {
      state.loading = false;
      render(s);
    }
  }

  async function extendProfile(s, actor, state) {
    const count = state.entries.size;
    const cursors = new Set();
    let cursor = state.cursor;
    do {
      if (cursors.has(cursor)) throw new Error('知乎主页的动态分页未能继续');
      cursors.add(cursor);
      const result = await data.profileMore(actor, cursor, s.abort.signal);
      for (const entry of result.entries) state.entries.set(entry.key, entry);
      cursor = result.next;
      state.cursor = cursor;
    } while (cursor && state.entries.size === count && cursors.size < 3);
    state.ended = !cursor;
    if (state.entries.size === count && cursor) throw new Error('该批分页没有更多可显示的动态');
  }

  function more(s) {
    if (s.view === defaultView) return;
    if (s.hasLocalMore) {
      s.max += pageSize;
      render(s);
      return;
    }
    loadProfile(s, s.view);
  }

  function dispose() {
    if (!session) return;
    const s = session;
    session = null;
    s.abort.abort();
    s.resize.disconnect();
    s.feedObserver.disconnect();
    s.bottomObserver.disconnect();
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
      collect(session, position.feed.querySelectorAll(cardsSelector));
      session.pinsReady = restorePins(session);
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






