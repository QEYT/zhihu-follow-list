(() => {
  'use strict';
  const origin = 'https://www.zhihu.com';
  const resources = { answer: 'answers', p: 'articles', pin: 'pins', question: 'questions', zvideo: 'zvideos' };
  const bodyFields = { answers: 'content', articles: 'content', questions: 'detail' };
  const bodyCache = new Map();
  const pendingBodies = new Map();
  const bodyCacheLifetime = 10 * 60 * 1000;
  const bodyCacheLimit = 100;
  function target(entry) {
    const url = new URL(entry.url);
    const id = /\/(\d+)\/?$/.exec(url.pathname)?.[1];
    const plural = resources[entry.type];
    return id && plural ? { id, plural, singular: plural.slice(0, -1) } : null;
  }
  async function read(path, signal) {
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new Error('知乎分页地址无效');
    const timeout = AbortSignal.timeout(12000);
    const response = await fetch(url, {
      credentials: 'include', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { Accept: 'application/json' }
    });
    if (!response.ok) throw new Error('知乎返回 HTTP ' + response.status);
    return response.json();
  }

  function page(payload, path) {
    if (!Array.isArray(payload?.data)) throw new Error('知乎返回的数据暂不可读');
    let next = null;
    if (!payload.paging?.is_end && payload.paging?.next) {
      const url = new URL(payload.paging.next, origin);
      if (url.protocol === 'http:' && url.hostname === 'www.zhihu.com') url.protocol = 'https:';
      if (url.origin === origin && url.pathname === path) next = url.href;
    }
    return { entries: payload.data, next, count: payload.counts?.total ?? payload.paging?.totals };
  }

  async function body(entry) {
    const item = target(entry);
    if (!item || !bodyFields[item.plural]) return [{ text: entry.excerpt }];
    const path = '/api/v4/' + item.plural + '/' + item.id;
    const cached = bodyCache.get(path);
    if (cached) {
      bodyCache.delete(path);
      if (cached.expires > Date.now()) {
        bodyCache.set(path, cached);
        return cached.blocks;
      }
    }
    if (item.plural === 'articles' && entry.articleBody) {
      const prepared = ZFRichContent.blocks(entry.articleBody);
      if (prepared.length) return rememberBody(path, prepared);
    }
    if (!pendingBodies.has(path)) {
      const field = bodyFields[item.plural];
      const pending = read(path + '?include=' + field).then(result => {
        const markup = result?.[field];
        if (typeof markup !== 'string' || !markup.trim()) throw new Error('知乎暂未提供全文');
        const blocks = ZFRichContent.blocks(markup);
        if (!blocks.length) throw new Error('原文没有可显示的内容');
        return rememberBody(path, blocks);
      }).finally(() => pendingBodies.delete(path));
      pendingBodies.set(path, pending);
    }
    return pendingBodies.get(path);
  }

  function rememberBody(path, blocks) {
    bodyCache.delete(path);
    bodyCache.set(path, { blocks, expires: Date.now() + bodyCacheLifetime });
    if (bodyCache.size > bodyCacheLimit) bodyCache.delete(bodyCache.keys().next().value);
    return blocks;
  }

  function comments(item, sort, cursor = '', signal) {
    const path = '/api/v4/comment_v5/' + item.plural + '/' + item.id + '/root_comment';
    return read(cursor || path + '?order_by=' + sort + '&limit=10&offset=', signal)
      .then(result => page(result, path));
  }

  function replies(id, cursor = '') {
    if (!/^\d+$/.test(id)) throw new Error('评论编号无效');
    const path = '/api/v4/comment_v5/comment/' + id + '/child_comment';
    return read(cursor || path + '?limit=10&offset=&include=reply_to_author').then(result => page(result, path));
  }

  async function stickerGroups() {
    const result = await read('/api/v4/me/sticker-groups');
    if (!Array.isArray(result?.data)) throw new Error('表情分类暂不可用');
    return result.data;
  }

  async function stickers(group) {
    if (!/^\d{1,24}$/.test(group)) throw new Error('表情分类无效');
    const result = await read('/api/v4/sticker-groups/' + group);
    if (!Array.isArray(result?.data?.stickers)) throw new Error('表情包暂不可用');
    return result.data.stickers;
  }

  function collections(item, cursor = '') {
    const path = '/api/v4/collections/contents/' + item.singular + '/' + item.id;
    return read(cursor || path + '?limit=15&offset=0').then(result => page(result, path));
  }

  function write(action) {
    const channel = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const reply = event => {
        let data;
        try { data = JSON.parse(event.detail); } catch { return; }
        if (data?.channel !== channel) return;
        clearTimeout(timer);
        document.removeEventListener('zf-action-result', reply);
        if (data.ok) resolve(data.value);
        else reject(new Error(data.error || '知乎未确认该操作'));
      };
      const timer = setTimeout(() => {
        document.removeEventListener('zf-action-result', reply);
        reject(new Error('知乎请求超时，请刷新确认状态后重试'));
      }, action.operation === 'commentImage' ? 90000 : 15000);
      document.addEventListener('zf-action-result', reply);
      document.dispatchEvent(new CustomEvent('zf-action-request', { detail: JSON.stringify({ channel, ...action }) }));
    });
  }

  globalThis.ZFLightApi = { target, body, comments, replies, stickerGroups, stickers, collections, write };
})();


