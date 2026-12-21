'use strict';
const { Schema, model } = require('mongoose');

// collection: users  (Spring: @Document(collection = "users"))
const schema = new Schema(
  {
    name: String,
    email: String,
    role: String,
    password: String,
    title: String,
    location: String,
    avatar: String,
    about: String,
    skills: { type: [String], default: undefined },
    targets: { type: [String], default: undefined },
  },
  { collection: 'users', versionKey: false, minimize: false }
);

module.exports = model('User', schema);
