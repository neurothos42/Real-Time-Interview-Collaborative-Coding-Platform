'use strict';
const { ApiError } = require('../utils/errors');

module.exports = ({ practiceQuestionService, codeExecutionService }) => ({
  question: async (req, res) => res.json(await practiceQuestionService.getQuestionById(req.params.id)),
  starterCode: async (req, res) => {
    if (typeof req.query.language !== 'string') {
      throw new ApiError("Required request parameter 'language' is not present", 400);
    }
    res.json(await practiceQuestionService.getStarterCode(req.params.id, req.query.language));
  },
  testCases: async (req, res) => res.json(await practiceQuestionService.getTestCases(req.params.id)),
  run: async (req, res) => res.json(await codeExecutionService.executeCode(req.body || {})),
  submit: async (req, res) => res.json(await codeExecutionService.submitCode(req.auth, req.params.id, req.body || {})),
  testOnlineCompiler: (_req, res) => res.type('text/plain').send('TEMP'),
});
