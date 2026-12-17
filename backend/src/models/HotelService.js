import mongoose from 'mongoose';

const hotelServiceSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Hotel service title is required'],
      trim: true
    },
    slug: {
      type: String,
      required: [true, 'Hotel service slug is required'],
      unique: true,
      lowercase: true,
      trim: true,
      index: true
    },
    shortDescription: {
      type: String,
      default: '',
      trim: true
    },
    description: {
      type: String,
      default: '',
      trim: true
    },
    // Price & unit MUST remain null/undefined until an administrator explicitly configures them
    price: {
      type: Number,
      min: [0, 'Price cannot be negative'],
      default: null
    },
    pricingUnit: {
      type: String,
      enum: ['PER_BOOKING', 'PER_GUEST', 'PER_ROOM_NIGHT']
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true,
      trim: true
    },
    maxGuests: {
      type: Number,
      min: 1,
      max: 20,
      default: 6
    },
    maxRooms: {
      type: Number,
      min: 1,
      max: 10,
      default: 3
    },
    maxNights: {
      type: Number,
      min: 1,
      max: 90,
      default: 30
    },
    processingTime: {
      type: String,
      default: 'Awaiting fulfillment configuration',
      trim: true
    },
    isConfigured: {
      type: Boolean,
      default: false
    },
    isActive: {
      type: Boolean,
      default: false,
      index: true
    },
    isDeleted: {
      type: Boolean,
      default: false,
      index: true
    }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_, ret) => {
        ret.id = ret._id.toString();
        ret.status = ret.isActive ? 'ACTIVE' : 'INACTIVE';
        ret.checkoutEligible = Boolean(
          ret.isActive &&
          !ret.isDeleted &&
          ret.isConfigured === true &&
          ret.price !== null &&
          ret.price !== undefined &&
          Boolean(ret.pricingUnit)
        );
        delete ret.__v;
        return ret;
      }
    }
  }
);

export const HotelService = mongoose.model('HotelService', hotelServiceSchema);
export default HotelService;
