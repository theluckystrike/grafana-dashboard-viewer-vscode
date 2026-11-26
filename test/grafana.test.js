'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseGrafanaDashboard,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildQueryBookMarkdown,
} = require('../src/grafana');
const { GrafanaViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

test('parses sample api-overview.grafana.json with panels, queries, variables and lint findings', () => {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'api-overview.grafana.json'));
  const parsed = parseGrafanaDashboard(buf, 'api-overview.grafana.json');
  assert.equal(parsed.meta.title, 'API Gateway Overview');
  assert.equal(parsed.stats.panelCount, 4);
  assert.equal(parsed.stats.queryCount, 5);
  assert.equal(parsed.stats.variableCount, 2);
  const rules = new Set(parsed.findings.map((f) => f.rule));
  assert.ok(rules.has('deprecated-panel-type'));
  assert.ok(rules.has('hardcoded-datasource-uid'));
  assert.ok(rules.has('missing-panel-description'));
  assert.ok(rules.has('heavy-regex-query'));
  assert.ok(rules.has('unbounded-query'));
  assert.ok(rules.has('fast-auto-refresh'));
});

test('passes hardened clean.dashboard.json with zero findings', () => {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'clean.dashboard.json'));
  const parsed = parseGrafanaDashboard(buf, 'clean.dashboard.json');
  assert.equal(parsed.findings.length, 0);
  assert.equal(parsed.stats.panelCount, 1);
  assert.equal(parsed.stats.queryCount, 1);
});

test('supports nested panels inside collapsed rows and ignores gridPos churn in semantic diff', () => {
  const d1 = {
    uid: 'nested-1',
    title: 'Nested Test',
    schemaVersion: 39,
    panels: [
      {
        id: 10,
        type: 'row',
        title: 'Collapsed Row',
        collapsed: true,
        panels: [
          {
            id: 11,
            type: 'stat',
            title: 'Active Users',
            description: 'Current active sessions',
            datasource: { uid: '$datasource' },
            gridPos: { x: 0, y: 1, w: 6, h: 4 },
            targets: [{ refId: 'A', expr: 'active_users{env="prod"}' }],
          },
        ],
      },
    ],
  };
  const d2 = JSON.parse(JSON.stringify(d1));
  d2.panels[0].panels[0].gridPos = { x: 6, y: 8, w: 12, h: 6 };
  const p1 = parseGrafanaDashboard(JSON.stringify(d1), 'd1.grafana.json');
  const p2 = parseGrafanaDashboard(JSON.stringify(d2), 'd2.grafana.json');
  assert.equal(p1.stats.panelCount, 1);
  assert.equal(p1.stats.queryCount, 1);
  const diff = buildDiffMarkdown('d1.grafana.json', p1, 'd2.grafana.json', p2);
  assert.match(diff, /UNCHANGED/);
});

test('GrafanaViewModel filters by kind, status and search text', () => {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'api-overview.grafana.json'));
  const parsed = parseGrafanaDashboard(buf, 'api-overview.grafana.json');
  const vm = new GrafanaViewModel(parsed, 'api-overview.grafana.json', buf.length);
  assert.equal(vm.setFilter({ text: '', status: 'query' }), 5);
  assert.equal(vm.setFilter({ text: '', status: 'variable' }), 2);
  assert.equal(vm.setFilter({ text: '', status: 'error' }), 1);
  assert.equal(vm.setFilter({ text: 'loki', status: 'query' }), 1);
  const det = vm.detail(1);
  assert.ok(det && det.kind === 'dashboard');
});

test('Pro report builders produce audit, diff, CSV and query book Markdown', () => {
  const leftBuf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'api-overview.grafana.json'));
  const rightBuf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'clean.dashboard.json'));
  const left = parseGrafanaDashboard(leftBuf, 'api-overview.grafana.json');
  const right = parseGrafanaDashboard(rightBuf, 'clean.dashboard.json');
  const audit = buildAuditMarkdown([{ fileName: 'api-overview.grafana.json', parsed: left }]);
  assert.match(audit, /Grafana Dashboard Query & Datasource Audit/);
  assert.match(audit, /deprecated-panel-type/);
  const diff = buildDiffMarkdown('api-overview.grafana.json', left, 'clean.dashboard.json', right);
  assert.match(diff, /Grafana Dashboard Semantic Comparison/);
  assert.match(diff, /Legacy Error Rate/);
  const csv = buildInventoryCsv(left);
  assert.match(csv, /^kind,name,group,grid_pos,details,query_count,status/);
  const book = buildQueryBookMarkdown(left, 'api-overview.grafana.json');
  assert.match(book, /Grafana Dashboard Query Book/);
  assert.match(book, /PromQL/);
  assert.match(book, /LogQL/);
  assert.match(book, /SQL/);
});

test('editorHtml enforces strict CSP with nonce and no unsafe-inline', () => {
  const html = editorHtml({ cspSource: 'vscode-webview://test', script: 'v.js', styleUri: 'v.css', title: 'dashboard.json', nonce: 'graf123' });
  assert.match(html, /default-src 'none'/);
  assert.match(html, /script-src 'nonce-graf123'/);
  assert.doesNotMatch(csp('vscode-webview://test', 'graf123'), /unsafe-inline/);
});
