const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    handle: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        lowercase: true,
        match: /^@[a-z0-9_]{1,24}$/
    }
}, {
    timestamps: true
});

module.exports = mongoose.model('User', userSchema);
