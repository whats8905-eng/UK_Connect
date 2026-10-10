require('dotenv').config();

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const User = require('./models/User');
const Message = require('./models/Message');

const app = express();
const PORT = process.env.PORT || 5000;

// Allows the local HTML frontend to call this API during development.
// Do not leave a wide-open CORS policy for a public production server.
app.use(cors());
app.use(express.json());

app.get('/', (req, res) => {
    res.send('UK Connect backend is running!');
});

app.get('/api/health', (req, res) => {
    res.json({
        server: 'running',
        database: mongoose.connection.readyState === 1 ? 'connected' : 'not connected'
    });
});

// Search registered users by handle. Example: /api/users/search?q=umesh
app.get('/api/users/search', async (req, res) => {
    try {
        const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';

        if (!rawQuery) {
            return res.json({ users: [] });
        }

        // Escape special regex characters so search text is treated literally.
        const escapedQuery = rawQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const foundUsers = await User.find({
            handle: { $regex: escapedQuery, $options: 'i' }
        })
            .select('_id handle createdAt')
            .sort({ handle: 1 })
            .limit(25)
            .lean();

        return res.json({
            users: foundUsers.map(user => ({
                id: String(user._id),
                handle: user.handle,
                createdAt: user.createdAt
            }))
        });
    } catch (error) {
        console.error('User search failed:', error);
        return res.status(500).json({ message: 'Could not search users.' });
    }
});

// Return the people the current handle has exchanged messages with, newest conversation first.
// Example: /api/conversations?handle=@umesh
app.get('/api/conversations', async (req, res) => {
    try {
        const me = typeof req.query.handle === 'string'
            ? req.query.handle.trim().toLowerCase()
            : '';

        if (!/^@[a-z0-9_]{1,24}$/.test(me)) {
            return res.status(400).json({ message: 'Provide a valid handle.' });
        }

        const userExists = await User.exists({ handle: me });
        if (!userExists) {
            return res.status(404).json({ message: 'This handle is not registered.' });
        }

        const latestMessages = await Message.aggregate([
            { $match: { $or: [{ fromHandle: me }, { toHandle: me }] } },
            { $sort: { createdAt: -1 } },
            {
                $group: {
                    _id: {
                        $cond: [
                            { $eq: ['$fromHandle', me] },
                            '$toHandle',
                            '$fromHandle'
                        ]
                    },
                    lastMessage: { $first: '$text' },
                    lastMessageAt: { $first: '$createdAt' }
                }
            },
            { $sort: { lastMessageAt: -1 } },
            { $limit: 100 }
        ]);

        if (!latestMessages.length) {
            return res.json({ conversations: [] });
        }

        const handles = latestMessages.map(item => item._id);
        const contacts = await User.find({ handle: { $in: handles } })
            .select('_id handle')
            .lean();
        const usersByHandle = new Map(contacts.map(user => [user.handle, user]));

        const conversations = latestMessages
            .map(item => {
                const user = usersByHandle.get(item._id);
                if (!user) return null;
                return {
                    id: String(user._id),
                    handle: user.handle,
                    lastMessage: item.lastMessage,
                    lastMessageAt: item.lastMessageAt
                };
            })
            .filter(Boolean);

        return res.json({ conversations });
    } catch (error) {
        console.error('Loading conversation list failed:', error);
        return res.status(500).json({ message: 'Could not load conversations.' });
    }
});

// Load messages exchanged between two registered handles.
// Example: /api/messages?me=@umesh&with=@john_123
app.get('/api/messages', async (req, res) => {
    try {
        const me = typeof req.query.me === 'string' ? req.query.me.trim().toLowerCase() : '';
        const withHandle = typeof req.query.with === 'string' ? req.query.with.trim().toLowerCase() : '';

        if (!/^@[a-z0-9_]{1,24}$/.test(me) || !/^@[a-z0-9_]{1,24}$/.test(withHandle) || me === withHandle) {
            return res.status(400).json({ message: 'Provide two different valid handles.' });
        }

        const existingUsers = await User.find({ handle: { $in: [me, withHandle] } }).select('handle').lean();
        if (existingUsers.length !== 2) {
            return res.status(404).json({ message: 'Both handles must be registered in MongoDB to use saved chat.' });
        }

        const messages = await Message.find({
            $or: [
                { fromHandle: me, toHandle: withHandle },
                { fromHandle: withHandle, toHandle: me }
            ]
        }).sort({ createdAt: 1 }).limit(500).lean();

        return res.json({
            messages: messages.map(message => ({
                id: String(message._id),
                fromHandle: message.fromHandle,
                toHandle: message.toHandle,
                text: message.text,
                createdAt: message.createdAt
            }))
        });
    } catch (error) {
        console.error('Loading messages failed:', error);
        return res.status(500).json({ message: 'Could not load messages.' });
    }
});

