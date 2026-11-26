'use strict';
// Offline Grafana Dashboard JSON parser, panel/query/variable extractor, static lint checks and Pro report builders.
// Pure JavaScript, zero external dependencies, zero Grafana server or cloud calls.

const DEPRECATED_PANELS = new Set([
  'graph',
  'singlestat',
  'table-old',
  'worldmap',
  'grafana-piechart-panel',
  'flant-statusmap-panel',
  'vonage-status-panel',
]);

const BUILTIN_DS_RE = /^(--\s*(Grafana|Mixed|Dashboard)\s*--|grafana|mixed|\$\{?[^}]+\}?)$/i;
const HEAVY_REGEX_RE = /=~\s*"(\.\*|\.\+|\.\*[^"]+)"/;
const SQL_SELECT_STAR_RE = /\bSELECT\s+\*\s+FROM\b/i;

function normalizeDatasource(ds) {
  if (!ds) return { uid: '', type: '', display: '(default)' };
  if (typeof ds === 'string') return { uid: ds, type: '', display: ds };
  const uid = typeof ds.uid === 'string' ? ds.uid : '';
  const type = typeof ds.type === 'string' ? ds.type : '';
  return {
    uid,
    type,
    display: uid || type || '(default)',
  };
}

function isHardcodedUid(uid) {
  if (!uid) return false;
  if (BUILTIN_DS_RE.test(uid)) return false;
  if (uid.startsWith('$')) return false;
  return true;
}

function extractTargetQuery(t) {
  if (!t || typeof t !== 'object') return { lang: 'query', query: '' };
  if (typeof t.expr === 'string' && t.expr.trim()) {
    const isLog = /\|\s*(json|logfmt|regexp|line_format)|\{[^}]*\}\s*\|=|\{[^}]*\}\s*\|~/.test(t.expr);
    return { lang: isLog ? 'LogQL' : 'PromQL', query: t.expr.trim() };
  }
  if (typeof t.rawSql === 'string' && t.rawSql.trim()) return { lang: 'SQL', query: t.rawSql.trim() };
  if (typeof t.query === 'string' && t.query.trim()) return { lang: 'Query', query: t.query.trim() };
  if (typeof t.sql === 'string' && t.sql.trim()) return { lang: 'SQL', query: t.sql.trim() };
  return { lang: 'query', query: '' };
}

function parseRefreshSeconds(refresh) {
  if (!refresh || typeof refresh !== 'string') return null;
  const m = refresh.trim().match(/^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/i);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (unit === 'ms') return n / 1000;
  if (unit === 's') return n;
  if (unit === 'm') return n * 60;
  if (unit === 'h') return n * 3600;
  if (unit === 'd') return n * 86400;
  return null;
}

