'use strict';

/** Port of candidate.service.CandidateProfileService */
const { badRequest } = require('../utils/errors');

const blank = (s) => s === null || s === undefined || String(s).trim() === '';

function createCandidateProfileService({ userService }) {
  async function addToList(auth, field, rawValue, label) {
    const user = await userService.getLoggedInUser(auth);
    if (blank(rawValue) || typeof rawValue !== 'string') throw badRequest(`${label} is required.`);
    const value = rawValue.trim();
    const list = Array.isArray(user[field]) ? [...user[field]] : [];
    if (list.includes(value)) throw badRequest(`${label} already exists.`);
    list.push(value);
    await userService.saveLists({ ...user, [field]: list, ...(field === 'skills' ? { targets: user.targets } : { skills: user.skills }) });
    return value;
  }

  async function removeFromList(auth, field, value, label) {
    const user = await userService.getLoggedInUser(auth);
    const list = Array.isArray(user[field]) ? [...user[field]] : [];
    const idx = list.indexOf(value); // List.remove(Object): first occurrence only
    if (idx === -1) throw badRequest(`${label} not found.`);
    list.splice(idx, 1);
    await userService.saveLists({ ...user, [field]: list, ...(field === 'skills' ? { targets: user.targets } : { skills: user.skills }) });
  }

  return {
    addSkill: async (auth, request) => ({ skill: await addToList(auth, 'skills', request?.skill, 'Skill') }),
    deleteSkill: (auth, skill) => removeFromList(auth, 'skills', skill, 'Skill'),
    addTarget: async (auth, request) => ({ target: await addToList(auth, 'targets', request?.target, 'Target') }),
    deleteTarget: (auth, target) => removeFromList(auth, 'targets', target, 'Target'),
  };
}

module.exports = { createCandidateProfileService };
