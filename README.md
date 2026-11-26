# Grafana Dashboard JSON Viewer for VS Code

Inspect `*.grafana.json`, `*.dashboard.json` and `dashboard.json` files right in VS Code without connecting to a Grafana server. Exported Grafana dashboards often span thousands of lines of JSON where hardcoded datasource UIDs, deprecated Angular panel types (`graph`, `singlestat`), unbounded PromQL/LogQL regexes or missing panel descriptions are buried in layout boilerplate. This extension parses dashboard JSON locally in plain JavaScript with zero server calls.

![Grafana Dashboard JSON Viewer showing panels, queries, template variables and static lint findings](images/screenshot.png)

## What it opens

- `*.grafana.json`, `*.dashboard.json` and `dashboard.json` files.
- Any open Grafana dashboard JSON file via the Command Palette or Explorer context menu (Open in Grafana Dashboard JSON Viewer).
- Nothing to install, no Grafana server or API token required, nothing uploaded.

## The free part

- Panel and row grid explorer: lists every row and panel (including panels nested inside collapsed rows) with panel type, grid position (`x, y, w x h`), datasource and query count.
- Datasource and query extractor: pulls every PromQL, LogQL, SQL and Flux query alongside its `refId` and datasource UID.
- Template variable table: displays every `templating.list` variable with type, datasource, query and multi/all flags.
- Static lint findings: flags hardcoded datasource UIDs, missing panel descriptions, heavy regex or unbounded queries, deprecated panel types (`graph`, `singlestat`, `table-old`, `worldmap`) and aggressive auto-refresh intervals (`<= 5s`).

## The Pro tools, with 1 free try

Pro adds the audit, diff and export steps: generate a Markdown query and datasource health audit for one dashboard JSON or a folder, run a semantic diff of two Grafana dashboards by panel title, queries and variables (ignoring noisy `gridPos` and `id` churn), or export a Markdown query book and CSV panel inventory locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Reviewing a 4,000-line Grafana dashboard JSON in a plain text editor hides the actual PromQL and SQL queries under hundreds of lines of field overrides and coordinates. A local viewer puts panels, queries, template variables and static lint findings on one screen.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-grafana-dashboard-viewer/](https://vscode.zovo.one/extensions/zovo-grafana-dashboard-viewer/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
