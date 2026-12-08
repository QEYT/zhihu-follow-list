(() => {
  'use strict';

  const origin = 'https://www.zhihu.com';
  const contentHosts = new Set(['www.zhihu.com', 'zhuanlan.zhihu.com']);
  const contentPaths = {
    answer: /^\/(?:question\/\d+\/)?answer\/\d+\/?$/,
    article: /^\/p\/\d+\/?$/,
    pin: /^\/pin\/\d+\/?$/,
    question: /^\/question\/\d+\/?$/,
    video: /^\/zvideo\/\d+\/?$/
  };
  const canonicalPaths = {
    article: 'https://zhuanlan.zhihu.com/p/',
    pin: '/pin/',
    question: '/question/',
    video: '/zvideo/'
  };
  const compact = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  let stateScript;
  let stateText;
  let stateCache;
  let profileIndex;
  const activityCache = new Map();
  const answerPreviewCache = new Map();
  const answerPreviewLifetime = 10 * 60 * 1000;
  const answerPreviewLimit = 200;
  const activityWaiters = new Set();
  let activityRequests = 0;
  let activityRetryAt = 0;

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

  function initialState() {
    const script = document.getElementById('js-initialData');
    const text = script?.textContent;
    if (script !== stateScript || text !== stateText) {
      stateScript = script;
      stateText = text;
      stateCache = json(text)?.initialState;
      profileIndex = undefined;
    }
    return stateCache;
  }

  function profileAccount(key) {
    const users = initialState()?.entities?.users || {};
    if (!profileIndex) {
      profileIndex = new Map(Object.values(users).map(member).filter(Boolean).map(person => [person.key, person]));
    }
    return profileIndex.get(key) || null;
  }

  function ownToken() {
    const link = document.querySelector('a.AppHeader-profileAvatar[href*="/people/"], .AppHeader-profile a[href*="/people/"]');
    const currentPageToken = token(link?.getAttribute('href'));
    if (currentPageToken) return currentPageToken;
    const state = initialState();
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

  async function request(path, signal, onRateLimit) {
    const address = new URL(path, origin);
    if (address.origin !== origin) throw new Error('知乎接口地址无效');
    const response = await fetch(address, {
      credentials: 'include',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      headers: { Accept: 'application/json' }
    });
    if (response.status === 429) onRateLimit?.(response.headers.get('Retry-After'));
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
    const owner = await accountOwner(signal);
    await apiRoster(owner, signal, publish);
    return owner;
  }

  async function accountOwner(signal) {
    const me = await request('/api/v4/me?include=url_token,name', signal);
    const owner = member(me)?.key;
    if (!owner) throw new Error('无法识别当前知乎账号');
    return owner;
  }

  async function followingStatus(person, signal) {
    const result = await request('/api/v4/members/' + person.key + '?include=is_following', signal);
    const same = person.id ? String(result?.id || '') === person.id : member(result)?.key === person.key;
    return same && typeof result.is_following === 'boolean' ? result.is_following : null;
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

  function profileEvent(actor, action, time, title, excerpt, href, author, stats = {}) {
    const address = url(href);
    if (!action || !address || !contentHosts.has(address.hostname) || (!title && !excerpt && !stats.previewImage)) return null;
    address.search = '';
    address.hash = '';
    const type = /\/(answer|p|pin|zvideo|question)\/[^/]+\/?$/.exec(address.pathname)?.[1];
    const kind = stats.kind || ZFActivityScope.classify('', action);
    const identity = actor.id || actor.key;
    // Both endpoints can describe the same publication with different action text or timestamps.
    const key = Object.hasOwn(contentPaths, kind) && type
      ? [identity, kind, address.pathname.split('/').filter(Boolean).at(-1)]
      : [identity, action, address.href, Math.floor(time / 60000)];
    return {
      key: JSON.stringify(key),
      actor, action, time, title, excerpt, url: address.href, author, type,
      ...stats, kind
    };
  }

  function activityId(item) {
    const id = item?.id;
    if (typeof id === 'string' && /^\d+$/.test(id)) return id;
    if (Number.isSafeInteger(id) && id > 0) return String(id);
    const address = url(item?.url);
    if (address && /(^|\.)zhihu\.com$/.test(address.hostname)) {
      return /\/(\d+)\/?$/.exec(address.pathname)?.[1] || '';
    }
    return '';
  }

  function contentLink(type, target) {
    if (!Object.hasOwn(contentPaths, type)) return '';
    const id = activityId(target);
    if (type === 'answer') {
      const questionId = activityId(target.question);
      if (id && questionId) return '/question/' + questionId + '/answer/' + id;
    } else if (id) {
      return canonicalPaths[type] + id;
    }
    const host = type === 'article' ? 'zhuanlan.zhihu.com' : 'www.zhihu.com';
    for (const value of [target.url, target.link_url]) {
      const address = url(value);
      if (address?.host === host && contentPaths[type].test(address.pathname)) return address.href;
    }
    return '';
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

  function activityCounts(target, isPin) {
    const stats = target.reaction?.statistics;
    const relation = target.reaction?.relation;
    const flags = target.relationship || {};
    const voteState = String(flags.voting ?? target.voting ?? relation?.vote ?? '').toLowerCase();
    return {
      votes: isPin ? count(stats?.up_vote_count) ?? count(target.like_count)
        : count(target.voteup_count) ?? count(stats?.up_vote_count),
      comments: count(target.comment_count) ?? count(stats?.comment_count),
      collections: count(stats?.favorites) ?? count(target.favorite_count),
      likes: count(stats?.like_count) ?? count(target.reaction_relation?.like),
      voting: ['1', 'up'].includes(voteState) ? 'up' : ['-1', 'down'].includes(voteState) ? 'down' : '',
      liked: Boolean(relation?.liked ?? flags.is_thanked ?? flags.is_liked ?? target.reaction_relation?.liked),
      collected: typeof relation?.faved === 'boolean' ? relation.faved : undefined
    };
  }

  function activityImage(target) {
    const rich = ZFRichContent;
    const media = Array.isArray(target.content) && target.content.find(block => block?.type === 'image'
      && (rich.imageUrl(block.thumbnail) || rich.imageUrl(block.url) || rich.imageUrl(block.original_url)));
    const previewImage = rich.firstImage(target.thumbnail) || rich.imageUrl(target.image_url)
      || rich.firstImage(target.image_cover) || rich.imageUrl(media?.thumbnail) || rich.imageUrl(media?.url)
      || rich.imageUrl(media?.original_url) || rich.firstImage(target.excerpt_new) || rich.firstImage(target.excerpt)
      || rich.firstImage(target.content) || rich.firstImage(target.content_html) || rich.firstImage(target.detail);
    return { previewImage, previewOriginal: rich.imageUrl(media?.original_url) };
  }

  function activityEvent(raw, actor) {
    const target = raw.target || {};
    const type = target.type;
    const href = contentLink(type === 'zvideo' ? 'video' : type, target);
    const time = eventTime(raw.created_time || raw.created);
    const isPin = type === 'pin';
    const title = isPin ? htmlText(target.title) : htmlText(target.title) || htmlText(target.question?.title);
    const excerpt = isPin ? pinText(target)
      : (htmlText(target.excerpt) || htmlText(target.excerpt_new) || htmlText(target.content)).slice(0, 380);
    const action = typeof raw.action_text === 'string' ? compact(raw.action_text) : '';
    const kind = ZFActivityScope.classify(raw.verb, action);
    const articleBody = type === 'article' && target.content_need_truncated === false
      && typeof target.content === 'string' ? target.content : '';
    return profileEvent(actor, action || verbs[raw.verb], time, title || (isPin && !excerpt ? '查看原想法' : ''),
      excerpt, href, target.author?.name || '', {
        kind, ...activityCounts(target, isPin), ...activityImage(target), copyable: target.is_copyable, articleBody
      });
  }

  async function requestActivityPage(address, signal) {
    while (activityRequests >= 4) {
      signal.throwIfAborted();
      await new Promise(resolve => activityWaiters.add(resolve));
    }
    signal.throwIfAborted();
    if (Date.now() < activityRetryAt) {
      throw new Error('知乎请求过于频繁，请在 ' + Math.ceil((activityRetryAt - Date.now()) / 1000) + ' 秒后重试');
    }
    activityRequests += 1;
    try {
      return await request(address, signal, header => {
        const now = Date.now();
        const retryAt = /^\d+$/.test(header || '') ? now + Number(header) * 1000 : Date.parse(header);
        activityRetryAt = Math.max(activityRetryAt, Number.isFinite(retryAt) && retryAt >= now ? retryAt : now + 60_000);
      });
    } finally {
      activityRequests -= 1;
      for (const resolve of activityWaiters) resolve();
      activityWaiters.clear();
    }
  }

  async function activityPage(address, signal, decode) {
    signal.throwIfAborted();
    const cached = activityCache.get(address.href);
    if (cached?.expires > Date.now()) return decode(cached.payload);
    activityCache.delete(address.href);
    const payload = await requestActivityPage(address, signal);
    signal.throwIfAborted();
    const page = decode(payload);
    activityCache.set(address.href, { payload, expires: Date.now() + 60_000 });
    if (activityCache.size > 200) activityCache.delete(activityCache.keys().next().value);
    return page;
  }

  async function mixedProfileMore(actor, cursor, signal) {
    const base = '/api/v3/moments/' + actor.key + '/activities';
    const address = new URL(cursor || base + '?limit=7&desktop=true', origin);
    if (address.origin !== origin || address.pathname !== base) throw new Error('知乎主页的动态分页地址无效');
    return activityPage(address, signal, payload => mixedPage(payload, actor, address, base));
  }

  function mixedPage(payload, actor, address, base) {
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
    const entries = payload.data.filter(Boolean).map(raw => activityEvent(raw, actor)).filter(Boolean);
    if (finished && payload.data.length && !entries.length) throw new Error('知乎返回的该页动态格式暂无法识别');
    // Every timestamp on the unfiltered page can bound the next page.
    const times = payload.data.map(raw => eventTime(raw?.created_time || raw?.created)).filter(time => time > 0);
    return { entries, next, floor: times.length ? Math.min(...times) : undefined };
  }

  function eventTime(value) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric < 1e12 ? numeric * 1000 : numeric;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }

  // The desktop answers endpoint uses this projection to return the complete card counts.
  const answerProfileFields = [
    'data[*].is_normal,admin_closed_comment,reward_info,is_collapsed,annotation_action,annotation_detail,collapse_reason,collapsed_by,suggest_edit,comment_count,can_comment,content,editable_content,attachment,voteup_count,reshipment_settings,comment_permission,created_time,updated_time,review_info,excerpt,paid_info,reaction_instruction,is_labeled,label_info,relationship.is_authorized,voting,is_author,is_thanked,is_nothelp,reaction,vessay_info',
    'data[*].author.badge[?(type=best_answerer)].topics',
    'data[*].author.kvip_info',
    'data[*].author.vip_info',
    'data[*].question.has_publishing_draft,relationship'
  ].join(';');

  function typedEndpoints(actor) {
    const token = actor.key;
    return {
      answer: {
        path: '/api/v4/members/' + token + '/answers',
        query: 'offset=0&limit=20&sort_by=created&ws_qiangzhisafe=0&include=' + encodeURIComponent(answerProfileFields),
        action: '回答了问题'
      },
      article: {
        path: '/api/v4/members/' + token + '/articles',
        query: 'offset=0&limit=20&sort_by=created&ws_qiangzhisafe=0&include=' + encodeURIComponent(
          'data[*].comment_count,content,voteup_count,created,updated,excerpt,reaction,voting,content_need_truncated,thumbnail,image_url'),
        action: '发表了文章'
      },
      pin: {
        path: '/api/v4/v2/pins/' + token + '/moments',
        query: 'offset=0&limit=20&includes=' + encodeURIComponent('data[*].upvoted_followees,admin_closed_comment,reaction'),
        action: '发布了想法'
      },
      question: {
        path: '/api/v4/members/' + token + '/questions',
        query: 'offset=0&limit=20&ws_qiangzhisafe=0&include=' + encodeURIComponent(
          'data[*].created,answer_count,follower_count,author,admin_closed_comment,comment_count,detail,excerpt'),
        action: '提出了问题'
      },
      video: {
        path: '/api/v4/members/' + token + '/zvideos',
        query: 'offset=0&limit=20&similar_aggregation=true&include=similar_zvideo,creation_relationship,reaction_instruction,reaction',
        action: '发布了视频'
      }
    };
  }

  function typedEvent(raw, actor, kind) {
    const config = typedEndpoints(actor)[kind];
    if (!config) return null;
    const question = raw.question || {};
    let time = 0;
    let title = '';
    let excerpt = '';
    const href = contentLink(kind, raw);
    let articleBody = '';
    if (kind === 'answer') {
      time = eventTime(raw.created_time || raw.updated_time);
      title = htmlText(question.title) || htmlText(raw.title);
      excerpt = (htmlText(raw.excerpt) || htmlText(raw.excerpt_new) || htmlText(raw.content)).slice(0, 380);
    } else if (kind === 'article') {
      time = eventTime(raw.created || raw.updated);
      title = htmlText(raw.title) || htmlText(raw.excerpt_title);
      excerpt = (htmlText(raw.excerpt) || htmlText(raw.content)).slice(0, 380);
      articleBody = raw.content_need_truncated === false && typeof raw.content === 'string' ? raw.content : '';
    } else if (kind === 'pin') {
      time = eventTime(raw.created || raw.updated);
      title = htmlText(raw.excerpt_title);
      excerpt = pinText(raw).slice(0, 380);
    } else if (kind === 'question') {
      time = eventTime(raw.created || raw.updated_time);
      title = htmlText(raw.title);
      excerpt = (htmlText(raw.excerpt) || htmlText(raw.detail)).slice(0, 380);
    } else if (kind === 'video') {
      time = eventTime(raw.published_at || raw.updated_at);
      title = htmlText(raw.title);
      excerpt = (htmlText(raw.excerpt) || htmlText(raw.description)).slice(0, 380);
    }
    return profileEvent(actor, config.action, time, title, excerpt, href, raw.author?.name || actor.name, {
      kind, ...activityCounts(raw, kind === 'pin'), ...activityImage(raw), copyable: raw.is_copyable, articleBody
    });
  }

  async function answerPreview(entry, signal) {
    if (entry?.type !== 'answer' || entry.excerpt) return entry?.excerpt || '';
    const address = url(entry.url);
    const id = /\/answer\/(\d+)\/?$/.exec(address?.pathname || '')?.[1];
    if (!id) return '';
    const key = '/api/v4/answers/' + id + '?include=excerpt';
    const cached = answerPreviewCache.get(key);
    if (cached?.expires > Date.now()) return cached.text;
    const payload = await requestActivityPage(new URL(key, origin), signal);
    if (typeof payload?.excerpt !== 'string') return '';
    const text = htmlText(payload.excerpt).slice(0, 380);
    answerPreviewCache.delete(key);
    answerPreviewCache.set(key, { text, expires: Date.now() + answerPreviewLifetime });
    if (answerPreviewCache.size > answerPreviewLimit) answerPreviewCache.delete(answerPreviewCache.keys().next().value);
    return text;
  }
  async function typedProfileMore(actor, kind, cursor, signal) {
    const config = typedEndpoints(actor)[kind];
    if (!config) throw new Error('暂不支持该动态类型');
    const initial = config.path + '?' + config.query;
    const address = new URL(cursor || initial, origin);
    if (address.origin !== origin || address.pathname !== config.path) throw new Error('单类型动态分页地址无效');
    return activityPage(address, signal, payload => typedPage(payload, actor, kind, address, config.path));
  }

  function typedPage(payload, actor, kind, address, path) {
    if (!Array.isArray(payload?.data) || !payload.paging) throw new Error('该动态分页暂无法读取');
    if (payload.paging.need_force_login === true) throw new Error('知乎要求重新登录后才能读取该动态');
    let next = null;
    if (payload.paging.is_end !== true) {
      if (typeof payload.paging.next !== 'string' || !payload.paging.next.trim()) {
        throw new Error('该动态未返回下一页地址');
      }
      const nextPage = new URL(payload.paging.next, address);
      if (nextPage.protocol === 'http:' && nextPage.host === address.host) nextPage.protocol = 'https:';
      nextPage.hash = '';
      if (nextPage.origin !== origin || nextPage.pathname !== path || nextPage.href === address.href) {
        throw new Error('该动态返回了无效分页地址');
      }
      next = nextPage.href;
    }
    const entries = payload.data.filter(Boolean).map(raw => typedEvent(raw, actor, kind)).filter(Boolean);
    if (payload.data.length && !entries.length) throw new Error('该动态格式暂无法识别');
    return { entries, next };
  }

  globalThis.ZhihuFollowData = { roster, recentAccounts, ownToken, accountOwner, followingStatus, profileAccount, mixedProfileMore, typedProfileMore, answerPreview };
})();







