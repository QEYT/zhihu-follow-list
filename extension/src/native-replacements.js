(() => {
  'use strict';

  const flags = ['nativeImages', 'nativeFavorites'];
  const enabled = { nativeImages: false, nativeFavorites: false };
  const changed = new Set();
  const collectionTypes = { answer: 'answers', article: 'articles', pin: 'pins', zvideo: 'zvideos' };
  const isColumn = location.hostname === 'zhuanlan.zhihu.com';
  const richImages = '.RichText img, .Post-RichText img, .PinItem-content img, img.content_image, img[data-original][data-rawwidth]';
  const collectionButton = '.ContentItem-actions button:is([aria-label="收藏"],[aria-label="取消收藏"],[aria-label="已收藏"])';
  const contentPath = /^\/(?:follow|hot|explore|people\/[^/]+(?:\/[^/]+)*|question\/\d+(?:\/answer\/\d+)?|(?:answer|pin|zvideo)\/\d+)\/?$/;

  function collectionTarget(button) {
    const card = button.closest('.ContentItem, .PinItem');
    if (card) {
      let data;
      try {
        data = JSON.parse(card.getAttribute('data-zop'));
      } catch {}
      const id = typeof data?.itemId === 'string' || Number.isSafeInteger(data?.itemId) ? String(data.itemId) : '';
      if (Object.hasOwn(collectionTypes, data?.type) && /^\d{1,24}$/.test(id)) {
        const plural = collectionTypes[data.type];
        return { id, plural, singular: plural.slice(0, -1) };
      }
      const url = card.querySelector('.ContentItem-title a[href]')?.href;
      if (url) {
        const address = new URL(url);
        const match = /\/(answer|p|pin|zvideo)\/(\d+)\/?$/.exec(address.pathname);
        if (match && ['www.zhihu.com', 'zhuanlan.zhihu.com'].includes(address.hostname)) {
          return ZFLightApi.target({ url, type: match[1] });
        }
      }
      return null;
    }
    // The sticky controls of the standalone article are outside the content card.
    const match = isColumn && /^\/p\/(\d+)\/?$/.exec(location.pathname);
    if (match && button.closest('.Post-Main, .RichContent-actions')) {
      return { id: match[1], plural: 'articles', singular: 'article' };
    }
    return null;
  }

  function replace(event) {
    const path = location.pathname;
    if (isColumn ? !/^\/p\/\d+\/?$/.test(path) : path !== '/' && !contentPath.test(path)) return;
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const node = event.target;
    if (!(node instanceof Element) || node.closest('.zf-panel,.zf-light-dialog,.zf-nav')) return;
    if (enabled.nativeImages) {
      const image = node.closest(richImages);
      if (image && !image.matches('.Avatar, .sticker, .emoji')) {
        const original = ZFRichContent.imageUrl(image.getAttribute('data-original'));
        const src = original || ZFRichContent.firstImage(image);
        const link = image.closest('a[href]');
        if (src && (!link || ZFRichContent.imageUrl(link.href))) {
          event.preventDefault();
          event.stopImmediatePropagation();
          ZFLightActions.openImage(src, original, '知乎图片');
          return;
        }
      }
    }
    if (enabled.nativeFavorites) {
      const trigger = node.closest(collectionButton);
      const item = trigger && collectionTarget(trigger);
      if (!item || trigger.disabled) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      ZFLightActions.favorites(item, trigger);
    }
  }

  function syncListener() {
    if (flags.some(key => enabled[key])) window.addEventListener('click', replace, true);
    else window.removeEventListener('click', replace, true);
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    for (const key of flags) {
      if (!Object.hasOwn(changes, key)) continue;
      changed.add(key);
      enabled[key] = changes[key].newValue === true;
    }
    syncListener();
  });
  chrome.storage.local.get(flags).then(values => {
    for (const key of flags) {
      if (!changed.has(key)) enabled[key] = values[key] === true;
    }
    syncListener();
  }).catch(() => {});
})();
