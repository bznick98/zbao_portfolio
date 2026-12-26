// The few Redis commands the Visa store uses, in memory.
export function fakeRedis() {
  const data = new Map();
  const redis = async commands => commands.map(([name, key, value, , , mode]) => {
    if (name === 'INCR') { data.set(key, (data.get(key) ?? 0) + 1); return data.get(key); }
    if (name === 'GET') return data.get(key) ?? null;
    if (name === 'DEL') return data.delete(key) ? 1 : 0;
    if (name === 'SET') { if (mode && data.has(key) === (mode === 'NX')) return null; data.set(key, value); return 'OK'; }
    return 1;
  });
  return Object.assign(redis, { data });
}
