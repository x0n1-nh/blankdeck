// Q65B fork: local app search. It matches the shown app name, ignoring case and accents.
import type { InstalledApp } from "../../contracts/launcher";

import { shortAppName } from "./appNames";

export const APP_SEARCH_MAX_LENGTH = 40;

// Latin, Greek and Cyrillic accents, and Arabic vowel and hamza marks.
const COMBINING_MARKS = /[\u0300-\u036f\u064b-\u065f\u0670]/g;

const searchKey = (text: string) => text.normalize("NFD").replace(COMBINING_MARKS, "").toLowerCase().trim();

// An empty search returns every app.
export const searchApps = (apps: readonly InstalledApp[], query: string): readonly InstalledApp[] => {
  const wanted = searchKey(query);
  return wanted ? apps.filter((app) => searchKey(shortAppName(app.name)).includes(wanted)) : apps;
};
