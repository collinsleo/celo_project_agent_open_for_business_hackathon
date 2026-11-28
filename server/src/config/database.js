const mongoose = require('mongoose');
const User = require("../models/user.models");

const USERNAME_INDEX_OPTIONS = {
    name: "username_case_insensitive_unique",
    unique: true,
    partialFilterExpression: { username: { $type: "string" } },
    collation: { locale: "en", strength: 2 }
};

const connectDB = async () => {
    await mongoose.connect(process.env.MONGO_URI);
    await User.collection.createIndex({ username: 1 }, USERNAME_INDEX_OPTIONS);

    const indexes = await User.collection.indexes();
    for (const index of indexes) {
        if (
            index.name !== USERNAME_INDEX_OPTIONS.name &&
            index.unique &&
            Object.keys(index.key || {}).length === 1 &&
            index.key?.username === 1
        ) {
            await User.collection.dropIndex(index.name);
        }
    }
    console.log('MongoDB connected');
};

module.exports = connectDB;