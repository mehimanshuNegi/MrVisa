import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { ROLES } from '../constants/roles.js';
import { canonicalizeVerifiedPhone } from '../utils/phoneValidator.js';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'User name is required'],
      trim: true,
      maxlength: [100, 'Name cannot exceed 100 characters']
    },
    firstName: {
      type: String,
      trim: true
    },
    lastName: {
      type: String,
      trim: true
    },
    email: {
      type: String,
      required: false,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address']
    },
    phone: {
      type: String,
      trim: true,
      sparse: true,
      index: true
    },
    canonicalPhone: {
      type: String,
      trim: true
    },
    passwordHash: {
      type: String,
      select: false // Exclude from queries by default for security
    },
    role: {
      type: String,
      enum: Object.values(ROLES),
      default: ROLES.CUSTOMER,
      index: true
    },
    nationality: {
      type: String,
      default: 'Indian',
      trim: true
    },
    countryOfResidence: {
      type: String,
      default: 'India',
      trim: true
    },
    passportNumber: {
      type: String,
      trim: true
    },
    googleId: {
      type: String,
      unique: true,
      sparse: true,
      trim: true,
      index: true
    },
    authProvider: {
      type: String,
      enum: ['local', 'google', 'phone'],
      default: 'local'
    },
    accountOrigin: {
      type: String,
      enum: ['SELF_REGISTERED', 'GOOGLE_OAUTH', 'CHECKOUT_OTP', 'OTP_LOGIN'],
      default: 'SELF_REGISTERED'
    },
    isHostedTestAccount: {
      type: Boolean,
      default: false
    },
    isProfileComplete: {
      type: Boolean,
      default: true
    },
    avatar: {
      type: String,
      trim: true
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true
    },
    isEmailVerified: {
      type: Boolean,
      default: false,
      index: true
    },
    emailVerifiedAt: {
      type: Date
    },
    isPhoneVerified: {
      type: Boolean,
      default: false,
      index: true
    },
    phoneVerifiedAt: {
      type: Date
    },
    emailVerificationTokenHash: {
      type: String,
      select: false
    },
    emailVerificationExpiresAt: {
      type: Date,
      select: false
    },
    passwordResetTokenHash: {
      type: String,
      select: false
    },
    passwordResetExpiresAt: {
      type: Date,
      select: false
    },
    tokensInvalidatedAt: {
      type: Date,
      default: null
    },
    lastLoginAt: {
      type: Date
    }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_, ret) => {
        delete ret.passwordHash;
        delete ret.emailVerificationTokenHash;
        delete ret.emailVerificationExpiresAt;
        delete ret.passwordResetTokenHash;
        delete ret.passwordResetExpiresAt;
        delete ret.tokensInvalidatedAt;
        delete ret.canonicalPhone;
        delete ret.__v;
        ret.id = ret._id.toString();
        return ret;
      }
    }
  }
);

// Omit empty email/phone strings before validation and compute canonical verified phone identity
// using the exact shared validator (never silently converting invalid numbers).
userSchema.pre('validate', function () {
  if (typeof this.email === 'string' && !this.email.trim()) {
    this.email = undefined;
  }
  if (typeof this.phone === 'string' && !this.phone.trim()) {
    this.phone = undefined;
  }
  if (this.isPhoneVerified && this.phone) {
    const canonical = canonicalizeVerifiedPhone(this.phone);
    if (!canonical) {
      this.canonicalPhone = undefined;
      this.invalidate('phone', 'Verified account phone number failed strict canonical phone validation.');
    } else {
      this.canonicalPhone = canonical;
    }
  } else {
    this.canonicalPhone = undefined;
  }
});

// Matches live sparse unique index name `email_unique_sparse_v2` for passwordless compatibility
userSchema.index(
  { email: 1 },
  {
    name: 'email_unique_sparse_v2',
    unique: true,
    sparse: true
  }
);

// Canonical partial unique index guarantees one customer account per verified phone identity
// while tolerating legacy unverified duplicate phone values on existing records.
userSchema.index(
  { canonicalPhone: 1 },
  {
    unique: true,
    partialFilterExpression: {
      isPhoneVerified: true,
      canonicalPhone: { $type: 'string', $gt: '' }
    }
  }
);

// Hash password before saving if modified
userSchema.pre('save', async function () {
  if (!this.isModified('passwordHash') || !this.passwordHash) {
    return;
  }
  const salt = await bcrypt.genSalt(12);
  this.passwordHash = await bcrypt.hash(this.passwordHash, salt);
});

// Compare password method
userSchema.methods.comparePassword = async function (candidatePassword) {
  if (!this.passwordHash) return false;
  return bcrypt.compare(candidatePassword, this.passwordHash);
};

export const User = mongoose.model('User', userSchema);
export default User;
