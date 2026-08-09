import mongoose, { Document, Schema } from 'mongoose';

/** Idempotency log for Stripe webhooks */
export interface IStripeEvent extends Document {
  eventId: string;
  type: string;
  processedAt: Date;
}

const stripeEventSchema = new Schema<IStripeEvent>({
  eventId: { type: String, required: true, unique: true, index: true },
  type: { type: String, required: true },
  processedAt: { type: Date, default: Date.now },
});

export const StripeEvent = mongoose.model<IStripeEvent>(
  'StripeEvent',
  stripeEventSchema
);
