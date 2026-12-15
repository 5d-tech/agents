export interface BookPage {
  title: string;
  body: string;
}

/** The cover: red for The Repercussion Machine, green for The Lore Library. */
export type BookBinding = "red" | "green";

export const blankPage = (): BookPage => ({ title: "", body: "" });

/** `ref` on OpenBook: close it with its animation, as the close button does, or turn it to a page. */
export interface OpenBookHandle {
  close: () => void;
  /**
   * Turn to the spread holding this 1-based page, clamped to the book. During
   * a page turn the target waits and the latest one wins. Returns false, and
   * does nothing, when the book is closing: the caller must reopen it.
   */
  goTo: (page: number) => boolean;
}
