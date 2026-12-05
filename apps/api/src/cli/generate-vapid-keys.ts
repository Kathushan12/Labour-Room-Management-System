import webpush from 'web-push';

// Development helper only: production keys are generated once and kept in the secret store.
if (process.env.NODE_ENV === 'production') {
  console.error('[FATAL] Refusing to generate VAPID keys with NODE_ENV=production.');
  process.exit(1);
}

const { publicKey, privateKey } = webpush.generateVAPIDKeys();

console.log('# Add these lines to .env (never commit them):');
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log('VAPID_SUBJECT=mailto:placeholder');
