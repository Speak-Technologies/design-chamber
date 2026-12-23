# Data page: weekly sales from a CSV

A data page built from a CSV the user gave: weekly revenue, paid share, revenue by region and a top customers table, with a three-step story. Copy the folder to start one, then change the title, the file and the parts.

Files:
- `artifact.json` says this folder is a data page.
- `data.json` is the page: datasets, formulas, parts, a layout and a story.
- `sources/orders.csv` is made-up data: 410 orders over 12 weeks, four regions, three plans, customers with invented names.

What to look at:
- `orders` is the file. Every column is typed, and `amount` names its currency. Dates are written 2026-12-07.
- `top-customers` is a calculation on `orders`: paid orders only, grouped by customer, biggest first, cut to 8.
- `revenue`, `paid-share` and `avg-order` each say in plain words what they work out (`explain`). The three `-last` formulas take the most recent week of a number's sparkline with `last(...)`. The compare value uses `last(..., 1)`, the week before. A formula with a dash in its id goes in backticks inside another formula.
- The three headline numbers carry a sparkline. That is what gives `last` its weeks, so keep one when a number uses `last`, `first`, `share`, `rank` or `runningTotal`.
- `by-week` is a stacked bar by week and region. `europe` is one region on its own: the condition sits inside the measure (`where ... region = "EU"`), so it shows that region on the dashboard too. A story step can also set `filters` of its own, used on that step in the app, exports and `dc check`: write each value exactly as the data has it, and note that filters that ask the source are left out. `by-plan` is a donut of paid revenue by plan. Their summaries and the heading use `{{revenue}}`, so no number is typed anywhere.
- `top-table` has three columns on purpose: it is still readable beside the chat at 400 px.
- `layout` puts the heading on its own row, the three numbers on the next, then the two charts by week, then the donut and the table. Parts missing from the layout come after, in order.
- `story` has three steps of one or two parts. The second shows `europe`. Story text is plain words with no numbers.

Run `dc check data-kpi` after copying it. It should list nothing to fix.

Read `reference/data.md` for the rules this follows.
