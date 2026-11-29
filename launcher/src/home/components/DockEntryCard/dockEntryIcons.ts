import type { LucideIcon } from "lucide-preact";
import { Gamepad2, Globe, Tv } from "lucide-preact";

export const DOCK_ENTRY_ICONS = { ps5: Gamepad2, web: Globe, input: Tv } satisfies Record<string, LucideIcon>;
