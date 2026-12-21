'use strict';

module.exports = ({ interviewerDashboardService }) => ({
  dashboard: async (req, res) => res.json(await interviewerDashboardService.getDashboard(req.auth)),
});
