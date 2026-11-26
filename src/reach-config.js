'use strict';
module.exports = {
  prefix: 'zovoGraf',
  triesKey: 'zovoGraf.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditDashboard', title: 'Audit Grafana dashboard queries and datasources', command: 'zovoGraf.auditDashboard' },
    { id: 'diffDashboards', title: 'Compare two Grafana dashboard JSON files', command: 'zovoGraf.diffDashboards' },
    { id: 'exportQueryBook', title: 'Export dashboard query book and panel CSV', command: 'zovoGraf.exportQueryBook' },
  ],
};
