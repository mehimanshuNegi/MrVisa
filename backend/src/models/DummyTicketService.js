import mongoose from 'mongoose';

const dummyTicketServiceSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Service title is required'],
      trim: true
    },
    slug: {
      type: String,
      required: [true, 'Service slug is required'],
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
    price: {
      type: Number,
      required: [true, 'Price is required'],
      min: [0, 'Price cannot be negative'],
      default: 499
    },
    additionalCharges: {
      type: Number,
      default: 0,
      min: [0, 'Additional charges cannot be negative']
    },
    pricingUnit: {
      type: String,
      enum: ['PER_BOOKING', 'PER_PASSENGER']
    },
    maxPassengers: {
      type: Number,
      min: [1, 'Max passengers must be at least 1'],
      max: [20, 'Max passengers cannot exceed 20'],
      default: 9
    },
    maxSegments: {
      type: Number,
      min: [1, 'Max segments must be at least 1'],
      max: [10, 'Max segments cannot exceed 10'],
      default: 6
    },
    supportedItineraryTypes: {
      type: [String],
      default: ['ONE_WAY', 'RETURN']
    },
    limitations: {
      type: String,
      default: 'Temporary reservation/itinerary for travel planning & visa documentation purposes only.',
      trim: true
    },
    currency: {
      type: String,
      default: 'INR',
      uppercase: true,
      trim: true
    },
    type: {
      type: String,
      default: 'Round Trip / Onward Reservation',
      trim: true
    },
    deliveryTime: {
      type: String,
      default: '10–30 Minutes',
      trim: true
    },
    validity: {
      type: String,
      default: 'Configured per reservation package',
      trim: true
    },
    icon: {
      type: String,
      default: 'Plane',
      trim: true
    },
    features: {
      type: [String],
      default: [
        'Formatted flight itinerary matching visa application dates',
        'Supports passenger & multi-segment itinerary preferences',
        'Delivered digitally once request is processed'
      ]
    },
    displayOrder: {
      type: Number,
      default: 0,
      index: true
    },
    isActive: {
      type: Boolean,
      default: true,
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
        ret.serviceFee = ret.price;
        ret.totalFee = ret.price;
        ret.formattedPrice = `₹${(ret.price || 0).toLocaleString('en-IN')}`;
        ret.fees = ret.formattedPrice;
        delete ret.__v;
        return ret;
      }
    }
  }
);

export const DummyTicketService = mongoose.model('DummyTicketService', dummyTicketServiceSchema);
export default DummyTicketService;
