import { badRequest, unwrap } from './errors.js';

// Animal categories (dog, cat, ...) change only through migrations, so they
// are loaded once and shared by every module that maps between a category's
// name (what the API speaks) and its id (what the tables store).
export function createCategoryDirectory({ anon }) {
  let loaded = null;

  function load() {
    if (!loaded) {
      loaded = (async () => {
        const rows = unwrap(await anon.from('animal_categories').select('id, name'));
        return {
          idByName: new Map(rows.map((row) => [row.name, row.id])),
          nameById: new Map(rows.map((row) => [row.id, row.name])),
        };
      })();
      loaded.catch(() => {
        loaded = null; // retry on the next request
      });
    }
    return loaded;
  }

  return {
    async idOf(name) {
      const id = (await load()).idByName.get(name);
      if (!id) throw badRequest(`Unknown animal category "${name}"`);
      return id;
    },
    async nameOf(id) {
      return (await load()).nameById.get(id) ?? null;
    },
  };
}
