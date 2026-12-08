(() => {
  'use strict';

  const supported = [
    { id: 'answer', label: '发布的回答' },
    { id: 'article', label: '发布的文章' },
    { id: 'pin', label: '发布的想法' },
    { id: 'question', label: '发布的提问' },
    { id: 'video', label: '发布的视频' }
  ];
  const mixedOnly = [
    { id: 'voteup', label: '赞同动态' },
    { id: 'collect', label: '收藏动态' },
    { id: 'other', label: '其他动态' }
  ];
  const categories = [...supported, ...mixedOnly];
  const supportedIds = supported.map(category => category.id);
  const mixedIds = mixedOnly.map(category => category.id);
  const ids = new Set(categories.map(category => category.id));

  function allSupported() {
    return [...supportedIds];
  }

  function allMixed() {
    return [...mixedIds];
  }

  function all() {
    return [...supportedIds, ...mixedIds];
  }

  function normalizeSupported(value) {
    if (!Array.isArray(value)) return allSupported();
    const selected = [...new Set(value.filter(id => supportedIds.includes(id)))];
    return selected.length ? selected : allSupported();
  }

  function normalizeMixed(value, selectedSupported = allSupported()) {
    if (!allSupported().every(id => selectedSupported.includes(id))) return [];
    if (!Array.isArray(value)) return allMixed();
    return [...new Set(value.filter(id => mixedIds.includes(id)))];
  }

  function usesMixed(value) {
    const selected = new Set(normalizeSupported(value));
    return allSupported().every(id => selected.has(id));
  }

  function normalize(value) {
    if (!Array.isArray(value)) return all();
    const selected = [...new Set(value.filter(id => ids.has(id)))];
    return selected.length ? selected : all();
  }

  function classify(verb, action) {
    const text = String(action || '');
    if (/^MEMBER_VOTEUP_/.test(verb) || text.includes('赞同')) return 'voteup';
    if (/^MEMBER_COLLECT_/.test(verb) || text.includes('收藏')) return 'collect';
    if (verb === 'MEMBER_CREATE_ANSWER' || /回答了问题|添加了回答/.test(text)) return 'answer';
    if (verb === 'MEMBER_CREATE_ARTICLE' || /发表了文章|发布了文章/.test(text)) return 'article';
    if (['MEMBER_CREATE_PIN', 'MEMBER_ADD_PIN'].includes(verb) || /发布了想法|添加了想法/.test(text)) return 'pin';
    if (verb === 'MEMBER_FOLLOW_QUESTION' || text.includes('关注了问题')) return 'other';
    if (verb === 'MEMBER_CREATE_QUESTION' || /提出了问题|发布了问题/.test(text)) return 'question';
    if (verb === 'MEMBER_CREATE_ZVIDEO' || /发布了视频|发表了视频/.test(text)) return 'video';
    return 'other';
  }

  function filter(entries, value) {
    const selected = new Set(normalize(value));
    return entries.filter(entry => selected.has(entry.kind || classify('', entry.action)));
  }

  globalThis.ZFActivityScope = {
    categories, supported, mixedOnly, allSupported, allMixed, all,
    normalizeSupported, normalizeMixed, usesMixed, normalize, classify, filter
  };
})();
