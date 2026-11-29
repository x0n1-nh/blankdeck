// Q65B fork: dock folders. The dock holds one entry per folder (FOLDER_ENTRY_PREFIX + id); the folder's own
// entries live in the `folders` setting. Every entry is in one place only: the dock or a single folder.
import type { AppFolder } from "../../contracts/preferences";

export const FOLDER_ENTRY_PREFIX = "__folder.";
export const MAX_FOLDERS = 20;
export const MAX_FOLDER_ITEMS = 50;
export const FOLDER_NAME_MAX_LENGTH = 30;

const FOLDER_ID = /^[a-z0-9]{1,16}$/;
const ENTRY_ID = /^[A-Za-z0-9_.-]{1,200}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

interface DockState {
  readonly folders: readonly AppFolder[];
  readonly home: readonly string[];
}

export const folderEntryId = (id: string) => FOLDER_ENTRY_PREFIX + id;

export const folderIdOf = (entry: string) =>
  entry.startsWith(FOLDER_ENTRY_PREFIX) ? entry.slice(FOLDER_ENTRY_PREFIX.length) : null;

export const findFolder = (folders: readonly AppFolder[], id: string | null | undefined) =>
  folders.find((folder) => folder.id === id) || null;

export const cleanFolderName = (value: unknown) =>
  typeof value === "string" ? value.replace(CONTROL_CHARACTERS, "").trim().slice(0, FOLDER_NAME_MAX_LENGTH).trim() : "";

// The dock or any folder.
export const isOnHome = ({ home, folders }: DockState, entry: string) =>
  home.includes(entry) || folders.some((folder) => folder.items.includes(entry));

// Takes an entry out of the dock and every folder.
export const withoutEntry = ({ home, folders }: DockState, entry: string) => ({
  home: home.filter((item) => item !== entry),
  folders: folders.map((folder) =>
    folder.items.includes(entry) ? { ...folder, items: folder.items.filter((item) => item !== entry) } : folder,
  ),
});

// Deleting a folder puts its entries back on the dock where the folder card was.
export const deleteFolderPatch = ({ home, folders }: DockState, id: string) => {
  const folder = findFolder(folders, id);
  const card = home.indexOf(folderEntryId(id));
  const items = folder ? folder.items : [];
  const at = card < 0 ? home.length : card;
  const rest = home.filter((item) => item !== folderEntryId(id));
  return {
    home: [...rest.slice(0, at), ...items, ...rest.slice(at)],
    folders: folders.filter((item) => item.id !== id),
  };
};

// Ticking an entry moves it into the folder; unticking puts it on the dock right after the folder card.
export const toggleFolderItemPatch = (state: DockState, id: string, entry: string) => {
  const folder = findFolder(state.folders, id);
  if (!folder || folderIdOf(entry) !== null) {
    return null;
  }
  const removed = withoutEntry(state, entry);
  if (folder.items.includes(entry)) {
    const card = removed.home.indexOf(folderEntryId(id));
    const at = card < 0 ? removed.home.length : card + 1;
    return { ...removed, home: [...removed.home.slice(0, at), entry, ...removed.home.slice(at)] };
  }
  if (folder.items.length >= MAX_FOLDER_ITEMS) {
    return null;
  }
  return {
    ...removed,
    folders: removed.folders.map((item) => (item.id === id ? { ...item, items: [...item.items, entry] } : item)),
  };
};

// Moves an entry from the dock or another folder into a folder (Home long-press menu). Null when it cannot go there.
export const moveToFolderPatch = (state: DockState, entry: string, id: string) => {
  const folder = findFolder(state.folders, id);
  if (
    !folder ||
    folderIdOf(entry) !== null ||
    folder.items.includes(entry) ||
    folder.items.length >= MAX_FOLDER_ITEMS
  ) {
    return null;
  }
  const removed = withoutEntry(state, entry);
  return {
    ...removed,
    folders: removed.folders.map((item) => (item.id === id ? { ...item, items: [...item.items, entry] } : item)),
  };
};

