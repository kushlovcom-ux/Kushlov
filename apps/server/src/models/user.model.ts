import { Schema, model, Document, Types } from 'mongoose';
import { AccountStatus, AdminSection, Gender, Role, uniqueAdminSections } from '@kushlov/types';

export interface IUser extends Document {
  _id: Types.ObjectId;
  email: string;
  username: string;
  displayName: string;
  password?: string;
  authProvider: 'local' | 'google' | 'sms';
  registrationCompletedAt?: Date;
  termsAcceptedAt?: Date;
  termsVersion?: string;
  phoneVerifiedAt?: Date;
  emailVerifiedAt?: Date;
  verifiedPhone?: string;
  firebaseUid?: string;
  emailVerified: boolean;
  role: Role;
  status: AccountStatus;

  avatarUrl?: string;
  coverUrl?: string;
  bio?: string;
  gender?: Gender;
  country?: string;

  // host lifecycle
  isHostApproved: boolean;
  hostSince?: Date;

  /** Host rating aggregates (denormalized from reviews). */
  averageRating: number;
  totalReviews: number;

  /** Admin-set host pricing in gold (users pay diamonds converted from these). */
  videoPrice: number;
  audioPrice: number;
  messagePrice: number;

  /** Admin-curated popular hosts shown on the landing page. */
  isPopularHost: boolean;
  popularSortOrder: number;

  /** Limited admin-panel access granted by a full admin. Role stays user/host. */
  isSubadmin: boolean;
  adminSections: AdminSection[];
  /** Role to restore when subadmin access is removed (never Role.Admin). */
  subadminOriginalRole?: Exclude<Role, Role.Admin>;

  /** Normal users: welcome gift diamonds already claimed. */
  welcomeGiftClaimed: boolean;

  // security
  tokenVersion: number;
  passwordResetToken?: string;
  passwordResetExpires?: Date;
  lastLoginAt?: Date;

  /** Expo push token for background/killed-state device notifications. */
  expoPushToken?: string;
  /** Multiple logged-in devices. */
  expoPushDevices?: Array<{
    token: string;
    platform?: string;
    deviceId?: string;
    updatedAt: Date;
  }>;

  /** Last time this host started a live stream (denormalized for admin). */
  lastLiveAt?: Date;

  // presence
  isOnline: boolean;
  lastSeenAt?: Date;

  // moderation
  suspendedUntil?: Date;
  bannedReason?: string;

  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 3,
      maxlength: 30,
      index: true,
    },
    displayName: { type: String, required: true, trim: true, maxlength: 60 },
    password: {
      type: String,
      select: false,
      required: function requiredPassword(this: IUser) {
        return !this.emailVerified && !this.firebaseUid && this.authProvider !== 'sms';
      },
    },
    registrationCompletedAt: Date,
    termsAcceptedAt: Date,
    termsVersion: String,
    phoneVerifiedAt: Date,
    emailVerifiedAt: Date,
    verifiedPhone: { type: String, select: false, unique: true, sparse: true },
    authProvider: { type: String, enum: ['local', 'google', 'sms'], default: 'local' },
    firebaseUid: { type: String, unique: true, sparse: true, index: true },
    emailVerified: { type: Boolean, default: false },
    role: { type: String, enum: Object.values(Role), default: Role.User, index: true },
    status: {
      type: String,
      enum: Object.values(AccountStatus),
      default: AccountStatus.Active,
      index: true,
    },

    avatarUrl: String,
    coverUrl: String,
    bio: { type: String, maxlength: 500 },
    gender: { type: String, enum: Object.values(Gender) },
    country: { type: String, trim: true, maxlength: 80, default: 'India' },

    isHostApproved: { type: Boolean, default: false },
    hostSince: Date,

    averageRating: { type: Number, default: 0, min: 0, max: 5 },
    totalReviews: { type: Number, default: 0, min: 0 },
    videoPrice: { type: Number, default: 0, min: 0 },
    audioPrice: { type: Number, default: 0, min: 0 },
    messagePrice: { type: Number, default: 0, min: 0 },

    isPopularHost: { type: Boolean, default: false, index: true },
    popularSortOrder: { type: Number, default: 0 },

    isSubadmin: { type: Boolean, default: false, index: true },
    adminSections: {
      type: [{ type: String, enum: Object.values(AdminSection) }],
      default: [],
    },
    subadminOriginalRole: {
      type: String,
      enum: [Role.User, Role.Host],
    },

    welcomeGiftClaimed: { type: Boolean, default: false },

    tokenVersion: { type: Number, default: 0 },
    passwordResetToken: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    lastLoginAt: Date,

    expoPushToken: { type: String, select: false, trim: true },
    expoPushDevices: {
      type: [
        {
          token: { type: String, required: true, trim: true },
          platform: { type: String, trim: true },
          deviceId: { type: String, trim: true },
          updatedAt: { type: Date, default: Date.now },
        },
      ],
      select: false,
      default: [],
    },

    lastLiveAt: { type: Date, index: true },

    isOnline: { type: Boolean, default: false },
    lastSeenAt: Date,

    suspendedUntil: Date,
    bannedReason: String,
  },
  { timestamps: true },
);

userSchema.index({ displayName: 'text', username: 'text' });
userSchema.index({ role: 1, isHostApproved: 1, averageRating: -1, totalReviews: -1 });
userSchema.index({ role: 1, isOnline: -1, lastSeenAt: -1 });
userSchema.index({ isPopularHost: 1, popularSortOrder: 1, averageRating: -1 });

export function getPremiumAvatar(seed?: string, id?: string): string {
  const clean = encodeURIComponent((seed || id || 'kushlov-user').trim().toLowerCase());
  return `https://api.dicebear.com/9.x/lorelei/png?seed=${clean}&backgroundColor=b6e3f4,c0aede,d1d4f9,ffd5dc,ffdfbf&size=512`;
}

/** Serialize a user into the public API shape (never leaks secrets). */
userSchema.methods.toPublic = function toPublic(self = false) {
  const u = this as IUser;
  const ONLINE_MS = 90_000;
  const recentlySeen = !!u.lastSeenAt && Date.now() - new Date(u.lastSeenAt).getTime() < ONLINE_MS;
  return {
    id: u._id.toString(),
    email: self === true && !u.email.endsWith('@phone.invalid') ? u.email : '',
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    status: u.status,
    avatarUrl: u.avatarUrl?.trim()
      ? u.avatarUrl
      : getPremiumAvatar(u.displayName || u.username, u._id.toString()),
    coverUrl: u.coverUrl,
    bio: u.bio,
    gender: u.gender,
    country: u.country,
    isHostApproved: u.isHostApproved,
    isOnline: recentlySeen || !!u.isOnline,
    authProvider: u.authProvider,
    emailVerified: u.emailVerified,
    averageRating: u.averageRating ?? 0,
    totalReviews: u.totalReviews ?? 0,
    videoPrice: u.videoPrice ?? 0,
    audioPrice: u.audioPrice ?? 0,
    messagePrice: u.messagePrice ?? 0,
    isPopularHost: u.isPopularHost ?? false,
    popularSortOrder: u.popularSortOrder ?? 0,
    isSubadmin: Boolean(u.isSubadmin) && u.role !== Role.Admin,
    adminSections:
      u.isSubadmin && u.role !== Role.Admin
        ? uniqueAdminSections((u.adminSections ?? []) as string[])
        : [],
    lastSeenAt: u.lastSeenAt?.toISOString(),
    lastLiveAt: u.lastLiveAt?.toISOString(),
    createdAt: u.createdAt?.toISOString(),
  };
};

export const User = model<IUser>('User', userSchema);
