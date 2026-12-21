'use strict';

module.exports = ({ aiInterviewService }) => ({
  generate: async (req, res) => res.json(await aiInterviewService.generateQuestions(req.body || {})),
  evaluate: async (req, res) => res.json(await aiInterviewService.evaluateInterview(req.auth, req.body || {})),
  history: async (req, res) => res.json(await aiInterviewService.getHistory(req.auth)),
  historyItem: async (req, res) => res.json(await aiInterviewService.getHistoryItem(req.auth, req.params.id)),
});
