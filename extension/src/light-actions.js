(() => {
  'use strict';

  const api = globalThis.ZFLightApi;
  const glyphs = {
    up: 'M4 14 12 6l8 8Z',
    down: 'M4 10h16l-8 8Z',
    comment: 'M20 11.5a8 8 0 0 1-8 8H5l1.4-3.3A8 8 0 1 1 20 11.5Z',
    collect: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z',
    like: 'M20.6 8.6c0 5-8.6 9.9-8.6 9.9S3.4 13.6 3.4 8.6a4.4 4.4 0 0 1 8.6-1.3 4.4 4.4 0 0 1 8.6 1.3Z',
    share: 'M12 14V3m-4 4 4-4 4 4M5 12v7h14v-7',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    image: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM4 16l5-5 4 4 2-2 5 5M15.5 8h.01',
    emoji: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 14a4.5 4.5 0 0 0 8 0M9 9h.01M15 9h.01'
  };

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(className, text, action) {
    const node = element('button', className, text);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', glyphs[name]);
    svg.append(path);
    return svg;
  }

  function control(name, text, label, action) {
    const node = button('zf-light-button zf-light-' + name, '', action);
    node.append(icon(name), element('span', '', text));
    node.setAttribute('aria-label', label || text);
    return node;
  }

  function menu(button, rows) {
    const panel = element('div', 'zf-light-menu');
    panel.setAttribute('popover', 'auto');
    panel.setAttribute('aria-label', button.getAttribute('aria-label'));
    for (const [label, action] of rows) {
      const control = element('button', 'zf-light-menu-button', label);
      control.type = 'button';
      control.addEventListener('click', () => {
        panel.hidePopover();
        action();
      });
      panel.append(control);
    }
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-expanded', 'false');
    panel.addEventListener('toggle', () => button.setAttribute('aria-expanded', String(panel.matches(':popover-open'))));
    button.addEventListener('click', () => {
      if (panel.matches(':popover-open')) {
        panel.hidePopover();
        return;
      }
      panel.showPopover();
      const r = button.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      panel.style.left = Math.max(8, Math.min(innerWidth - box.width - 8, r.right - box.width)) + 'px';
      panel.style.top = (r.bottom + box.height + 8 > innerHeight && r.top > box.height
        ? r.top - box.height - 6 : Math.min(innerHeight - box.height - 8, r.bottom + 6)) + 'px';
      panel.querySelector('button')?.focus({ preventScroll: true });
    });
    return panel;
  }

  function dialog(title, subtitle) {
    const node = element('dialog', 'zf-light-dialog');
    const heading = element('h2', '', title);
    heading.id = 'zf-dialog-' + crypto.randomUUID();
    node.setAttribute('aria-labelledby', heading.id);
    const close = button('zf-light-close', '×', () => node.close());
    close.setAttribute('aria-label', '关闭');
    const header = element('header', 'zf-light-dialog-head');
    header.append(heading, close);
    const body = element('div', 'zf-light-dialog-body');
    if (subtitle) header.append(element('p', '', subtitle));
    node.append(header, body);
    node.addEventListener('close', () => node.remove(), { once: true });
    node.addEventListener('click', event => {
      if (event.target === node) {
        const rect = node.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) node.close();
      }
    });
    document.body.append(node);
    node.showModal();
    return { node, body };
  }

  function confirmCommentAction(title, description, action) {
    const { node, body } = dialog(title, description);
    const feedback = element('p', 'zf-light-state');
    feedback.setAttribute('role', 'status');
    const controls = element('div', 'zf-comment-confirm-actions');
    const cancel = button('zf-light-text-button', '取消', () => node.close());
    const approve = button('zf-light-primary', '确认', async () => {
      approve.disabled = true;
      setStatus(feedback, '');
      try {
        await action();
        node.close();
      } catch (error) {
        setStatus(feedback, error.message);
      } finally {
        approve.disabled = false;
      }
    });
    controls.append(cancel, approve);
    body.append(feedback, controls);
    cancel.focus();
  }

  function setStatus(node, text) {
    node.textContent = text || '';
  }

  function write(item, action) {
    return api.write({ plural: item.plural, content: item.id, ...action });
  }

  const collectionStates = new Map();

  function collectionKey(item) {
    return item.plural + '-' + item.id;
  }

  function paintCollection(button, collected) {
    button.dataset.zfCollected = String(collected);
    button.setAttribute('aria-pressed', String(collected));
    const label = (collected ? '已收藏' : '收藏') + (button.dataset.zfCollectionCount ? ' ' + button.dataset.zfCollectionCount : '');
    button.querySelector('span').textContent = label;
    button.setAttribute('aria-label', label);
  }

  function bindCollection(button, item, collected) {
    const key = collectionKey(item);
    button.dataset.zfCollectionKey = key;
    if (collectionStates.has(key)) paintCollection(button, collectionStates.get(key));
    else if (typeof collected === 'boolean' || button.dataset.zfCollectionCount) paintCollection(button, Boolean(collected));
  }

  function updateCollection(item, collected) {
    const key = collectionKey(item);
    collectionStates.set(key, collected);
    for (const button of document.querySelectorAll('[data-zf-collection-key="' + key + '"]')) {
      paintCollection(button, collected);
    }
  }

  function favorites(item, trigger) {
    const native = trigger && !trigger.classList.contains('zf-light-collect');
    function syncNative(fields) {
      if (native) write(item, { operation: 'nativeCollectionState', ...fields }).catch(() => {});
    }
    const { node, body } = dialog('添加收藏', '选择这条内容要收藏到的位置');
    if (trigger) node.addEventListener('close', () => trigger.focus({ preventScroll: true }), { once: true });
    const status = element('p', 'zf-light-state', '正在读取收藏夹…');
    status.setAttribute('role', 'status');
    const list = element('ul', 'zf-light-fav-list');
    const more = button('zf-light-text-button', '更多收藏夹', () => load());
    more.hidden = true;
    const footer = element('div', 'zf-light-fav-footer');
    const newCollection = button('zf-light-text-button', '新建收藏夹', () => {
      if (form.isConnected) {
        form.remove();
        return;
      }
      body.append(form);
      title.focus();
    });
    const form = element('form', 'zf-light-new-fav');
    const title = element('input');
    title.placeholder = '收藏夹名称';
    title.setAttribute('aria-label', '收藏夹名称');
    title.maxLength = 60;
    title.required = true;
    const visibility = element('label');
    const publicly = element('input');
    publicly.type = 'checkbox';
    visibility.append(publicly, document.createTextNode('公开'));
    const create = element('button', 'zf-light-primary', '创建');
    create.type = 'submit';
    form.append(title, visibility, create);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!title.value.trim() || create.disabled || mutating) return;
      create.disabled = true;
      try {
        await write(item, { operation: 'createCollection', title: title.value, public: publicly.checked });
        form.remove();
        title.value = '';
        seen.clear();
        chosen.clear();
        list.replaceChildren();
        next = '';
        await load();
      } catch (error) {
        setStatus(status, error.message);
      } finally {
        create.disabled = false;
      }
    });
    footer.append(more, newCollection);
    body.append(list, status, footer);
    const seen = new Set();
    const chosen = new Set();
    let next = '';
    let mutating = false;

    async function collectedAfterRemoval() {
      if (chosen.size) return true;
      const checked = new Set();
      let cursor = next;
      while (cursor && !checked.has(cursor)) {
        checked.add(cursor);
        const result = await api.collections(item, cursor);
        if (result.entries.some(folder => folder.is_favorited)) return true;
        cursor = result.next;
      }
      return cursor ? undefined : false;
    }

    async function load() {
      more.disabled = true;
      setStatus(status, '正在读取收藏夹…');
      try {
        const result = await api.collections(item, next);
        for (const folder of result.entries) {
          const id = String(folder.id);
          if (seen.has(id) || !/^\d+$/.test(id)) continue;
          seen.add(id);
          let selected = Boolean(folder.is_favorited);
          if (selected) chosen.add(id);
          const row = element('li', 'zf-light-fav-row');
          const name = element('div', 'zf-light-fav-name');
          name.append(element('strong', '', folder.title || '未命名收藏夹'),
            element('small', '', (folder.item_count ?? folder.answer_count ?? 0) + ' 条内容' + (folder.is_public ? ' · 公开' : ' · 私密')));
          const change = button('zf-light-primary', selected ? '已收藏' : '收藏', async () => {
            if (mutating || more.disabled) return;
            mutating = true;
            more.disabled = true;
            change.disabled = true;
            setStatus(status, '');
            try {
              await write(item, { operation: 'collection', collection: id, selected });
              selected = !selected;
              change.textContent = selected ? '已收藏' : '收藏';
              change.setAttribute('aria-pressed', String(selected));
              setStatus(status, selected ? '已添加到 ' + folder.title : '已从 ' + folder.title + ' 移除');
              if (selected) {
                chosen.add(id);
                updateCollection(item, true);
                syncNative({ collection: id, selected, collected: true });
              } else {
                chosen.delete(id);
                try {
                  const collected = await collectedAfterRemoval();
                  if (typeof collected === 'boolean') updateCollection(item, collected);
                  syncNative({ collection: id, selected, collected });
                } catch {
                  syncNative({ collection: id, selected });
                  setStatus(status, '已移除，其他收藏夹状态暂未确认');
                }
              }
            } catch (error) {
              setStatus(status, error.message);
            } finally {
              change.disabled = false;
              more.disabled = false;
              mutating = false;
            }
          });
          change.setAttribute('aria-pressed', String(selected));
          row.append(name, change);
          list.append(row);
        }
        next = result.next;
        if (chosen.size || !next) updateCollection(item, Boolean(chosen.size));
        more.hidden = !next;
        more.textContent = '更多收藏夹';
        setStatus(status, seen.size ? '' : '暂无可选收藏夹');
      } catch (error) {
        setStatus(status, error.message);
        more.hidden = false;
        more.textContent = '重试';
      } finally {
        more.disabled = false;
      }
    }
    load();
  }

  let emojiCatalog;
  let emojiLookup;
  let emojiRequest;
  let activeEmojiPalette;
  let stickerGroupsRequest;
  const stickerRequests = new Map();

  function loadEmoji(item) {
    return emojiRequest ||= write(item, { operation: 'emojiCatalog' }).then(rows => {
      emojiCatalog = rows;
      emojiLookup = new Map(rows.map(row => [row.placeholder, row]));
      return rows;
    }).catch(error => {
      emojiRequest = undefined;
      throw error;
    });
  }

  function loadStickerGroups() {
    return stickerGroupsRequest ||= api.stickerGroups().then(rows => rows.filter(row =>
      row.type !== 'emoji' && /^\d{1,24}$/.test(row.id) && typeof row.title === 'string'
    )).catch(error => {
      stickerGroupsRequest = undefined;
      throw error;
    });
  }

  function loadStickers(group) {
    if (!stickerRequests.has(group)) {
      stickerRequests.set(group, api.stickers(group).then(rows => rows.flatMap(row => {
        const image = commentImageAddress(row.static_image_url || row.dynamic_image_url);
        const src = commentImageAddress(row.dynamic_image_url) || image;
        return image && /^\d{1,24}$/.test(row.id) && typeof row.title === 'string'
          ? [{ title: row.title, image, src, stickerId: row.id }] : [];
      })).catch(error => {
        stickerRequests.delete(group);
        throw error;
      }));
    }
    return stickerRequests.get(group);
  }

  function emojiImage(row) {
    const image = element('img', 'zf-comment-emoji-inline');
    image.src = row.image;
    image.alt = row.title;
    image.draggable = false;
    return image;
  }

  function originalCommentImage(src) {
    const url = new URL(src);
    if (url.hostname === 'pic-private.zhihu.com') {
      url.pathname = url.pathname.replace(/~(?:resize|crop|resizecrop):[^/]+(?=\.[^./]+$)/, '');
    } else if (!/\.gif$/i.test(url.pathname)) {
      url.pathname = url.pathname.replace(/_(?:xs|s|m|l|b|xl|xld|hd|qhd|r|\d+w)(?=\.[^./]+$)/i, '');
    }
    return url.href;
  }

  function openImage(src, original, title = '评论图片') {
    const { node, body } = dialog(title);
    node.classList.add('zf-comment-lightbox');
    const loading = element('p', 'zf-light-state', '正在加载原图…');
    loading.setAttribute('role', 'status');
    body.append(loading);
    const image = element('img', 'zf-comment-full-image');
    image.alt = '图片原图';
    image.draggable = false;
    const stage = element('div', 'zf-comment-image-stage');
    stage.setAttribute('aria-label', '原图，可滚轮缩放，放大后可拖动');
    stage.tabIndex = 0;
    stage.hidden = true;
    const tools = element('div', 'zf-comment-zoom-controls');
    const overview = element('div', 'zf-comment-image-overview');
    const thumbnail = element('canvas');
    const frame = element('span', 'zf-comment-image-frame');
    overview.setAttribute('aria-hidden', 'true');
    overview.append(thumbnail, frame);
    overview.hidden = true;
    let zoom = 1;
    let x = 0, y = 0;
    let baseWidth = 0, baseHeight = 0;
    let width = 0, height = 0;
    let dragFrame = 0;
    let displayedZoom;
    let drag;
    const clamp = (number, low, high) => Math.max(low, Math.min(high, number));
    const zoomOut = button('zf-light-button', '−', () => changeZoom(zoom / 1.3));
    const zoomIn = button('zf-light-button', '+', () => changeZoom(zoom * 1.3));
    const reset = button('zf-light-button', '100%', () => {
      x = y = 0;
      changeZoom(1);
    });
    zoomOut.setAttribute('aria-label', '缩小');
    zoomIn.setAttribute('aria-label', '放大');
    reset.setAttribute('aria-label', '恢复适合窗口');
    tools.append(zoomOut, reset, zoomIn);
    stage.append(image, overview);
    body.append(stage, tools);
    tools.hidden = true;

    function paint() {
      const imageWidth = baseWidth * zoom;
      const imageHeight = baseHeight * zoom;
      const maxX = Math.max(0, (imageWidth - width) / 2);
      const maxY = Math.max(0, (imageHeight - height) / 2);
      x = clamp(x, -maxX, maxX);
      y = clamp(y, -maxY, maxY);
      image.style.transform = `translate(${(width - imageWidth) / 2 + x}px, ${(height - imageHeight) / 2 + y}px) scale(${zoom})`;
      stage.toggleAttribute('data-pannable', maxX > 0 || maxY > 0);
      if (displayedZoom !== zoom) {
        displayedZoom = zoom;
        zoomOut.disabled = zoom === 1;
        zoomIn.disabled = zoom === 5;
        reset.textContent = Math.round(zoom * 100) + '%';
        overview.hidden = zoom === 1;
      }
      if (overview.hidden) return;
      const visibleWidth = Math.min(1, width / imageWidth);
      const visibleHeight = Math.min(1, height / imageHeight);
      frame.style.left = clamp((1 - visibleWidth) / 2 - x / imageWidth, 0, 1 - visibleWidth) * 100 + '%';
      frame.style.top = clamp((1 - visibleHeight) / 2 - y / imageHeight, 0, 1 - visibleHeight) * 100 + '%';
      frame.style.width = visibleWidth * 100 + '%';
      frame.style.height = visibleHeight * 100 + '%';
    }

    function changeZoom(next, atX = 0, atY = 0) {
      next = clamp(next, 1, 5);
      const ratio = next / zoom;
      x = atX + (x - atX) * ratio;
      y = atY + (y - atY) * ratio;
      zoom = next;
      paint();
    }

    function fit() {
      width = stage.clientWidth;
      height = stage.clientHeight;
      const fitScale = Math.min(1, width / image.naturalWidth, height / image.naturalHeight);
      if (!fitScale) return;
      baseWidth = image.naturalWidth * fitScale;
      baseHeight = image.naturalHeight * fitScale;
      image.style.width = baseWidth + 'px';
      image.style.height = baseHeight + 'px';
      paint();
    }

    stage.addEventListener('wheel', event => {
      if (!event.deltaY || event.ctrlKey) return;
      event.preventDefault();
      const box = stage.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
      changeZoom(zoom * Math.exp(-clamp(delta, -200, 200) / 450),
        event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2);
    }, { passive: false });
    stage.addEventListener('pointerdown', event => {
      if (event.button !== 0 || drag || !stage.hasAttribute('data-pannable')) return;
      drag = { id: event.pointerId, x: event.clientX - x, y: event.clientY - y };
      stage.setPointerCapture(event.pointerId);
      stage.dataset.dragging = 'true';
    });
    stage.addEventListener('pointermove', event => {
      if (event.pointerId !== drag?.id) return;
      x = event.clientX - drag.x;
      y = event.clientY - drag.y;
      if (!dragFrame) dragFrame = requestAnimationFrame(() => {
        dragFrame = 0;
        paint();
      });
    });
    stage.addEventListener('lostpointercapture', () => {
      drag = undefined;
      delete stage.dataset.dragging;
    });
    stage.addEventListener('keydown', event => {
      if (event.key === '+' || event.key === '=') zoomIn.click();
      else if (event.key === '-') zoomOut.click();
      else if (event.key === '0') reset.click();
      else if (event.key === 'ArrowLeft') x += 48;
      else if (event.key === 'ArrowRight') x -= 48;
      else if (event.key === 'ArrowUp') y += 48;
      else if (event.key === 'ArrowDown') y -= 48;
      else return;
      event.preventDefault();
      paint();
    });
    image.addEventListener('error', () => {
      setStatus(loading, '原图加载失败');
      image.remove();
    }, { once: true });
    image.addEventListener('load', () => {
      if (!node.open) return;
      loading.remove();
      stage.hidden = tools.hidden = false;
      const scale = Math.min(112 / image.naturalWidth, 80 / image.naturalHeight);
      thumbnail.width = Math.max(1, Math.round(image.naturalWidth * scale));
      thumbnail.height = Math.max(1, Math.round(image.naturalHeight * scale));
      thumbnail.getContext('2d')?.drawImage(image, 0, 0, thumbnail.width, thumbnail.height);
      fit();
      const resize = new ResizeObserver(fit);
      resize.observe(stage);
      node.addEventListener('close', () => {
        resize.disconnect();
        if (dragFrame) cancelAnimationFrame(dragFrame);
      }, { once: true });
    }, { once: true });
    image.src = original || originalCommentImage(src);
  }

  function commentImageAddress(address) {
    if (!address) return '';
    try {
      const url = new URL(address, location.origin);
      const imageHost = url.hostname === 'pic-private.zhihu.com' || /(^|\.)zhimg\.com$/i.test(url.hostname);
      if (url.protocol === 'https:' && imageHost && !url.username && !url.password && !url.port) return url.href;
    } catch {}
    return '';
  }

  function composerMedia(item, input, feedback, update) {
    let image;
    let busy = false;
    const controls = element('span', 'zf-comment-media');
    const file = element('input');
    file.type = 'file';
    file.accept = 'image/png,image/jpeg,image/gif';
    file.id = 'zf-media-file-' + crypto.randomUUID();
    file.hidden = true;
    const preview = element('div', 'zf-comment-image-preview');
    preview.hidden = true;
    const upload = control('image', '', '图片', () => file.click());
    upload.title = '添加图片';
    const palette = element('div', 'zf-comment-emoji');
    palette.setAttribute('popover', 'manual');
    palette.setAttribute('aria-label', '知乎表情');
    const categories = element('div', 'zf-emoji-categories');
    categories.setAttribute('aria-label', '表情分类');
    const grid = element('div', 'zf-emoji-grid');
    const paletteStatus = element('div', 'zf-emoji-status');
    paletteStatus.setAttribute('role', 'status');
    palette.append(categories, grid, paletteStatus);
    let selectedGroup = '';
    let loadVersion = 0;
    let savedRange;
    let positioning;
    let dismissOutside;
    let frame = 0;
    function rememberCursor() {
      const selection = getSelection();
      if (selection.rangeCount && input.contains(selection.getRangeAt(0).commonAncestorContainer)) {
        savedRange = selection.getRangeAt(0).cloneRange();
      }
    }
    input.addEventListener('blur', rememberCursor);
    const emoji = control('emoji', '', '表情', () => {
      if (palette.matches(':popover-open')) {
        palette.hidePopover();
        return;
      }
      rememberCursor();
      if (!emoji.isConnected || !emoji.getClientRects().length) return;
      if (activeEmojiPalette?.matches(':popover-open')) activeEmojiPalette.hidePopover();
      activeEmojiPalette = palette;
      palette.showPopover();
      positionPalette();
      if (!categories.childElementCount) {
        renderCategories([]);
        loadStickerGroups().then(groups => {
          renderCategories(groups);
          if (palette.matches(':popover-open')) positionPalette();
        }).catch(() => {
          categories.append(button('zf-light-text-button', '重新加载分类', () => {
            categories.replaceChildren();
            palette.hidePopover();
            emoji.click();
          }));
        });
      }
      if (!grid.childElementCount) showGroup(selectedGroup);
    });
    function renderCategories(groups) {
      categories.replaceChildren(...[{ id: '', title: '默认' }, ...groups].map(group => {
        const vip = group.type === 'vip';
        const title = vip ? group.title.replace(/\s*[（(]会员[）)]\s*$/u, '') : group.title;
        const tab = button('zf-light-text-button', title, () => showGroup(group.id));
        if (vip) tab.append(element('span', 'zf-emoji-vip', '会员'));
        tab.dataset.group = group.id;
        tab.setAttribute('aria-pressed', String(selectedGroup === group.id));
        return tab;
      }));
    }
    async function showGroup(group) {
      selectedGroup = group;
      const version = ++loadVersion;
      for (const tab of categories.querySelectorAll('button[data-group]')) {
        tab.setAttribute('aria-pressed', String(tab.dataset.group === group));
      }
      grid.replaceChildren();
      grid.classList.toggle('zf-sticker-grid', Boolean(group));
      setStatus(paletteStatus, '正在加载…');
      try {
        const rows = group ? await loadStickers(group) : await loadEmoji(item);
        if (version !== loadVersion) return;
        grid.replaceChildren(...rows.map(row => {
          const option = button('zf-comment-emoji-option', '', () => {
            if (row.stickerId) {
              if (busy) return;
              const picture = element('img');
              picture.src = row.src;
              picture.alt = row.title;
              attach(row, picture, '移除表情');
              return;
            }
            const range = savedRange && input.contains(savedRange.commonAncestorContainer) ? savedRange : document.createRange();
            if (range !== savedRange) {
              range.selectNodeContents(input);
              range.collapse(false);
            }
            if (input.innerText.length - range.toString().length + row.placeholder.length > 1000) {
              setStatus(feedback, '评论最多 1000 字');
              return;
            }
            const token = element('span', 'zf-editor-emoji');
            token.contentEditable = 'false';
            token.append(emojiImage(row), element('span', 'zf-editor-emoji-token', row.placeholder));
            range.deleteContents();
            range.insertNode(token);
            range.setStartAfter(token);
            range.collapse(true);
            savedRange = range;
            input.focus({ preventScroll: true });
            const selection = getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            input.dispatchEvent(new Event('input', { bubbles: true }));
          });
          option.title = row.title;
          const icon = element('img');
          icon.src = row.image;
          icon.alt = row.title;
          icon.loading = 'lazy';
          option.append(icon);
          return option;
        }));
        setStatus(paletteStatus, rows.length ? '' : '这个表情包暂无可选表情');
      } catch {
        if (version !== loadVersion) return;
        paletteStatus.replaceChildren(button('zf-light-text-button', '表情加载失败，重试', () => showGroup(group)));
      }
      if (palette.matches(':popover-open')) positionPalette();
    }
    emoji.title = '插入表情';
    emoji.addEventListener('pointerdown', rememberCursor);
    emoji.setAttribute('aria-haspopup', 'dialog');
    function positionPalette() {
      frame = 0;
      if (!palette.matches(':popover-open')) {
        positioning?.abort();
        return;
      }
      const rect = emoji.getBoundingClientRect();
      if (!rect.width) {
        palette.hidePopover();
        return;
      }
      const offscreen = rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth;
      palette.style.visibility = offscreen ? 'hidden' : '';
      if (offscreen) return;
      const box = palette.getBoundingClientRect();
      const below = rect.bottom + 6;
      const above = rect.top - box.height - 6;
      palette.style.left = Math.max(8, Math.min(innerWidth - box.width - 8, rect.left)) + 'px';
      palette.style.top = Math.max(8, below + box.height + 8 <= innerHeight ? below : above) + 'px';
    }
    function schedulePosition(event) {
      if (event.target !== palette && !frame) frame = requestAnimationFrame(positionPalette);
    }
    palette.addEventListener('beforetoggle', event => {
      dismissOutside?.abort();
      if (event.newState !== 'open') return;
      dismissOutside = new AbortController();
      document.addEventListener('click', click => {
        const path = click.composedPath();
        if (palette.matches(':popover-open') && !path.includes(palette) && !path.includes(emoji)) palette.hidePopover();
      }, { capture: true, signal: dismissOutside.signal });
    });
    palette.addEventListener('toggle', () => {
      const open = palette.matches(':popover-open');
      emoji.setAttribute('aria-expanded', String(open));
      positioning?.abort();
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (!open) {
        dismissOutside?.abort();
        if (activeEmojiPalette === palette) activeEmojiPalette = undefined;
        return;
      }
      positioning = new AbortController();
      const { signal } = positioning;
      const resize = new ResizeObserver(positionPalette);
      resize.observe(input.closest('.zf-comment-field'));
      signal.addEventListener('abort', () => resize.disconnect(), { once: true });
      window.addEventListener('scroll', schedulePosition, { capture: true, passive: true, signal });
      window.addEventListener('resize', schedulePosition, { signal });
      window.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !palette.matches(':popover-open') || document.querySelector('dialog[open]')) return;
        event.preventDefault();
        palette.hidePopover();
      }, { signal });
      positionPalette();
    });
    function clear() {
      image = undefined;
      preview.hidden = true;
      preview.replaceChildren();
      update();
    }
    function attach(attachment, picture, removeLabel) {
      image = attachment;
      preview.replaceChildren(picture, button('zf-light-text-button', removeLabel, () => {
        clear();
        setStatus(feedback, '');
      }));
      preview.hidden = false;
      setStatus(feedback, '');
      update();
    }
    file.addEventListener('change', async () => {
      const selected = file.files?.[0];
      if (!selected) return;
      busy = upload.disabled = true;
      update();
      setStatus(feedback, '正在上传图片…');
      try {
        const result = await write(item, { operation: 'commentImage', inputId: file.id });
        const picture = element('img');
        picture.alt = '待发送的图片';
        const local = URL.createObjectURL(selected);
        for (const event of ['load', 'error']) {
          picture.addEventListener(event, () => URL.revokeObjectURL(local), { once: true });
        }
        picture.src = local;
        attach(result, picture, '移除图片');
      } catch (error) {
        setStatus(feedback, error.message);
      } finally {
        busy = upload.disabled = false;
        file.value = '';
        update();
      }
    });
    controls.append(file, upload, emoji, palette);
    return { controls, preview, clear, upload, image: () => image, busy: () => busy };
  }

  function renderCommentBody(item, html) {
    const body = element('p', 'zf-light-comment-text');
    if (typeof html !== 'string' || !html.trim()) {
      body.textContent = '这条评论暂不可显示';
      return body;
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const invalid of doc.querySelectorAll('script,style,template')) invalid.remove();
    function append(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        for (const token of node.textContent.split(/(\[[^\[\]\r\n]{1,24}\])/g)) {
          const emoji = emojiLookup?.get(token);
          if (!emoji) body.append(document.createTextNode(token));
          else body.append(emojiImage(emoji));
        }
        return;
      }
      const knownEmoji = emojiLookup?.get(node.getAttribute?.('data-text') || node.getAttribute?.('alt'));
      if (knownEmoji) {
        body.append(emojiImage(knownEmoji));
        return;
      }
      if (node.matches?.('a.comment_img,a.comment_gif,a.comment_sticker,a.origin_image,img.origin_image,img.comment_img,img.sticker')) {
        const original = commentImageAddress(node.getAttribute('data-original'));
        const src = commentImageAddress(node.getAttribute(node.tagName === 'IMG' ? 'src' : 'href')) || original;
        if (src) {
          const sticker = node.matches('a.comment_sticker,img.sticker');
          const pic = element('img', node.matches('a.comment_sticker') ? 'zf-comment-sticker'
            : sticker ? 'zf-comment-emoji-inline' : 'zf-comment-image');
          pic.src = src;
          pic.alt = node.textContent || '评论图片';
          pic.loading = 'lazy';
          if (sticker) body.append(pic);
          else {
            const view = button('zf-comment-image-button', '', () => openImage(src, original));
            view.setAttribute('aria-label', '查看评论原图');
            view.append(pic);
            body.append(view);
          }
          return;
        }
      }
      for (const child of node.childNodes) append(child);
      if (node.matches?.('br,p')) body.append('\n');
    }
    append(doc.body);
    if (!emojiLookup && /\[[^\[\]\r\n]{1,24}\]/.test(html)) {
      loadEmoji(item).then(() => {
        body.replaceChildren();
        append(doc.body);
      }).catch(() => {});
    }
    return body;
  }



  function commentsPanel(item, trigger) {
    const panel = element('section', 'zf-light-comments');
    panel.hidden = true;
    panel.setAttribute('aria-label', '评论区');
    const header = element('div', 'zf-light-comment-head');
    const count = element('strong', '', '评论');
    const sorts = element('span', 'zf-light-sort');
    const status = element('p', 'zf-light-state');
    status.setAttribute('role', 'status');
    const rows = element('div', 'zf-light-comments-list');
    const more = button('zf-light-text-button', '加载更多评论', () => load());
    const collapse = button('zf-light-text-button', '收起评论', () => {
      panel.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      trigger.focus({ preventScroll: true });
      trigger.scrollIntoView({ block: 'nearest' });
    });
    more.hidden = true;
    let sort = 'score';
    let cursor = '';
    const seenRoots = new Set();
    let rootRequest;
    let loaded = false;
    let viewerToken;
    const order = [['score', '默认'], ['ts', '最新']].map(([value, label]) => {
      const control = button('zf-light-text-button', label, () => {
        if (sort === value) return;
        sort = value;
        reset();
      });
      sorts.append(control);
      return [value, control];
    });

    function composer(parent, reply, onDone) {
      const form = element('form', 'zf-light-composer');
      const feedback = element('span', 'zf-light-submit-state');
      feedback.setAttribute('role', 'status');
      const box = element('div', 'zf-comment-field');
      const input = element('div', 'zf-comment-editor');
      input.contentEditable = 'plaintext-only';
      input.dataset.placeholder = reply ? '写回复…' : '理性发言，友善互动';
      input.setAttribute('role', 'textbox');
      input.setAttribute('aria-multiline', 'true');
      input.setAttribute('aria-label', input.dataset.placeholder);
      const submit = element('button', 'zf-light-primary', reply ? '回复' : '发布');
      submit.type = 'submit';
      submit.disabled = true;
      let sending = false;
      const media = composerMedia(item, input, feedback, update);
      function update() {
        const message = input.innerText.trim();
        input.dataset.empty = String(!message);
        submit.disabled = sending || media.busy() || message.length > 1000 || !(message || media.image());
        media.upload.disabled = sending || media.busy();
        return message.length;
      }
      input.addEventListener('input', () => {
        if (update() > 1000) setStatus(feedback, '评论最多 1000 字');
        else if (feedback.textContent === '评论最多 1000 字') setStatus(feedback, '');
      });
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (submit.disabled) return;
        sending = true;
        update();
        try {
          const posted = await write(item, { operation: 'comment', message: input.innerText.trim(), ...(media.image() ? { image: media.image() } : {}), ...(reply ? { reply } : {}) });
          input.replaceChildren();
          media.clear();
          setStatus(feedback, '已发布');
          onDone(posted);
        } catch (error) {
          setStatus(feedback, error.message);
        } finally {
          sending = false;
          update();
        }
      });
      const tools = element('div', 'zf-comment-tools');
      tools.append(media.controls, submit);
      box.append(input, media.preview, tools);
      form.append(box, feedback);
      parent.append(form);
      update();
      return input;
    }

    function commentCard(comment, isReply = false, rootCommentId = '') {
      const card = element('article', 'zf-light-comment' + (isReply ? ' zf-light-reply' : ''));
      const author = comment.author || {};
      const name = author.name || '知乎用户';
      const token = typeof author.url_token === 'string' ? author.url_token.trim() : '';
      const href = !author.is_anonymous && token && /^[\p{L}\p{N}_-]+$/u.test(token)
        ? 'https://www.zhihu.com/people/' + encodeURIComponent(token) : '';
      const avatar = element(href ? 'a' : 'span', 'zf-light-comment-avatar', Array.from(name)[0]);
      const username = element(href ? 'a' : 'strong', 'zf-light-comment-name', name);
      if (href) {
        for (const link of [avatar, username]) {
          link.href = href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
        }
        avatar.setAttribute('aria-label', '打开 ' + name + ' 的知乎主页');
      }
      if (/^https:\/\/[^/]+\.zhimg\.com\//i.test(author.avatar_url || '')) {
        const image = element('img');
        image.alt = '';
        image.loading = 'lazy';
        image.src = author.avatar_url;
        avatar.append(image);
      }
      const content = element('div', 'zf-light-comment-content');
      const byline = element('div', 'zf-light-comment-byline');
      byline.append(username);
      if (isReply) {
        const recipient = comment.reply_to_author?.name;
        if (recipient && String(comment.reply_comment_id || '') !== rootCommentId) {
          byline.append(element('span', 'zf-light-reply-label', '回复 ' + recipient));
        }
      }
      const message = renderCommentBody(item, comment.content);
      const id = String(comment.id || '');
      if (token) card.dataset.commentAuthor = token;
      if (token && typeof comment.is_author !== 'boolean') viewerToken ??= globalThis.ZhihuFollowData?.ownToken() || '';
      const own = comment.is_author ?? Boolean(token && token === viewerToken);
      const stamp = Number(comment.created_time);
      const metadata = element('div', 'zf-light-comment-meta');
      if (stamp > 0) metadata.append(element('time', '', new Date(stamp * 1000).toLocaleDateString('zh-CN')));
      let form;
      if (/^\d+$/.test(id) && comment.can_reply !== false) {
        metadata.append(button('zf-light-text-button', '回复', () => {
          if (form?.isConnected) {
            form.remove();
            return;
          }
          const input = composer(content, id, posted => {
            form.remove();
            if (posted) content.append(commentCard(posted, true, isReply ? rootCommentId : id));
          });
          form = input.closest('form');
          input.focus();
        }));
      }
      if (/^\d+$/.test(id) && !comment.is_delete) {
        let liked = Boolean(comment.liked);
        let disliked = Boolean(comment.disliked);
        let likes = Math.max(0, Number(comment.like_count) || 0);
        const vote = control('like', '', '赞同评论', async () => {
          vote.disabled = true;
          if (dislikeButton) dislikeButton.disabled = true;
          try {
            await write(item, { operation: 'commentLike', comment: id, selected: liked });
            liked = !liked;
            if (liked) disliked = false;
            likes = Math.max(0, likes + (liked ? 1 : -1));
            update();
            setStatus(status, '');
          } catch (error) {
            setStatus(status, error.message);
          } finally {
            vote.disabled = false;
            if (dislikeButton) dislikeButton.disabled = false;
          }
        });
        const feedback = element('p', 'zf-light-state');
        feedback.setAttribute('role', 'status');
        const more = control('more', '', '评论更多操作', () => {});
        const actions = [['复制', async () => {
          const copy = message.cloneNode(true);
          for (const image of copy.querySelectorAll('img')) image.replaceWith(image.alt || '[图片]');
          try {
            await navigator.clipboard.writeText(copy.textContent.trim());
            setStatus(feedback, '已复制评论');
          } catch {
            setStatus(feedback, '复制失败，可以选中评论文字后复制');
          }
        }]];
        if (own) {
          if (comment.can_delete !== false) actions.push(['删除评论', () => {
            confirmCommentAction('删除评论', '删除后无法恢复。', async () => {
              await write(item, { operation: 'commentDelete', comment: id });
              card.remove();
              if (!rows.children.length) setStatus(status, '暂无评论');
            });
          }]);
        } else {
          if (token) actions.push(['屏蔽用户', () => {
            confirmCommentAction('屏蔽用户', '确定屏蔽 ' + name + '？', async () => {
              await write(item, { operation: 'commentBlock', member: token });
              for (const row of panel.querySelectorAll('[data-comment-author]')) {
                if (row.dataset.commentAuthor === token) row.remove();
              }
              setStatus(status, '已屏蔽 ' + name);
            });
          }]);
          actions.push(['举报', async () => {
            try {
              await write(item, { operation: 'commentReport', comment: id });
            } catch (error) {
              setStatus(feedback, error.message);
            }
          }]);
        }
        let dislikeButton;
        if (!own && comment.can_dislike !== false) actions.push(['踩评论', async () => {
          vote.disabled = dislikeButton.disabled = true;
          try {
            await write(item, { operation: 'commentDislike', comment: id, selected: disliked });
            disliked = !disliked;
            if (disliked && liked) {
              liked = false;
              likes = Math.max(0, likes - 1);
            }
            update();
            setStatus(feedback, disliked ? '已踩评论' : '已取消踩');
          } catch (error) {
            setStatus(feedback, error.message);
          } finally {
            vote.disabled = dislikeButton.disabled = false;
          }
        }]);
        const options = menu(more, actions);
        if (actions.at(-1)?.[0] === '踩评论') dislikeButton = options.lastElementChild;
        function update() {
          vote.querySelector('span').textContent = likes ? likes.toLocaleString('zh-CN') : '赞同';
          vote.setAttribute('aria-pressed', String(liked));
          vote.setAttribute('aria-label', (liked ? '取消赞同评论' : '赞同评论') + (likes ? '，' + likes + ' 人赞同' : ''));
          if (dislikeButton) dislikeButton.textContent = disliked ? '取消踩' : '踩评论';
        }
        update();
        if (!own && comment.can_like !== false) metadata.append(vote);
        else if (likes) metadata.append(element('span', 'zf-comment-like-count', likes.toLocaleString('zh-CN') + ' 人赞同'));
        metadata.append(more, options);
        content.append(byline, message, metadata, feedback);
      } else {
        content.append(byline, message, metadata);
      }
      if (!isReply && Number(comment.child_comment_count) > 0 && /^\d+$/.test(id)) {
        const children = element('div', 'zf-light-comment-children');
        children.id = 'zf-replies-' + crypto.randomUUID();
        children.hidden = true;
        const list = element('div');
        const seen = new Set();
        let next = '';
        let loaded = false;
        const moreReplies = button('zf-light-text-button', '更多回复', load);
        moreReplies.hidden = true;
        children.append(list, moreReplies);
        const replies = button('zf-light-text-button zf-light-replies-toggle', '', () => {
          children.hidden = !children.hidden;
          updateToggle();
          if (!children.hidden && !loaded && !moreReplies.disabled) load();
        });
        function updateToggle() {
          replies.setAttribute('aria-expanded', String(!children.hidden));
          replies.textContent = children.hidden ? '查看 ' + comment.child_comment_count + ' 条回复' : '收起回复';
        }
        replies.setAttribute('aria-controls', children.id);
        updateToggle();
        async function load() {
          moreReplies.disabled = true;
          moreReplies.hidden = false;
          moreReplies.textContent = '正在加载回复…';
          try {
            const result = await api.replies(id, next);
            for (const child of result.entries) {
              const key = String(child.id);
              if (seen.has(key)) continue;
              seen.add(key);
              list.append(commentCard(child, true, id));
            }
            loaded = true;
            next = result.next;
            moreReplies.hidden = !next;
            moreReplies.textContent = '更多回复';
          } catch (error) {
            setStatus(status, error.message);
            moreReplies.textContent = '重试加载回复';
          } finally {
            moreReplies.disabled = false;
          }
        }
        content.append(replies, children);
      }
      card.append(avatar, content);
      return card;
    }

    function newRoot(comment) {
      const id = String(comment.id ?? '');
      if (id && seenRoots.has(id)) return null;
      if (id) seenRoots.add(id);
      return commentCard(comment);
    }

    async function load() {
      if (rootRequest) return;
      const request = new AbortController();
      rootRequest = request;
      more.disabled = true;
      setStatus(status, '正在加载评论…');
      try {
        const result = await api.comments(item, sort, cursor, request.signal);
        if (request.signal.aborted) return;
        rows.append(...result.entries.map(newRoot).filter(Boolean));
        cursor = result.next;
        if (typeof result.count === 'number') count.textContent = result.count.toLocaleString('zh-CN') + ' 条评论';
        more.hidden = !cursor;
        more.textContent = '加载更多评论';
        setStatus(status, rows.children.length ? '' : '暂无评论');
      } catch (error) {
        if (request.signal.aborted) return;
        setStatus(status, error.message);
        more.textContent = '重试';
        more.hidden = false;
      } finally {
        if (rootRequest === request) {
          rootRequest = undefined;
          more.disabled = false;
        }
      }
    }

    function reset() {
      rootRequest?.abort();
      rootRequest = undefined;
      cursor = '';
      seenRoots.clear();
      rows.replaceChildren();
      for (const [value, button] of order) button.setAttribute('aria-pressed', String(value === sort));
      load();
    }
    header.append(count, sorts);
    panel.append(header);
    composer(panel, undefined, posted => {
      if (!posted) {
        reset();
        return;
      }
      const card = newRoot(posted);
      if (card) rows.prepend(card);
    });
    const footer = element('div', 'zf-comment-footer');
    footer.append(more, collapse);
    panel.append(status, rows, footer);
    return { panel, toggle() {
      panel.hidden = !panel.hidden;
      if (!panel.hidden && !loaded) {
        loaded = true;
        loadEmoji(item).catch(() => {});
        reset();
      }
      return !panel.hidden;
    }};
  }

  function originalCard(entry) {
    return [...document.querySelectorAll('.TopstoryItem')].find(card =>
      [...card.querySelectorAll('.ContentItem-title a[href], a[href*="/pin/"]')]
        .some(link => link.hostname + link.pathname === new URL(entry.url).hostname + new URL(entry.url).pathname));
  }

  function nativeMenuAction(entry, menuLabel, label, status) {
    const card = originalCard(entry);
    const toggle = [...(card?.querySelectorAll('.ContentItem-actions button') || [])]
      .find(button => (button.getAttribute('aria-label') || button.textContent.replace(/\u200b/g, '').trim()) === menuLabel);
    if (!toggle) {
      setStatus(status, '这条动态的此项操作请到知乎原文完成');
      return;
    }
    const selector = menuLabel === '分享' ? '.ShareMenu-content' : '.Menu.AnswerItem-selfMenu, [role="menu"]';
    const preceding = new Set(document.querySelectorAll(selector));
    toggle.click();
    let attempts = 0;
    function findOption() {
      const menus = [...document.querySelectorAll(selector)].filter(node => !preceding.has(node));
      const target = menus.flatMap(node => [...node.querySelectorAll('button,a,[role="menuitem"]')])
        .find(node => node.textContent.replace(/\u200b/g, '').trim() === label);
      if (target) target.click();
      else if (++attempts < 8) setTimeout(findOption, 100);
      else setStatus(status, '知乎当前未提供这项操作，可打开原文查看');
    }
    setTimeout(findOption, 100);
  }

  function render(entry) {
    const group = element('div', 'zf-light-actions');
    const row = element('div', 'zf-light-toolbar');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', '动态操作');
    const status = element('span', 'zf-light-state');
    status.setAttribute('role', 'status');
    const item = api.target(entry);
    const format = n => typeof n === 'number' ? n.toLocaleString('zh-CN') : '';
    if (item) {
      let voting = entry.voting || '';
      let votes = entry.votes;
      let liked = Boolean(entry.liked);
      let likes = entry.likes;
      const up = control('up', '', '赞同', () => vote('up'));
      const down = control('down', '', '反对', () => vote('down'));
      const like = control('like', '喜欢', '喜欢', async () => {
        like.disabled = true;
        setStatus(status, '');
        try {
          await write(item, { operation: 'like', selected: liked });
          liked = !liked;
          if (likes !== undefined) likes = Math.max(0, likes + (liked ? 1 : -1));
          update();
        } catch (error) {
          setStatus(status, error.message);
        } finally {
          like.disabled = false;
        }
      });
      function update() {
        up.querySelector('span').textContent = '赞同' + (votes === undefined ? '' : ' ' + format(votes));
        up.setAttribute('aria-pressed', String(voting === 'up'));
        down.setAttribute('aria-pressed', String(voting === 'down'));
        like.querySelector('span').textContent = '喜欢' + (likes === undefined ? '' : ' ' + format(likes));
        like.setAttribute('aria-pressed', String(liked));
      }
      async function vote(direction) {
        up.disabled = down.disabled = true;
        setStatus(status, '');
        const selected = voting === direction;
        const next = selected ? '' : direction;
        try {
          await write(item, { operation: 'vote', direction: item.plural === 'pins' ? direction : next || 'neutral', selected });
          if (votes !== undefined) votes = Math.max(0, votes + Number(next === 'up') - Number(voting === 'up'));
          voting = next;
          update();
        } catch (error) {
          setStatus(status, error.message);
        } finally {
          up.disabled = down.disabled = false;
        }
      }
      update();
      if (['answers', 'articles', 'pins', 'zvideos'].includes(item.plural)) row.append(up);
      if (['answers', 'articles', 'zvideos'].includes(item.plural)) row.append(down);
      let section;
      const comment = control('comment', entry.comments === undefined ? '评论' : format(entry.comments) + ' 条评论', '', () => {
        if (!section) {
          section = commentsPanel(item, comment);
          group.append(section.panel);
        }
        comment.setAttribute('aria-expanded', String(section.toggle()));
      });
      comment.setAttribute('aria-expanded', 'false');
      row.append(comment);
      if (item.plural !== 'questions') {
        const collect = control('collect', '收藏', '', () => favorites(item, collect));
        collect.dataset.zfCollectionCount = format(entry.collections);
        bindCollection(collect, item, entry.collected);
        row.append(collect);
      }
      if (['answers', 'articles', 'pins', 'zvideos'].includes(item.plural)) row.append(like);
    }

    async function copy() {
      try {
        await navigator.clipboard.writeText(entry.url);
        setStatus(status, '链接已复制');
      } catch {
        setStatus(status, '复制失败，请打开原文复制链接');
      }
    }
    const share = control('share', '分享', '', () => {});
    const shareMenu = menu(share, [
      ['复制链接', copy],
      ['扫码分享', () => {
        const generator = globalThis.qrcode;
        if (!generator) {
          setStatus(status, '二维码暂不可用，可以复制链接');
          return;
        }
        const { body } = dialog('扫码分享', '微信扫码查看');
        const shareUrl = new URL(entry.url);
        shareUrl.hash = 'showWechatShareTip';
        const qr = generator(0, 'M');
        qr.addData(shareUrl.href);
        qr.make();
        const image = element('img', 'zf-light-qr');
        image.alt = '原文链接二维码';
        image.src = qr.createDataURL(5, 18);
        body.append(image);
      }],
      ['转发到想法', async () => {
        if (!item) {
          setStatus(status, '这条动态暂不能转发到想法');
          return;
        }
        try {
          await write(item, { operation: 'forward', url: entry.url });
        } catch (error) {
          setStatus(status, error.message);
        }
      }],
      ['私信分享', async () => {
        if (!item) return setStatus(status, '这条动态暂不能使用私信分享');
        try {
          await write(item, { operation: 'private', url: entry.url, title: entry.title });
        } catch {
          nativeMenuAction(entry, '分享', '私信分享', status);
        }
      }],
      ['新浪微博', () => {
        const url = new URL('https://service.weibo.com/share/share.php');
        url.searchParams.set('url', entry.url);
        if (entry.title) url.searchParams.set('title', entry.title);
        window.open(url.href, '_blank', 'noopener,noreferrer');
      }]
    ]);
    const more = control('more', '', '更多', () => {});
    const moreMenu = menu(more, [
      ['打开知乎原文', () => window.open(entry.url, '_blank', 'noopener,noreferrer')],
      ['转载说明', () => {
        const { body } = dialog('转载说明');
        body.append(element('p', '', entry.copyable === false
          ? '作者已设置禁止转载。' : '转载条件请以知乎原文中的作者声明为准。'));
      }],
      ['举报', async () => {
        if (!item) return setStatus(status, '这条动态暂不能在此举报');
        try {
          await write(item, { operation: 'report', url: entry.url });
        } catch {
          nativeMenuAction(entry, '更多', '举报', status);
        }
      }]
    ]);
    row.append(share, more);
    group.prepend(row, shareMenu, moreMenu, status);
    return group;
  }

  globalThis.ZFLightActions = { render, openImage, favorites };
})();

