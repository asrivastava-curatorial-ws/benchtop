# The .bnote format (Benchtop notes)

A `.bnote` file holds one note and a copy of every file in it, so the note
stays complete when the original pictures, videos or documents are moved or
deleted. It is an ordinary ZIP archive, readable with any unzip tool, in the
same spirit as EPUB and OpenDocument files.

## Layout

| Entry                         | Content                                                                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mimetype`                    | The text `application/vnd.benchtop.note+zip`. First entry, stored without compression, so the type can be recognised from the first bytes of the file. |
| `note.json`                   | `{"format": "benchtop-note", "version": 1 or 2, "note": { … }}` (below).                                                                               |
| `files/<sha-256>/<file name>` | Each attached file, once, in a folder named by the SHA-256 of its bytes (64 lower-case hex digits).                                                    |
| `index.html`                  | A readable copy of the note that opens in any web browser and links to the files above. Benchtop ignores it when reading.                              |

Readers must ignore entries they do not know. Writers should store files that
are already compressed (JPEG, PNG, video, audio) without compressing them again.

## note.json

```json
{
  "format": "benchtop-note",
  "version": 1,
  "note": {
    "id": "6f1c…",
    "title": "Engine Hall survey",
    "created": "2026-11-22T10:15:00.000Z",
    "modified": "2026-11-22T11:02:41.000Z",
    "pinned": false,
    "tags": [],
    "blocks": [ … ],
    "attachments": [
      { "id": "<sha-256>", "name": "label.png", "type": "image/png", "size": 48213 }
    ]
  }
}
```

`attachments` lists every file the blocks refer to. Each entry's `id` is the
SHA-256 of the file and names its folder under `files/`.

## Blocks

Blocks are drawn in order. Every block has an `id` (any string) and a `type`.

| type        | Fields                                          | Meaning                                                                                                                                                                                                                |
| ----------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text`      | `html`                                          | Rich text. Only `p br div b strong i em u s strike del code pre a ul ol li h1 h2 h3 blockquote sub sup mark table thead tbody tr th td hr` are kept, links (`href`) only to `http:`, `https:` and `mailto:` addresses. |
| `markdown`  | `source`                                        | CommonMark with GitHub tables and task lists; `$…$` and `$$…$$` are LaTeX maths.                                                                                                                                       |
| `code`      | `source`, `language`                            | Source code; `language` is a hint such as `python` or `text`.                                                                                                                                                          |
| `checklist` | `items: [{text, done}]`                         | A to-do list.                                                                                                                                                                                                          |
| `divider`   | —                                               | A horizontal line.                                                                                                                                                                                                     |
| `link`      | `url`, `title`, `note`, `snapshot?`, `savedAt?` | A web address. `snapshot` is the id of an attached PDF copy of the page, saved at `savedAt` (ISO 8601).                                                                                                                |
| `file`      | `file`, `caption`, `width?`                     | An attached file, shown according to its type (picture, video, audio, PDF, 3D model, text or a plain file). `width` (percent) applies to pictures.                                                                     |
| `sketch`    | `scene`                                         | A drawing or mind map (below).                                                                                                                                                                                         |
| `database`  | `db`                                            | A table of typed columns shown as a table, board, gallery or calendar (below).                                                                                                                                         |
| `sheet`     | `sheet`                                         | A spreadsheet with formulas (below).                                                                                                                                                                                   |
| `slides`    | `deck`                                          | A slide deck (below).                                                                                                                                                                                                  |
| `audio`     | `audio`                                         | A sound recording with time marks and a transcript (below).                                                                                                                                                            |

### Sketches

A `sketch` block's `scene` is `{version: 1, nodes, edges, strokes, hand, height, grid}`.
Coordinates are pixels at 100 % zoom; `y` grows downwards. Colours are `#rgb` or
`#rrggbb`; a fill may also be `none`.

