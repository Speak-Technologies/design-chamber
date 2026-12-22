# Data pages: colours, and showing a part elsewhere

For a data page that already works. Building one is in reference/data.md.

The page's Export menu saves a CSV of each dataset (every row), a snapshot (one HTML file whose numbers don't update), a picture (PNG), a PDF and a ZIP of the page's folder. The snapshot, picture and PDF need a part on the page.

## Chart colours from a design system

Charts use the app theme's colours. Nothing links a data page to a design system yet. To use a system's colours, copy its tokens.css to `<slug>/system/tokens.css`: from `_systems/<id>/tokens.css` in the Designs folder, or from `<design>/system/tokens.css` in a design that uses it. Copy the file, never a link or symlink: it is ignored.
- Charts read `--chart-1` to `--chart-12` (or `--series-<n>`, `--data-<n>`), light and dark values, and `--success` and `--error` for up and down. UTF-8, up to 256 KB.
- Only hex (3, 4, 6 or 8 digits) and rgb() values are read. oklch(), hsl(), var() and color-mix() are skipped. Write the chart tokens in your copy as plain hex.
- Without the file, charts keep the theme's colours (a colour-blind-safe set): fine.
- Copy again when the system changes.

## Showing a part in a design

A page or a canvas screen shows one part of a data page as a live picture:

`<img data-dc-part="sales#revenue" width="600" height="320" alt="Revenue this year">`

- The value is the page slug, `#`, the part id: lower case letters, digits, dashes. Always write an alt.
- A part link the user copied reads `dc-part:sales#revenue`. Leave `dc-part:` off: `data-dc-part="sales#revenue"`, or `DataCard("sales", "revenue")`.
- width and height are pixels, 40 to 2,000 (600 by 320 when left out). Position it with class or style. Never type the part's numbers beside it.
- Up to 20 parts a design; the rest show their alt.
- A text part has no picture. A part that is gone says so in the picture. All pictures together are held to 8 MB and 15 seconds.
- A click opens the data page in Play and Present, unless the img sits inside a link.
- A single-file, PNG or PDF export holds the picture as it was that day. A ZIP keeps the img.

## Showing a part in the chat

For one number or chart worth showing in your reply, write `root = Stack([DataCard("sales", "revenue")])` in an openui-lang block. It shows the picture, its age and an Open button, and stays live. Give two exact arguments: the page slug, then the part id. A part that is gone shows "This part isn't there any more." For a whole page, name it.
