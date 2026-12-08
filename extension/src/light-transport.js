(() => {
  'use strict';
  let transport;
  const id = value => typeof value === 'string' && /^\d{1,24}$/.test(value);
  const kinds = { answers: 'answer', articles: 'article', pins: 'pin', questions: 'question', zvideos: 'zvideo' };
  const contentPath = /^\/(?:follow|hot|explore|people\/[^/]+(?:\/[^/]+)*|question\/\d+(?:\/answer\/\d+)?|(?:answer|pin|zvideo)\/\d+)\/?$/;

  let siteRequire;
  let seenChunks;
  let scannedChunks = 0;
  const factories = new Map();

  function siteModules() {
    const chunks = window.webpackChunkheifetz;
    if (!Array.isArray(chunks)) throw new Error('知乎操作服务尚未就绪');
    if (chunks !== seenChunks || chunks.length < scannedChunks) {
      seenChunks = chunks;
      scannedChunks = 0;
      factories.clear();
      siteRequire = undefined;
    }
    while (scannedChunks < chunks.length) {
      for (const [id, factory] of Object.entries(chunks[scannedChunks++]?.[1] || {})) {
        if (typeof factory === 'function') factories.set(id, factory);
      }
    }
    if (!siteRequire) chunks.push([['zf-action-client-' + crypto.randomUUID()], {}, require => { siteRequire = require; }]);
    return factories;
  }

  function findPeer(reference, exportName) {
    const modules = siteModules();
    const escape = input => input.split('$').join('\\$');
    for (const factory of modules.values()) {
      const text = Function.prototype.toString.call(factory);
      const request = reference.exec(text);
      if (!request) continue;
      const signature = /^function\([^,]+,[^,]+,([\w$]+)\)/.exec(text);
      if (!signature) continue;
      const dependency = new RegExp(
        '(?:var\\s+|,)' + escape(request[1]) + '=' + escape(signature[1]) + '\\((\\d+)\\)'
      ).exec(text);
      if (!dependency || !modules.has(dependency[1])) continue;
      const candidate = siteRequire?.(Number(dependency[1]))?.[exportName];
      if (typeof candidate === 'function') return candidate;
    }
    return null;
  }

  function requestClient() {
    if (transport) return transport;
    transport = findPeer(/\(0,([\w$]+)\.d\)\("https:\/\/"\.concat\([\w$.]+,"\/api\/v4\/collections\/contents\/"\)/, 'd');
    if (!transport) throw new Error('知乎网页操作接口已变更');
    return transport;
  }

  const shareTypes = {
    answer: ['/question/\\d+/answer/\\d+$', '回答'], pin: ['^/pin/\\d+$', '想法'],
    article: ['^/p/\\d+$', '文章'], question: ['^/question/\\d+$', '问题'],
    zvideo: ['^/zvideo/\\d+$', '视频']
  };
  function shareTarget(action) {
    const type = kinds[action.plural];
    if (!Object.hasOwn(kinds, action.plural) || !id(action.content) || !Object.hasOwn(shareTypes, type)) {
      throw new Error('该内容暂不支持站内分享');
    }
    const url = new URL(action.url);
    const [pattern, label] = shareTypes[type];
    if (url.origin !== (type === 'article' ? 'https://zhuanlan.zhihu.com' : location.origin)
      || !new RegExp(pattern).test(url.pathname) || !url.pathname.endsWith('/' + action.content)) {
      throw new Error('原文链接无效');
    }
    return { type, label, url };
  }

  let pinLauncher;
  function forwardToPin(action) {
    const { type, url } = shareTarget(action);
    pinLauncher ||= findPeer(/\(0,([\w$]+)\.pZ\)\(\{enableLocalDraft:!1,draft:\[\{type:"link_card_draft"/, 'pZ');
    if (!pinLauncher) throw new Error('知乎转发编辑器尚未就绪');
    return pinLauncher({
      enableLocalDraft: false,
      draft: [{ type: 'link_card_draft', url: url.href }],
      forwardFromContentId: action.content,
      forwardFromContentType: type
    });
  }

  function siteProviders() {
    const anchor = document.querySelector('.ContentItem-actions') || document.querySelector('.WriteArea');
    const key = anchor && Object.getOwnPropertyNames(anchor).find(key => /^__react(?:Fiber|InternalInstance)\$/.test(key));
    const providers = [];
    for (let fiber = anchor?.[key]; fiber; fiber = fiber.return) {
      if (fiber.type?.$$typeof === Symbol.for('react.provider')) {
        providers.push([fiber.type, fiber.memoizedProps?.value]);
      }
    }
    return providers;
  }

  const mountedDialogs = new Map();
  function mountNativeDialog(key, component, properties, providers = siteProviders()) {
    if (mountedDialogs.get(key)?.isConnected) return;
    const h = window.React?.createElement;
    const renderer = window.ReactDOM;
    if (!component || !providers.length || !h || !renderer?.render) throw new Error('知乎弹窗尚未就绪');
    const host = document.createElement('div');
    host.setAttribute('data-zf-native-dialog', key);
    mountedDialogs.set(key, host);
    document.body.append(host);
    function close() {
      renderer.unmountComponentAtNode(host);
      host.remove();
      mountedDialogs.delete(key);
    }
    const dialog = h(component, { ...properties, onClose: close });
    try {
      renderer.render(providers.reduce((child, [Provider, value]) => h(Provider, { value }, child), dialog), host);
    } catch (error) {
      host.remove();
      mountedDialogs.delete(key);
      throw error;
    }
  }

  let privateDialog;
  function openPrivateShare(action) {
    const { type, label, url } = shareTarget(action);
    privateDialog ||= findPeer(/\(0,[\w$]+\.tZ\)\(([\w$]+)\.Z,\{visible:[\w$]+,onClose:this\.handleCloseSearchFriendsModal,contentType:/, 'Z');
    mountNativeDialog('private', privateDialog, {
      visible: true, contentType: type, contentTypeName: label, contentId: action.content,
      contentTitle: typeof action.title === 'string' ? action.title.slice(0, 200) : '',
      contentUrl: url.href
    });
  }

  function findSiteExport(matches, name) {
    for (const [id, factory] of siteModules()) {
      if (matches.test(Function.prototype.toString.call(factory))) {
        const candidate = siteRequire?.(Number(id))?.[name];
        if (typeof candidate === 'function') return candidate;
      }
    }
    return null;
  }

  let nativeCollectionState;
  let nativeCollectionRelations;
  function syncNativeCollection(action) {
    const contentType = kinds[action.plural];
    if (!['answer', 'article', 'pin', 'zvideo'].includes(contentType) || !id(action.content)) return;
    const store = siteProviders().map(([, value]) => value?.store).find(value => typeof value?.dispatch === 'function');
    if (!store) return;
    const target = { contentType, contentId: action.content };
    const signature = /UPDATE_FAV_RELATED_CONTENT,UPDATE:\{update:/;
    if (id(action.collection) && typeof action.selected === 'boolean') {
      nativeCollectionRelations ||= findSiteExport(signature, 'k1');
      if (nativeCollectionRelations) {
        store.dispatch(nativeCollectionRelations({ ...target, relations: { [action.collection]: action.selected } }));
      }
    }
    if (typeof action.collected === 'boolean') {
      nativeCollectionState ||= findSiteExport(signature, 'wU');
      if (nativeCollectionState) store.dispatch(nativeCollectionState({ ...target, collected: action.collected }));
    }
  }

  let reportDialog;
  let reportAction;
  function openReport(action) {
    const target = action.operation === 'commentReport' && id(action.comment)
      ? { type: 'comment', id: action.comment } : shareTarget(action);
    const providers = siteProviders();
    const store = providers.map(([, value]) => value?.store).find(value => typeof value?.dispatch === 'function');
    reportDialog ||= findSiteExport(/\.doReport,[\w$]+=[\w$]+\.onClose,[\w$]+=[\w$]+\.urlToken/, 'default');
    reportAction ||= findSiteExport(/endpoint:"reports",method:"POST",body:.*reasonKey:/, 'Hj');
    if (!reportDialog || !reportAction || !store) throw new Error('知乎举报弹窗尚未就绪');
    mountNativeDialog('report', reportDialog, {
      type: target.type, urlToken: target.id || action.content, shown: true,
      doReport: details => store.dispatch(reportAction(details))
    }, providers);
  }

  function mediaUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      const address = value.trim();
      const url = new URL(/^(?:[\w-]+\.)+zhimg\.com\//i.test(address) ? 'https://' + address : address, location.origin);
      const imageHost = url.hostname === 'pic-private.zhihu.com' || /(^|\.)zhimg\.com$/i.test(url.hostname);
      if (!/^https?:$/.test(url.protocol) || !imageHost || url.username || url.password || url.port) return '';
      url.protocol = 'https:';
      return url.href;
    } catch {}
    return '';
  }

  function emojiCatalog() {
    const load = findPeer(/emoticonList:\(0,([\w$]+)\.YK\)\(\)/, 'YK');
    const rows = [...(load?.() || []), ...(window.zh_emoticon?.[0]?.stickers || [])];
    if (!rows.length) throw new Error('知乎表情暂不可用');
    return [...new Map(rows.map(row => ({
      title: row.title, placeholder: row.placeholder, image: mediaUrl(row.static_image_url || row.staticImageUrl)
    })).filter(row => row.image && typeof row.title === 'string' && /^\[[^\[\]\r\n]{1,24}\]$/.test(row.placeholder))
      .map(row => [row.placeholder, row])).values()];
  }

  async function uploadCommentImage(inputId) {
    if (!/^zf-media-file-[0-9a-f-]{36}$/.test(inputId || '')) throw new Error('图片选择器无效');
    const input = document.getElementById(inputId);
    const file = input?.files?.[0];
    if (!file || !/^image\/(png|jpeg|gif)$/.test(file.type)) throw new Error('请选择 PNG、JPG 或 GIF 图片');
    siteModules();
    const upload = siteRequire?.(87376)?.Ix;
    if (typeof upload !== 'function') throw new Error('知乎图片上传暂不可用');
    const result = await upload(file, { shouldRotateFromOrientation: false, source: 'comment' });
    const data = result?.remoteInfo || result?.data || result;
    const src = [data?.src, data?.original_src, data?.url].map(mediaUrl).find(Boolean);
    if (!src) throw new Error('知乎没有返回图片地址');
    return { src, width: Number(data?.data_rawwidth ?? data?.width) || 0, height: Number(data?.data_rawheight ?? data?.height) || 0 };
  }

  function options(action) {
    const { operation, plural, content, direction, selected, collection, message, reply } = action;
    if (!Object.hasOwn(kinds, plural) || !id(content)) return null;
    const route = '/api/v4/' + plural + '/' + content;
    if (operation === 'vote' && ['up', 'down', 'neutral'].includes(direction)) {
      if (plural === 'pins' && ['up', 'down'].includes(direction)) {
        return [route + '/voters/' + direction, { method: selected ? 'DELETE' : 'POST', body: { not_sync_moments: true } }];
      }
      const voting = { up: 1, down: -1, neutral: 0 }[direction];
      if (['answers', 'articles', 'zvideos'].includes(plural)) {
        return [route + '/voters', { method: 'POST', body: plural === 'answers' ? { type: direction } : { voting } }];
      }
    }
    if (operation === 'like' && ['answers', 'articles', 'pins', 'zvideos'].includes(plural)) {
      const suffix = { answers: 'thankers', articles: 'like', pins: 'likers', zvideos: 'likers' }[plural];
      return [route + '/' + suffix, {
        method: selected ? 'DELETE' : 'POST',
        ...(plural === 'pins' ? { body: { is_real_pin_like: true } } : {})
      }];
    }
    if (operation === 'collection' && id(collection)) {
      const base = '/api/v4/collections/' + collection + '/contents';
      const params = new URLSearchParams({ content_type: kinds[plural] });
      if (!selected) params.set('content_id', content);
      return [base + (selected ? '/' + content : '') + '?' + params, { method: selected ? 'DELETE' : 'POST' }];
    }
    if (operation === 'createCollection' && typeof action.title === 'string'
      && action.title.trim() && action.title.length <= 60) {
      return ['/api/v4/collections?include=updated_time,answer_count,follower_count', {
        method: 'POST', zsEncrypt: true, body: {
          title: action.title.trim(), description: '', is_public: action.public === true
        }
      }];
    }
    if (operation === 'commentLike' && id(action.comment)) {
      return ['/api/v4/comments/' + action.comment + '/like', { method: selected ? 'DELETE' : 'POST' }];
    }
    if (operation === 'commentDislike' && id(action.comment)) {
      return ['/api/v4/comment_v5/comment/' + action.comment + '/reaction/dislike', { method: selected ? 'DELETE' : 'PUT' }];
    }
    if (operation === 'commentDelete' && id(action.comment)) {
      return ['/api/v4/comment_v5/comment/' + action.comment, { method: 'DELETE' }];
    }
    if (operation === 'commentBlock' && typeof action.member === 'string' && /^[\p{L}\p{N}_-]{1,120}$/u.test(action.member)) {
      return ['/api/v4/members/' + encodeURIComponent(action.member) + '/actions/block', { method: 'POST' }];
    }
    if (operation === 'comment' && typeof message === 'string' && (message.trim() || action.image) && message.length <= 1000
      && (reply === undefined || id(reply))) {
      const escape = text => text.replace(/[&<>"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[character]));
      const encoded = escape(message).replace(/\r?\n/g, '<br>');
      let attachment = '';
      if (action.image) {
        const src = mediaUrl(action.image.src);
        if (!src) return null;
        if (id(action.image.stickerId)) {
          const title = typeof action.image.title === 'string' ? action.image.title.slice(0, 100) : '[表情]';
          attachment = '<a class="comment_sticker" href="' + escape(src) + '" data-sticker-id="' + action.image.stickerId + '">'
            + escape(title) + '</a>';
        } else {
          const type = new URL(src).pathname.endsWith('.gif') ? 'comment_gif' : 'comment_img';
          const width = Math.max(0, Number(action.image.width) || 0);
          const height = Math.max(0, Number(action.image.height) || 0);
          attachment = '<a class="' + type + '" href="' + escape(src) + '" data-width="' + width
            + '" data-height="' + height + '">[图片]</a>';
        }
      }
      return ['/api/v4/comment_v5/' + plural + '/' + content + '/comment', {
        method: 'POST', zsEncrypt: true, body: { content: encoded + attachment, ...(reply ? { reply_comment_id: reply } : {}) }
      }];
    }
    return null;
  }

  document.addEventListener('zf-action-request', async event => {
    const path = location.pathname;
    const column = location.hostname === 'zhuanlan.zhihu.com';
    if (column ? !/^\/p\/\d+\/?$/.test(path) : path !== '/' && !contentPath.test(path)) return;
    let action;
    try { action = JSON.parse(event.detail); } catch { return; }
    if (!/^[0-9a-f-]{36}$/.test(action?.channel)) return;
    const collection = ['collection', 'createCollection', 'nativeCollectionState'].includes(action.operation);
    const follow = !column && /^\/follow\/?$/.test(path);
    if (!follow && !collection) return;
    const send = result => document.dispatchEvent(new CustomEvent('zf-action-result', {
      detail: JSON.stringify({ channel: action.channel, ...result })
    }));
    if (action.operation === 'nativeCollectionState') {
      try {
        syncNativeCollection(action);
        send({ok:true});
      } catch (error) {
        send({ok:false,error:error.message});
      }
      return;
    }
    if (['emojiCatalog', 'commentImage'].includes(action.operation)) {
      try {
        const value = action.operation === 'emojiCatalog' ? emojiCatalog() : await uploadCommentImage(action.inputId);
        send({ok: true, value});
      } catch (error) {
        send({ok: false, error: error?.message || '知乎媒体操作失败'});
      }
      return;
    }
    if (['forward', 'private', 'report', 'commentReport'].includes(action.operation)) {
      try {
        if (action.operation === 'forward') await forwardToPin(action);
        else if (action.operation === 'private') openPrivateShare(action);
        else openReport(action);
        send({ok: true});
      } catch (error) {
        send({ok: false, error: error.message});
      }
      return;
    }
    const request = options(action);
    if (!request) {
      send({ok: false, error: '该内容暂不支持此操作'});
      return;
    }
    try {
      const result = await requestClient()(new URL(request[0], 'https://www.zhihu.com').href, request[1]);
      if (action.operation === 'comment' && result?.id) {
        send({ok: true, value: { id: String(result.id), content: result.content, created_time: result.createdTime,
          is_author: true, can_delete: result.canDelete ?? result.can_delete,
          author: result.author && { name: result.author.name, url_token: result.author.urlToken ?? result.author.url_token,
            avatar_url: result.author.avatarUrl ?? result.author.avatar_url } }});
      } else {
        send({ok: true});
      }
    } catch (error) {
      const message = error?.payload?.error?.message || error?.statusMessage || error?.message;
      send({ok: false, error: typeof message === 'string' ? message : '知乎没有接受这次操作'});
    }
  });
})();