function parseGrafanaDashboard(input, fileName = 'dashboard.json') {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
  const totalLines = text.replace(/\r\n/g, '\n').split('\n').length;
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`Invalid JSON in ${fileName}: ${e.message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`${fileName} must contain a Grafana dashboard JSON object.`);
  }

  // Support wrapped provisioning format `{ dashboard: { ... } }`
  const dash = data.dashboard && typeof data.dashboard === 'object' && !Array.isArray(data.dashboard)
    ? data.dashboard
    : data;

  const meta = {
    title: typeof dash.title === 'string' ? dash.title : '(Untitled dashboard)',
    uid: typeof dash.uid === 'string' ? dash.uid : '',
    schemaVersion: dash.schemaVersion != null ? Number(dash.schemaVersion) : 0,
    version: dash.version != null ? Number(dash.version) : 0,
    refresh: typeof dash.refresh === 'string' ? dash.refresh : (dash.refresh === false ? 'off' : ''),
    tags: Array.isArray(dash.tags) ? dash.tags.map(String) : [],
    timeFrom: dash.time && dash.time.from ? String(dash.time.from) : '',
    timeTo: dash.time && dash.time.to ? String(dash.time.to) : '',
  };

  const rows = [];
  const findings = [];
  const panels = [];
  const queries = [];
  const variables = [];
  const datasources = new Map();
  let rowIndex = 0;

  function noteDatasource(dsObj, usedBy) {
    const key = dsObj.display;
    if (!key || key === '(default)') return;
    const prev = datasources.get(key) || { uid: dsObj.uid || key, type: dsObj.type || '', uses: 0, hardcoded: isHardcodedUid(dsObj.uid || key), samplePanels: [] };
    prev.uses += 1;
    if (!prev.type && dsObj.type) prev.type = dsObj.type;
    if (prev.samplePanels.length < 5 && usedBy && !prev.samplePanels.includes(usedBy)) prev.samplePanels.push(usedBy);
    datasources.set(key, prev);
  }

  function addFinding(finding, row) {
    findings.push(finding);
    if (row) {
      row.findings.push(finding);
      if (finding.severity === 'error') row.errorCount += 1;
      else row.warningCount += 1;
      row.status = row.errorCount > 0 ? 'error' : 'warning';
    }
  }

  function makeRow({ kind, name, group, detailText, gridPos = '', queryCount = 0, attrs = [] }) {
    rowIndex += 1;
    const row = {
      index: rowIndex,
      kind,
      name,
      group,
      detailText,
      gridPos,
      queryCount,
      errorCount: 0,
      warningCount: 0,
      status: 'ok',
      findings: [],
      attrs,
    };
    rows.push(row);
    return row;
  }

  // Dashboard root row
  const dashRow = makeRow({
    kind: 'dashboard',
    name: meta.title,
    group: meta.uid || '(no uid)',
    detailText: `schema v${meta.schemaVersion || '?'} · refresh=${meta.refresh || 'off'} · tags=${meta.tags.join(', ') || 'none'}`,
    attrs: [
      { key: 'title', value: meta.title },
      { key: 'uid', value: meta.uid || '(missing)' },
      { key: 'schemaVersion', value: String(meta.schemaVersion || '') },
      { key: 'refresh', value: meta.refresh || 'off' },
      { key: 'time', value: `${meta.timeFrom || '?'} -> ${meta.timeTo || '?'}` },
      { key: 'tags', value: meta.tags.join(', ') || '(none)' },
    ],
  });

  if (!meta.uid) {
    addFinding({
      severity: 'warning',
      category: 'Metadata',
      rule: 'missing-dashboard-uid',
      section: meta.title,
      message: 'Dashboard has no "uid"; provisioning and stable links require an explicit uid.',
    }, dashRow);
  }

  const refreshSec = parseRefreshSeconds(meta.refresh);
  if (refreshSec !== null && refreshSec <= 5) {
    addFinding({
      severity: 'warning',
      category: 'Performance',
      rule: 'fast-auto-refresh',
      section: meta.title,
      message: `Auto-refresh interval "${meta.refresh}" (${refreshSec}s) can overload datasources when left open.`,
    }, dashRow);
  }

  // Collect panels (supporting both modern `panels` with nested collapsed row.panels and legacy `rows[].panels`)
  const flatPanels = [];
  if (Array.isArray(dash.panels)) {
    let currentRowTitle = 'Top-level';
    for (const p of dash.panels) {
      if (!p || typeof p !== 'object') continue;
      if (p.type === 'row') {
        currentRowTitle = p.title || `Row ${p.id || ''}`.trim();
        flatPanels.push({ panel: p, rowGroup: currentRowTitle, isRow: true });
        if (Array.isArray(p.panels)) {
          for (const sub of p.panels) {
            if (sub && typeof sub === 'object') flatPanels.push({ panel: sub, rowGroup: currentRowTitle, isRow: false });
          }
        }
      } else {
        flatPanels.push({ panel: p, rowGroup: currentRowTitle, isRow: false });
      }
    }
  } else if (Array.isArray(dash.rows)) {
    for (const r of dash.rows) {
      if (!r || typeof r !== 'object') continue;
      const rTitle = r.title || 'Legacy Row';
      flatPanels.push({ panel: { id: r.id, title: rTitle, type: 'row', gridPos: null }, rowGroup: rTitle, isRow: true });
      if (Array.isArray(r.panels)) {
        for (const sub of r.panels) {
          if (sub && typeof sub === 'object') flatPanels.push({ panel: sub, rowGroup: rTitle, isRow: false });
        }
      }
    }
  }

  for (const item of flatPanels) {
    const p = item.panel;
    const pTitle = typeof p.title === 'string' && p.title.trim() ? p.title.trim() : `(Panel #${p.id ?? rowIndex})`;
    const pType = typeof p.type === 'string' ? p.type : 'unknown';
    const gp = p.gridPos && typeof p.gridPos === 'object'
      ? `x:${p.gridPos.x ?? 0}, y:${p.gridPos.y ?? 0} (${p.gridPos.w ?? 0}x${p.gridPos.h ?? 0})`
      : '-';

    if (item.isRow) {
      makeRow({
        kind: 'row',
        name: pTitle,
        group: 'row',
        detailText: `Collapsed: ${p.collapsed ? 'yes' : 'no'} · Nested panels: ${Array.isArray(p.panels) ? p.panels.length : 0}`,
        gridPos: gp,
        attrs: [
          { key: 'id', value: String(p.id ?? '') },
          { key: 'collapsed', value: String(!!p.collapsed) },
          { key: 'gridPos', value: gp },
        ],
      });
      continue;
    }

    const panelDs = normalizeDatasource(p.datasource);
    noteDatasource(panelDs, pTitle);
    const targets = Array.isArray(p.targets) ? p.targets : [];
    const panelQueries = [];
    const attrs = [
      { key: 'id', value: String(p.id ?? '') },
      { key: 'type', value: pType },
      { key: 'row', value: item.rowGroup },
      { key: 'gridPos', value: gp },
      { key: 'datasource', value: panelDs.display },
      { key: 'description', value: p.description ? String(p.description).slice(0, 200) : '(none)' },
    ];

    const pRow = makeRow({
      kind: 'panel',
      name: pTitle,
      group: item.rowGroup,
      detailText: `${pType} · ds=${panelDs.display} · ${targets.length} query(s)`,
      gridPos: gp,
      queryCount: targets.length,
      attrs,
    });

    if (DEPRECATED_PANELS.has(pType)) {
      addFinding({
        severity: 'error',
        category: 'Compatibility',
        rule: 'deprecated-panel-type',
        section: pTitle,
        message: `Panel "${pTitle}" uses deprecated Angular panel type "${pType}". Migrate to timeseries, stat or table.`,
      }, pRow);
    }

    if (isHardcodedUid(panelDs.uid)) {
      addFinding({
        severity: 'warning',
        category: 'Portability',
        rule: 'hardcoded-datasource-uid',
        section: pTitle,
        message: `Panel "${pTitle}" uses hardcoded datasource UID "${panelDs.uid}" instead of a template variable (e.g. $datasource).`,
      }, pRow);
    }

    if (pType !== 'text' && pType !== 'row' && pType !== 'dashlist' && (!p.description || !String(p.description).trim())) {
      addFinding({
        severity: 'warning',
        category: 'Documentation',
        rule: 'missing-panel-description',
        section: pTitle,
        message: `Panel "${pTitle}" (${pType}) has no description explaining what the metric or threshold means.`,
      }, pRow);
    }

    targets.forEach((t, ti) => {
      if (!t || typeof t !== 'object') return;
      const refId = t.refId || String.fromCharCode(65 + ti);
      const tDs = t.datasource ? normalizeDatasource(t.datasource) : panelDs;
      if (t.datasource) noteDatasource(tDs, pTitle);
      const { lang, query } = extractTargetQuery(t);
      if (!query) return;

      panelQueries.push({ refId, lang, datasource: tDs.display, query });
      attrs.push({ key: `query[${refId}] (${lang})`, value: query });

      const qRow = makeRow({
        kind: 'query',
        name: `${pTitle} [${refId}]`,
        group: `${lang} · ${tDs.display}`,
        detailText: query.length > 120 ? `${query.slice(0, 117)}...` : query,
        gridPos: gp,
        queryCount: 1,
        attrs: [
          { key: 'panel', value: pTitle },
          { key: 'refId', value: refId },
          { key: 'language', value: lang },
          { key: 'datasource', value: tDs.display },
          { key: 'query', value: query },
        ],
      });

      if (t.datasource && isHardcodedUid(tDs.uid) && tDs.uid !== panelDs.uid) {
        addFinding({
          severity: 'warning',
          category: 'Portability',
          rule: 'hardcoded-datasource-uid',
          section: `${pTitle} [${refId}]`,
          message: `Query [${refId}] hardcodes datasource UID "${tDs.uid}".`,
        }, qRow);
      }

      if (HEAVY_REGEX_RE.test(query)) {
        addFinding({
          severity: 'warning',
          category: 'Query',
          rule: 'heavy-regex-query',
          section: `${pTitle} [${refId}]`,
          message: `Query [${refId}] uses a wildcard regex matcher (=~".*" or leading .*) which increases cardinality and scan cost.`,
        }, qRow);
        if (pRow.status === 'ok') pRow.status = 'warning';
      }

      const isBareProm = lang === 'PromQL' && /^[a-zA-Z_:][a-zA-Z0-9_:]*$/.test(query);
      const isUnboundedSql = lang === 'SQL' && SQL_SELECT_STAR_RE.test(query) && !/\bLIMIT\b/i.test(query);
      if (isBareProm || isUnboundedSql) {
        addFinding({
          severity: 'warning',
          category: 'Query',
          rule: 'unbounded-query',
          section: `${pTitle} [${refId}]`,
          message: isBareProm
            ? `PromQL query "${query}" has no label selector ({...}) and may return unbounded series.`
            : `SQL query uses SELECT * without a LIMIT clause.`,
        }, qRow);
        if (pRow.status === 'ok') pRow.status = 'warning';
      }

      queries.push({
        panel: pTitle,
        refId,
        lang,
        datasource: tDs.display,
        query,
        status: qRow.status,
      });
    });

    panels.push({
      id: p.id ?? null,
      title: pTitle,
      type: pType,
      rowGroup: item.rowGroup,
      gridPos: gp,
      datasource: panelDs.display,
      description: p.description || '',
      queries: panelQueries,
      status: pRow.status,
    });
  }

  // Template variables
  const tplList = dash.templating && Array.isArray(dash.templating.list) ? dash.templating.list : [];
  for (const v of tplList) {
    if (!v || typeof v !== 'object') continue;
    const vName = v.name || '(unnamed)';
    const vType = v.type || 'query';
    const vDs = normalizeDatasource(v.datasource);
    if (v.datasource) noteDatasource(vDs, `$${vName}`);
    const vQuery = typeof v.query === 'string'
      ? v.query
      : (v.query && typeof v.query === 'object' ? (v.query.query || JSON.stringify(v.query)) : '');
    const vRow = makeRow({
      kind: 'variable',
      name: `$${vName}`,
      group: vType,
      detailText: `${vDs.display}${vQuery ? ` · ${vQuery}` : ''}`,
      attrs: [
        { key: 'name', value: `$${vName}` },
        { key: 'type', value: vType },
        { key: 'datasource', value: vDs.display },
        { key: 'query', value: vQuery || '(none)' },
        { key: 'multi', value: String(!!v.multi) },
        { key: 'includeAll', value: String(!!v.includeAll) },
      ],
    });
    if (v.datasource && isHardcodedUid(vDs.uid)) {
      addFinding({
        severity: 'warning',
        category: 'Portability',
        rule: 'hardcoded-datasource-uid',
        section: `$${vName}`,
        message: `Template variable "$${vName}" uses hardcoded datasource UID "${vDs.uid}".`,
      }, vRow);
    }
    variables.push({
      name: vName,
      type: vType,
      datasource: vDs.display,
      query: vQuery,
      multi: !!v.multi,
      includeAll: !!v.includeAll,
      status: vRow.status,
    });
  }

  const errorCount = findings.filter((f) => f.severity === 'error').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const stats = {
    rowCount: rows.length,
    panelCount: panels.length,
    queryCount: queries.length,
    variableCount: variables.length,
    datasourceCount: datasources.size,
    errorCount,
    warningCount,
  };

  return {
    fileName,
    totalLines,
    meta,
    panels,
    queries,
    variables,
    datasources: [...datasources.values()],
    rows,
    findings,
    stats,
  };
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildAuditMarkdown(entries) {
  const out = ['# Grafana Dashboard Query & Datasource Audit', ''];
  let totalErrors = 0;
  let totalWarnings = 0;
  for (const e of entries) {
    totalErrors += e.parsed.stats.errorCount;
    totalWarnings += e.parsed.stats.warningCount;
  }
  out.push(`- **Dashboards audited:** ${entries.length}`);
  out.push(`- **Errors:** ${totalErrors}`);
  out.push(`- **Warnings:** ${totalWarnings}`);
  out.push('');

  for (const e of entries) {
    const p = e.parsed;
    out.push(`## ${e.fileName} — ${p.meta.title}`);
    out.push('');
    out.push(`- Panels: ${p.stats.panelCount} | Queries: ${p.stats.queryCount} | Variables: ${p.stats.variableCount} | Datasources: ${p.stats.datasourceCount} | Schema v${p.meta.schemaVersion || '?'}`);
    out.push('');
    if (!p.findings.length) {
      out.push('All static Grafana dashboard lint checks passed.');
    } else {
      out.push('| Severity | Category | Rule | Scope | Finding |');
      out.push('| :--- | :--- | :--- | :--- | :--- |');
      for (const f of p.findings) {
        out.push(`| ${f.severity.toUpperCase()} | ${f.category} | \`${f.rule}\` | \`${f.section}\` | ${f.message} |`);
      }
    }
    out.push('');
  }
  return out.join('\n');
}

function buildDiffMarkdown(leftName, left, rightName, right) {
  const out = ['# Grafana Dashboard Semantic Comparison', ''];
  out.push(`- **Left:** \`${leftName}\` ("${left.meta.title}", ${left.stats.panelCount} panels, ${left.stats.queryCount} queries, ${left.stats.variableCount} variables)`);
  out.push(`- **Right:** \`${rightName}\` ("${right.meta.title}", ${right.stats.panelCount} panels, ${right.stats.queryCount} queries, ${right.stats.variableCount} variables)`);
  out.push('');

  const leftPanels = new Map(left.panels.map((p) => [p.title, p]));
  const rightPanels = new Map(right.panels.map((p) => [p.title, p]));
  const allTitles = [...new Set([...leftPanels.keys(), ...rightPanels.keys()])].sort();

  out.push('## Panel & Query Changes (gridPos churn ignored)');
  out.push('');
  out.push('| Panel | Change | Left | Right |');
  out.push('| :--- | :--- | :--- | :--- |');
  let panelDiffs = 0;
  for (const t of allTitles) {
    const l = leftPanels.get(t);
    const r = rightPanels.get(t);
    if (!l) {
      panelDiffs += 1;
      out.push(`| \`${t}\` | ADDED | - | ${r.type} (${r.queries.length} query(s), ds: \`${r.datasource}\`) |`);
    } else if (!r) {
      panelDiffs += 1;
      out.push(`| \`${t}\` | REMOVED | ${l.type} (${l.queries.length} query(s), ds: \`${l.datasource}\`) | - |`);
    } else {
      const lq = l.queries.map((x) => `${x.refId}:${x.query}`).join(' | ');
      const rq = r.queries.map((x) => `${x.refId}:${x.query}`).join(' | ');
      if (l.type !== r.type || l.datasource !== r.datasource || lq !== rq) {
        panelDiffs += 1;
        out.push(`| \`${t}\` | CHANGED | ${l.type}, ds: \`${l.datasource}\`, ${l.queries.length} query(s) | ${r.type}, ds: \`${r.datasource}\`, ${r.queries.length} query(s) |`);
      }
    }
  }
  if (!panelDiffs) {
    out.push('| (none) | UNCHANGED | Semantic panel definitions match | Semantic panel definitions match |');
  }
  out.push('');

  const leftVars = new Map(left.variables.map((v) => [v.name, v]));
  const rightVars = new Map(right.variables.map((v) => [v.name, v]));
  const allVars = [...new Set([...leftVars.keys(), ...rightVars.keys()])].sort();
  const varChanges = [];
  for (const name of allVars) {
    const l = leftVars.get(name);
    const r = rightVars.get(name);
    if (!l) varChanges.push(`- **ADDED:** \`$${name}\` (${r.type}: \`${r.query}\`)`);
    else if (!r) varChanges.push(`- **REMOVED:** \`$${name}\` (${l.type}: \`${l.query}\`)`);
    else if (l.type !== r.type || l.query !== r.query || l.datasource !== r.datasource) {
      varChanges.push(`- **CHANGED:** \`$${name}\` (\`${l.query}\` -> \`${r.query}\`)`);
    }
  }
  out.push('## Template Variable Changes');
  out.push('');
  out.push(varChanges.length ? varChanges.join('\n') : 'No template variable differences detected.');
  out.push('');
  return out.join('\n');
}

function buildInventoryCsv(parsed) {
  const header = ['kind', 'name', 'group', 'grid_pos', 'details', 'query_count', 'status'];
  const lines = [header.join(',')];
  for (const r of parsed.rows) {
    lines.push([
      csvCell(r.kind),
      csvCell(r.name),
      csvCell(r.group),
      csvCell(r.gridPos),
      csvCell(r.detailText),
      csvCell(r.queryCount),
      csvCell(r.status),
    ].join(','));
  }
  return `${lines.join('\n')}\n`;
}

function buildQueryBookMarkdown(parsed, fileName) {
  const out = [`# Grafana Dashboard Query Book: ${parsed.meta.title}`, ''];
  out.push(`- **File:** \`${fileName}\``);
  out.push(`- **UID:** \`${parsed.meta.uid || '(none)'}\` | **Schema Version:** ${parsed.meta.schemaVersion || '?'}`);
  out.push(`- **Panels:** ${parsed.stats.panelCount} | **Queries:** ${parsed.stats.queryCount} | **Variables:** ${parsed.stats.variableCount}`);
  out.push('');
  out.push('## Queries');
  out.push('');
  if (!parsed.queries.length) {
    out.push('No queries found in this dashboard.');
  } else {
    out.push('| Panel | Ref | Language | Datasource | Query | Status |');
    out.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
    for (const q of parsed.queries) {
      const safeQ = q.query.replace(/\|/g, '\\|').replace(/\n/g, ' ');
      out.push(`| ${q.panel} | \`${q.refId}\` | ${q.lang} | \`${q.datasource}\` | \`${safeQ}\` | ${q.status.toUpperCase()} |`);
    }
  }
  out.push('');
  out.push('## Template Variables');
  out.push('');
  if (!parsed.variables.length) {
    out.push('No template variables defined.');
  } else {
    out.push('| Variable | Type | Datasource | Query | Multi | Include All |');
    out.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
    for (const v of parsed.variables) {
      out.push(`| \`$${v.name}\` | ${v.type} | \`${v.datasource}\` | \`${v.query || '-'}\` | ${v.multi ? 'yes' : 'no'} | ${v.includeAll ? 'yes' : 'no'} |`);
    }
  }
  out.push('');
  return out.join('\n');
}

module.exports = {
  parseGrafanaDashboard,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildQueryBookMarkdown,
};