| Field     | Content                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nodes`   | Shapes: `{id, shape, x, y, w, h, text, stroke, fill, fillStyle, width, dash, font, seed, auto, parent?}`. `shape` is `rect`, `rounded`, `ellipse`, `diamond`, `cloud`, `sticky` or `text`; `fillStyle` is `hachure`, `cross-hatch` or `solid`; `dash` is `solid`, `dashed` or `dotted`; `font` is the text size in pixels; `auto` makes the size follow the text. A node with `parent` is a topic of a mind map, with a branch drawn from its parent. |
| `edges`   | Connectors: `{id, from, to, stroke, width, dash, head, route, label, font, seed}`. `from` and `to` are `{x, y}` points, or `{node, x, y}` to stick to a node (the point is then only a fallback). `head` is `none`, `end` or `both`; `route` is `straight`, `curved` or `elbow`.                                                                                                                                                                      |
| `strokes` | Pen strokes: `{id, points: [[x, y, pressure], …], color, size}`, pressure from 0 to 1.                                                                                                                                                                                                                                                                                                                                                                |
| `hand`    | `true` for the hand-drawn look (Rough.js lines and the Kalam typeface), `false` for clean lines.                                                                                                                                                                                                                                                                                                                                                      |
| `height`  | Height of the drawing area in the note, 200 to 1600.                                                                                                                                                                                                                                                                                                                                                                                                  |
| `grid`    | `none`, `dots` or `lines`.                                                                                                                                                                                                                                                                                                                                                                                                                            |

`seed` keeps a hand-drawn shape's wobble the same every time it is drawn. In
`index.html` a sketch is an SVG picture, with its fonts inside the page.

### Databases

A `database` block's `db` is `{title, columns, rows, view}`.

- `columns`: `{id, name, kind, options?}`. `kind` is `text`, `number`, `select` (one choice), `tags` (several choices), `date` (`YYYY-MM-DD`), `checkbox`, `url`, `email` or `phone`. `options` (for `select` and `tags`) are `{id, name, color}`, with `color` one of `gray brown orange yellow green blue purple pink red`.
- `rows`: `{id, cells}`, where `cells` maps a column `id` to its value: a string, a number, `true`/`false`, an option `id` (`select`) or a list of option ids (`tags`).
- `view`: `{kind, sort?, filters, group?, date?, month?, search?}`. `kind` is `table`, `board`, `gallery` or `calendar`; `sort` is `{column, desc}`; `filters` are `{column, op, value}` with `op` one of `contains is not empty filled gt lt`; `group` is the `select` column a board groups by; `date` the column a calendar uses and `month` (`YYYY-MM`) the month it shows.

### Spreadsheets

A `sheet` block's `sheet` is `{cells, rows, cols, widths?, shown?}`.
`cells` maps a cell name (`A1` … `AZ1000`) to `{v, s?}`: `v` is what was typed (text, a number,
or a formula starting with `=` in Excel's syntax) and `s` is the style `{bold?, italic?, align?, format?}`,
with `align` `left`, `center` or `right` and `format` `general`, `number`, `integer`, `percent`,
`currency`, `date`, `datetime` or `text`. `rows` and `cols` are the size of the grid shown; `widths`
maps a column number (from 0) to its width in pixels. `shown` keeps what each formula cell last showed,
so a reader without a formula engine can still show the values.

### Slides

A `slides` block's `deck` is `{theme, aspect, slides}`. `theme` is `paper`, `night`, `ocean`, `forest` or
`sunrise`; `aspect` is `16:9` or `4:3`. Each slide is `{id, layout, title, body, body2, image?, notes}`:
`layout` is `title`, `content`, `two` (two columns), `image`, `section` or `quote`; `body` and `body2` are
lines of text where lines starting with `- ` are bullets and `**bold**`, `*italic*` and `` `code` `` work;
`image` is the id of an attached picture; `notes` are the speaker's notes.

### Audio

An `audio` block's `audio` is `{file?, title, marks, transcript, duration?}`. `file` is the id of the attached
recording; `marks` are `{t, text}` with `t` in seconds from the start; `duration` is in seconds.

Unknown block types should be skipped, not treated as errors, so newer notes
still open in older readers as far as possible. A reader that meets a
`version` greater than it knows should refuse the file and say why.

## Version history

- **1** (Benchtop 4.0): first version.
- **1** (Benchtop 5.1): `sketch` blocks. Older readers skip them, as they skip any block type they do not know.
- **2** (Benchtop 5.8): `database`, `sheet`, `slides` and `audio` blocks. A note that has any of them is written as version 2, so older readers refuse it rather than drop those blocks when saving; other notes are still written as version 1.
