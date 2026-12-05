// Minimal stand-in for lib/supabase.js. Tokens map to users;
// forUser / anon / admin return whatever fake clients the test provides.
export function fakeSupabase({ users = {}, db = {}, admin = db, anon = db } = {}) {
  return {
    admin,
    anon,
    async verifyToken(token) {
      return users[token] ?? null;
    },
    forUser() {
      return db;
    },
  };
}

// A chainable fake of the supabase-js query builder. Every
// .from(table).x(...).y(...) chain is recorded; when awaited it resolves to
// whatever `onQuery(chain)` returns. rpc calls go to `onRpc(name, args)`.
//   chain.table, chain.ops = [['select', ...args], ['eq', 'id', 1], ...]
//   chain.op('eq') → args of the first matching call
export function fakeClient({ onQuery = () => ({ data: null, error: null }), onRpc = () => ({ data: null, error: null }) } = {}) {
  const queries = [];
  const rpcs = [];

  function from(table) {
    const chain = {
      table,
      ops: [],
      op(name) {
        return this.ops.find(([n]) => n === name)?.slice(1);
      },
      all(name) {
        return this.ops.filter(([n]) => n === name).map(([, ...args]) => args);
      },
    };
    queries.push(chain);
    const builder = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            return (resolve, reject) => Promise.resolve(onQuery(chain)).then(resolve, reject);
          }
          return (...args) => {
            chain.ops.push([prop, ...args]);
            return builder;
          };
        },
      },
    );
    return builder;
  }

  async function rpc(name, args) {
    rpcs.push({ name, args });
    return onRpc(name, args);
  }

  return { from, rpc, queries, rpcs };
}

export const testConfig = { corsOrigin: 'http://localhost:5173' };
