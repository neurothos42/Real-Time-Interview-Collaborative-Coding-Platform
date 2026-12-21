'use strict';

module.exports = ({ notificationService }) => ({
  list: async (req, res) => res.json(await notificationService.getNotificationsForCurrentUser(req.auth)),
  markRead: async (req, res) => res.json(await notificationService.markAsRead(req.auth, req.params.id)),
  markAllRead: async (req, res) => {
    await notificationService.markAllAsRead(req.auth);
    res.status(200).end();
  },
});
