(async function () {
  const paths = ['/miniprogram/config.js', '/miniprogram/lib/api.js', '/miniprogram/lib/demo.js', '/miniprogram/lib/service.js', '/miniprogram/lib/memory.js', '/miniprogram/pages/home/index.js'];
  const sources = Object.fromEntries(await Promise.all(paths.map(async p => [p, await (await fetch(new URL('.' + p, document.baseURI))).text()])));
  const css = await Promise.all(['/miniprogram/app.wxss', '/miniprogram/pages/home/index.wxss'].map(async p => (await fetch(new URL('.' + p, document.baseURI))).text()));
  document.querySelector('#mini-css').textContent = css.join('\n').replace(/(-?[\d.]+)rpx/g, (_, n) => `${Number(n) / 2}px`).replace(/\bpage\s*\{/g, '#app{');
  let markup = await (await fetch(new URL('./miniprogram/pages/home/index.wxml', document.baseURI))).text();
  markup = markup.replace(/<textarea([^>]*?)\/>/g, '<textarea$1></textarea>');
  const template = document.createElement('template'); template.innerHTML = markup;
  let page, renderPending = false;
  const cache = {};
  const toast = title => { const e = document.querySelector('#toast'); e.textContent = title; e.style.display = 'block'; setTimeout(() => e.style.display = 'none', 2300); };
  window.wx = {
    getStorageSync(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
    setStorageSync(key, data) { localStorage.setItem(key, JSON.stringify(data)); },
    showToast({ title }) { toast(title); },
    async showModal(o) { if (o.showCancel === false) { alert(`${o.title}\n\n${o.content}`); return { confirm: true }; } return { confirm: confirm(`${o.title}\n\n${o.content}`) }; },
    navigateTo({ url }) { const query = url.includes('?') ? url.slice(url.indexOf('?')) : ''; location.href = new URL('./', document.baseURI).href + query; },
    stopPullDownRefresh() {}
  };
  window.Page = definition => {
    page = definition;
    page.setData = patch => {
      for (const [path, value] of Object.entries(patch)) {
        const parts = path.split('.'); let target = page.data;
        parts.slice(0, -1).forEach(k => target = target[k]); target[parts.at(-1)] = value;
      }
      if (Object.keys(patch).every(k => k.startsWith('form.draft.'))) return;
      if (!renderPending) { renderPending = true; queueMicrotask(() => { renderPending = false; render(); }); }
    };
  };
  function load(path) {
    if (cache[path]) return cache[path].exports;
    const module = { exports: {} }; cache[path] = module;
    const require = spec => { const target = new URL(spec + (spec.endsWith('.js') ? '' : '.js'), 'http://local' + path).pathname; return load(target); };
    new Function('require', 'module', 'exports', sources[path])(require, module, module.exports);
    return module.exports;
  }
  function evaluate(expression, scope) {
    try { return new Function('scope', `with(scope){return (${expression})}`)(scope); }
    catch { return ''; }
  }
  function val(value, scope) {
    const whole = value.match(/^\{\{([\s\S]*)\}\}$/);
    if (whole && !whole[1].includes('{{')) return evaluate(whole[1], scope);
    return value.replace(/\{\{([\s\S]*?)\}\}/g, (_, expr) => evaluate(expr, scope) ?? '');
  }
  function emitChildren(parent, scope, destination) {
    let branch = null;
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) { destination.append(document.createTextNode(val(node.textContent, scope))); continue; }
      if (node.nodeType !== 1) continue;
      if (node.hasAttribute('wx:if')) { branch = !!val(node.getAttribute('wx:if'), scope); if (!branch) continue; }
      else if (node.hasAttribute('wx:elif')) { if (branch) continue; branch = !!val(node.getAttribute('wx:elif'), scope); if (!branch) continue; }
      else if (node.hasAttribute('wx:else')) { if (branch) continue; branch = true; }
      else branch = null;
      const loop = node.getAttribute('wx:for');
      if (loop) { const items = val(loop, scope) || []; if (!Array.isArray(items)) console.error('Invalid loop', loop, typeof items, items); (Array.isArray(items) ? items : []).forEach((item, index) => emit(node, { ...scope, [node.getAttribute('wx:for-item') || 'item']: item, [node.getAttribute('wx:for-index') || 'index']: index }, destination)); }
      else emit(node, scope, destination);
    }
  }
  function emit(node, scope, destination) {
    const tag = node.tagName.toLowerCase();
    if (tag === 'block') { emitChildren(node, scope, destination); return; }
    if (tag === 'picker') {
      const mode = val(node.getAttribute('mode') || '', scope), key = val(node.getAttribute('data-key'), scope);
      const elem = document.createElement(mode ? 'input' : 'select'); elem.className = 'picker';
      if (mode) { elem.type = mode; elem.value = val(node.getAttribute('value') || '', scope); }
      else { const range = val(node.getAttribute('range'), scope), rangeKey = node.getAttribute('range-key'); range.forEach((o, index) => { const option = document.createElement('option'); option.value = index; option.textContent = o[rangeKey]; elem.append(option); }); elem.value = range.findIndex(o => o.value === page.data.form.draft[key]); }
      elem.onchange = () => page[mode ? 'input' : 'select']({ currentTarget: { dataset: { key } }, detail: { value: elem.value } });
      destination.append(elem); return;
    }
    const elem = document.createElement(tag === 'scroll-view' || tag === 'view' ? 'div' : tag === 'text' ? 'span' : tag);
    for (const attr of node.attributes) {
      if (attr.name.startsWith('wx:') || attr.name.startsWith('bind') || attr.name.startsWith('catch') || attr.name === 'open-type') continue;
      const value = val(attr.value, scope);
      if (attr.name === 'disabled') elem.disabled = !!value;
      else if (attr.name === 'value') elem.value = value ?? '';
      else elem.setAttribute(attr.name, value ?? '');
    }
    if (tag === 'input') { const type = node.getAttribute('type'); if (['digit', 'number'].includes(type)) { elem.type = 'text'; elem.inputMode = 'decimal'; } }
    const invoke = (name, event) => page[name]({ currentTarget: { dataset: { ...elem.dataset } }, detail: { value: event.target.value } });
    for (const attr of node.attributes) {
      if (['bindtap', 'catchtap'].includes(attr.name)) elem.addEventListener('click', event => { if (attr.name === 'catchtap') event.stopPropagation(); invoke(attr.value, event); });
      if (attr.name === 'bindinput') elem.addEventListener('input', event => invoke(attr.value, event));
    }
    if (node.getAttribute('open-type') === 'share') elem.onclick = async () => {
      const info = page.onShareAppMessage(), query = info.path.split('?')[1];
      const link = new URL('./', document.baseURI).href + (query ? '?' + query : '');
      try { await navigator.clipboard.writeText(link); toast('演示链接已复制'); } catch { prompt('复制演示链接（真实微信分享需正式环境）', link); }
    };
    if (!['input', 'textarea'].includes(tag)) emitChildren(node, scope, elem);
    if (tag === 'textarea') elem.value = val(node.getAttribute('value') || '', scope);
    destination.append(elem);
  }
  function render() { const result = document.createDocumentFragment(); emitChildren(template.content, page.data, result); document.querySelector('#app').replaceChildren(result); }
  load('/miniprogram/pages/home/index.js');
  for (const key of Object.keys(page)) if (typeof page[key] === 'function') page[key] = page[key].bind(page);
  render(); page.onLoad(Object.fromEntries(new URLSearchParams(location.search)));
})();
