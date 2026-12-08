(() => {
  'use strict';

  function imageUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      const url = new URL(value, 'https://www.zhihu.com');
      if (url.protocol === 'http:') url.protocol = 'https:';
      if (url.protocol === 'https:' && !url.username && !url.password && !url.port
        && (url.hostname === 'pic-private.zhihu.com' || /(^|\.)zhimg\.com$/.test(url.hostname))) return url.href;
    } catch {}
    return '';
  }

  function imageSource(img) {
    for (const attr of ['data-original', 'data-actualsrc', 'data-src', 'src']) {
      const src = imageUrl(img.getAttribute(attr));
      if (src) return src;
    }
    return '';
  }

  function firstImage(root) {
    if (typeof root === 'string') {
      const direct = imageUrl(root);
      if (direct) return direct;
      if (!/<img\b/i.test(root)) return '';
      root = new DOMParser().parseFromString(root, 'text/html').body;
    }
    if (root?.tagName === 'IMG') return imageSource(root);
    if (typeof root?.querySelectorAll !== 'function') {
      const seen = new Set();
      const imageKeys = ['image_url', 'imageUrl', 'original_url', 'originalUrl', 'static_image_url',
        'dynamic_image_url', 'src'];
      function fromObject(value, depth = 0) {
        if (value == null || depth > 5) return '';
        if (typeof value === 'string') {
          return imageUrl(value) || (/<img\b/i.test(value) ? firstImage(value) : '');
        }
        if (Array.isArray(value)) {
          for (const item of value) {
            const found = fromObject(item, depth + 1);
            if (found) return found;
          }
          return '';
        }
        if (typeof value !== 'object' || seen.has(value)) return '';
        seen.add(value);
        for (const key of imageKeys) {
          const found = imageUrl(value[key]);
          if (found) return found;
        }
        for (const key of ['image', 'images', 'content', 'blocks', 'data', 'thumbnail']) {
          const found = fromObject(value[key], depth + 1);
          if (found) return found;
        }
        return '';
      }
      return fromObject(root);
    }
    for (const image of root.querySelectorAll('img') || []) {
      if (image.closest('template,script,style')) continue;
      const src = imageSource(image);
      if (src) return src;
    }
    return '';
  }

  function blocks(root) {
    if (typeof root === 'string') root = new DOMParser().parseFromString(root, 'text/html').body;
    const result = [];
    const images = new Set();
    let text = '';
    function flush() {
      const value = text.trim().replace(/\n{3,}/g, '\n\n');
      if (value) result.push({ text: value });
      text = '';
    }
    function visit(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.matches('script,style,template,iframe,svg')) return;
      if (node.tagName === 'IMG') {
        const src = imageSource(node);
        if (src && !images.has(src)) {
          flush();
          result.push({ src, original: imageUrl(node.getAttribute('data-original')),
            alt: (node.getAttribute('alt') || '').slice(0, 200) });
          images.add(src);
        }
        return;
      }
      if (node.tagName === 'NOSCRIPT' && /<img\b/i.test(node.textContent)) {
        const doc = new DOMParser().parseFromString(node.textContent, 'text/html');
        visit(doc.body);
        return;
      }
      for (const child of node.childNodes) visit(child);
      if (node.matches('br,p,div,li,blockquote,figcaption,h1,h2,h3,h4')) text += '\n';
    }
    visit(root);
    flush();
    return result;
  }

  globalThis.ZFRichContent = { imageUrl, firstImage, blocks };
})();
