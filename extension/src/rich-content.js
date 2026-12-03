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
      if (!/<img\b/i.test(root)) return '';
      root = new DOMParser().parseFromString(root, 'text/html').body;
    }
    if (root?.tagName === 'IMG') return imageSource(root);
    for (const image of root?.querySelectorAll('img') || []) {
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
