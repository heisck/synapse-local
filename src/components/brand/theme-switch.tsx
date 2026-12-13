"use client";

import { useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { APP_THEMES, readTheme, saveTheme, subscribeTheme, type AppTheme } from "@/lib/theme/app-theme";
import { cn } from "@/lib/utils";

const THEME_ICONS: Record<AppTheme, { icon: typeof Sun; label: string }> = {
  light: { icon: Sun, label: "Light theme" },
  dark: { icon: Moon, label: "Dark theme" },
  system: { icon: Monitor, label: "Match the system theme" },
};

/**
 * Vertical pill corners per slot. The track is w-11 (44px) with a 1px border and 4px padding, so a cap concentric with
 * its round end has a 17px radius. The top slot rounds its top that way and the bottom slot its bottom, so the pill
 * follows the track's curve with no gap at the end; the other end shares the 26px slot height (17 + 9). Owner, 2026-12-12.
 */
const VERTICAL_PILL_RADIUS: Record<AppTheme, string> = {
  light: "17px 17px 13px 13px / 17px 17px 9px 9px",
  dark: "13px",
  system: "13px 13px 17px 17px / 9px 9px 17px 17px",
};

/** Synapse's three-way theme switch, icons only. Vertical in the collapsed rail. */
export function ThemeSwitch({ vertical = false }: { vertical?: boolean }) {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => "system" as const);
  const index = APP_THEMES.indexOf(theme);
  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className={cn("relative flex rounded-full border border-border/70 bg-muted/40 p-1", vertical ? "w-11 flex-col" : "items-center")}
    >
      <span
        aria-hidden="true"
        data-testid="theme-pill"
        className="pointer-events-none absolute left-1 top-1 rounded-full bg-primary shadow-sm transition-[transform,border-radius] duration-300 ease-out motion-reduce:transition-none"
        style={vertical
          ? { width: "calc(100% - 0.5rem)", height: "calc((100% - 0.5rem) / 3)", transform: `translateY(${index * 100}%)`, borderRadius: VERTICAL_PILL_RADIUS[theme] }
          : { height: "calc(100% - 0.5rem)", width: "calc((100% - 0.5rem) / 3)", transform: `translateX(${index * 100}%)` }}
      />
      {APP_THEMES.map((value) => {
        const { icon: Icon, label } = THEME_ICONS[value];
        const active = value === theme;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={label}
            onClick={() => saveTheme(value)}
            className={cn(
              "relative z-10 flex flex-1 items-center justify-center rounded-full py-1.5 transition-colors",
              active ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        );
      })}
    </div>
  );
}
