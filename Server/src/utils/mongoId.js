'use strict';
const { Types } = require('mongoose');

/**
 * Spring's findById(String) simply returned "not found" for ids that were not
 * valid ObjectIds. Mongoose would throw a CastError instead, so guard it.
 */
function isObjectId(id) {
  return typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);
}

/** Resolve a lean document (or null) by string id without throwing. */
async function findLeanById(Model, id, projection) {
  if (!isObjectId(id)) return null;
  return Model.findById(new Types.ObjectId(id), projection).lean();
}

const idOf = (doc) => (doc && doc._id ? String(doc._id) : null);

module.exports = { isObjectId, findLeanById, idOf };
