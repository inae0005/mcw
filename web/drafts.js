let database;
async function db() {
  if (!database) database = new Promise((resolve,reject) => {
    const request = indexedDB.open('connection-workbench',1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
  return database;
}
export async function draftStore(action,key,value) {
  const database = await db();
  return new Promise((resolve,reject) => {
    const tx = database.transaction('drafts',action === 'get' ? 'readonly' : 'readwrite');
    const store = tx.objectStore('drafts'); const request = action === 'get' ? store.get(key) : action === 'put' ? store.put(value,key) : store.delete(key);
    tx.oncomplete = () => resolve(request.result); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
  });
}
