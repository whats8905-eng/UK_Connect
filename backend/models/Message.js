const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema({
    fromHandle: {
        type: String,
        required: true,
        lowercase: true,
        match: /^@[a-z0-9_]{1,24}$/,
        index: true
    },
    toHandle: {
        type: String,
        required: true,
        lowercase: true,
        match: /^@[a-z0-9_]{1,24}$/,
        index: true
    },
    text: {
        type: String,
        required: true,
        trim: true,
        maxlength: 2000
    }
}, {
    timestamps: true
});

messageSchema.index({ fromHandle: 1, toHandle: 1, createdAt: 1 });
messageSchema.index({ toHandle: 1, fromHandle: 1, createdAt: 1 });

module.exports = mongoose.model('Message', messageSchema);