// Save a message in MongoDB between two registered handles.
app.post('/api/messages', async (req, res) => {
    try {
        const body = req.body || {};
        const fromHandle = typeof body.fromHandle === 'string' ? body.fromHandle.trim().toLowerCase() : '';
        const toHandle = typeof body.toHandle === 'string' ? body.toHandle.trim().toLowerCase() : '';
        const text = typeof body.text === 'string' ? body.text.trim() : '';

        if (!/^@[a-z0-9_]{1,24}$/.test(fromHandle) || !/^@[a-z0-9_]{1,24}$/.test(toHandle) || fromHandle === toHandle) {
            return res.status(400).json({ message: 'Provide two different valid handles.' });
        }
        if (!text) return res.status(400).json({ message: 'Message cannot be empty.' });
        if (text.length > 2000) return res.status(400).json({ message: 'Message must be 2000 characters or fewer.' });

        const existingUsers = await User.find({ handle: { $in: [fromHandle, toHandle] } }).select('handle').lean();
        if (existingUsers.length !== 2) {
            return res.status(404).json({ message: 'Both handles must be registered in MongoDB to send saved messages.' });
        }

        const message = await Message.create({ fromHandle, toHandle, text });
        return res.status(201).json({
            message: {
                id: String(message._id),
                fromHandle: message.fromHandle,
                toHandle: message.toHandle,
                text: message.text,
                createdAt: message.createdAt
            }
        });
    } catch (error) {
        console.error('Saving message failed:', error);
        return res.status(500).json({ message: 'Could not save message.' });
    }
});

// Check whether a previously saved browser handle still exists in MongoDB.
app.get('/api/users/check', async (req, res) => {
    try {
        const rawHandle = req.query.handle;

        if (typeof rawHandle !== 'string') {
            return res.status(400).json({ message: 'Please provide a handle.' });
        }

        const handle = rawHandle.trim().toLowerCase();
        if (!/^@[a-z0-9_]{1,24}$/.test(handle)) {
            return res.status(400).json({ message: 'Invalid handle format.' });
        }

        const user = await User.findOne({ handle }).select('_id handle').lean();

        return res.json({
            exists: Boolean(user),
            user: user ? { id: String(user._id), handle: user.handle } : null
        });
    } catch (error) {
        console.error('Handle check failed:', error);
        return res.status(500).json({ message: 'Could not verify this handle.' });
    }
});

app.post('/api/users/register', async (req, res) => {
    try {
        const { handle } = req.body || {};

        if (typeof handle !== 'string') {
            return res.status(400).json({ message: 'Please provide a handle.' });
        }

        const cleanHandle = handle.trim().toLowerCase();

        if (!/^@[a-z0-9_]{1,24}$/.test(cleanHandle)) {
            return res.status(400).json({
                message: 'Use @ followed by 1–24 lowercase letters, numbers or underscores.'
            });
        }

        const user = await User.create({ handle: cleanHandle });

        return res.status(201).json({
            message: 'User registered successfully!',
            user: {
                id: user._id,
                handle: user.handle,
                createdAt: user.createdAt
            }
        });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(409).json({ message: 'This handle is already taken.' });
        }

        console.error('User registration failed:', error);
        return res.status(500).json({ message: 'Something went wrong on the server.' });
    }
});

async function startServer() {
    try {
        await mongoose.connect(process.env.MONGO_URI);
        await User.init(); // Ensure the unique handle index exists before accepting registrations.
        await Message.init(); // Ensure the message indexes exist before accepting chat traffic.
        console.log('MongoDB connected successfully!');

        app.listen(PORT, () => {
            console.log(`UK Connect server running at http://localhost:${PORT}`);
        });
    } catch (error) {
        console.error('Backend startup failed:', error.message);
        process.exit(1);
    }
}

startServer();
