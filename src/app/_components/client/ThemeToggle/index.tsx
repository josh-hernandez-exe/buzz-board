"use client";

import { Moon, Sun } from "lucide-react";

import { Button } from "@/app/_components/ui/button";
import { THEME_CHOICE_ATTRIBUTE, THEME_STORAGE_KEY } from "@/utils/theme";

function toggleTheme() {
  const root = document.documentElement;
  const next = root.classList.toggle("dark") ? "dark" : "light";
  root.setAttribute(THEME_CHOICE_ATTRIBUTE, next);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // When storage is blocked, the choice still lasts for this page.
  }
}

/** The same pre-paint class controls both the palette and the button label. */
export function ThemeToggle() {
  return (
    <Button variant="ghost" size="sm" onClick={toggleTheme}>
      <span className="inline-flex items-center gap-1.5 dark:hidden">
        <Sun aria-hidden className="size-4" />
        Light mode<span className="sr-only">. Switch to dark mode</span>
      </span>
      <span className="hidden items-center gap-1.5 dark:inline-flex">
        <Moon aria-hidden className="size-4" />
        Dark mode<span className="sr-only">. Switch to light mode</span>
      </span>
    </Button>
  );
}
