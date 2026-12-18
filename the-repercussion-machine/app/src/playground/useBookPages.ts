import { useCallback, useState } from "react";
import type { BookPage } from "../components/book";

const KEY = "scholar-playground-books";

function load(): Record<string, BookPage[]> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
}

/**
 * What has been written in each book, by key (shelf and book number). Kept
 * in this browser's localStorage so the mockup remembers it across reloads.
 */
export function useBookPages() {
  const [all, setAll] = useState(load);
  const get = useCallback((key: string) => all[key] ?? [], [all]);
  const set = useCallback((key: string, pages: BookPage[]) => {
    setAll((prev) => {
      const next = { ...prev, [key]: pages };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Private mode or full storage: keep it for this session only.
      }
      return next;
    });
  }, []);
  return { get, set };
}