// Moves a folder entry to another entry's place. Positions are taken from the saved list, so entries that are not
// shown (hidden or not installed) are kept. Null when nothing would change.
export const reorderFolderPatch = (
  { folders }: Pick<DockState, "folders">,
  id: string,
  entry: string,
  target: string,
) => {
  const folder = findFolder(folders, id);
  if (!folder || entry === target || !folder.items.includes(entry) || !folder.items.includes(target)) {
    return null;
  }
  const rest = folder.items.filter((item) => item !== entry);
  const at = folder.items.indexOf(target);
  const items = [...rest.slice(0, at), entry, ...rest.slice(at)];
  return { folders: folders.map((item) => (item.id === id ? { ...item, items } : item)) };
};

// Creates a folder holding one entry. Its card takes the entry's dock place, or follows the card of the folder the
// entry came from. Null at the folder limit or for a folder card.
export const newFolderPatch = (state: DockState, entry: string, folder: Readonly<{ id: string; name: string }>) => {
  if (state.folders.length >= MAX_FOLDERS || folderIdOf(entry) !== null || findFolder(state.folders, folder.id)) {
    return null;
  }
  const source = state.folders.find((item) => item.items.includes(entry));
  const removed = withoutEntry(state, entry);
  const sourceCard = source ? removed.home.indexOf(folderEntryId(source.id)) : -1;
  const dockPlace = state.home.indexOf(entry);
  const place = source ? sourceCard + (sourceCard < 0 ? 0 : 1) : dockPlace;
  const at = place < 0 ? removed.home.length : place;
  return {
    folders: [...removed.folders, { id: folder.id, name: cleanFolderName(folder.name), items: [entry] }],
    home: [...removed.home.slice(0, at), folderEntryId(folder.id), ...removed.home.slice(at)],
  };
};

// The first "<prefix> n" name no folder uses yet.
export const nextFolderName = (folders: readonly AppFolder[], name: (number: number) => string) => {
  const taken = new Set(folders.map((folder) => folder.name));
  let number = 1;
  while (taken.has(name(number))) {
    number++;
  }
  return name(number);
};

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

// Validates saved folders against the validated dock. The dock wins over a folder, an earlier folder over a later
// one. A folder is never dropped for its name. Each folder keeps exactly one dock card; a card whose folder is gone
// is removed. Cards are added only to a dock that is set up (`home` not null).
export const normalizeFolders = (value: unknown, home: readonly string[] | null) => {
  const placed = new Set((home || []).filter((entry) => folderIdOf(entry) === null));
  const seen = new Set<string>();
  const folders: AppFolder[] = [];
  for (const item of Array.isArray(value) ? (value as unknown[]) : []) {
    const data = record(item);
    const id = data.id;
    if (typeof id !== "string" || !FOLDER_ID.test(id) || seen.has(id) || folders.length >= MAX_FOLDERS) {
      continue;
    }
    seen.add(id);
    const items: string[] = [];
    for (const entry of Array.isArray(data.items) ? (data.items as unknown[]) : []) {
      if (
        typeof entry === "string" &&
        ENTRY_ID.test(entry) &&
        folderIdOf(entry) === null &&
        !placed.has(entry) &&
        items.length < MAX_FOLDER_ITEMS
      ) {
        placed.add(entry);
        items.push(entry);
      }
    }
    folders.push({ id, name: cleanFolderName(data.name), items });
  }
  if (home === null) {
    // Folders exist only on a dock that is set up; anything else is damaged data.
    return { folders: [], home };
  }
  const cards = home.filter((entry) => {
    const id = folderIdOf(entry);
    return id === null || seen.has(id);
  });
  const missing = folders.filter((folder) => !cards.includes(folderEntryId(folder.id)));
  return { folders, home: [...cards, ...missing.map((folder) => folderEntryId(folder.id))] };
};
