// Site-wide switches, read at build time from PUBLIC_* environment variables.
// Everything here defaults to OFF: an unset variable never turns a feature on.

// Coins: buying coins, paid gifts, profile boosts and payouts. While this is
// off the website shows no coin balance, price or purchase button, and gifts
// stay free. Turning it on also needs the Stripe functions deployed and
// config/app.paidGiftsEnabled set in Firestore (see README, "Paid gifts").
export const COINS_ENABLED = import.meta.env.PUBLIC_COINS_ENABLED === 'true';
