// CodeMirror and Vim bindings shared by every Buf tab.
import {
  collab,
  getClientID,
  getSyncedVersion,
  receiveUpdates,
  sendableUpdates,
} from "@codemirror/collab";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  ensureSyntaxTree,
  HighlightStyle,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import {
  ChangeSet,
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  Transaction,
} from "@codemirror/state";
import {
  Decoration,
  drawSelection,
  EditorView,
  keymap,
  placeholder,
  WidgetType,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";

import { Vim, vim } from "@replit/codemirror-vim";

window.CM = {
  Vim,
  vim,
  ChangeSet,
  collab,
  Compartment,
  Decoration,
  defaultKeymap,
  drawSelection,
  EditorSelection,
  EditorState,
  EditorView,
  ensureSyntaxTree,
  getClientID,
  getSyncedVersion,
  HighlightStyle,
  history,
  historyKeymap,
  indentWithTab,
  keymap,
  markdown,
  markdownLanguage,
  placeholder,
  Prec,
  receiveUpdates,
  sendableUpdates,
  StateEffect,
  StateField,
  syntaxHighlighting,
  syntaxTree,
  tags,
  Transaction,
  WidgetType,
};
