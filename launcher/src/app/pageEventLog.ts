// Q65B fork: in-memory log of page lifecycle events (visibility, focus, blur), read during Home tests
// through the developer inspector. Nothing is stored or sent anywhere.
const LIMIT = 200;

export interface PageEvent {
  readonly at: number;
  readonly event: string;
  readonly hidden: boolean;
}

declare global {
  interface Window {
    AeroPageEvents?: readonly PageEvent[];
  }
}

export const installPageEventLog = (host: Window) => {
  const events: PageEvent[] = [];
  const log = (event: string) => {
    events.push({ at: Date.now(), event, hidden: host.document.hidden });
    if (events.length > LIMIT) {
      events.shift();
    }
  };
  const visibility = () => log(host.document.hidden ? "hidden" : "visible");
  const blur = () => log("blur");
  const focus = () => log("focus");
  host.document.addEventListener("visibilitychange", visibility);
  host.addEventListener("blur", blur);
  host.addEventListener("focus", focus);
  log("start");
  return {
    events: events as readonly PageEvent[],
    dispose() {
      host.document.removeEventListener("visibilitychange", visibility);
      host.removeEventListener("blur", blur);
      host.removeEventListener("focus", focus);
    },
  };
};
