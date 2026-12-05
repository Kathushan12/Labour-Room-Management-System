export function credentials(role) {
  const prefix = 'E2E_' + role.toUpperCase();
  const names = [prefix + '_USER', prefix + '_PASSWORD'];
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length) {
    console.error('Missing environment variable(s): ' + missing.join(', ') + '. See .env.example.');
    process.exit(1);
  }
  return { u: process.env[names[0]], p: process.env[names[1]] };
}
