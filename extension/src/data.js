(() => {
  'use strict';

  const origin = 'https://www.zhihu.com';
  const contentHosts = new Set(['www.zhihu.com', 'zhuanlan.zhihu.com']);
  const compact = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  const read = node => compact(node?.textContent);
  const meta = (node, key) => node?.querySelector('meta[itemprop="' + key + '"]')?.content || '';
  const timestamp = /^(?:0|1)_\d+_(\d{13})_\d+$/;

  function url(value) {
    try {
      if (!value) return null;
      const result = new URL(value, origin);
      return result.protocol === 'https:' && !result.username && !result.password ? result : null;
    } catch {
      return null;
    }
  }

  function token(value) {
    const address = url(value);
    return address?.origin === origin
      ? /^\/people\/([^/]+)\/?$/.exec(address.pathname)?.[1] || ''
      : '';
  }

  function avatar(value) {
    const address = url(value);
    return address && /(^|\.)zhimg\.com$/.test(address.hostname) ? address.href : '';
  }

  function json(text) {
    try { return JSON.parse(text); } catch { return null; }
  }

  function member(raw) {
    const key = token(origin + '/people/' + encodeURIComponent(raw?.url_token || raw?.urlToken || ''))
      || token(raw?.url);
    if (!key || !raw?.name) return null;
    return { key, id: raw.id == null ? '' : String(raw.id), name: raw.name, avatar: avatar(raw.avatar_url || raw.avatarUrl) };
  }

  function card(node) {
    const source = node.querySelector('.FeedSource-firstline');
    const link = source?.querySelector('a.UserLink-link[href*="/people/"]');
    const key = token(link?.getAttribute('href'));
    const name = read(link);
    if (!key || !name) return null;

    const byline = node.querySelector('.FeedSource-byline') || node.querySelector('.ContentItem .AuthorInfo');
    const item = node.querySelector('.ContentItem');
    const titleLink = node.querySelector('.ContentItem-title a[href], .PinItem a[href*="/pin/"]');
    const info = json(item?.getAttribute('data-zop'));
    const title = read(titleLink) || compact(info?.title);
    const rich = node.querySelector('.RichText.ztext, .RichContent-inner .RichText, .PinItem-content');
    const excerpt = read(rich).slice(0, 380);
    const previewImage = ZFRichContent.firstImage(rich) || ZFRichContent.firstImage(item?.querySelector('.RichContent-cover'));
    const address = url(titleLink?.getAttribute('href') || meta(item, 'url')
      || node.querySelector('a[href*="/answer/"], a[href*="/pin/"], a[href*="/zvideo/"]')?.getAttribute('href'));
    if (!address || !contentHosts.has(address.hostname) || (!title && !excerpt)) return null;
    address.search = '';
    address.hash = '';

    const copy = source.cloneNode(true);
    copy.querySelectorAll('.UserLink, button, svg').forEach(child => child.remove());
    const [action, relative = ''] = read(copy).split(/\s*[·•]\s*/, 2);
    if (!action) return null;
    const feed = node.querySelector('.Feed');
    const feedId = json(feed?.getAttribute('data-za-extra-module'))?.card?.feed_id || '';
    const time = Number(timestamp.exec(feedId)?.[1]) || Date.parse(source.querySelector('time')?.dateTime) || 0;
    const content = /\/(answer|p|pin|zvideo|question)\/([^/]+)\/?$/.exec(address.pathname);
    const contentKey = content ? content.slice(1).join('/') : address.href;
    return {
      key: JSON.stringify([key, action, contentKey, time || '']),
      actor: { key, name, avatar: avatar(source.querySelector('img')?.getAttribute('src')) },
      action, time, relative, title, excerpt, previewImage, url: address.href,
      author: meta(byline, 'name') || read(byline?.querySelector('.AuthorInfo-name')) || info?.authorName || '',
      type: content?.[1],
      ...actionCounts(node)
    };
  }

  function ownToken() {
    const link = document.querySelector('a.AppHeader-profileAvatar[href*="/people/"], .AppHeader-profile a[href*="/people/"]');
    const currentPageToken = token(link?.getAttribute('href'));
    if (currentPageToken) return currentPageToken;
    const state = json(document.getElementById('js-initialData')?.textContent)?.initialState;
    const current = state?.me?.id || state?.currentUser?.id;
    return member(state?.entities?.users?.[current])?.key || '';
  }

  async function recentAccounts(signal) {
    const response = await fetch('https://api.zhihu.com/moments/recent?type=raw', {
      credentials: 'include',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(9000)])
    });
    if (!response.ok) throw new Error('知乎返回 HTTP ' + response.status);
    const result = await response.json();
    if (!Array.isArray(result?.data)) throw new Error('近期账号列表格式已变更');
    const keys = new Set();
    const ids = new Set();
    const accounts = [];
    for (const row of result.data) {
      const account = member(row?.actor);
      if (!account || keys.has(account.key) || (account.id && ids.has(account.id))) continue;
      keys.add(account.key);
      if (account.id) ids.add(account.id);
      accounts.push(account);
    }
    return accounts;
  }

  async function request(path, signal) {
    const address = new URL(path, origin);
    if (address.origin !== origin) throw new Error('知乎接口地址无效');
    const response = await fetch(address, {
      credentials: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) throw new Error('知乎返回 HTTP ' + response.status);
    return response.json();
  }

  function rosterPath(owner, offset = 0) {
    return '/api/v4/members/' + owner + '/followees?limit=20&offset=' + offset;
  }

  async function apiRoster(owner, signal, publish) {
    const seen = new Set();
    let path = rosterPath(owner);
    let offset = 0;
    while (path) {
      const address = new URL(path, origin);
      if (address.origin !== origin || address.pathname !== new URL(rosterPath(owner), origin).pathname
        || seen.has(address.href)) throw new Error('关注列表分页未能继续');
      seen.add(address.href);
      const payload = await request(address, signal);
      if (!Array.isArray(payload?.data)) throw new Error('关注列表格式已变更');
      const accounts = payload.data.map(member).filter(Boolean);
      publish(accounts);
      if (accounts.length !== payload.data.length) throw new Error('部分账号缺少可识别的主页 ID');
      if (payload.paging?.is_end === true) return;
      offset += payload.data.length;
      if (payload.paging?.next) {
        const next = new URL(payload.paging.next, address);
        if (next.protocol === 'http:' && next.host === address.host) next.protocol = 'https:';
        path = next.href;
      } else if (payload.paging?.is_end === false && payload.data.length) {
        path = rosterPath(owner, offset);
      } else {
        throw new Error('知乎未提供可确认的关注列表分页信息');
      }
    }
  }

  async function roster(signal, publish) {
    const me = await request('/api/v4/me?include=url_token,name', signal);
    const owner = member(me)?.key;
    if (!owner) throw new Error('无法识别当前知乎账号');
    await apiRoster(owner, signal, publish);
    return owner;
  }

  const verbs = {
    MEMBER_VOTEUP_ANSWER: '赞同了回答', MEMBER_VOTEUP_ARTICLE: '赞同了文章',
    MEMBER_CREATE_ANSWER: '回答了问题', MEMBER_CREATE_ARTICLE: '发表了文章',
    MEMBER_CREATE_PIN: '发布了想法', MEMBER_ADD_PIN: '发布了想法',
    MEMBER_CREATE_QUESTION: '提出了问题', MEMBER_FOLLOW_QUESTION: '关注了问题',
    MEMBER_CREATE_ZVIDEO: '发布了视频', MEMBER_VOTEUP_ZVIDEO: '赞同了视频',
    MEMBER_VOTEUP_PIN: '赞同了想法', MEMBER_COLLECT_ANSWER: '收藏了回答',
    MEMBER_COLLECT_ARTICLE: '收藏了文章'
  };

  function count(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  }

  function actionCounts(row) {
    const text = read(row.querySelector('.ContentItem-actions'));
    const number = match => match ? count(Number(match[1].replaceAll(',', ''))) : undefined;
    return {
      votes: number(/赞同\s*([\d,]+)(?![\d,.万亿])/.exec(text)),
      comments: number(/([\d,]+)\s*条评论/.exec(text))
    };
  }

  function profileEvent(actor, action, time, title, excerpt, href, author, stats = {}) {
    const address = url(href);
    if (!action || !address || !contentHosts.has(address.hostname) || (!title && !excerpt)) return null;
    address.search = '';
    address.hash = '';
    const type = /\/(answer|p|pin|zvideo|question)\/[^/]+\/?$/.exec(address.pathname)?.[1];
    return {
      key: JSON.stringify([actor.key, action, address.href, Math.floor(time / 60000)]),
      actor, action, time, title, excerpt, url: address.href, author, type, ...stats
    };
  }

  function activityId(item) {
    const address = url(item?.url);
    if (address && /(^|\.)zhihu\.com$/.test(address.hostname)) {
      const id = /\/(\d+)\/?$/.exec(address.pathname)?.[1];
      if (id) return id;
    }
    const id = item?.id;
    return typeof id === 'string' && /^\d+$/.test(id) ? id : Number.isSafeInteger(id) ? String(id) : '';
  }

  function htmlText(html) {
    if (typeof html !== 'string' || !html.trim()) return '';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const element of doc.body.querySelectorAll('script, style, template')) element.remove();
    for (const element of doc.body.querySelectorAll('br, p, li, blockquote, h1, h2, h3')) element.after('\n');
    return doc.body.textContent.trim().replace(/\n{3,}/g, '\n\n');
  }

  function pinText(target) {
    if (!Array.isArray(target.content)) return htmlText(target.content) || htmlText(target.content_html);
    const paragraphs = target.content
      .filter(block => block?.type === 'text')
      .map(block => htmlText(block.content) || htmlText(block.own_text))
      .filter(Boolean);
    return paragraphs.join('\n\n') || htmlText(target.content_html);
  }

  function activityEvent(raw, actor) {
    const target = raw.target || {};
    const type = target.type;
    const id = activityId(target);
    let href;
    if (id) {
      const paths = { article: 'https://zhuanlan.zhihu.com/p/', pin: '/pin/', question: '/question/', zvideo: '/zvideo/' };
      if (Object.hasOwn(paths, type)) href = paths[type] + id;
      const questionId = activityId(target.question);
      if (type === 'answer' && questionId) href = '/question/' + questionId + '/answer/' + id;
    }
    const seconds = Number(raw.created_time || raw.created);
    const time = Number.isFinite(seconds) && seconds > 0 ? (seconds < 1e12 ? seconds * 1000 : seconds) : 0;
    const isPin = type === 'pin';
    const title = isPin ? htmlText(target.title) : htmlText(target.title) || htmlText(target.question?.title);
    const excerpt = isPin ? pinText(target)
      : (htmlText(target.excerpt) || htmlText(target.excerpt_new) || htmlText(target.content)).slice(0, 380);
    const action = typeof raw.action_text === 'string' ? compact(raw.action_text) : '';
    const votes = count(isPin ? target.like_count : target.voteup_count);
    const comments = count(target.comment_count);
    const flags = target.relationship || {};
    const voteState = String(flags.voting ?? target.voting ?? target.reaction?.relation?.vote ?? '').toLowerCase();
    const voting = ['1', 'up'].includes(voteState) ? 'up' : ['-1', 'down'].includes(voteState) ? 'down' : '';
    const liked = Boolean(flags.is_thanked ?? flags.is_liked ?? target.reaction?.relation?.liked);
    const copyable = target.is_copyable;
    const previewImage = ['answer', 'article'].includes(type) && (ZFRichContent.imageUrl(target.image_url)
      || ZFRichContent.firstImage(target.excerpt_new) || ZFRichContent.firstImage(target.excerpt)
      || ZFRichContent.firstImage(target.content));
    const articleBody = type === 'article' && target.content_need_truncated === false
      && typeof target.content === 'string' ? target.content : '';
    return profileEvent(actor, action || verbs[raw.verb], time, title || (isPin && !excerpt ? '查看原想法' : ''),
      excerpt, href, target.author?.name || '', { votes, comments, voting, liked, copyable, previewImage, articleBody });
  }

  async function profileMore(actor, cursor, signal) {
    const base = '/api/v3/moments/' + actor.key + '/activities';
    const address = new URL(cursor || base + '?limit=7&desktop=true', origin);
    if (address.origin !== origin || address.pathname !== base) throw new Error('知乎主页的动态分页地址无效');
    const payload = await request(address, signal);
    if (!Array.isArray(payload?.data) || !payload.paging) throw new Error('知乎主页未提供可读取的动态分页');
    if (payload.paging.need_force_login === true) throw new Error('知乎要求重新登录后才能继续读取主页动态');
    const finished = payload.paging.is_end === true;
    let next = null;
    if (!finished) {
      if (typeof payload.paging.next !== 'string' || !payload.paging.next.trim()) {
        throw new Error('动态接口未返回下一页地址');
      }
      const nextPage = new URL(payload.paging.next, address);
      if (nextPage.protocol === 'http:' && nextPage.host === address.host) nextPage.protocol = 'https:';
      nextPage.hash = '';
      if (nextPage.origin !== origin || nextPage.pathname !== base || nextPage.href === address.href) {
        throw new Error('动态接口返回的下一页地址无效');
      }
      next = nextPage.href;
    }
    const entries = payload.data.map(raw => activityEvent(raw, actor)).filter(Boolean);
    if (finished && payload.data.length && !entries.length) throw new Error('知乎返回的该页动态格式暂无法识别');
    return { entries, next };
  }

  globalThis.ZhihuFollowData = { card, roster, recentAccounts, ownToken, profileMore };
})();

