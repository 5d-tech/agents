# Landmarks in the study

The study has the same controls on a desktop and on a phone, but not all of
them are on screen at once. A mark pinned to an element that is not
rendered stays hidden until it is, so where a row gives two selectors, mark
both: only the one on screen is drawn.

| What | Selector | What to say |
|---|---|---|
| The study (the room, the Scholar, the shelf) | `#study` | Everything in the room is here. |
| The Scholar | `#scholar` | You. |
| The shelf swap | `#shelf-swap` | Swaps the red shelf (their lore) and the green shelf (your reports). |
| A book on the shelf in view | `.study-book[data-book="3"]` (books 1 to 64), and `#shelf-zoom` | Click a book to open it. On a phone, tap the shelf first to zoom in. |
| An empty book to write in | the first free red book, as above | Click an empty red book, give it a title, write. |
| The list of books (phone) | `#book-list` | Lists the shelf's books by title. |
| Back to the room (phone) | `#room-back` | Zooms back out of the shelf. |
| The cohesion report | `#report` | Asks you for a report on their whole library. Needs one red book. |
| The note under the shelf | `#note` | Says what to do next, or why they can't. |
| The chat | `#chat` | Where your lines appear and where they write to you. |
| Writing to you | `#chat-input`, and `#chat-send` | Type a question or a proposed addition, then Send. |
| The suggested questions | `#chat-suggestions` | Shown until they first write. |
| The full conversation | `#chat-open` | Opens the whole conversation. |
| Shrinking it again | `#chat-shrink` | Back to the study. |
| An open book: turn pages | `#book-next`, `#book-prev` | Turns the page; on a phone, swiping does too. |
| An open red book: a new page | `#book-add` | Adds a page. |
| An open book: close (and save) | `#book-close` | Closing a red book they changed saves it. Escape closes it too. |

A book on the shelf exists only while its shelf is in view. To point at a
book on the other shelf, mark `#shelf-swap` with the note "then book <n>".

The study is dark wood, warm gold and navy, and the red books are red, so
yellow, orange and red marks blend in. Draw every mark in magenta,
`stroke="#ff2bd6"` (nothing else in the study is that color), with
`stroke-width="4"` and text 18 to 22.
