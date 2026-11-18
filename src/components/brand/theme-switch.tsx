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
        className="pointer-events-none absolute left-1 top-1 rounded-full bg-primary shadow-sm transition-transform duration-300 ease-out motion-reduce:transition-none"
        style={vertical
          ? { width: "calc(100% - 0.5rem)", height: "calc((100% - 0.5rem) / 3)", transform: `translateY(${index * 100}%)` }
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
