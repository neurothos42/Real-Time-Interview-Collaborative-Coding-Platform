'use strict';
const { userEntity } = require('../utils/serializers');

module.exports = ({ userService }) => ({
  registerCandidate: async (req, res) => res.json(userEntity(await userService.registerUser(req.body || {}, 'CANDIDATE'))),
  registerInterviewer: async (req, res) => res.json(userEntity(await userService.registerUser(req.body || {}, 'INTERVIEWER'))),
  loginCandidate: async (req, res) => res.json(await userService.loginUser(req.body || {}, 'CANDIDATE')),
  loginInterviewer: async (req, res) => res.json(await userService.loginUser(req.body || {}, 'INTERVIEWER')),
  test: (_req, res) => res.type('text/plain').send('Backend is working!'),
});
