const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  userId: { type: String, required: true }, sessionId: { type: String, required: true }, inputVersion: Number,
  model: String, dimensions: Number, textHash: String, vector: [Number],
  expiresAt: { type: Date, expires: 0 },
});
schema.index({ userId: 1, sessionId: 1, inputVersion: 1, model: 1, dimensions: 1, textHash: 1 }, { unique: true });
module.exports = mongoose.model('EmbeddingCache', schema);
