# ChatPanel: talking to the Scholar

A side panel styled as a 16-bit RPG dialogue window.

```tsx
<ChatPanel
  side="right"                 // 'left' | 'right' | 'bottom'; the pixel rim faces the scene
  mobile={false}               // true: the phone layout (no large portrait, 44px controls,
                               // 16px input, a full-screen conversation that leaves the keyboard down)
  expanded={expanded}          // compact ↔ full conversation
  onExpandedChange={setExpanded}
  messages={messages}          // ChatMessage[]: { id, role: 'user' | 'scholar', text }
  live={live}                  // the Scholar line being typed: { id, shown, done }
  thinking={thinking}          // shows "Considering…" and the dot loader
  onSend={ask}
  onSkip={speech.finish}       // click a line being typed to reveal it
  disabled={busy}              // nothing can be sent now; the draft is kept
  suggestions={['What if…']}   // starter questions, until the user speaks
  portrait={(size) => <ScholarPortrait … />}  // 'large' (compact) | 'small' (full header)
  thumbnail={PORTRAIT_STILL}   // still image beside each of his messages
/>
```

- **Compact** (312px): his talking portrait, your last question and his
  latest reply (long replies fade out), a link to the conversation and a
  one-line composer. A click anywhere but the composer opens the full
  conversation.
- **Full** (up to 600px): a small talking portrait in the header, the whole
  history (his lines in navy boxes, yours on parchment), and a three-line
  composer. Enter sends; Shift+Enter adds a new line. Send is a click, not a form
  submit, so it works in a sandboxed scene frame without `allow-forms`.

The panel is a flex child and fills the viewport height. Put it next to
the scene in a row. `side="right"` puts itself last with CSS `order`. The
draft survives switching between compact and full.

The panel knows nothing about the avatar: the page passes the portrait in.
Feed `live` and the portrait from the same `useScholarSpeech` so the text,
the portrait and the full-body avatar share one lip sync.
