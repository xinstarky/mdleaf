export interface IndexedDatabaseOptions {
  readonly name: string;
  readonly version: number;
  readonly upgrade: (database: IDBDatabase) => void;
  readonly unavailableMessage: () => string;
  readonly openErrorMessage: () => string;
}

/** 惰性打开并缓存单个 IndexedDB 数据库；打开失败后会清空缓存以便下次重试。 */
export function createIndexedDatabase(options: IndexedDatabaseOptions): () => Promise<IDBDatabase> {
  let databasePromise: Promise<IDBDatabase> | null = null;

  function open(): Promise<IDBDatabase> {
    return new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error(options.unavailableMessage()));
        return;
      }
      const request = indexedDB.open(options.name, options.version);
      request.onupgradeneeded = () => {
        options.upgrade(request.result);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error(options.openErrorMessage()));
    });
  }

  return () => {
    if (databasePromise === null) {
      databasePromise = open().catch((error: unknown) => {
        databasePromise = null;
        throw error;
      });
    }
    return databasePromise;
  };
}
