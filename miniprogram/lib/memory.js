function memoryStore(initial = {}, save = () => {}) {
  let data = JSON.parse(JSON.stringify(initial)), queue = Promise.resolve();
  const copy = v => v == null ? null : JSON.parse(JSON.stringify(v));
  const view = state => ({
    async get(t, key) { return copy(state[t]?.[key]); },
    async set(t, key, value) { (state[t] ||= {})[key] = copy(value); },
    async list(t, filter) { return Object.values(state[t] || {}).filter(v => Object.keys(filter).every(k => v[k] === filter[k])).map(copy); }
  });
  return {
    get: (t, k) => view(data).get(t, k), list: (t, f) => view(data).list(t, f),
    transaction(fn) {
      const run = queue.then(async () => {
        const draft = copy(data), result = await fn(view(draft));
        data = draft; save(copy(data)); return result;
      });
      queue = run.catch(() => {}); return run;
    }
  };
}
module.exports = { memoryStore };
