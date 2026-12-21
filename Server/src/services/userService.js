'use strict';

const bcrypt = require('bcryptjs');
const { User } = require('../models');
const { badRequest } = require('../utils/errors');
const { findLeanById } = require('../utils/mongoId');
const { userResponse } = require('../utils/serializers');

const BCRYPT_STRENGTH = 10; // BCryptPasswordEncoder default

const strOrUndef = (v) => (typeof v === 'string' ? v : undefined);
const strList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

function createUserService({ jwtUtil }) {
  /** Equivalent of UserRepository.findByEmail (exact, case-sensitive match). */
  const findByEmail = (email) =>
    typeof email === 'string' ? User.findOne({ email }).lean() : Promise.resolve(null);

  const findByEmailIgnoreCase = (email) =>
    typeof email === 'string'
      ? User.findOne({ email }).collation({ locale: 'en', strength: 2 }).lean()
      : Promise.resolve(null);

  const findById = (id) => findLeanById(User, id);

  /**
   * Register. Only whitelisted profile fields are accepted from the body (the Spring
   * version bound the whole entity, which let a client pick its own `id`).
   */
  async function registerUser(body, role) {
    const email = strOrUndef(body?.email);
    if (!email || !email.trim()) throw badRequest('Email is required');
    if (await findByEmail(email)) throw badRequest('Email already exists');

    const password = strOrUndef(body?.password);
    if (!password || password.length < 8) {
      throw badRequest('Password must be at least 8 characters long');
    }

    const hashed = await bcrypt.hash(password, BCRYPT_STRENGTH);
    const doc = await User.create({
      name: strOrUndef(body.name),
      email,
      role,
      password: hashed,
      title: strOrUndef(body.title) ?? '',
      location: strOrUndef(body.location) ?? '',
      avatar: strOrUndef(body.avatar) ?? '',
      about: strOrUndef(body.about) ?? '',
      skills: strList(body.skills),
      targets: strList(body.targets),
    });
    return doc.toObject();
  }

  async function loginUser({ email, password }, role) {
    const user = await findByEmail(email);
    if (!user) throw badRequest('User not found');

    if (String(user.role || '').toLowerCase() !== String(role).toLowerCase()) {
      throw badRequest('Invalid role selected');
    }

    const ok =
      typeof password === 'string' &&
      typeof user.password === 'string' &&
      (await bcrypt.compare(password, user.password));
    if (!ok) throw badRequest('Invalid password');

    const token = jwtUtil.generateToken(user.email, user.role, String(user._id), user.name);
    return {
      id: String(user._id),
      name: user.name ?? null,
      email: user.email,
      role: user.role,
      token,
    };
  }

  /** UserService.getLoggedInUser() - the principal's name is the JWT subject (email). */
  async function getLoggedInUser(auth) {
    const user = auth ? await findByEmail(auth.email) : null;
    if (!user) throw badRequest('User not found');
    return user;
  }

  async function getUserByEmail(email) {
    const user = await findByEmail(email);
    if (!user) throw badRequest('User not found');
    return user;
  }

  async function getCurrentUser(auth) {
    return userResponse(await getLoggedInUser(auth));
  }

  async function updateProfile(auth, request) {
    const user = await getLoggedInUser(auth);
    const set = {};
    for (const f of ['name', 'email', 'title', 'location', 'avatar', 'about']) {
      if (typeof request?.[f] === 'string') set[f] = request[f];
    }
    if (Object.keys(set).length) await User.updateOne({ _id: user._id }, { $set: set });
    return userResponse({ ...user, ...set });
  }

  /** UserService.saveUser for the skills/targets lists. */
  async function saveLists(user) {
    await User.updateOne(
      { _id: user._id },
      { $set: { skills: user.skills || [], targets: user.targets || [] } }
    );
    return user;
  }

  return {
    findByEmail,
    findByEmailIgnoreCase,
    findById,
    registerUser,
    loginUser,
    getLoggedInUser,
    getUserByEmail,
    getCurrentUser,
    updateProfile,
    saveLists,
  };
}

module.exports = { createUserService };
