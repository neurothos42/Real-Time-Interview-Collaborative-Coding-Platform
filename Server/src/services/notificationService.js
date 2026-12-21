'use strict';

/** Port of notification.service.NotificationService */
const { Notification } = require('../models');
const broker = require('../websocket/broker');
const { ApiError } = require('../utils/errors');
const { findLeanById } = require('../utils/mongoId');
const { notificationJson } = require('../utils/serializers');
const logger = require('../utils/logger');

const blank = (s) => s === null || s === undefined || String(s).trim() === '';

function createNotificationService({ userService }) {
  async function createAndSendNotification(recipientUserId, type, title, message, relatedInterviewId, roomId) {
    if (blank(recipientUserId)) return null;

    // Duplicate prevention
    if (!blank(roomId) && (await Notification.exists({ recipientUserId, type, roomId }))) return null;
    if (!blank(relatedInterviewId) && (await Notification.exists({ recipientUserId, type, relatedInterviewId }))) {
      return null;
    }

    const doc = await Notification.create({
      recipientUserId,
      type,
      title,
      message,
      relatedInterviewId,
      roomId,
      read: false,
      createdAt: new Date(),
    });
    const saved = doc.toObject();

    try {
      broker.convertAndSend(`/topic/notifications/${recipientUserId}`, notificationJson(saved));
    } catch (e) {
      logger.warn(`Failed to send real-time notification to user ${recipientUserId}: ${e.message}`);
    }
    return saved;
  }

  async function getNotificationsForCurrentUser(auth) {
    const user = await userService.getLoggedInUser(auth);
    const list = await Notification.find({ recipientUserId: String(user._id) }).sort({ createdAt: -1 }).lean();
    return list.map(notificationJson);
  }

  async function markAsRead(auth, id) {
    if (blank(id)) throw new ApiError('Notification ID is required', 400);
    const user = await userService.getLoggedInUser(auth);
    const found = await findLeanById(Notification, id);
    if (!found || found.recipientUserId !== String(user._id)) {
      throw new ApiError('Notification not found', 404);
    }
    await Notification.updateOne({ _id: found._id }, { $set: { read: true } });
    return notificationJson({ ...found, read: true });
  }

  async function markAllAsRead(auth) {
    const user = await userService.getLoggedInUser(auth);
    await Notification.updateMany({ recipientUserId: String(user._id), read: false }, { $set: { read: true } });
  }

  return { createAndSendNotification, getNotificationsForCurrentUser, markAsRead, markAllAsRead };
}

module.exports = { createNotificationService };
