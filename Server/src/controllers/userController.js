'use strict';

module.exports = ({ userService }) => ({
  profile: (_req, res) => res.type('text/plain').send('Access Granted'),
  me: async (req, res) => res.json(await userService.getCurrentUser(req.auth)),
  updateMe: async (req, res) => res.json(await userService.updateProfile(req.auth, req.body || {})),
});
