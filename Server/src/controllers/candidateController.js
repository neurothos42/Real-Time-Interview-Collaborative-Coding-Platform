'use strict';

module.exports = ({ userService, candidateProfileService, candidateDashboardService, practiceQuestionService }) => ({
  updateProfile: async (req, res) => res.json(await userService.updateProfile(req.auth, req.body || {})),
  addSkill: async (req, res) => res.json(await candidateProfileService.addSkill(req.auth, req.body)),
  deleteSkill: async (req, res) => {
    await candidateProfileService.deleteSkill(req.auth, req.params.skill);
    res.status(200).end();
  },
  addTarget: async (req, res) => res.json(await candidateProfileService.addTarget(req.auth, req.body)),
  deleteTarget: async (req, res) => {
    await candidateProfileService.deleteTarget(req.auth, req.params.target);
    res.status(200).end();
  },

  dashboard: async (req, res) => res.json(await candidateDashboardService.getDashboard(req.auth)),
  readiness: async (req, res) => res.json(await candidateDashboardService.getReadinessChart(req.auth)),
  skills: async (req, res) => res.json(await candidateDashboardService.getSkillBreakdown(req.auth)),
  sessions: async (req, res) => res.json(await candidateDashboardService.getSessions(req.auth)),

  practiceQuestions: async (req, res) => {
    const difficulty = typeof req.query.difficulty === 'string' ? req.query.difficulty : null;
    res.json(await practiceQuestionService.getPracticeQuestions(req.auth, difficulty));
  },
  practiceQuestion: async (req, res) => res.json(await practiceQuestionService.getQuestionById(req.params.id)),
  practiceProgress: async (req, res) => res.json(await practiceQuestionService.getPracticeProgress(req.auth)),
});
