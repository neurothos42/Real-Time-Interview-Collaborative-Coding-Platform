'use strict';

module.exports = ({ interviewService }) => ({
  create: async (req, res) => res.status(201).json(await interviewService.createInterview(req.auth, req.body || {})),
  current: async (req, res) => res.json(await interviewService.getCurrentRooms(req.auth)),
  history: async (req, res) => res.json(await interviewService.getInterviewHistory(req.auth)),
  get: async (req, res) => res.json(await interviewService.getInterviewByRoomId(req.auth, req.params.roomId)),
  start: async (req, res) => res.json(await interviewService.startInterview(req.auth, req.params.roomId)),
  join: async (req, res) => res.json(await interviewService.joinInterview(req.auth, req.params.roomId)),
  finish: async (req, res) => res.json(await interviewService.finishInterview(req.auth, req.params.roomId)),

  // POST /score  - body { interviewId | roomId, score }
  submitScore: async (req, res) => {
    const b = req.body || {};
    const target = b.interviewId;
    res.status(201).json(await interviewService.submitScore(req.auth, target, b.score));
  },
  // POST /{roomId}/score - body { score }
  submitScoreWithRoomId: async (req, res) => {
    res.status(201).json(await interviewService.submitScore(req.auth, req.params.roomId, (req.body || {}).score));
  },
  scores: async (req, res) => res.json(await interviewService.getInterviewScores(req.auth, req.params.roomId)),
  scoresGiven: async (req, res) => res.json(await interviewService.getScoresGivenByCurrentUser(req.auth)),
  scoresReceived: async (req, res) => res.json(await interviewService.getScoresReceivedByCurrentUser(req.auth)),

  scoreCandidate: async (req, res) =>
    res.json(await interviewService.submitScoreAndReturnRoom(req.auth, req.params.roomId, (req.body || {}).score)),
  scoreInterviewer: async (req, res) =>
    res.json(await interviewService.submitScoreAndReturnRoom(req.auth, req.params.roomId, (req.body || {}).score)),

  code: async (req, res) => res.json(await interviewService.getCodeSnapshot(req.auth, req.params.roomId)),
  run: async (req, res) => res.json(await interviewService.runCode(req.auth, req.params.roomId, req.body || {})),
});
