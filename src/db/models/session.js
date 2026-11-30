import mongoose from 'mongoose';

const sessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    accessToken: {
      type: String,
      required: true,
      index: true,
    },
    refreshToken: {
      type: String,
      required: true,
      index: true,
    },
    accessTokenValidUntil: {
      type: Date,
      required: true,
    },
    refreshTokenValidUntil: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

// TTL: a session stays usable via refresh until refreshTokenValidUntil,
// so Mongo may remove the document exactly at that moment, not earlier.
sessionSchema.index({ refreshTokenValidUntil: 1 }, { expireAfterSeconds: 0 });

const SessionsCollection = mongoose.model('Session', sessionSchema);

export default SessionsCollection;
