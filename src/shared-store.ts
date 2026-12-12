import { realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { findConfig, type Config } from './config.js';
import { samePath } from './markdown.js';

type ConfigFile = NonNullable<ReturnType<typeof findConfig>>;

export type StoreMember = { root: string; id: string; config: Config; name: string; text: string };

export function storeProject(root: string, config: Config, id: string): ConfigFile {
  const directory = config.stores && Object.hasOwn(config.stores, id) ? config.stores[id] : undefined;
  if (!directory) throw new Error(`Unknown store "${id}". Run hasw stores.`);
  const checkout = resolve(root, directory);
  if (!statSync(checkout, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`Shared store "${id}" directory does not exist: ${checkout}.`);
  }
  const canonical = realpathSync(checkout);
  if (samePath(realpathSync(root), canonical)) throw new Error(`Shared store "${id}" points back to its member project.`);
  const target = findConfig(canonical, true);
  if (!target) throw new Error(`Shared store "${id}" needs a HASW configuration at ${canonical}. Run hasw init there first.`);
  if (target.config.store) throw new Error(`Shared store "${id}" points to another member. Link directly to the planning repository.`);
  return target;
}

export function bindStore(root: string, config: Config, id: string, path?: string): Config {
  const bound = { ...config, store: id, ...(path === undefined ? {} : { stores: { ...config.stores, [id]: path } }) };
  storeProject(root, bound, id);
  return bound;
}
