import { Problem, type Habit } from "../lib/types";
import { parseExport } from "../lib/habitkit";

// Chromium desktop only. The handle stays on this device and can only be used
// while the browser grants read access. Never persist a copy of any file here.
export type BackupFolder = {
  values(): AsyncIterable<{
    name: string;
    kind: string;
    getFile: () => Promise<File>;
  }>;
  queryPermission: () => Promise<PermissionState>;
  requestPermission: () => Promise<PermissionState>;
};
declare global {
  interface Window {
    showDirectoryPicker?: (options: { mode: "read" }) => Promise<BackupFolder>;
  }
}
export type FolderLink = {
  handle: BackupFolder;
  onOpen: boolean;
  backupAt?: number;
};
export class FolderAccess extends Problem {
  constructor() {
    super("Allow read access to the HabitKit folder or upload a file.");
  }
}
export type BackupCheck =
  | "permission"
  | "review"
  | "error"
  | { at: string; backupAt?: number; version?: string };
export async function storedFolder(
  email: string,
  value?: FolderLink | null,
): Promise<FolderLink | undefined> {
  // Keep handles separate if the owner of a self-hosted instance changes.
  const key = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(email),
  );
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("baseline-files", 1);
    open.onerror = () => reject(open.error);
    open.onupgradeneeded = () => open.result.createObjectStore("links");
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise<FolderLink | undefined>((resolve, reject) => {
      const tx = database.transaction(
        "links",
        value === undefined ? "readonly" : "readwrite",
      );
      const store = tx.objectStore("links");
      const request =
        value === undefined
          ? store.get(key)
          : value === null
            ? store.delete(key)
            : store.put(value, key);
      tx.oncomplete = () =>
        resolve(value === undefined ? request.result : (value ?? undefined));
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    database.close();
  }
}
export async function readFile(file: File): Promise<Habit[]> {
  if (file.size > 64 * 1024 * 1024)
    throw new Problem("Choose a HabitKit JSON file under 64 MB.");
  try {
    return parseExport(await file.text());
  } catch (e) {
    if (e instanceof Problem) throw e;
    throw new Problem(
      "Can’t read this backup. Download the file from iCloud and try again.",
    );
  }
}
export async function newest(folder: BackupFolder, prompt = true) {
  try {
    if (
      (await folder.queryPermission()) !== "granted" &&
      (!prompt || (await folder.requestPermission()) !== "granted")
    )
      throw new FolderAccess();
    let file: undefined | { getFile: () => Promise<File> };
    let timestamp = 0;
    for await (const entry of folder.values()) {
      const match = /^habitkit_backup_.+_(\d{13})\.json$/i.exec(entry.name);
      if (entry.kind === "file" && match && Number(match[1]) > timestamp) {
        timestamp = +match[1];
        file = entry;
      }
    }
    if (!file)
      throw new Problem(
        "No daily HabitKit backup found here. Select the HabitKit folder in iCloud Drive.",
      );
    return { file: await file.getFile(), backupAt: timestamp };
  } catch (e) {
    if (e instanceof Problem) throw e;
    if (e instanceof DOMException && e.name === "NotAllowedError")
      throw new FolderAccess();
    throw new Problem(
      "Can’t open the backup. Re-link the HabitKit folder in Settings.",
    );
  }
}
