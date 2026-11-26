'use strict';
// View model for Grafana Dashboard JSON Viewer: pagination, search/filter, panels, queries, variables and findings.

class GrafanaViewModel {
  constructor(parsed, name, fileSize) {
    this.parsed = parsed;
    this.name = name;
    this.fileSize = fileSize;
    this.filter = { text: '', status: '' };
    this.filtered = parsed.rows.slice();
  }

  summary() {
    const p = this.parsed;
    const s = p.stats;
    return {
      name: this.name,
      fileSize: this.fileSize,
      totalLines: p.totalLines,
      meta: p.meta,
      rowCount: s.rowCount,
      panelCount: s.panelCount,
      queryCount: s.queryCount,
      variableCount: s.variableCount,
      datasourceCount: s.datasourceCount,
      errorCount: s.errorCount,
      warningCount: s.warningCount,
      queries: p.queries,
      variables: p.variables,
      datasources: p.datasources,
      findings: p.findings,
    };
  }

  totalCount() {
    return this.parsed.rows.length;
  }

  count() {
    return this.filtered.length;
  }

  setFilter(f) {
    const text = f && typeof f.text === 'string' ? f.text.trim().toLowerCase() : '';
    const status = f && typeof f.status === 'string' ? f.status.trim() : '';
    this.filter = { text, status };
    this.filtered = this.parsed.rows.filter((r) => {
      if (status === 'error' && r.status !== 'error') return false;
      if (status === 'warning' && r.status !== 'warning') return false;
      if (status === 'ok' && r.status !== 'ok') return false;
      if (status === 'panel' && r.kind !== 'panel' && r.kind !== 'row') return false;
      if (status === 'query' && r.kind !== 'query') return false;
      if (status === 'variable' && r.kind !== 'variable') return false;
      if (text) {
        const hay = `${r.kind} ${r.name} ${r.group} ${r.detailText}`.toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
    return this.filtered.length;
  }

  rows(from, limit) {
    const start = Math.max(0, Number(from) || 0);
    const n = Math.max(1, Math.min(500, Number(limit) || 100));
    return this.filtered.slice(start, start + n).map((r) => ({
      index: r.index,
      kind: r.kind,
      name: r.name,
      group: r.group,
      gridPos: r.gridPos,
      detailText: r.detailText,
      queryCount: r.queryCount,
      errorCount: r.errorCount,
      warningCount: r.warningCount,
      status: r.status,
    }));
  }

  detail(index) {
    const r = this.parsed.rows.find((x) => x.index === index) || this.parsed.rows[0] || null;
    if (!r) return null;
    return {
      index: r.index,
      kind: r.kind,
      name: r.name.trim(),
      group: r.group,
      gridPos: r.gridPos,
      detailText: r.detailText,
      queryCount: r.queryCount,
      status: r.status,
      findings: r.findings,
      attrs: r.attrs,
    };
  }
}

module.exports = { GrafanaViewModel };
